import { db } from "@/lib/db";
import { editRefusal } from "@/lib/documents/edit-rules";
import { chapterReviewApplies, canSubmitDeliverable, ensureDeliverables, whySubmitClosed } from "@/lib/services/deliverables";
import { hqDraftDeliverableKey, parseHqDraft, type HqDraft } from "@/lib/services/hq-draft";
import type { EditorSide } from "@/lib/services/document-drafts";

/**
 * Editing HQ's own draft (a paper, the ENT report, a slide deck) before it is handed in (founder, 18 Dec
 * 2026). The draft is built on demand, so it has no file of its own: the editor opens the built file and
 * saving files it as the next version of its document through the normal upload routes, the same as
 * "hand in with my changes". There is no server draft for it; the editor keeps a copy on the device.
 */
export interface HqEditTarget {
  project: { id: string; code: string };
  draft: HqDraft;
  deliverable: { id: string; title: string };
  latest: { id: string; version: number } | null;
  fileName: string;
  refusal: string | null;
}

const projectMatch = (code: string) => ({ OR: [{ id: code }, { projectId: code }] });

export function hqDraftName(draft: HqDraft): string {
  return draft.kind === "paper" ? `Paper ${draft.number}` : draft.kind === "ent" ? "Business report" : `Deck ${draft.number}`;
}

export async function hqEditTarget(who: EditorSide, code: string, draftParam: string): Promise<HqEditTarget | null> {
  const draft = parseHqDraft(draftParam);
  if (!draft) return null;
  const project = await db.project.findFirst({
    where: { ...projectMatch(code), ...(who.side === "WORKER" ? { workerId: who.workerId } : {}) },
    select: { id: true, projectId: true, status: true },
  });
  if (!project) return null;
  await ensureDeliverables(project.id);
  const { key, ext } = await hqDraftDeliverableKey(project.id, draft).catch(() => ({ key: "", ext: "docx" as const }));
  if (!key) return null;
  const deliverable = await db.projectDeliverable.findUnique({
    where: { projectId_key: { projectId: project.id, key } },
    select: { id: true, title: true, kind: true, archivedAt: true, versions: { orderBy: { version: "desc" }, take: 1, select: { id: true, version: true } } },
  });
  if (!deliverable) return null;
  const fileName = `${project.projectId} ${hqDraftName(draft)}.${ext}`;
  const builtFromChapters = deliverable.kind === "FINAL" ? await chapterReviewApplies(project.id) : false;
  const refusal = editRefusal({
    side: who.side,
    fileName,
    isVersionFile: true,
    deliverableKind: deliverable.kind,
    archived: Boolean(deliverable.archivedAt),
    workerMaySubmit: canSubmitDeliverable(deliverable.kind, project.status),
    workerClosedReason: whySubmitClosed(deliverable.kind, project.status),
    // A deck or paper is never built from chapters; only a chapter-built complete report is.
    builtFromChapters: draft.kind === "ent" && builtFromChapters,
  });
  return {
    project: { id: project.id, code: project.projectId },
    draft,
    deliverable: { id: deliverable.id, title: deliverable.title },
    latest: deliverable.versions[0] ?? null,
    fileName,
    refusal,
  };
}
