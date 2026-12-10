/**
 * Topic and scope changes (founder, 10 Dec 2026): the supervisor sharpens the
 * topic, widens or narrows it, or the client gets a new topic approved after
 * chapters are written. The rules are in src/lib/topic-change/rules.ts.
 *
 *   logTopicChange     the COO logs it: HQ scans the written chapters for the old
 *                      wording and prices it from the CEO's fee table (QUOTED)
 *   acceptTopicChange  the client in their portal, or the COO for them: a fee is
 *                      added through repriceProject (ACCEPTED); a change that waits
 *                      for nothing is applied straight away
 *   applyTopicChange   the title, aim and objectives change, the dates move, and the
 *                      chosen chapters go back to the specialist with a note (DONE)
 *   cancelTopicChange  before it is applied; an accepted fee is taken off again
 *
 * Same project, same EC code: the history is the list of changes.
 */

import { Prisma, type TopicChange } from "@prisma/client";
import { db } from "@/lib/db";
import { expectedChapters } from "@/lib/deliverables";
import { chapterItems, chapterReviewState } from "@/lib/chapter-review";
import { formatNaira } from "@/lib/utils";
import { projectNetInflow } from "@/lib/services/finance/buckets";
import { RepriceError, repriceProject } from "@/lib/services/finance/reprice";
import { chapterReviewItems, loadChapterTexts } from "@/lib/services/chapter-texts";
import { returnChapter } from "@/lib/services/chapter-review";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyOperations, notifyUsers } from "@/lib/services/notifications";
import {
  CLIENT_KIND_LABEL,
  DEFAULT_TOPIC_CHANGE_FEES,
  KIND_LABEL,
  TOPIC_CHANGE_FEES_KEY,
  acceptRefusal,
  applyRefusal,
  cancelRefusal,
  chapterNote,
  defaultChapters,
  normalizeText,
  parseTopicChangeFees,
  quoteTopicChange,
  scanChapters,
  shiftDate,
  suggestKind,
  validateTopicChangeFees,
  type ChapterImpact,
  type ExpandSize,
  type TopicChangeFees,
  type TopicChangeKind,
} from "@/lib/topic-change/rules";

export class TopicChangeError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

const TAG = "[topic change]";
const OPEN = ["QUOTED", "ACCEPTED"] as const;

// ── The fee table (CEO only) ────────────────────────────────────────────────

export async function getTopicChangeFees(): Promise<{ fees: TopicChangeFees; isDefault: boolean }> {
  const row = await db.setting.findUnique({ where: { key: TOPIC_CHANGE_FEES_KEY } });
  return { fees: parseTopicChangeFees(row?.value), isDefault: !row };
}

export async function saveTopicChangeFees(fees: TopicChangeFees, actorUserId: string): Promise<TopicChangeFees> {
  const errors = validateTopicChangeFees(fees);
  if (errors.length) throw new TopicChangeError(errors.join(" "), 400);
  const before = await getTopicChangeFees();
  const clean = parseTopicChangeFees(JSON.stringify(fees));
  await db.$transaction([
    db.setting.upsert({ where: { key: TOPIC_CHANGE_FEES_KEY }, create: { key: TOPIC_CHANGE_FEES_KEY, value: JSON.stringify(clean) }, update: { value: JSON.stringify(clean) } }),
    db.cashflowAuditLog.create({
      data: {
        actorUserId,
        action: "changed_topic_change_fees",
        entityType: "Setting",
        entityId: TOPIC_CHANGE_FEES_KEY,
        beforeJson: before.fees as unknown as Prisma.InputJsonValue,
        afterJson: clean as unknown as Prisma.InputJsonValue,
        reason: "Topic change fee table",
      },
    }),
  ]);
  return clean;
}

// ── Reading a project ───────────────────────────────────────────────────────

