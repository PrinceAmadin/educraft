/**
 * Telling a client an instalment has fallen due (6 Dec 2026, founder: the
 * middle part is due once Chapters 1 and 2 are released; work never pauses,
 * the client is reminded instead). Never throws.
 */

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { formatNaira } from "@/lib/utils";
import { INSTALMENT_TEXT, isDue, planOf } from "@/lib/finance/instalment-rules";
import { progressFor } from "@/lib/services/finance/instalments";

const DAY = 86_400_000;
/** A part still unpaid is mentioned again this often. */
export const INSTALMENT_REMIND_EVERY_DAYS = 3;
const CLOSED = ["CANCELLED", "REFUNDED", "DELIVERED", "COMPLETED"];

const remindedKey = (projectDbId: string, n: number) => `instalment_reminded:${projectDbId}:${n}`;

async function chapters12Released(projectDbId: string): Promise<boolean> {
  const released = await db.projectDeliverable.findMany({
    where: {
      projectId: projectDbId,
      archivedAt: null,
      title: { in: ["Chapter 1", "Chapter 2"] },
      versions: { some: { releaseNo: { not: null } } },
    },
    select: { title: true },
  });
  return new Set(released.map((d) => d.title)).size === 2;
}

/** True (and stamped) when part n was not mentioned within the last few days. */
async function claimReminder(projectDbId: string, n: number, now: Date): Promise<boolean> {
  const key = remindedKey(projectDbId, n);
  const last = await db.setting.findUnique({ where: { key }, select: { value: true } });
  if (last && now.getTime() - new Date(last.value).getTime() < INSTALMENT_REMIND_EVERY_DAYS * DAY) return false;
  await db.setting.upsert({ where: { key }, update: { value: now.toISOString() }, create: { key, value: now.toISOString() } });
  return true;
}

/**
 * If this project's next instalment has fallen due, tell the client — unless
 * they were told within the last few days. Returns whether a reminder went out.
 */
export async function remindInstalmentIfDue(projectDbId: string, now: Date = new Date()): Promise<boolean> {
  try {
    const project = await db.project.findUnique({
      where: { id: projectDbId },
      select: {
        id: true,
        projectId: true,
        status: true,
        isProBono: true,
        paymentPlan: true,
        downpaymentAmount: true,
        downpaymentStatus: true,
        balanceAmount: true,
        balanceStatus: true,
        trustOpen: true,
        startedOnTrustAt: true,
      },
    });
    if (!project || project.isProBono) return false;
    if (CLOSED.includes(project.status)) return false;
    // A trusted-link order (8 Dec 2026): part 1 is owed before Chapters 1 and 2
    // open. They are released (and locked by the payment gate); remind the client.
    if (project.trustOpen && project.startedOnTrustAt && project.downpaymentStatus === "Unpaid") {
      if (!(project.downpaymentAmount > 0) || !(await chapters12Released(project.id))) return false;
      if (!(await claimReminder(project.id, 1, now))) return false;
      const amount = formatNaira(project.downpaymentAmount);
      const { notifyClient } = await import("@/lib/services/client-notify");
      await notifyClient(project.id, {
        title: INSTALMENT_TEXT.trustedReminderTitle,
        message: INSTALMENT_TEXT.trustedDueNotice(amount),
        type: "info",
        tab: "payments",
        email: {
          kind: "instalment-due",
          heading: INSTALMENT_TEXT.trustedReminderTitle,
          lines: INSTALMENT_TEXT.trustedReminderLines(amount, project.projectId),
          ctaLabel: "Pay from your dashboard",
        },
      });
      return true;
    }
    if (!planOf(project.paymentPlan)) return false;
    if (project.balanceStatus === "Verified" || project.balanceStatus === "Paid") return false;
    const progress = await progressFor(db, project);
    const next = progress?.next;
    if (!progress || !next || next.number === 1) return false;
    const row = progress.rows.find((r) => r.number === next.number);
    if (!row) return false;
    const due = isDue(row, { chapters12Released: await chapters12Released(project.id), approved: project.status === "APPROVED" });
    if (!due) return false;

    if (!(await claimReminder(project.id, next.number, now))) return false;

    const { notifyClient } = await import("@/lib/services/client-notify");
    await notifyClient(project.id, {
      title: INSTALMENT_TEXT.reminderTitle,
      message: INSTALMENT_TEXT.dueNotice(next.number, next.count, formatNaira(next.amount)),
      type: "info",
      tab: "payments",
      email: {
        kind: "instalment-due",
        heading: INSTALMENT_TEXT.reminderTitle,
        lines: INSTALMENT_TEXT.reminderLines(next.number, next.count, formatNaira(next.amount), project.projectId),
        ctaLabel: "Pay from your dashboard",
      },
    });
    return true;
  } catch (error) {
    console.error("[instalments] reminder failed", error);
    return false;
  }
}

/** Once a day from the cashflow tick: every plan order with a part due and unpaid. */
export async function sendInstalmentReminders(now: Date = new Date()): Promise<{ sent: number }> {
  const { watDateKey } = await import("@/lib/ambassadors/weeks");
  const gateKey = `instalment_reminder_ran:${watDateKey(now)}`;
  const already = await db.setting.findUnique({ where: { key: gateKey }, select: { key: true } });
  if (already) return { sent: 0 };
  await db.setting.create({ data: { key: gateKey, value: now.toISOString() } }).catch(() => undefined);

  const projects = await db.project.findMany({
    where: {
      isProBono: false,
      status: { notIn: ["CANCELLED", "REFUNDED", "DELIVERED", "COMPLETED"] },
      OR: [
        { paymentPlan: { not: Prisma.DbNull }, downpaymentStatus: "Verified", balanceStatus: "Unpaid" },
        // Trusted-link orders still owing part 1.
        { trustOpen: true, startedOnTrustAt: { not: null }, downpaymentStatus: "Unpaid" },
      ],
    },
    select: { id: true },
  });
  let sent = 0;
  for (const p of projects) if (await remindInstalmentIfDue(p.id, now)) sent += 1;
  return { sent };
}
