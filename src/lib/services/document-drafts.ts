import { db } from "@/lib/db";
import { isEditable } from "@/lib/documents/viewer-kinds";
import { editRefusal, isStaleBase, EDIT_TEXT } from "@/lib/documents/edit-rules";
import { checkUploadedFile, type UploadedFileInput } from "@/lib/files/register";
import { deleteStoredFile } from "@/lib/files/storage";
import { WORKER_FILE_WHERE, type DownloadableFile } from "@/lib/services/file-access";
import { canSubmitDeliverable, chapterReviewApplies, DeliverableError, whySubmitClosed } from "@/lib/services/deliverables";
import { CHAPTER_REVIEW_TEXT } from "@/lib/chapter-review";

/**
 * Editing a chapter or document inside HQ (16 Dec 2026, phase 4). A draft is private and costs nothing; saving
 * as a new version goes through the same routes as an upload (submitVersion / adminUploadVersion), with the
 * version editing began from, so a newer version saved meanwhile is never overwritten.
 */

export type EditorSide = { side: "ADMIN"; userId: string } | { side: "WORKER"; userId: string; workerId: string };

export interface EditTarget {
  project: { id: string; code: string; status: string };
  deliverable: { id: string; title: string; kind: "CHAPTER" | "FINAL" | "OTHER"; chapter: number | null };
  file: { id: string; fileName: string };
  /** The newest version now: a save as a new version is checked against it. */
  latest: { id: string; version: number } | null;
  draft: { fileName: string; updatedAt: string; baseVersionId: string; stale: boolean } | null;
  refusal: string | null;
}

const projectMatch = (code: string) => ({ OR: [{ id: code }, { projectId: code }] });

/** What this person may edit for this file, or null when they may not even see it (the page answers 404). */
export async function editTarget(who: EditorSide, code: string, fileId: string): Promise<EditTarget | null> {
  const file = await db.projectFile.findFirst({
    where: {
      id: fileId,
      ...(who.side === "WORKER" ? { ...WORKER_FILE_WHERE, project: { workerId: who.workerId, ...projectMatch(code) } } : { deletedAt: null, project: projectMatch(code) }),
    },
    select: {
      id: true,
      fileName: true,
      project: { select: { id: true, projectId: true, status: true } },
      version: { select: { deliverableId: true } },
      formattedFor: { select: { deliverableId: true } },
    },
  });
  if (!file) return null;
  const deliverableId = file.version?.deliverableId ?? file.formattedFor?.deliverableId ?? null;
  const deliverable = deliverableId
    ? await db.projectDeliverable.findUnique({
        where: { id: deliverableId },
        select: {
          id: true,
          title: true,
          kind: true,
          chapter: true,
          archivedAt: true,
          versions: { orderBy: { version: "desc" }, take: 1, select: { id: true, version: true } },
          drafts: { where: { userId: who.userId }, select: { fileName: true, updatedAt: true, baseVersionId: true } },
        },
      })
    : null;
  const latest = deliverable?.versions[0] ?? null;
  const builtFromChapters = deliverable?.kind === "FINAL" ? await chapterReviewApplies(file.project.id) : false;
  const status = file.project.status;
  const kind = deliverable?.kind ?? "OTHER";
  const refusal = editRefusal({
    side: who.side,
    fileName: file.fileName,
    isVersionFile: Boolean(deliverable),
    deliverableKind: kind,
    archived: Boolean(deliverable?.archivedAt),
    workerMaySubmit: canSubmitDeliverable(kind, status),
    workerClosedReason: kind === "FINAL" && builtFromChapters ? CHAPTER_REVIEW_TEXT.finalByHandRefused : whySubmitClosed(kind, status),
    builtFromChapters,
  });
  const draft = deliverable?.drafts[0] ?? null;
  return {
    project: { id: file.project.id, code: file.project.projectId, status },
    deliverable: deliverable
      ? { id: deliverable.id, title: deliverable.title, kind: deliverable.kind, chapter: deliverable.chapter }
      : { id: "", title: file.fileName, kind: "OTHER", chapter: null },
    file: { id: file.id, fileName: file.fileName },
    latest,
    draft: draft ? { fileName: draft.fileName, updatedAt: draft.updatedAt.toISOString(), baseVersionId: draft.baseVersionId, stale: isStaleBase(draft.baseVersionId, latest?.id ?? null) } : null,
    refusal,
  };
}

