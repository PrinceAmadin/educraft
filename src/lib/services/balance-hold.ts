/**
 * The balance hold's moving parts (rules: src/lib/balance-hold.ts). The hold
 * itself is entered in `transitionProject` (APPROVED with the balance unpaid
 * stops the clock and stamps `balanceHoldSince`); this file is how it ends and
 * what happens while it lasts:
 *   - afterBalanceCleared: the balance is verified (Paystack or finance), so the
 *     clock restarts, the finished work is released and the project delivered;
 *   - deliverWithoutBalance: the CEO or COO delivers by hand, the balance owed;
 *   - sendBalanceReminders: day 3, 7, 14, then every 14 days, to the client;
 *   - completeQuietDeliveries: completed 30 days after delivery, no corrections.
 * The last two run once a day from the cashflow tick (every minute, self-gated).
 */

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { formatNaira } from "@/lib/utils";
import { FINISHED_WORK_WHERE } from "@/lib/deliverables";
import { finalAwaitingRelease } from "@/lib/pipeline";
import { pausedDaysBetween, shiftedDeadlines } from "@/lib/pause-clock";
import {
  BALANCE_HOLD_STATUS,
  BALANCE_HOLD_TEXT,
  amountOwedAtHold,
  autoCompleteDue,
  canDeliverWithoutBalance,
  reminderDue,
  remindsClient,
} from "@/lib/balance-hold";
import { effectiveRole } from "@/lib/rbac";
import { PAPERS_ORDER_TEXT, paysOnce } from "@/lib/publication/papers-order-rules";
import { TransitionError, deliverIfFinalReleased, transitionProject } from "@/lib/services/projects";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyFinance } from "@/lib/services/notifications";

export class BalanceHoldError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

const remindedKey = (projectDbId: string) => `balance_reminded:${projectDbId}`;