const PROJECT_SELECT = {
  id: true,
  projectId: true,
  status: true,
  projectTitle: true,
  price: true,
  discountAmount: true,
  expressSurcharge: true,
  isProBono: true,
  chapterCount: true,
  additionalData: true,
  expectedDeliveryAt: true,
  internalDeadline: true,
  expressDueAt: true,
  service: { select: { serviceCode: true, downpaymentPercentage: true, intakeFormTemplate: true } },
  worker: { select: { userId: true } },
  brief: { select: { id: true, aim: true, objectives: true } },
} satisfies Prisma.ProjectSelect;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;

async function findProject(idOrCode: string): Promise<ProjectRow> {
  const p = await db.project.findFirst({ where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] }, select: PROJECT_SELECT });
  if (!p) throw new TopicChangeError("Project not found", 404);
  return p;
}

/** The chapters written so far: an AI draft finished, or a version uploaded. */
async function writtenChapters(p: ProjectRow): Promise<number[]> {
  const expected = expectedChapters({ serviceCode: p.service.serviceCode, additionalData: p.additionalData, chapterCount: p.chapterCount });
  const [items, runs] = await Promise.all([
    chapterReviewItems(p.id),
    db.generationCheckpoint.findMany({ where: { projectId: p.id, status: "COMPLETED", chapterNumber: { in: expected } }, select: { chapterNumber: true } }),
  ]);
  const byChapter = chapterItems(items, expected);
  const done = new Set(runs.map((r) => r.chapterNumber));
  for (const [n, item] of byChapter) if (chapterReviewState(item) !== "WRITING") done.add(n);
  return expected.filter((n) => done.has(n));
}

async function freeRefinementsUsed(projectDbId: string): Promise<number> {
  return db.topicChange.count({ where: { projectId: projectDbId, kind: "REFINE", free: true, status: { not: "CANCELLED" } } });
}

// ── The view ────────────────────────────────────────────────────────────────

export interface TopicChangeRow {
  id: string;
  number: number;
  kind: TopicChangeKind;
  kindLabel: string;
  status: TopicChange["status"];
  expandSize: string | null;
  oldTitle: string;
  newTitle: string;
  oldAim: string | null;
  newAim: string | null;
  oldObjectives: string[];
  newObjectives: string[];
  supervisorNote: string;
  instructions: string | null;
  chaptersDone: number;
  chapters: number[];
  reusePercent: number;
  feePercent: number;
  fee: number;
  free: boolean;
  priceBefore: number;
  priceAfter: number;
  requiredPaid: number;
  extraDays: number;
  impact: ChapterImpact[];
  applyLog: { chapter: number; outcome: string; error?: string }[];
  requestedByName: string | null;
  acceptedAt: string | null;
  acceptedBy: string | null;
  onTrust: boolean;
  appliedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  /** Why each action is refused now (null = allowed). */
  refusals: { accept: string | null; apply: string | null; cancel: string | null };
}

export interface TopicChangeView {
  projectCode: string;
  title: string;
  aim: string | null;
  objectives: string[];
  price: number;
  moneyIn: number;
  written: number[];
  freeRefinementsLeft: number;
  fees: TopicChangeFees;
  feesAreDefault: boolean;
  changes: TopicChangeRow[];
}

function toRow(c: TopicChange, moneyIn: number): TopicChangeRow {
  const state = { status: c.status, kind: c.kind, fee: c.fee, requiredPaid: c.requiredPaid, onTrust: c.onTrust };
  return {
    id: c.id,
    number: c.number,
    kind: c.kind,
    kindLabel: KIND_LABEL[c.kind],
    status: c.status,
    expandSize: c.expandSize,
    oldTitle: c.oldTitle,
    newTitle: c.newTitle,
    oldAim: c.oldAim,
    newAim: c.newAim,
    oldObjectives: c.oldObjectives,
    newObjectives: c.newObjectives,
    supervisorNote: c.supervisorNote,
    instructions: c.instructions,
    chaptersDone: c.chaptersDone,
    chapters: c.chapters,
    reusePercent: c.reusePercent,
    feePercent: c.feePercent,
    fee: c.fee,
    free: c.free,
    priceBefore: c.priceBefore,
    priceAfter: c.priceAfter,
    requiredPaid: c.requiredPaid,
    extraDays: c.extraDays,
    impact: (c.impact as ChapterImpact[] | null) ?? [],
    applyLog: (c.applyLog as TopicChangeRow["applyLog"] | null) ?? [],
    requestedByName: c.requestedByName,
    acceptedAt: c.acceptedAt?.toISOString() ?? null,
    acceptedBy: c.acceptedBy,
    onTrust: c.onTrust,
    appliedAt: c.appliedAt?.toISOString() ?? null,
    cancelledAt: c.cancelledAt?.toISOString() ?? null,
    cancelReason: c.cancelReason,
    createdAt: c.createdAt.toISOString(),
    refusals: { accept: acceptRefusal(state), apply: applyRefusal(state, moneyIn), cancel: cancelRefusal(state) },
  };
}

