/**
 * Correction Arm, Phase 3: the proposal step of the reading job (reading.ts runs it under its lease).
 * One step is one chapter: one Claude call over that chapter's open items (the reading's system turn,
 * which holds our version, so the prompt cache is shared), each item's edits checked alone against the
 * chapter in code, one more call for the items whose edits were refused, then each item is PROPOSED
 * (with its proposal) or NEEDS_WRITING (with the reason). The rules and every sentence are in
 * src/lib/corrections/proposals.ts.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { callClaudeForJson } from "@/lib/anthropic";
import {
  MAX_HINT_CHARS,
  MAX_ITEMS_PER_CALL,
  PROPOSAL_TEXT,
  judgeProposals,
  proposable,
  type ItemForProposal,
  type ProposalOutcome,
  type Proposal,
} from "@/lib/corrections/proposals";
import type { ItemKind } from "@/lib/corrections/items";
import { verifiedReferences } from "@/lib/services/upload-fix";
import type { HeldChapter } from "./reading";

const SUBSYSTEM = "corrections";
const CALL_TIMEOUT_MS = 200_000;

const ITEM_SELECT = {
  id: true,
  position: true,
  status: true,
  route: true,
  kind: true,
  chapterNumber: true,
  anchor: true,
  anchorFound: true,
  interpretation: true,
  supervisorSaid: true,
  workerHint: true,
  clientQuestion: true,
  clientAnswer: true,
} satisfies Prisma.CorrectionItemSelect;
type Row = Prisma.CorrectionItemGetPayload<{ select: typeof ITEM_SELECT }>;

/** Moves an item out of OPEN only if nobody else moved it first. */
async function settle(id: string, data: Prisma.CorrectionItemUpdateManyMutationInput): Promise<void> {
  await db.correctionItem.updateMany({ where: { id, status: "OPEN" }, data });
}

const needsWriting = (note: string): Prisma.CorrectionItemUpdateManyMutationInput => ({
  status: "NEEDS_WRITING",
  proposal: Prisma.DbNull,
  proposalNote: note.slice(0, 2000),
  proposedAt: new Date(),
});

const forPrompt = (r: Row): ItemForProposal => ({
  number: r.position + 1,
  kind: r.kind as ItemKind,
  interpretation: r.interpretation,
  supervisorSaid: r.supervisorSaid,
  anchor: r.anchorFound ? r.anchor : null,
  hint: r.workerHint ? r.workerHint.slice(0, MAX_HINT_CHARS) : null,
  question: r.clientQuestion,
  answer: r.clientAnswer,
});

/**
 * Proposes fixes for the next chapter that has open items. Returns false when no item is waiting for
 * a proposal (the job is done). `guard` throws when the slice has lost its lease; it is called before
 * every write.
 */
