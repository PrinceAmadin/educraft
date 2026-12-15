/**
 * Correction Arm, Phase 3: the worker's decision on each correction (the COO and the founder may decide
 * too, from the project page). Approve HQ's proposed fix, edit it (or write one) then approve, reject it
 * with a reason, ask the client, send it to another arm, have it proposed again with a steer, or undo a
 * decision. Every edit is checked against our approved chapter by the same code as a proposal; nothing
 * is changed in the chapter here (Phase 4 applies what was approved).
 *
 * Each move is a compare-and-set on the item's status, so two people deciding at once cannot both win.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyRole, notifyUsers } from "@/lib/services/notifications";
import { ITEM_TEXT, type ItemKind, type ItemRoute } from "@/lib/corrections/items";
import { REVIEW_TEXT, asProposal, asStatus, checkOps, type ItemStatus, type Proposal } from "@/lib/corrections/proposals";
import type { AddedSection } from "@/lib/quality/upload-fix";
import type { RepairPatch } from "@/lib/quality/chapter-repair";
import { CorrectionError } from "./intake";
import { ourChapters, startProposing } from "./reading";

export interface Actor {
  userId: string;
  name: string;
}

export type Decision =
  | { action: "approve"; itemId: string }
  | { action: "edit"; itemId: string; chapter: number | null; edits: RepairPatch[]; sections: AddedSection[] }
  | { action: "reject"; itemId: string; note: string }
  | { action: "ask"; itemId: string; question: string }
  | { action: "route"; itemId: string; note: string }
  | { action: "repropose"; itemId: string; chapter: number | null; hint: string }
  | { action: "reopen"; itemId: string }
  | { action: "approve_wording"; submissionId: string };

/** Statuses a decision can be made from (nothing decided yet). */
const UNDECIDED: readonly ItemStatus[] = ["OPEN", "PROPOSED", "NEEDS_WRITING"];
const BEING_READ = ["PENDING", "READING", "ITEMISING"];

const ITEM_SELECT = {
  id: true,
  status: true,
  kind: true,
  route: true,
  confidence: true,
  flagForCoo: true,
  chapterNumber: true,
  proposal: true,
  clientQuestion: true,
  clientAnswer: true,
  submission: { select: { id: true, readStatus: true, project: { select: { projectId: true } } } },
} satisfies Prisma.CorrectionItemSelect;
type Item = Prisma.CorrectionItemGetPayload<{ select: typeof ITEM_SELECT }>;

async function loadItem(projectDbId: string, itemId: string): Promise<Item> {
  const item = await db.correctionItem.findFirst({ where: { id: itemId, submission: { projectId: projectDbId, status: { not: "DRAFT" } } }, select: ITEM_SELECT });
  if (!item) throw new CorrectionError("That correction was not found.", 404);
  if (item.submission.readStatus && BEING_READ.includes(item.submission.readStatus)) throw new CorrectionError("These corrections are being read again. Wait a minute, then try.", 409);
  if (item.status === "APPLIED") throw new CorrectionError("This correction has already been applied to the chapter.", 409);
  return item;
}

/** The chapter's approved text now, or why a fix cannot be checked against it. */
async function chapterNow(projectDbId: string, chapter: number | null) {
  if (chapter == null) throw new CorrectionError("Say which chapter this correction is in.", 400);
  const [held] = await ourChapters(projectDbId, [chapter]);
  if (!held) throw new CorrectionError(`There is no approved text of Chapter ${chapter} to correct.`, 409);
  return held;
}

/** Moves the item only from the status it was read in. */
async function move(item: Item, from: readonly string[], data: Prisma.CorrectionItemUpdateManyMutationInput): Promise<void> {
  const res = await db.correctionItem.updateMany({ where: { id: item.id, status: { in: [...from] } }, data });
  if (res.count !== 1) throw new CorrectionError("Someone else changed this correction just now. Refresh the page.", 409);
}