/** How many balance reminders a project has had. */
export async function remindersSent(projectDbId: string): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: remindedKey(projectDbId) }, select: { value: true } });
  const n = Number(row?.value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ── Releasing the finished work ─────────────────────────────────────────────

/**
 * Releases each part of the finished work (the complete document, or a
 * publication order's papers) that has nothing released yet, or a newer version
 * than the released one: its newest upload still waiting for review, which passed
 * QA with the project. Goes through
 * `reviewVersion`, so its own refusals hold (a complete document built from
 * chapters approved again since is never released). Returns what could not be
 * released, in words for staff.
 */
export async function releaseFinishedWork(projectDbId: string, actorUserId: string | null): Promise<{ released: number; missing: string[] }> {
  const parts = await db.projectDeliverable.findMany({
    where: { projectId: projectDbId, ...FINISHED_WORK_WHERE, archivedAt: null },
    select: { title: true, versions: { orderBy: { version: "desc" }, select: { id: true, version: true, status: true, releaseNo: true } } },
  });
  const { reviewVersion, DeliverableError } = await import("@/lib/services/deliverables");
  let released = 0;
  const missing: string[] = [];
  for (const part of parts) {
    const delivered = part.versions.find((v) => v.releaseNo != null);
    const waiting = part.versions.find((v) => v.status === "SUBMITTED");
    // Already with the client, and nothing newer passed QA since.
    if (delivered && !(waiting && waiting.version > delivered.version)) continue;
    if (!waiting) {
      if (part.versions.length) missing.push(`${part.title}: no upload is waiting to be released`);
      continue;
    }
    try {
      await reviewVersion({ projectIdOrCode: projectDbId, versionId: waiting.id, decision: "release", adminUserId: actorUserId, note: "Released on delivery" });
      released += 1;
    } catch (error) {
      if (error instanceof DeliverableError) missing.push(`${part.title}: ${error.message}`);
      else throw error;
    }
  }
  return { released, missing };
}

// ── The balance is paid ─────────────────────────────────────────────────────

/**
 * Called once a balance is verified and the project moved to BALANCE_VERIFIED
 * (finance's Verify, or Paystack). If it came out of the hold the clock starts
 * again with the waiting days added back; then the finished work is released
 * and the project delivered. Also called at QA's approval when nothing is left
 * to pay (paid early, or pro bono). Operations are told whenever it could not be
 * delivered, and why. Never throws: the payment, or the approval, already stands.
 */
export async function afterBalanceCleared(projectDbId: string, actorUserId: string | null): Promise<boolean> {
  try {
    const project = await db.project.findUnique({
      where: { id: projectDbId },
      select: { status: true, balanceHoldSince: true, deadlinePausedAt: true, internalDeadline: true, expectedDeliveryAt: true, expressDueAt: true, _count: { select: { pauses: { where: { status: { in: ["OPEN", "SUBMITTED"] } } } } } },
    });
    if (!project || project.status !== "BALANCE_VERIFIED") return false;
    // The hold's waiting days are added back, so the delivery is never counted late for them.
    // An open data request keeps its own clock and releases it itself.
    if (project.balanceHoldSince && project.deadlinePausedAt && project._count.pauses === 0) {
      await db.project.updateMany({
        where: { id: projectDbId, status: "BALANCE_VERIFIED", deadlinePausedAt: project.deadlinePausedAt },
        data: { deadlinePausedAt: null, ...shiftedDeadlines(project, pausedDaysBetween(project.deadlinePausedAt, new Date())) },
      });
    }
    const { missing } = await releaseFinishedWork(projectDbId, actorUserId);
    await deliverIfFinalReleased(projectDbId);
    // Releasing the last part delivers by itself, so the status is the answer, not that call.
    const code = await db.project.findUnique({ where: { id: projectDbId }, select: { projectId: true, status: true } });
    const delivered = code?.status !== "BALANCE_VERIFIED";
    if (!delivered) {
      const { notifyOperations } = await import("@/lib/services/notifications");
      await notifyOperations({
        title: "Ready to deliver, but something is missing",
        message: `${code?.projectId ?? "A project"} is approved and fully paid but could not be delivered on its own. ${missing.length ? missing.join(" ") : "No finished document has been uploaded on its Documents tab."}`,
        type: "urgent",
        link: `/admin/projects/${code?.projectId ?? ""}?tab=documents`,
      });
    }
    return delivered;
  } catch (error) {
    console.error("[balance-hold] afterBalanceCleared", error);
    return false;
  }
}

// ── Delivered by hand ───────────────────────────────────────────────────────

/**
 * The CEO or COO delivers a waiting project before its balance is paid
 * (founder, 10 Dec 2026): the finished work is released and opened to the
 * client, the project is delivered, and the balance stays owed; the client can
 * still pay it. Completed on its own 30 days later like any other.
 */
export async function deliverWithoutBalance(idOrCode: string, actor: { userId: string; role: string }, reason: string): Promise<{ projectId: string }> {
  if (!canDeliverWithoutBalance(effectiveRole(actor.role))) throw new BalanceHoldError("Only the CEO or COO can deliver before the balance is paid.", 403);
  const why = reason.trim();
  if (why.length < 3) throw new BalanceHoldError("Say why, in a few words.", 400);
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      isProBono: true,
      trustOpen: true,
      startedOnTrustAt: true,
      downpaymentStatus: true,
      downpaymentAmount: true,
      balanceStatus: true,
      balanceAmount: true,
    },
  });
  if (!project) throw new BalanceHoldError("Project not found", 404);
  // Nothing has been paid on it at all, so there is no balance to wait for: the payment itself delivers it.
  if (paysOnce(project) && project.downpaymentStatus !== "Verified") throw new BalanceHoldError(PAPERS_ORDER_TEXT.deliverRefused);
  if (project.status !== BALANCE_HOLD_STATUS) throw new BalanceHoldError(BALANCE_HOLD_TEXT.notWaiting);

  // The flag opens the guard (pipeline.ts) and the client's download (files/policy.ts).
  const now = new Date();
  const claimed = await db.project.updateMany({
    where: { id: project.id, status: BALANCE_HOLD_STATUS, deliveredOnTrustAt: null },
    data: { deliveredOnTrustAt: now, deliveredOnTrustById: actor.userId },
  });
  if (claimed.count !== 1) throw new BalanceHoldError("This project changed while you were working on it. Refresh and try again.");
  const undo = () => db.project.updateMany({ where: { id: project.id, deliveredOnTrustAt: now }, data: { deliveredOnTrustAt: null, deliveredOnTrustById: null } });

  try {
    const { missing } = await releaseFinishedWork(project.id, actor.userId);
    const parts = await db.projectDeliverable.findMany({
      where: { projectId: project.id, ...FINISHED_WORK_WHERE, archivedAt: null },
      select: { versions: { select: { releaseNo: true } } },
    });
    if (finalAwaitingRelease(parts) || (missing.length && !parts.some((p) => p.versions.some((v) => v.releaseNo != null)))) {
      throw new BalanceHoldError(missing.length ? missing.join(" ") : BALANCE_HOLD_TEXT.nothingToRelease);
    }
    await transitionProject(project.id, "DELIVERED", { changedById: actor.userId, note: BALANCE_HOLD_TEXT.deliveredNote(why) });
  } catch (error) {
    await undo();
    if (error instanceof TransitionError) throw new BalanceHoldError(error.message);
    throw error;
  }

  const owed = formatNaira(amountOwedAtHold(project));
  await notifyClient(project.id, {
    title: "Your balance is still due",
    message: BALANCE_HOLD_TEXT.clientDeliveredOnTrust,
    type: "info",
    tab: "payments",
  });
  await notifyFinance({
    title: "Delivered with the balance owed",
    message: `${project.projectId} was delivered by hand before its balance of ${owed} was paid. Reason: ${why}`,
    type: "warning",
    link: `/admin/projects/${project.projectId}?tab=financials`,
  });
  return { projectId: project.projectId };
}

