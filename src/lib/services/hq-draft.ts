/**
 * Sending HQ's own draft on as it is (founder, 15 Dec 2026). When every check passed and the person
 * who read it against the client's material has nothing to change, they press one button instead of
 * downloading the file and uploading it back. The draft is built again here, its checks are run again,
 * and it is refused if any of them fails, whatever the screen showed. No Claude call, no cost.
 *
 * Formatting orders have their own version of this (submitFormattedCopy in lib/formatting/run.ts).
 */

import { db } from "@/lib/db";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { AssemblyError } from "@/lib/assembly/errors";
import { HAND_IN_TEXT, stopsSending } from "@/lib/operations/hand-in";
import { PaperRunError, buildPaperDocx, paperFileName, paperRunFor, refreshPaperChecks } from "@/lib/publication/paper-run";
import type { PaperPlan } from "@/lib/publication/paper-rules";
import { EntRunError, buildEntDocx, entBriefOf, entFileName, entRunFor, refreshEntChecks } from "@/lib/ent/ent-run";
import { DeckRunError, buildDeck, deckFileName, deckRunFor, refreshDeckChecks } from "@/lib/presentation/deck-run";
import { PPTX_TYPE } from "@/lib/presentation/deck-respond";
import { DeckSourceError } from "@/lib/presentation/deck-source";
import { subOrderDeliverableKey } from "@/lib/presentation/sub-order";
import { DeliverableError, submitHqCopy } from "@/lib/services/deliverables";

export type HqDraft = { kind: "paper"; number: number } | { kind: "ent" } | { kind: "deck"; number: number };

interface Built {
  deliverableKey: string;
  name: string;
  failed: string[];
  buffer: Uint8Array;
  fileName: string;
  contentType: string;
  ext: "docx" | "pptx";
}

const failedOf = (checks: { items: { id: string; status: string; title: string }[] } | null): string[] | null => (checks ? checks.items.filter(stopsSending).map((c) => c.title) : null);

async function build(projectDbId: string, projectCode: string, draft: HqDraft): Promise<Built> {
  if (draft.kind === "paper") {
    const found = await paperRunFor(projectDbId, draft.number);
    const failed = failedOf(await refreshPaperChecks(found.id));
    if (!failed) throw new DeliverableError(HAND_IN_TEXT.notWritten, 409);
    // Read again: the checks may have added a cited work to the reference list.
    const run = await paperRunFor(projectDbId, draft.number);
    const { buffer } = await buildPaperDocx(run);
    return { deliverableKey: `paper${draft.number}`, name: `Paper ${draft.number}`, failed, buffer, fileName: paperFileName(projectCode, draft.number, (run.plan as Partial<PaperPlan> | null)?.title ?? null), contentType: DOCX_TYPE, ext: "docx" };
  }
  if (draft.kind === "ent") {
    const run = await entRunFor(projectDbId);
    const failed = failedOf(await refreshEntChecks(run.id));
    if (!failed) throw new DeliverableError(HAND_IN_TEXT.notWritten, 409);
    const { buffer } = await buildEntDocx(run);
    return { deliverableKey: "final", name: "The report", failed, buffer, fileName: entFileName(projectCode, entBriefOf(run)), contentType: DOCX_TYPE, ext: "docx" };
  }
  const run = await deckRunFor(projectDbId, draft.number);
  const failed = failedOf(await refreshDeckChecks(run.id));
  if (!failed) throw new DeliverableError(HAND_IN_TEXT.notWritten, 409);
  const { buffer } = await buildDeck(run);
  // Paid for by its own order, included in a combo, or the whole of a standalone slides order.
  const slides = run.orderProjectId ? null : await db.projectDeliverable.findUnique({ where: { projectId_key: { projectId: projectDbId, key: "slides" } }, select: { id: true } });
  return { deliverableKey: run.orderProjectId ? subOrderDeliverableKey(run.orderProjectId) : slides ? "slides" : "final", name: `Deck ${draft.number}`, failed, buffer, fileName: deckFileName(projectCode, run), contentType: PPTX_TYPE, ext: "pptx" };
}

/** The document HQ's draft is filed under, by key: what Edit saves to (founder, 18 Dec 2026). */
export async function hqDraftDeliverableKey(projectDbId: string, draft: HqDraft): Promise<{ key: string; ext: "docx" | "pptx" }> {
  if (draft.kind === "paper") return { key: `paper${draft.number}`, ext: "docx" };
  if (draft.kind === "ent") return { key: "final", ext: "docx" };
  const run = await deckRunFor(projectDbId, draft.number);
  if (run.orderProjectId) return { key: subOrderDeliverableKey(run.orderProjectId), ext: "pptx" };
  const slides = await db.projectDeliverable.findUnique({ where: { projectId_key: { projectId: projectDbId, key: "slides" } }, select: { id: true } });
  return { key: slides ? "slides" : "final", ext: "pptx" };
}

/** "paper-2" / "ent" / "deck-1", as the editor's address carries it. */
export function parseHqDraft(value: string): HqDraft | null {
  if (value === "ent") return { kind: "ent" };
  const m = /^(paper|deck)-(\d{1,2})$/.exec(value);
  if (!m) return null;
  const number = Number(m[2]);
  if (number < 1) return null;
  return m[1] === "paper" ? { kind: "paper", number } : { kind: "deck", number };
}

/** Where the draft's file is built, under the caller's project API. */
export function hqDraftHref(api: string, draft: HqDraft): string {
  if (draft.kind === "paper") return `${api}/papers/${draft.number}/docx`;
  if (draft.kind === "ent") return `${api}/ent/docx`;
  return `${api}/presentation/${draft.number}/pptx`;
}

/** `projectDbId` is the project that holds the draft: for slides added to a report, the report. */
export async function submitHqDraft(input: {
  projectDbId: string;
  draft: HqDraft;
  /** The person ticked that they read it against the client's material. */
  read: boolean;
  actor: { userId: string; side: "WORKER" | "ADMIN" };
}): Promise<{ versionId: string; movedToQa: boolean; missing: string[] }> {
  if (!input.read) throw new DeliverableError(HAND_IN_TEXT.notRead, 400, "NOT_READ");
  const project = await db.project.findUnique({ where: { id: input.projectDbId }, select: { projectId: true } });
  if (!project) throw new DeliverableError("Project not found", 404);
  try {
    const built = await build(input.projectDbId, project.projectId, input.draft);
    if (built.failed.length) throw new DeliverableError(HAND_IN_TEXT.checksFailed(built.name, built.failed), 409, "CHECKS_FAILED");
    return await submitHqCopy({
      projectDbId: input.projectDbId,
      deliverableKey: built.deliverableKey,
      buffer: built.buffer,
      fileName: built.fileName,
      contentType: built.contentType,
      ext: built.ext,
      note: HAND_IN_TEXT.hqNote,
      actor: input.actor,
    });
  } catch (error) {
    if (error instanceof PaperRunError || error instanceof EntRunError || error instanceof DeckRunError || error instanceof DeckSourceError || error instanceof AssemblyError) throw new DeliverableError(error.message, error.status);
    throw error;
  }
}
