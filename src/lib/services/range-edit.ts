import crypto from "node:crypto";
import { db } from "@/lib/db";
import { assembleChapterRange, chapterFileName } from "@/lib/assembly/assemble";
import { AssemblyError } from "@/lib/assembly/errors";
import { readChapterDocx } from "@/lib/assembly/read-chapter-docx";
import { DOCX_TYPE } from "@/lib/assembly/respond";
import { MIN_MERGE } from "@/lib/chapter-merge";
import {
  changedChapters,
  checkChapters,
  hasDocumentEndnotes,
  RANGE_EDIT_TEXT,
  RangeEditError,
  splitRange,
  staleChapters,
} from "@/lib/documents/range-edit";
import { buildPrivatePath } from "@/lib/files/paths";
import { checkUploadedFile, type UploadedFileInput } from "@/lib/files/register";
import { deleteStoredFile, putPrivateFile, readFileBytes } from "@/lib/files/storage";
import { issueTicket } from "@/lib/files/ticket";
import { adminUploadVersion, canSubmitDeliverable, DeliverableError, submitVersion, whySubmitClosed } from "@/lib/services/deliverables";
import type { EditorSide } from "@/lib/services/document-drafts";

/**
 * Editing a range of chapters as one Word file (founder, 18 Dec 2026). The range opens as the working copy
 * (each chapter's newest file) and is saved back chapter by chapter: the file is cut into its chapters
 * (lib/documents/range-edit.ts), each is read as any upload is read, and only the chapters whose text
 * changed become new versions, through the same calls an upload makes (adminUploadVersion / submitVersion),
 * so the read-back, the chapter gate and approval treat them exactly like an upload. Nothing is saved if
 * any changed chapter has a newer version than the one editing began from.
 */

export interface RangeChapter {
  number: number;
  deliverableId: string;
  title: string;
  /** The newest version when the range opened: the save is checked against it. */
  latestVersionId: string | null;
}

export interface RangeTarget {
  project: { id: string; code: string; status: string };
  from: number;
  to: number;
  chapters: RangeChapter[];
  refusal: string | null;
}

const projectMatch = (code: string) => ({ OR: [{ id: code }, { projectId: code }] });
const MAX_RANGE_BYTES = 50 * 1024 * 1024;

/** What this person may edit in this range, or null when they can't see the project (404). */
export async function rangeEditTarget(who: EditorSide, code: string, from: number, to: number): Promise<RangeTarget | null> {
  const project = await db.project.findFirst({
    where: { ...projectMatch(code), ...(who.side === "WORKER" ? { workerId: who.workerId } : {}) },
    select: { id: true, projectId: true, status: true },
  });
  if (!project) return null;
  const rows = await db.projectDeliverable.findMany({
    where: { projectId: project.id, kind: "CHAPTER", archivedAt: null, chapter: { gte: from, lte: to } },
    orderBy: { chapter: "asc" },
    select: { id: true, title: true, chapter: true, versions: { orderBy: { version: "desc" }, take: 1, select: { id: true } } },
  });
  const chapters: RangeChapter[] = rows.map((r) => ({ number: r.chapter as number, deliverableId: r.id, title: r.title, latestVersionId: r.versions[0]?.id ?? null }));
  let refusal: string | null = null;
  const missing: number[] = [];
  for (let n = from; n <= to; n++) if (!chapters.some((c) => c.number === n)) missing.push(n);
  if (!Number.isInteger(from) || !Number.isInteger(to) || to - from + 1 < MIN_MERGE) refusal = RANGE_EDIT_TEXT.tooFew;
  else if (missing.length) refusal = RANGE_EDIT_TEXT.notInProject(missing);
  else if (who.side === "WORKER" && !canSubmitDeliverable("CHAPTER", project.status as never)) refusal = whySubmitClosed("CHAPTER", project.status as never) || RANGE_EDIT_TEXT.workerClosed;
  return { project: { id: project.id, code: project.projectId, status: project.status }, from, to, chapters, refusal };
}

/** The range as the editor opens it: the working copy. Refused for a report whose notes are one list. */
export async function rangeForEditing(projectDbId: string, from: number, to: number): Promise<{ buffer: Buffer; fileName: string }> {
  const built = await assembleChapterRange(projectDbId, { from, to, source: "latest" });
  const split = await splitRange(new Uint8Array(built.buffer));
  if (hasDocumentEndnotes(split.layout)) throw new RangeEditError(RANGE_EDIT_TEXT.endnotes, 409, "DOCUMENT_ENDNOTES");
  return { buffer: built.buffer, fileName: built.fileName };
}

