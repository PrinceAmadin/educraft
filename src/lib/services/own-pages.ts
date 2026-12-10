/**
 * The founder's own preliminary and supplementary pages for a report (10 Dec 2026, EC-00010): two upload
 * slots on the Complete project card. Each holds one Word file, kept as a project file
 * (category `own_prelims` / `own_supplementary`); a new upload replaces the old, Remove takes it away.
 *
 * When the preliminary pages are there, HQ writes none of its own (no cover, title page, declaration,
 * abstract… and no Claude call for them) and the uploaded pages open the complete document instead. The
 * supplementary pages close it, after the references. Both go in as they are (own-pages-merge.ts); the
 * quality check scores the chapters as before and does not judge the uploaded pages.
 */

import { db } from "@/lib/db";
import { readFileBytes, deleteStoredFile } from "@/lib/files/storage";
import { checkUploadedFile, type UploadedFileInput } from "@/lib/files/register";
import { isWordFile } from "@/lib/chapter-review";
import { checkOwnPagesFile, mergeOwnPages, OwnPagesError, OWN_PAGES_TEXT } from "@/lib/assembly/own-pages-merge";

export type OwnPagesSlot = "front" | "back";

export const OWN_PAGES_CATEGORY: Record<OwnPagesSlot, string> = { front: "own_prelims", back: "own_supplementary" };

export const OWN_PAGES_LABELS: Record<OwnPagesSlot, { title: string; hint: string }> = {
  front: { title: "Our preliminary pages", hint: "Cover page to table of contents. Used in place of the pages HQ writes." },
  back: { title: "Our supplementary pages", hint: "The appendices. Put after the references." },
};

const MAX_BYTES = 50 * 1024 * 1024;

export interface OwnPagesFile {
  slot: OwnPagesSlot;
  fileId: string;
  fileName: string;
  size: number | null;
  uploadedAt: string;
}

export class OwnPagesServiceError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

function slotOf(category: string): OwnPagesSlot | null {
  return category === OWN_PAGES_CATEGORY.front ? "front" : category === OWN_PAGES_CATEGORY.back ? "back" : null;
}

async function currentRows(projectDbId: string) {
  const rows = await db.projectFile.findMany({
    where: { projectId: projectDbId, deletedAt: null, category: { in: Object.values(OWN_PAGES_CATEGORY) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, category: true, fileName: true, fileSize: true, createdAt: true, blobPathname: true },
  });
  const out: Partial<Record<OwnPagesSlot, (typeof rows)[number]>> = {};
  for (const r of rows) {
    const slot = slotOf(r.category);
    if (slot && !out[slot]) out[slot] = r;
  }
  return out;
}

/** What each slot holds now (the newest upload), for the Complete project card. */
export async function currentOwnPages(projectDbId: string): Promise<Partial<Record<OwnPagesSlot, OwnPagesFile>>> {
  const rows = await currentRows(projectDbId);
  const out: Partial<Record<OwnPagesSlot, OwnPagesFile>> = {};
  for (const slot of ["front", "back"] as const) {
    const r = rows[slot];
    if (r) out[slot] = { slot, fileId: r.id, fileName: r.fileName, size: r.fileSize, uploadedAt: r.createdAt.toISOString() };
  }
  return out;
}

/** Whether HQ's own preliminary pages are replaced (the report is then built without them). */
export async function hasOwnPreliminaryPages(projectDbId: string): Promise<boolean> {
  const n = await db.projectFile.count({ where: { projectId: projectDbId, deletedAt: null, category: OWN_PAGES_CATEGORY.front } });
  return n > 0;
}

async function bytesOf(row: { blobPathname: string | null; fileName: string } | undefined): Promise<Uint8Array | null> {
  if (!row?.blobPathname) return null;
  const bytes = await readFileBytes(row.blobPathname, MAX_BYTES);
  if (!bytes) throw new OwnPagesServiceError(`"${row.fileName}" is missing from the file store. Upload it again.`, 409);
  return bytes;
}

/**
 * The complete document with the uploaded pages in it, and a line for the report's notes. The report
 * itself is returned untouched when neither slot holds a file.
 */
export async function withOwnPages<T extends Buffer | Uint8Array>(projectDbId: string, report: T): Promise<{ buffer: T | Buffer; note: string | null }> {
  const rows = await currentRows(projectDbId);
  if (!rows.front && !rows.back) return { buffer: report, note: null };
  const [front, back] = await Promise.all([bytesOf(rows.front), bytesOf(rows.back)]);
  try {
    const { buffer, notes } = await mergeOwnPages(report, { front, back });
    const which = [rows.front ? `preliminary pages ("${rows.front.fileName}")` : null, rows.back ? `supplementary pages ("${rows.back.fileName}")` : null].filter(Boolean).join(" and ");
    return { buffer, note: [`Your own ${which} were put in as uploaded; the quality check does not judge them.`, ...notes].join(" ") };
  } catch (error) {
    if (error instanceof OwnPagesError) throw new OwnPagesServiceError(`Your own pages could not be put into the report: ${error.message}`, 422);
    throw error;
  }
}

/**
 * Keep an uploaded Word file in a slot. It is opened and tried against an empty report first, so a file
 * that cannot go into a report is refused now, not at the next rebuild. The previous file of the slot is
 * marked removed (kept for the record).
 */
export async function saveOwnPages(input: { projectDbId: string; finalDeliverableId: string; slot: OwnPagesSlot; upload: UploadedFileInput; userId: string }): Promise<OwnPagesFile> {
  const checked = await checkUploadedFile(input.upload, { userId: input.userId, projectDbId: input.projectDbId, purpose: "deliverable", targetId: input.finalDeliverableId });
  const refuse = async (message: string): Promise<never> => {
    await deleteStoredFile(checked.pathname).catch(() => undefined);
    throw new OwnPagesServiceError(message);
  };
  if (!isWordFile(checked.fileName)) return refuse(OWN_PAGES_TEXT.notWord);
  const bytes = await readFileBytes(checked.pathname, MAX_BYTES);
  if (!bytes) return refuse("The upload didn't finish. Upload the file again.");
  try {
    await checkOwnPagesFile(bytes);
  } catch (error) {
    return refuse(error instanceof OwnPagesError ? error.message : OWN_PAGES_TEXT.unreadable);
  }
  const category = OWN_PAGES_CATEGORY[input.slot];
  const row = await db.$transaction(async (tx) => {
    await tx.projectFile.updateMany({ where: { projectId: input.projectDbId, category, deletedAt: null }, data: { deletedAt: new Date() } });
    return tx.projectFile.create({
      data: {
        projectId: input.projectDbId,
        fileName: checked.fileName,
        fileUrl: checked.url,
        fileSize: checked.size,
        fileType: checked.contentType,
        category,
        uploadedBy: input.userId,
        uploaderRole: "ADMIN",
        storage: "PRIVATE_BLOB",
        blobPathname: checked.pathname,
      },
      select: { id: true, fileName: true, fileSize: true, createdAt: true },
    });
  });
  return { slot: input.slot, fileId: row.id, fileName: row.fileName, size: row.fileSize, uploadedAt: row.createdAt.toISOString() };
}

/** Empty a slot: HQ writes its own preliminary pages again / the report ends at the references. */
export async function removeOwnPages(projectDbId: string, slot: OwnPagesSlot): Promise<void> {
  await db.projectFile.updateMany({ where: { projectId: projectDbId, category: OWN_PAGES_CATEGORY[slot], deletedAt: null }, data: { deletedAt: new Date() } });
}