export async function getTopicChangeView(idOrCode: string): Promise<TopicChangeView> {
  const p = await findProject(idOrCode);
  const [changes, moneyIn, written, used, fees] = await Promise.all([
    db.topicChange.findMany({ where: { projectId: p.id }, orderBy: { number: "desc" } }),
    projectNetInflow(db, p.id),
    writtenChapters(p),
    freeRefinementsUsed(p.id),
    getTopicChangeFees(),
  ]);
  return {
    projectCode: p.projectId,
    title: p.projectTitle ?? "",
    aim: p.brief?.aim ?? null,
    objectives: p.brief?.objectives ?? [],
    price: p.price,
    moneyIn,
    written,
    freeRefinementsLeft: Math.max(0, fees.fees.freeRefinements - used),
    fees: fees.fees,
    feesAreDefault: fees.isDefault,
    changes: changes.map((c) => toRow(c, moneyIn)),
  };
}

/** What the client sees: open and applied changes, client wording, no internal notes. */
export interface ClientTopicChange {
  id: string;
  number: number;
  label: string;
  status: TopicChange["status"];
  newTitle: string;
  fee: number;
  free: boolean;
  priceAfter: number;
  topUpDue: number;
  extraDays: number;
  canAccept: boolean;
}

export async function getClientTopicChanges(projectDbId: string): Promise<ClientTopicChange[]> {
  const [rows, moneyIn] = await Promise.all([
    db.topicChange.findMany({ where: { projectId: projectDbId, status: { not: "CANCELLED" } }, orderBy: { number: "desc" } }),
    projectNetInflow(db, projectDbId),
  ]);
  return rows.map((c) => ({
    id: c.id,
    number: c.number,
    label: CLIENT_KIND_LABEL[c.kind],
    status: c.status,
    newTitle: c.newTitle,
    fee: c.fee,
    free: c.free,
    priceAfter: c.priceAfter,
    topUpDue: c.kind === "REPLACE" && c.status !== "DONE" && !c.onTrust ? Math.max(0, c.requiredPaid - moneyIn) : 0,
    extraDays: c.extraDays,
    canAccept: c.status === "QUOTED" && c.fee > 0,
  }));
}

// ── Logging a change ────────────────────────────────────────────────────────

export interface LogInput {
  kind: TopicChangeKind;
  expandSize?: ExpandSize | null;
  newTitle: string;
  newAim?: string | null;
  newObjectives?: string[] | null;
  supervisorNote: string;
  instructions?: string | null;
  /** Chapters to send back; omitted = the default for the kind. */
  chapters?: number[] | null;
  reusePercent?: number;
  extraDays?: number;
}

export interface Actor {
  userId: string;
  name: string;
  role: string;
}

/** A dry run for the form: the suggestion, the scan and the price, nothing saved. */
export async function previewTopicChange(idOrCode: string, input: Pick<LogInput, "kind" | "expandSize" | "newTitle" | "reusePercent">) {
  const p = await findProject(idOrCode);
  const { quote, written, impact, scanError } = await priceAndScan(p, input);
  return {
    suggestion: suggestKind(p.projectTitle ?? "", input.newTitle),
    quote,
    written,
    impact,
    scanError,
    defaultChapters: defaultChapters(input.kind, written, impact),
  };
}