const decided = (actor: Actor) => ({ decidedById: actor.userId, decidedByName: actor.name.slice(0, 120), decidedAt: new Date() });
/** Leaving ASKED before the client answered withdraws the question from their tab. */
const withdraw = (item: Item) => (item.status === "ASKED" && !item.clientAnswer ? { clientQuestion: null, askedAt: null } : {});
const json = (v: unknown) => v as Prisma.InputJsonValue;

async function approveOne(projectDbId: string, item: Item, actor: Actor): Promise<void> {
  if (item.status !== "PROPOSED") throw new CorrectionError("Only a proposed fix can be approved as it is.", 409);
  const proposal = asProposal(item.proposal);
  if (!proposal) throw new CorrectionError("This correction has no proposed fix.", 409);
  const held = await chapterNow(projectDbId, item.chapterNumber);
  if (held.versionId !== proposal.baseVersionId) throw new CorrectionError(REVIEW_TEXT.stale, 409);
  const checked = checkOps(held.text, proposal, held.number, item.kind as ItemKind);
  if (!checked.ok) throw new CorrectionError(`This fix no longer applies to the chapter (${checked.reasons[0]}). Press Propose again.`, 409);
  await move(item, ["PROPOSED"], { status: "APPROVED", finalEdits: json(proposal), decisionNote: null, ...decided(actor) });
}

export async function decide(projectDbId: string, actor: Actor, d: Decision): Promise<{ approved?: number }> {
  if (d.action === "approve_wording") return { approved: await approveWording(projectDbId, actor, d.submissionId) };
  const item = await loadItem(projectDbId, d.itemId);
  const status = asStatus(item.status);
  const code = item.submission.project.projectId;

  switch (d.action) {
    case "approve":
      await approveOne(projectDbId, item, actor);
      return {};

    case "edit": {
      if (![...UNDECIDED, "ASKED"].includes(status)) throw new CorrectionError("Undo the decision on this correction first.", 409);
      const chapter = d.chapter ?? item.chapterNumber;
      const held = await chapterNow(projectDbId, chapter);
      const checked = checkOps(held.text, { edits: d.edits, sections: d.sections }, held.number, item.kind as ItemKind);
      if (!checked.ok) throw new CorrectionError(`This change cannot be applied: ${checked.reasons.slice(0, 3).join("; ")}.`, 400);
      const final: Proposal = { edits: checked.ops.edits, sections: checked.ops.sections, rationale: `Written by ${actor.name}.`, baseVersionId: held.versionId };
      await move(item, [status], { status: "EDITED", chapterNumber: held.number, finalEdits: json(final), decisionNote: null, ...withdraw(item), ...decided(actor) });
      return {};
    }

    case "reject":
      if (![...UNDECIDED, "ASKED"].includes(status)) throw new CorrectionError("Undo the decision on this correction first.", 409);
      await move(item, [status], { status: "REJECTED", decisionNote: d.note, finalEdits: Prisma.DbNull, ...withdraw(item), ...decided(actor) });
      return {};

    case "ask": {
      if (![...UNDECIDED, "ASKED"].includes(status)) throw new CorrectionError("Undo the decision on this correction first.", 409);
      await move(item, [status], { status: "ASKED", clientQuestion: d.question, askedAt: new Date(), clientAnswer: null, answeredAt: null, finalEdits: Prisma.DbNull, ...decided(actor) });
      await notifyClient(projectDbId, {
        title: REVIEW_TEXT.askedTitle,
        message: REVIEW_TEXT.asked(code),
        type: "warning",
        tab: "corrections",
        email: { kind: "corrections-question", heading: REVIEW_TEXT.askedTitle, lines: [REVIEW_TEXT.asked(code)], ctaLabel: "Answer the question" },
      });
      return {};
    }

    case "route": {
      if (!UNDECIDED.includes(status)) throw new CorrectionError("Undo the decision on this correction first.", 409);
      await move(item, [status], { status: "ROUTED", decisionNote: d.note, finalEdits: Prisma.DbNull, ...decided(actor) });
      const label = REVIEW_TEXT.routeAction[item.route as ItemRoute] ?? ITEM_TEXT.route.PATCH;
      await notifyRole("COO", { title: REVIEW_TEXT.routedTitle, message: REVIEW_TEXT.routed(code, label), type: "warning", link: `/admin/projects/${code}` }).catch((e) =>
        console.error("[corrections] routed alert", e),
      );
      return {};
    }

    case "repropose": {
      const answered = status === "ASKED" && Boolean(item.clientAnswer);
      if (!UNDECIDED.includes(status) && !answered) throw new CorrectionError(status === "ASKED" ? "Wait for the client's answer, or undo the question first." : "Undo the decision on this correction first.", 409);
      const chapter = d.chapter ?? item.chapterNumber;
      if (chapter == null) throw new CorrectionError("Say which chapter this correction is in.", 400);
      await move(item, [status], {
        status: "OPEN",
        route: "PATCH",
        chapterNumber: chapter,
        workerHint: d.hint || null,
        proposal: Prisma.DbNull,
        proposalNote: null,
        proposedAt: null,
        finalEdits: Prisma.DbNull,
        decidedById: null,
        decidedByName: null,
        decidedAt: null,
        decisionNote: null,
      });
      const started = await startProposing(item.submission.id);
      if (!started) throw new CorrectionError("The fix could not be proposed again right now. Try again in a minute.", 409);
      return {};
    }

    case "reopen": {
      if (UNDECIDED.includes(status)) return {};
      const back: ItemStatus = item.route !== "PATCH" ? "OPEN" : asProposal(item.proposal) ? "PROPOSED" : "NEEDS_WRITING";
      await move(item, [status], {
        status: back,
        finalEdits: Prisma.DbNull,
        decidedById: null,
        decidedByName: null,
        decidedAt: null,
        decisionNote: null,
        ...withdraw(item),
      });
      return {};
    }
  }
}