async function allowed(who: EditorSide, code: string, fileId: string): Promise<EditTarget> {
  const target = await editTarget(who, code, fileId);
  if (!target) throw new DeliverableError("File not found", 404);
  if (target.refusal) throw new DeliverableError(target.refusal, 409, "EDIT_REFUSED");
  return target;
}

/** Keeps the person's draft: the file they uploaded replaces their previous draft, which is deleted. */
export async function saveDraft(who: EditorSide, code: string, fileId: string, input: { upload: UploadedFileInput; baseVersionId: string }): Promise<{ updatedAt: string }> {
  const target = await allowed(who, code, fileId);
  const checked = await checkUploadedFile(input.upload, { userId: who.userId, projectDbId: target.project.id, purpose: "deliverable", targetId: target.deliverable.id });
  const drop = (path: string) => deleteStoredFile(path).catch((error) => console.warn("[drafts] an old draft file was not deleted", path, error instanceof Error ? error.message : error));
  if (!isEditable(checked.fileName)) {
    await drop(checked.pathname);
    throw new DeliverableError(EDIT_TEXT.notEditable, 400);
  }
  const base = await db.deliverableVersion.findFirst({ where: { id: input.baseVersionId, deliverableId: target.deliverable.id }, select: { id: true } });
  if (!base) {
    await drop(checked.pathname);
    throw new DeliverableError("That version isn't part of this document.", 400);
  }
  const previous = await db.documentDraft.findUnique({ where: { deliverableId_userId: { deliverableId: target.deliverable.id, userId: who.userId } }, select: { blobPathname: true } });
  const row = await db.documentDraft.upsert({
    where: { deliverableId_userId: { deliverableId: target.deliverable.id, userId: who.userId } },
    create: { projectId: target.project.id, deliverableId: target.deliverable.id, userId: who.userId, baseVersionId: base.id, baseFileId: fileId, blobPathname: checked.pathname, fileName: checked.fileName, fileSize: checked.size },
    update: { baseVersionId: base.id, baseFileId: fileId, blobPathname: checked.pathname, fileName: checked.fileName, fileSize: checked.size },
    select: { updatedAt: true },
  });
  if (previous && previous.blobPathname !== checked.pathname) await drop(previous.blobPathname);
  return { updatedAt: row.updatedAt.toISOString() };
}

/** The person's own draft of this document, as a file to open in the editor. */
export async function draftFile(who: EditorSide, code: string, fileId: string): Promise<DownloadableFile | null> {
  const target = await editTarget(who, code, fileId);
  if (!target?.deliverable.id) return null;
  const draft = await db.documentDraft.findUnique({ where: { deliverableId_userId: { deliverableId: target.deliverable.id, userId: who.userId } } });
  if (!draft) return null;
  return { id: draft.id, fileName: draft.fileName, fileUrl: "", fileType: null, fileSize: draft.fileSize, storage: "PRIVATE_BLOB", blobPathname: draft.blobPathname };
}

/** Throws the person's draft of a document away. */
export async function discardDraft(userId: string, deliverableId: string): Promise<void> {
  const draft = await db.documentDraft.findUnique({ where: { deliverableId_userId: { deliverableId, userId } }, select: { id: true, blobPathname: true } });
  if (!draft) return;
  await db.documentDraft.delete({ where: { id: draft.id } });
  await deleteStoredFile(draft.blobPathname).catch((error) => console.warn("[drafts] a discarded draft file was not deleted", error instanceof Error ? error.message : error));
}

/** Refuses a new version that would quietly replace one saved after editing began. */
export async function assertNewestBase(deliverableId: string, basedOnVersionId: string | null | undefined): Promise<void> {
  if (!basedOnVersionId) return;
  const latest = await db.deliverableVersion.findFirst({ where: { deliverableId }, orderBy: { version: "desc" }, select: { id: true, version: true } });
  if (isStaleBase(basedOnVersionId, latest?.id ?? null)) throw new DeliverableError(EDIT_TEXT.newer(latest?.version ?? 0), 409, "NEWER_VERSION", { latestVersion: latest?.version ?? null });
}