async function priceAndScan(p: ProjectRow, input: Pick<LogInput, "kind" | "expandSize" | "reusePercent">) {
  const [moneyIn, written, used, { fees }] = await Promise.all([projectNetInflow(db, p.id), writtenChapters(p), freeRefinementsUsed(p.id), getTopicChangeFees()]);
  const quote = quoteTopicChange({
    kind: input.kind,
    expandSize: input.expandSize ?? null,
    price: p.price,
    expressSurcharge: p.expressSurcharge,
    discountAmount: p.discountAmount,
    moneyIn,
    downpaymentPercentage: p.service.downpaymentPercentage,
    freeRefinementsUsed: used,
    chaptersDone: written.length,
    reusePercent: input.reusePercent ?? 0,
    fees,
    isProBono: p.isProBono,
  });
  let impact: ChapterImpact[] = [];
  let scanError: string | null = null;
  if (written.length) {
    try {
      const texts = await loadChapterTexts(p.id, written, "canonical");
      impact = scanChapters(
        texts.chapters.map((c) => ({ chapter: c.number, text: c.text })),
        { title: p.projectTitle ?? "", aim: p.brief?.aim ?? null, objectives: p.brief?.objectives ?? [] }
      );
    } catch (error) {
      scanError = error instanceof Error ? error.message : "The chapters could not be read.";
      console.warn(TAG, p.projectId, "scan failed", scanError);
    }
  }
  return { quote, written, impact, scanError, moneyIn };
}