// ── Daily duties (from the cashflow tick) ───────────────────────────────────

/** Claims today's run of a daily duty; false when it already ran today (WAT). */
async function claimToday(name: string, now: Date): Promise<boolean> {
  const { watDateKey } = await import("@/lib/ambassadors/weeks");
  const key = `${name}:${watDateKey(now)}`;
  try {
    await db.setting.create({ data: { key, value: now.toISOString() } });
    return true;
  } catch {
    return false; // the row exists: another tick claimed today
  }
}

/** Reminds each waiting client on day 3, 7 and 14 of the hold, then every 14 days. Once a day. */
export async function sendBalanceReminders(now: Date = new Date()): Promise<{ sent: number }> {
  if (!(await claimToday("balance_reminder_ran", now))) return { sent: 0 };
  const projects = await db.project.findMany({
    where: { status: BALANCE_HOLD_STATUS, balanceStatus: "Unpaid", isProBono: false, paymentPlan: { equals: Prisma.DbNull }, balanceHoldSince: { not: null } },
    select: { id: true, projectId: true, status: true, balanceStatus: true, isProBono: true, balanceAmount: true, balanceHoldSince: true, downpaymentStatus: true, downpaymentAmount: true, trustOpen: true, startedOnTrustAt: true },
  });
  let sent = 0;
  for (const p of projects) {
    try {
      if (!remindsClient({ ...p, onPaymentPlan: false })) continue;
      // A first payment marked paid is with finance, not with the client.
      const once = paysOnce(p);
      if (once && p.downpaymentStatus !== "Unpaid") continue;
      const already = await remindersSent(p.id);
      const n = reminderDue(p.balanceHoldSince, already, now);
      if (n == null) continue;
      const amount = formatNaira(amountOwedAtHold(p));
      const text = once ? PAPERS_ORDER_TEXT.client : BALANCE_HOLD_TEXT;
      await notifyClient(p.id, {
        title: text.reminderTitle,
        message: text.reminderMessage(p.projectId, amount),
        type: "info",
        tab: "payments",
        email: { kind: "balance-due", heading: text.reminderTitle, lines: [...text.reminderLines(amount)], ctaLabel: once ? PAPERS_ORDER_TEXT.client.payLink : "Pay your balance" },
      });
      await db.setting.upsert({ where: { key: remindedKey(p.id) }, update: { value: String(n) }, create: { key: remindedKey(p.id), value: String(n) } });
      sent += 1;
    } catch (error) {
      console.error("[balance-hold] reminder", p.projectId, error);
    }
  }
  return { sent };
}

/** Completes each project that left the hold 30 days after its (last) delivery, if no corrections came in. Once a day. */
export async function completeQuietDeliveries(now: Date = new Date()): Promise<{ completed: number }> {
  if (!(await claimToday("balance_autocomplete_ran", now))) return { completed: 0 };
  const projects = await db.project.findMany({
    where: { status: "DELIVERED", balanceHoldSince: { not: null } },
    select: {
      id: true,
      projectId: true,
      status: true,
      balanceHoldSince: true,
      statusLog: { where: { toStatus: "DELIVERED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      _count: { select: { correctionSubmissions: { where: { status: "DRAFT" } } } },
    },
  });
  let completed = 0;
  for (const p of projects) {
    const due = autoCompleteDue({ status: p.status, balanceHoldSince: p.balanceHoldSince, deliveredAt: p.statusLog[0]?.createdAt ?? null, draftCorrections: p._count.correctionSubmissions, now });
    if (!due) continue;
    try {
      await transitionProject(p.id, "COMPLETED", { changedById: null, note: BALANCE_HOLD_TEXT.completedNote });
      completed += 1;
    } catch (error) {
      if (!(error instanceof TransitionError)) console.error("[balance-hold] auto-complete", p.projectId, error);
    }
  }
  return { completed };
}
