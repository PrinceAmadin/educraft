/**
 * Chapter review: which text each chapter of a report is built from.
 *
 *   approved   only COO-approved uploads (read back into chapter text), with their
 *              pictures. The complete report QA, the specialist and the client get.
 *              409 CHAPTERS_NOT_APPROVED while any chapter is not approved.
 *   canonical  the approved upload where there is one, the AI text where not
 *              (the founder's and the COO's working copy; what the quality gate scores).
 *   latest     each chapter's newest file, approved or not: the specialist's upload, else the
 *              AI draft (the merged download for staff and the specialist, 12 Dec 2026).
 *   ai         the AI text only.
 *
 * The approved version of a chapter is its latest release by a person
 * (chapter-review.ts approvedVersion); its read-back is on the version.
 */

import { applyReportFixes, readReportFixes } from "@/lib/repair/report-fixes";
import { db } from "@/lib/db";
import { AssemblyError } from "@/lib/assembly/errors";
import { extractMedia, type ImageType } from "@/lib/assembly/read-chapter-docx";
import { MERGE_TEXT } from "@/lib/chapter-merge";
import { approvedVersion, CHAPTER_REVIEW_TEXT, chapterItems, currentVersion, isAiDraft, isWordFile, type ReviewDeliverable } from "@/lib/chapter-review";
import { maxBytesFor } from "@/lib/files/policy";
import { readFileBytes } from "@/lib/files/storage";
import { draftSourceHash } from "@/lib/quality/chapter-hash";
import { ensureReadback } from "@/lib/services/chapter-readback";
import { chapterTextHash } from "@/lib/quality/chapter-hash";

export type ChapterTextSource = "ai" | "canonical" | "approved" | "latest";

export interface LoadedChapter {
  number: number;
  text: string;
  /** "upload": a newer file than the approved one, or one not approved yet (source "latest"). */
  origin: "approved" | "ai" | "upload";
  /** The version the text was read from. */
  versionId: string | null;
}

export interface LoadedChapterTexts {
  chapters: LoadedChapter[];
  media: Map<string, { data: Uint8Array; type: ImageType }>;
  /** Every chapter approved: the version each came from (recorded on a complete document). */
  builtFrom: Record<string, string> | null;
  source: "approved" | "working-copy" | "ai";
}

/** The chapter items of a project with every released version (enough to find each chapter's approved one). */
export async function chapterReviewItems(projectDbId: string) {
  const rows = await db.projectDeliverable.findMany({
    where: { projectId: projectDbId, kind: "CHAPTER" },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      kind: true,
      chapter: true,
      archivedAt: true,
      changeNote: true,
      changeNoteAt: true,
      versions: {
        where: { file: { deletedAt: null } },
        orderBy: { version: "desc" },
        select: {
          id: true,
          version: true,
          status: true,
          submittedByRole: true,
          releaseNo: true,
          releasedAt: true,
          reviewedAt: true,
          createdAt: true,
          sourceHash: true,
          file: { select: { id: true, fileName: true, blobPathname: true } },
        },
      },
    },
  });
  return rows.map((d) => ({
    id: d.id,
    kind: d.kind,
    chapter: d.chapter,
    archived: d.archivedAt != null,
    changeNote: d.changeNote,
    changeNoteAt: d.changeNoteAt,
    versions: d.versions.map((v) => ({ ...v, fileName: v.file.fileName })),
  })) satisfies ReviewDeliverable[];
}

/** Key a picture by the version it came from, so two chapters' "word/media/image1.png" never meet. */
const scopedKey = (versionId: string, key: string) => `${versionId}/${key}`;

/**
 * A read-back's [IMAGE: key | …] lines with each key scoped to its version. The
 * chapter gate and the report gate hash this same text, so a chapter checked on
 * its own costs the report gate nothing.
 */
export function scopeImageKeys(text: string, versionId: string, keys: readonly string[]): string {
  return text.replace(/^\[IMAGE:\s*([^|\]]+?)\s*\|/gm, (line, key: string) => (keys.includes(key.trim()) ? line.replace(key, scopedKey(versionId, key.trim())) : line));
}

/**
 * What an upload's chapter check is keyed by: the hash of its read-back text, pictures scoped to the
 * version (null = a file that cannot be carried, or not read yet). A check belongs to the TEXT, not the
 * upload: the same text uploaded again is the same check (ChapterCheck is unique per text), so every
 * reader of an upload's check finds it by this hash, never by the version that happened to run it.
 */
export function uploadCheckHash(versionId: string, readback: { blocking: readonly string[]; assets: readonly { key: string }[] } | null, text: string | null): string | null {
  if (!readback || !text || readback.blocking.length) return null;
  return chapterTextHash(scopeImageKeys(text, versionId, readback.assets.map((a) => a.key)));
}

/** The pictures of one uploaded version, keyed as scopeImageKeys writes them. */
export async function loadVersionMedia(versionId: string, pathname: string, keys: readonly string[]): Promise<Map<string, { data: Uint8Array; type: ImageType }>> {
  const media = new Map<string, { data: Uint8Array; type: ImageType }>();
  const bytes = await readFileBytes(pathname, maxBytesFor("deliverable")).catch(() => null);
  if (!bytes) return media;
  const found = await extractMedia(bytes, [...keys]);
  for (const [key, data] of found) {
    const ext = (/\.([a-z0-9]+)$/i.exec(key)?.[1] ?? "").toLowerCase();
    const type: ImageType | null = ext === "png" ? "png" : ext === "jpg" || ext === "jpeg" ? "jpg" : ext === "gif" ? "gif" : ext === "bmp" ? "bmp" : null;
    if (type) media.set(scopedKey(versionId, key), { data, type });
  }
  return media;
}