async function chapterHashes(files: Map<number, Uint8Array>, code: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (const [n, bytes] of files) out.set(n, (await readChapterDocx(bytes, { chapter: n, projectCode: code })).hash);
  return out;
}

export async function saveChapterRange(
  who: EditorSide,
  code: string,
  input: { from: number; to: number; upload: UploadedFileInput; bases: Record<string, string | null>; note?: string | null },
): Promise<{ changed: number[]; unchanged: number[]; message: string }> {
  const target = await rangeEditTarget(who, code, input.from, input.to);
  if (!target) throw new DeliverableError("Project not found", 404);
  if (target.refusal) throw new DeliverableError(target.refusal, 409, "EDIT_REFUSED");
  const first = target.chapters[0];
  const checked = await checkUploadedFile(input.upload, { userId: who.userId, projectDbId: target.project.id, purpose: "deliverable", targetId: first.deliverableId });
  try {
    const bytes = await readFileBytes(checked.pathname, MAX_RANGE_BYTES);
    if (!bytes) throw new DeliverableError("The edited file could not be opened. Save again.", 502);
    const edited = await splitRange(bytes);
    if (hasDocumentEndnotes(edited.layout)) throw new DeliverableError(RANGE_EDIT_TEXT.endnotes, 409, "DOCUMENT_ENDNOTES");
    const shape = checkChapters([...edited.layout.slices.map((s) => s.chapter)], input.from, input.to);
    if (shape) throw new DeliverableError(shape, 400, "RANGE_SHAPE");

    // What the range said when it was opened, built again from the same newest files.
    const original = await splitRange(new Uint8Array((await assembleChapterRange(target.project.id, { from: input.from, to: input.to, source: "latest" })).buffer));
    const [before, after] = await Promise.all([chapterHashes(original.files, target.project.code), chapterHashes(edited.files, target.project.code)]);
    const { changed, unchanged } = changedChapters(before, after);
    if (!changed.length) return { changed, unchanged, message: RANGE_EDIT_TEXT.nothingChanged };

    // All or nothing: a chapter saved by someone else meanwhile stops the whole save.
    const bases = new Map<number, string | null>(Object.entries(input.bases).map(([k, v]) => [Number(k), v || null]));
    const latest = new Map(target.chapters.map((c) => [c.number, c.latestVersionId]));
    const stale = staleChapters(bases, latest, changed);
    if (stale.length) throw new DeliverableError(RANGE_EDIT_TEXT.newer(stale), 409, "NEWER_VERSION", { chapters: stale });

    const note = input.note?.trim() || `Edited in HQ with Chapters ${input.from} to ${input.to}`;
    for (const n of changed) {
      const chapter = target.chapters.find((c) => c.number === n) as RangeChapter;
      const file = edited.files.get(n) as Uint8Array;
      const pathname = buildPrivatePath({ projectDbId: target.project.id, purpose: "deliverable", targetId: chapter.deliverableId, random: crypto.randomBytes(12).toString("hex"), ext: "docx" });
      await putPrivateFile(pathname, file, DOCX_TYPE);
      const upload = { pathname, ticket: issueTicket(pathname, who.userId), fileName: chapterFileName(null, target.project.code, n) };
      const basedOnVersionId = chapter.latestVersionId ?? undefined;
      if (who.side === "ADMIN") {
        await adminUploadVersion({ projectIdOrCode: target.project.id, deliverableId: chapter.deliverableId, upload, note, release: false, adminUserId: who.userId, basedOnVersionId });
      } else {
        await submitVersion({ workerId: who.workerId, userId: who.userId, projectIdOrCode: target.project.id, deliverableId: chapter.deliverableId, upload, note, basedOnVersionId });
      }
    }
    return { changed, unchanged, message: RANGE_EDIT_TEXT.saved(changed, unchanged) };
  } catch (error) {
    if (error instanceof RangeEditError) throw new DeliverableError(error.message, error.status, error.code);
    if (error instanceof AssemblyError) throw new DeliverableError(error.message, error.status, error.code ?? null);
    throw error;
  } finally {
    // The whole range was only needed to cut it up; each chapter is stored on its own.
    await deleteStoredFile(checked.pathname).catch(() => undefined);
  }
}