export async function proposeStep(a: { submissionId: string; projectId: string; system: string; ours: readonly HeldChapter[]; guard: () => Promise<void> }): Promise<boolean> {
  const open = await db.correctionItem.findMany({ where: { submissionId: a.submissionId, status: "OPEN" }, select: ITEM_SELECT, orderBy: { position: "asc" } });

  // An item about the text with no chapter cannot be proposed: the worker places it.
  const unplaced = open.filter((r) => r.route === "PATCH" && r.chapterNumber == null);
  if (unplaced.length) {
    await a.guard();
    for (const r of unplaced) await settle(r.id, needsWriting(PROPOSAL_TEXT.noChapter));
  }

  const waiting = open.filter((r) => proposable(r));
  if (!waiting.length) return false;
  const chapter = Math.min(...waiting.map((r) => r.chapterNumber as number));
  const batch = waiting.filter((r) => r.chapterNumber === chapter).slice(0, MAX_ITEMS_PER_CALL);
  const held = a.ours.find((c) => c.number === chapter);
  if (!held) {
    await a.guard();
    for (const r of batch) await settle(r.id, needsWriting(PROPOSAL_TEXT.noText(chapter)));
    return true;
  }

  const items = batch.map(forPrompt);
  const references = batch.some((r) => r.kind === "REFERENCE") ? await verifiedReferences(a.projectId) : null;
  // What this chapter's other corrections already settle (proposed or decided), so a retry or a later
  // batch agrees with them: EC-00068 (15 Dec 2026) wrote a new framework section on the theory another
  // correction had just replaced.
  const others = await db.correctionItem.findMany({
    where: { submissionId: a.submissionId, chapterNumber: chapter, status: { in: ["PROPOSED", "APPROVED", "EDITED"] }, id: { notIn: batch.map((r) => r.id) } },
    select: { interpretation: true },
    orderBy: { position: "asc" },
  });
  const settledBefore = others.map((o) => o.interpretation);
  const ask = async (list: ItemForProposal[], retry: Map<number, string[]> | null, settled: string[]): Promise<ProposalOutcome[]> => {
    const reply = await callClaudeForJson<unknown>({
      system: a.system,
      cacheSystem: true,
      user: PROPOSAL_TEXT.user({ chapter, items: list, references, retry, settled }),
      toolName: PROPOSAL_TEXT.tool.name,
      toolDescription: PROPOSAL_TEXT.tool.description,
      inputSchema: PROPOSAL_TEXT.tool.schema as unknown as Record<string, unknown>,
      maxTokens: 16_000,
      timeoutMs: CALL_TIMEOUT_MS,
      usage: { projectId: a.projectId, subsystem: SUBSYSTEM, step: retry ? "propose_retry" : "propose", chapterNumber: chapter },
    });
    return judgeProposals(reply, held.text, chapter, list);
  };

  let outcomes = await ask(items, null, settledBefore);
  const refused = outcomes.filter((o): o is Extract<ProposalOutcome, { status: "refused" }> => o.status === "refused");
  if (refused.length) {
    const retry = new Map(refused.map((o) => [o.number, o.reasons]));
    try {
      const okNow = outcomes.filter((o) => o.status === "ok").map((o) => items.find((it) => it.number === o.number)!.interpretation);
      const again = await ask(
        items.filter((it) => retry.has(it.number)),
        retry,
        [...settledBefore, ...okNow],
      );
      outcomes = outcomes.map((o) => again.find((x) => x.number === o.number && x.status !== "cannot") ?? o);
    } catch (e) {
      console.warn("[corrections] the second proposal call failed", a.submissionId, e instanceof Error ? e.message : e);
    }
  }

  await a.guard();
  for (const r of batch) {
    const o = outcomes.find((x) => x.number === r.position + 1);
    if (!o || o.status === "cannot") {
      await settle(r.id, needsWriting(o?.status === "cannot" ? o.reason : PROPOSAL_TEXT.noAnswer));
    } else if (o.status === "refused") {
      await settle(r.id, needsWriting(PROPOSAL_TEXT.refused(o.reasons)));
    } else {
      const proposal: Proposal = { edits: o.ops.edits, sections: o.ops.sections, rationale: o.rationale, baseVersionId: held.versionId };
      await settle(r.id, { status: "PROPOSED", proposal: proposal as unknown as Prisma.InputJsonValue, proposalNote: null, proposedAt: new Date() });
    }
  }
  return true;
}

/** The job stops proposing (cost cap, repeated failures): what has no proposal is left for the worker. */
export async function giveUpProposing(submissionId: string, why: "capped" | "failed", guard: () => Promise<void>): Promise<void> {
  await guard();
  const open = await db.correctionItem.findMany({ where: { submissionId, status: "OPEN" }, select: ITEM_SELECT });
  for (const r of open.filter((x) => proposable(x) || (x.route === "PATCH" && x.chapterNumber == null))) {
    await settle(r.id, needsWriting(why === "capped" ? PROPOSAL_TEXT.capped : PROPOSAL_TEXT.failed));
  }
}