function cleanList(list: string[] | null | undefined): string[] {
  return (list ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
}

export async function logTopicChange(idOrCode: string, input: LogInput, actor: Actor): Promise<TopicChangeRow> {
  const p = await findProject(idOrCode);
  if (["CANCELLED", "REFUNDED"].includes(p.status)) throw new TopicChangeError("This project is closed.");
  const newTitle = input.newTitle.trim().replace(/\s+/g, " ");
  if (newTitle.length < 10) throw new TopicChangeError("Write the new title in full.", 400);
  const supervisorNote = input.supervisorNote.trim();
  if (supervisorNote.length < 10) throw new TopicChangeError("Say what the supervisor asked for and how they approved it.", 400);
  const oldTitle = p.projectTitle?.trim() ?? "";
  const newAim = input.newAim?.trim() || null;
  const newObjectives = cleanList(input.newObjectives);
  const aimChanged = newAim !== null && normalizeText(newAim) !== normalizeText(p.brief?.aim ?? "");
  const objectivesChanged = newObjectives.length > 0 && newObjectives.map(normalizeText).join("|") !== (p.brief?.objectives ?? []).map(normalizeText).join("|");
  if (normalizeText(newTitle) === normalizeText(oldTitle) && !aimChanged && !objectivesChanged && input.kind === "REFINE") {
    throw new TopicChangeError("Nothing changes: the title, aim and objectives are the same as now.", 400);
  }
  if ((aimChanged || objectivesChanged) && !p.brief) throw new TopicChangeError("This project has no aim and objectives yet: change the title only.", 400);
  const open = await db.topicChange.findFirst({ where: { projectId: p.id, status: { in: [...OPEN] } }, select: { number: true } });
  if (open) throw new TopicChangeError(`Topic change ${open.number} is still open. Apply or cancel it first.`);

  const { quote, written, impact } = await priceAndScan(p, input);
  if (!quote.ok) throw new TopicChangeError(quote.error, 400);
  const chapters = input.chapters ? [...new Set(input.chapters)].filter((n) => written.includes(n)).sort((a, b) => a - b) : defaultChapters(input.kind, written, impact);
  const extraDays = Math.max(0, Math.min(90, Math.round(input.extraDays ?? 0)));

  const row = await db.$transaction(async (tx) => {
    const last = await tx.topicChange.findFirst({ where: { projectId: p.id }, orderBy: { number: "desc" }, select: { number: true } });
    return tx.topicChange.create({
      data: {
        projectId: p.id,
        number: (last?.number ?? 0) + 1,
        kind: input.kind,
        expandSize: input.kind === "EXPAND" || quote.chargedAsExpansion ? (input.expandSize ?? "SMALL") : null,
        oldTitle,
        newTitle,
        oldAim: p.brief?.aim ?? null,
        newAim: aimChanged ? newAim : null,
        oldObjectives: p.brief?.objectives ?? [],
        newObjectives: objectivesChanged ? newObjectives : [],
        supervisorNote,
        instructions: input.instructions?.trim() || null,
        chaptersDone: written.length,
        chapters,
        reusePercent: input.kind === "REPLACE" ? Math.min(100, Math.max(0, Math.round(input.reusePercent ?? 0))) : 0,
        feePercent: quote.feePercent,
        fee: quote.fee,
        free: quote.free,
        priceBefore: quote.priceBefore,
        priceAfter: quote.priceAfter,
        requiredPaid: quote.requiredPaid,
        extraDays,
        impact: impact as unknown as Prisma.InputJsonValue,
        requestedById: actor.userId,
        requestedByName: actor.name,
      },
    });
  });
  await db.projectStatusLog
    .create({ data: { projectId: p.id, fromStatus: p.status, toStatus: p.status, changedById: actor.userId, notes: `Topic change ${row.number} logged (${KIND_LABEL[row.kind]}): "${newTitle}". ${row.fee > 0 ? `Fee ${formatNaira(row.fee)}.` : "No fee."}` } })
    .catch(() => undefined);

  if (row.fee > 0) {
    await notifyClient(p.id, {
      title: CLIENT_KIND_LABEL[row.kind],
      message: `${p.projectId}: your supervisor's change adds ${formatNaira(row.fee)} to your order. Open your project to accept it.`,
      type: "info",
      tab: "progress",
    }).catch(() => undefined);
  }
  const moneyIn = await projectNetInflow(db, p.id);
  return toRow(row, moneyIn);
}

// ── Accepting ───────────────────────────────────────────────────────────────

export async function acceptTopicChange(changeId: string, by: { side: "CLIENT" | "STAFF"; userId: string; name: string }): Promise<{ applied: boolean; warnings: string[] }> {
  const c = await db.topicChange.findUnique({ where: { id: changeId }, include: { project: { select: { projectId: true } } } });
  if (!c) throw new TopicChangeError("Topic change not found", 404);
  const refusal = acceptRefusal(c);
  if (refusal) throw new TopicChangeError(refusal);
  const warnings: string[] = [];

  if (c.fee > 0) {
    const current = await db.project.findUnique({ where: { id: c.projectId }, select: { price: true } });
    if (!current || current.price !== c.priceBefore) {
      throw new TopicChangeError(`The project's price changed since this was quoted (${formatNaira(c.priceBefore)} then, ${formatNaira(current?.price ?? 0)} now). Cancel it and log it again.`);
    }
    try {
      const r = await repriceProject(c.projectId, { priceOverride: c.priceAfter, reason: `Topic change ${c.number} (${KIND_LABEL[c.kind]}): ${formatNaira(c.fee)}` }, by.userId);
      warnings.push(...r.warnings);
    } catch (error) {
      if (error instanceof RepriceError) throw new TopicChangeError(error.message);
      throw error;
    }
  }
  // Claim it: two clicks must not both accept.
  const claimed = await db.topicChange.updateMany({
    where: { id: c.id, status: "QUOTED" },
    data: { status: "ACCEPTED", acceptedAt: new Date(), acceptedBy: by.side, acceptedById: by.userId },
  });
  if (claimed.count === 0) throw new TopicChangeError("This change was already accepted.");
  await notifyOperations({
    title: `Topic change accepted: ${c.project.projectId}`,
    message: `${by.side === "CLIENT" ? "The client" : by.name} accepted topic change ${c.number}${c.fee > 0 ? ` (${formatNaira(c.fee)} added)` : ""}.`,
    type: "info",
    link: `/admin/projects/${c.project.projectId}?tab=topic-changes`,
  }).catch(() => undefined);

  // Nothing to wait for: apply it now.
  const moneyIn = await projectNetInflow(db, c.projectId);
  const fresh = await db.topicChange.findUnique({ where: { id: c.id } });
  if (fresh && applyRefusal(fresh, moneyIn) === null) {
    await applyTopicChange(c.id, { userId: by.userId, name: by.side === "CLIENT" ? "the client" : by.name, role: by.side === "CLIENT" ? "CLIENT" : "STAFF" });
    return { applied: true, warnings };
  }
  return { applied: false, warnings };
}

// ── Applying ────────────────────────────────────────────────────────────────

export async function applyTopicChange(changeId: string, actor: Actor, opts: { onTrust?: boolean } = {}): Promise<{ log: TopicChangeRow["applyLog"] }> {
  const c = await db.topicChange.findUnique({ where: { id: changeId } });
  if (!c) throw new TopicChangeError("Topic change not found", 404);
  const p = await findProject(c.projectId);
  if (opts.onTrust) {
    if (actor.role !== "SUPER_ADMIN") throw new TopicChangeError("Only the CEO may start a new topic before its top-up is paid.", 403);
    if (c.kind !== "REPLACE") throw new TopicChangeError("Only a new topic waits for a payment.", 400);
  }
  const moneyIn = await projectNetInflow(db, p.id);
  const refusal = applyRefusal({ ...c, onTrust: c.onTrust || Boolean(opts.onTrust) }, moneyIn);
  if (refusal) throw new TopicChangeError(refusal);

  const now = new Date();
  await db.$transaction(async (tx) => {
    const claimed = await tx.topicChange.updateMany({
      where: { id: c.id, status: { in: ["QUOTED", "ACCEPTED"] } },
      data: {
        status: "DONE",
        appliedAt: now,
        appliedById: actor.userId,
        ...(opts.onTrust ? { onTrust: true } : {}),
        ...(c.status === "QUOTED" ? { acceptedAt: now, acceptedBy: "STAFF", acceptedById: actor.userId } : {}),
      },
    });
    if (claimed.count === 0) throw new TopicChangeError("This change was already applied or cancelled.");
    await tx.project.update({
      where: { id: p.id },
      data: {
        projectTitle: c.newTitle,
        ...(c.extraDays > 0
          ? {
              expectedDeliveryAt: shiftDate(p.expectedDeliveryAt, c.extraDays),
              internalDeadline: shiftDate(p.internalDeadline, c.extraDays),
              expressDueAt: shiftDate(p.expressDueAt, c.extraDays),
            }
          : {}),
      },
    });
    // The COO's copy of the aim and objectives: Chapter One states them word for word.
    if (p.brief && (c.newAim || c.newObjectives.length)) {
      await tx.projectBrief.update({
        where: { id: p.brief.id },
        data: { ...(c.newAim ? { aim: c.newAim } : {}), ...(c.newObjectives.length ? { objectives: c.newObjectives } : {}) },
      });
    }
    await tx.projectStatusLog.create({
      data: {
        projectId: p.id,
        fromStatus: p.status,
        toStatus: p.status,
        changedById: actor.role === "CLIENT" ? null : actor.userId,
        notes: `Topic change ${c.number} applied${opts.onTrust ? " on trust (top-up not yet paid)" : ""}: "${c.oldTitle}" → "${c.newTitle}".${c.extraDays ? ` Dates moved ${c.extraDays} day(s).` : ""} Chapters sent back: ${c.chapters.join(", ") || "none"}.`,
      },
    });
    await recordUpdate(tx, {
      projectId: p.id,
      kind: "CORRECTION",
      title: CLIENT_KIND_LABEL[c.kind],
      body: `Your project's title is now "${c.newTitle}". ${c.chapters.length ? `Your specialist is updating Chapter${c.chapters.length > 1 ? "s" : ""} ${c.chapters.join(", ")} to match.` : ""}${c.extraDays ? ` Your expected delivery moved by ${c.extraDays} day${c.extraDays > 1 ? "s" : ""}.` : ""}`.trim(),
      createdById: actor.role === "CLIENT" ? null : actor.userId,
    });
  });

  // The chapters go back to the specialist, one by one (each may already be with them).
  const log: TopicChangeRow["applyLog"] = [];
  const impact = (c.impact as ChapterImpact[] | null) ?? [];
  for (const chapter of c.chapters) {
    const note = chapterNote({
      kind: c.kind,
      number: c.number,
      oldTitle: c.oldTitle,
      newTitle: c.newTitle,
      aimChanged: Boolean(c.newAim),
      objectivesChanged: c.newObjectives.length > 0,
      supervisorNote: c.supervisorNote,
      instructions: c.instructions,
      impact: impact.find((i) => i.chapter === chapter) ?? null,
    });
    try {
      const r = await returnChapter({ projectIdOrCode: p.id, chapter, note, actor: { userId: actor.role === "CLIENT" ? (c.requestedById ?? actor.userId) : actor.userId, name: actor.name } });
      log.push({ chapter, outcome: r.outcome });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.push({ chapter, outcome: "not-sent", error: message });
      console.warn(TAG, p.projectId, `Chapter ${chapter}`, message);
    }
  }
  await db.topicChange.update({ where: { id: c.id }, data: { applyLog: log as unknown as Prisma.InputJsonValue } });

  await notifyUsers([p.worker?.userId], {
    title: `Topic changed: ${p.projectId}`,
    message: `New title: "${c.newTitle}".${c.chapters.length ? ` Chapter${c.chapters.length > 1 ? "s" : ""} ${c.chapters.join(", ")} came back to you with notes.` : ""}`,
    type: "warning",
    link: `/worker/projects/${p.projectId}?tab=documents`,
  }).catch(() => undefined);
  await notifyClient(p.id, {
    title: CLIENT_KIND_LABEL[c.kind],
    message: `${p.projectId}: your title is now "${c.newTitle}".`,
    type: "info",
    tab: "progress",
  }).catch(() => undefined);
  return { log };
}

// ── Cancelling ──────────────────────────────────────────────────────────────

export async function cancelTopicChange(changeId: string, reason: string, actor: Actor): Promise<void> {
  const c = await db.topicChange.findUnique({ where: { id: changeId } });
  if (!c) throw new TopicChangeError("Topic change not found", 404);
  const refusal = cancelRefusal(c);
  if (refusal) throw new TopicChangeError(refusal);
  if (reason.trim().length < 3) throw new TopicChangeError("Say why it is cancelled.", 400);
  // An accepted fee comes off again, but only if nothing else moved the price since.
  if (c.status === "ACCEPTED" && c.fee > 0) {
    const current = await db.project.findUnique({ where: { id: c.projectId }, select: { price: true } });
    if (!current || current.price !== c.priceAfter) {
      throw new TopicChangeError(`The price changed since this was accepted (${formatNaira(c.priceAfter)} then, ${formatNaira(current?.price ?? 0)} now). Reprice it by hand on the Financials tab, then cancel.`);
    }
    try {
      await repriceProject(c.projectId, { priceOverride: c.priceBefore, reason: `Topic change ${c.number} cancelled: ${reason.trim()}` }, actor.userId);
    } catch (error) {
      if (error instanceof RepriceError) throw new TopicChangeError(error.message);
      throw error;
    }
  }
  await db.topicChange.update({ where: { id: c.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason.trim() } });
  const status = (await db.project.findUnique({ where: { id: c.projectId }, select: { status: true } }))?.status;
  if (status) {
    await db.projectStatusLog
      .create({ data: { projectId: c.projectId, fromStatus: status, toStatus: status, changedById: actor.userId, notes: `Topic change ${c.number} cancelled: ${reason.trim()}` } })
      .catch(() => undefined);
  }
}

export { DEFAULT_TOPIC_CHANGE_FEES };