/** "Approve the clear wording fixes": every proposed WORDING fix read with high confidence that the COO need not see first. */
async function approveWording(projectDbId: string, actor: Actor, submissionId: string): Promise<number> {
  const sub = await db.correctionSubmission.findFirst({ where: { id: submissionId, projectId: projectDbId }, select: { id: true } });
  if (!sub) throw new CorrectionError("Not found.", 404);
  const ids = await db.correctionItem.findMany({
    where: { submissionId, status: "PROPOSED", kind: "WORDING", confidence: "high", flagForCoo: false },
    select: { id: true },
    orderBy: { position: "asc" },
  });
  let n = 0;
  for (const { id } of ids) {
    try {
      await approveOne(projectDbId, await loadItem(projectDbId, id), actor);
      n++;
    } catch (e) {
      if (!(e instanceof CorrectionError)) throw e;
    }
  }
  return n;
}

// ─── The client answers a question ───────────────────────────────────────────

export async function answerQuestion(projectDbId: string, itemId: string, answer: string): Promise<void> {
  const item = await db.correctionItem.findFirst({
    where: { id: itemId, status: "ASKED", clientAnswer: null, submission: { projectId: projectDbId } },
    select: { id: true, submission: { select: { project: { select: { projectId: true, worker: { select: { userId: true } } } } } } },
  });
  if (!item) throw new CorrectionError("This question has already been answered or withdrawn.", 409);
  const res = await db.correctionItem.updateMany({ where: { id: itemId, status: "ASKED", clientAnswer: null }, data: { clientAnswer: answer, answeredAt: new Date() } });
  if (res.count !== 1) throw new CorrectionError("This question has already been answered or withdrawn.", 409);
  const { projectId: code, worker } = item.submission.project;
  await Promise.all([
    notifyUsers([worker?.userId], { title: REVIEW_TEXT.answeredTitle, message: REVIEW_TEXT.answered(code), type: "info", link: `/worker/projects/${code}` }),
    notifyRole("COO", { title: REVIEW_TEXT.answeredTitle, message: REVIEW_TEXT.answered(code), type: "info", link: `/admin/projects/${code}` }),
  ]).catch((e) => console.error("[corrections] answer alerts", e));
}