/**
 * One uploaded chapter version as chapter text (read back, picture keys scoped) with its
 * pictures, or null when it is not a Word file or reads as nothing. `blocking` lists what
 * the reader could not carry (such a version is never approved).
 */
export async function versionChapterText(version: { id: string; fileName: string; blobPathname: string | null }): Promise<{ text: string; media: Map<string, { data: Uint8Array; type: ImageType }>; blocking: string[] } | null> {
  if (!isWordFile(version.fileName)) return null;
  const { readback, text } = await ensureReadback(version.id);
  if (!text) return null;
  const keys = readback.assets.map((a) => a.key);
  const media = keys.length && version.blobPathname ? await loadVersionMedia(version.id, version.blobPathname, keys) : new Map<string, { data: Uint8Array; type: ImageType }>();
  return { text: scopeImageKeys(text, version.id, keys), media, blocking: readback.blocking };
}

export async function loadChapterTexts(projectDbId: string, expected: readonly number[], source: ChapterTextSource, opts: { raw?: boolean } = {}): Promise<LoadedChapterTexts> {
  const [runs, items] = await Promise.all([
    db.generationCheckpoint.findMany({
      where: { projectId: projectDbId, chapterNumber: { in: [...expected] }, status: "COMPLETED" },
      select: { chapterNumber: true, fullOutput: true },
    }),
    source === "ai" ? Promise.resolve([]) : chapterReviewItems(projectDbId),
  ]);
  const aiText = new Map(runs.filter((r) => r.fullOutput).map((r) => [r.chapterNumber, r.fullOutput as string]));
  const byChapter = chapterItems(items, expected);

  const chapters: LoadedChapter[] = [];
  const pending: number[] = [];
  const missing: number[] = [];
  const unreadable: number[] = [];
  const withPictures: { versionId: string; pathname: string; keys: string[] }[] = [];

  for (const n of expected) {
    const item = byChapter.get(n);
    const approved = item ? approvedVersion(item.versions) : null;
    const pick = source === "latest" ? (item ? currentVersion(item.versions) : null) : approved;
    if (source === "latest") {
      if (!pick) {
        missing.push(n);
        continue;
      }
      // An AI draft still holding the chapter's current text: that text, with its drawn figures, needs no reading back.
      const ai = aiText.get(n);
      if (pick.id !== approved?.id && isAiDraft(pick) && ai && draftSourceHash(ai) === pick.sourceHash) {
        chapters.push({ number: n, text: ai, origin: "ai", versionId: null });
        continue;
      }
    }
    let used = false;
    if (pick && source !== "ai" && isWordFile(pick.fileName)) {
      const { readback, text } = await ensureReadback(pick.id);
      if (text && readback.blocking.length === 0) {
        const keys = readback.assets.map((a) => a.key);
        const scoped = scopeImageKeys(text, pick.id, keys);
        chapters.push({ number: n, text: scoped, origin: pick.id === approved?.id ? "approved" : "upload", versionId: pick.id });
        if (keys.length && pick.file.blobPathname) withPictures.push({ versionId: pick.id, pathname: pick.file.blobPathname, keys });
        used = true;
      }
    }
    if (used) continue;
    if (source === "latest") {
      unreadable.push(n);
      continue;
    }
    if (source === "approved") {
      pending.push(n);
      continue;
    }
    const ai = aiText.get(n);
    if (ai) chapters.push({ number: n, text: ai, origin: "ai", versionId: null });
    else missing.push(n);
  }

  if (source === "approved" && pending.length) {
    throw new AssemblyError(CHAPTER_REVIEW_TEXT.notAllApproved(pending), 409, "CHAPTERS_NOT_APPROVED", { pending });
  }
  if (source === "latest" && missing.length) throw new AssemblyError(MERGE_TEXT.refusal.notWritten(missing), 409, "CHAPTERS_NOT_READY", { missing });
  if (unreadable.length) throw new AssemblyError(MERGE_TEXT.refusal.notReady(unreadable), 409, "NOT_READY", { chapters: unreadable });
  if (missing.length) {
    throw new AssemblyError(`The report can be assembled once every chapter is written. Still to come: Chapter ${missing.join(", ")}.`, 409, "CHAPTERS_NOT_READY", { missing });
  }

  const media = new Map<string, { data: Uint8Array; type: ImageType }>();
  for (const w of withPictures) for (const [key, value] of await loadVersionMedia(w.versionId, w.pathname, w.keys)) media.set(key, value);

  const allApproved = chapters.length > 0 && chapters.every((c) => c.origin === "approved");
  // The complete report's in-place fixes (repair engine), while each chapter's text is the one they were made from.
  const fixed = source === "latest" || opts.raw ? chapters : applyReportFixes(chapters, await readReportFixes(projectDbId)).chapters;
  return {
    chapters: fixed,
    media,
    builtFrom: allApproved ? Object.fromEntries(chapters.map((c) => [String(c.number), c.versionId as string])) : null,
    source: source === "ai" ? "ai" : allApproved ? "approved" : "working-copy",
  };
}
