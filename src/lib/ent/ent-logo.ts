/**
 * The school logo for an ENT report's cover, in this order:
 *   1. a logo the founder or COO uploaded on the ENT tab for this order (ProjectFile, category
 *      "school_logo", in the private store; never sent to Claude, never shown to the client);
 *   2. the school's built-in logo (public/school-logos, matched by the university's name);
 *   3. none: the cover is the lines alone, as before.
 */

import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { buildPrivatePath } from "@/lib/files/paths";
import { deleteStoredFile, putPrivateFile } from "@/lib/files/storage";
import { schoolLogoFor } from "@/lib/presentation/school-logos";
import { siteUrl } from "@/lib/site-url";
import { FILE_SELECT, bytesOf } from "@/lib/publication/paper-source";
import { ENT_LOGO_MAX_BYTES, imageInfo, type EntLogo } from "./ent-logo-image";

export const ENT_LOGO_CATEGORY = "school_logo";

export const ENT_LOGO_TEXT = {
  notImage: "Upload the logo as a PNG or JPEG picture.",
  tooLarge: "The logo is larger than 3 MB: save a smaller copy and upload that.",
  builtIn: (file: string) => `The school's own logo (${file})`,
} as const;

export class EntLogoError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** The uploaded logo's row, newest first; null when none. */
async function uploadedLogoRow(projectDbId: string) {
  return db.projectFile.findFirst({ where: { projectId: projectDbId, category: ENT_LOGO_CATEGORY, deletedAt: null }, select: FILE_SELECT, orderBy: { createdAt: "desc" } });
}

/** A built-in logo's bytes: from this server's own public folder, else from the live site. */
async function builtInBytes(file: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await fs.readFile(path.join(process.cwd(), "public", file)));
  } catch {
    try {
      const res = await fetch(`${siteUrl()}${file}`, { signal: AbortSignal.timeout(8000) });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    } catch {
      return null;
    }
  }
}

export async function entLogoFor(projectDbId: string, university: string | null): Promise<EntLogo | null> {
  const row = await uploadedLogoRow(projectDbId);
  if (row) {
    const bytes = await bytesOf(row).catch(() => null);
    const info = bytes ? imageInfo(bytes) : null;
    if (bytes && info) return { data: bytes, ...info, source: "upload", label: row.fileName };
  }
  const builtIn = schoolLogoFor(university);
  if (builtIn) {
    const bytes = await builtInBytes(builtIn.file);
    const info = bytes ? imageInfo(bytes) : null;
    if (bytes && info) return { data: bytes, ...info, source: "built-in", label: ENT_LOGO_TEXT.builtIn(builtIn.file.split("/").pop() ?? builtIn.file) };
  }
  return null;
}

/** What the tab shows about the logo, without reading the picture. */
export async function entLogoView(projectDbId: string, university: string | null): Promise<{ source: "upload" | "built-in" | null; label: string | null }> {
  const row = await uploadedLogoRow(projectDbId);
  if (row) return { source: "upload", label: row.fileName };
  const builtIn = schoolLogoFor(university);
  return builtIn ? { source: "built-in", label: ENT_LOGO_TEXT.builtIn(builtIn.file.split("/").pop() ?? builtIn.file) } : { source: null, label: null };
}

/** Stores an uploaded logo for the order; an earlier upload is removed. */
export async function saveEntLogo(input: { projectDbId: string; fileName: string; bytes: Uint8Array; actorId: string }): Promise<void> {
  if (input.bytes.byteLength > ENT_LOGO_MAX_BYTES) throw new EntLogoError(ENT_LOGO_TEXT.tooLarge, 413);
  const info = imageInfo(input.bytes);
  if (!info) throw new EntLogoError(ENT_LOGO_TEXT.notImage);
  const pathname = buildPrivatePath({ projectDbId: input.projectDbId, purpose: "source", targetId: "ent-logo", random: crypto.randomBytes(12).toString("hex"), ext: info.type === "png" ? "png" : "jpg" });
  const { url } = await putPrivateFile(pathname, input.bytes, info.type === "png" ? "image/png" : "image/jpeg");
  const safeName = input.fileName.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120) || `school-logo.${info.type}`;
  await removeEntLogo(input.projectDbId);
  await db.projectFile.create({
    data: { projectId: input.projectDbId, fileName: safeName, fileUrl: url, fileSize: input.bytes.byteLength, category: ENT_LOGO_CATEGORY, storage: "PRIVATE_BLOB", blobPathname: pathname, uploaderRole: "ADMIN", uploadedBy: input.actorId },
  });
}

/** Removes the order's uploaded logo(s): the cover falls back to the built-in logo, or none. */
export async function removeEntLogo(projectDbId: string): Promise<void> {
  const rows = await db.projectFile.findMany({ where: { projectId: projectDbId, category: ENT_LOGO_CATEGORY, deletedAt: null }, select: { id: true, blobPathname: true } });
  for (const row of rows) {
    await db.projectFile.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
    if (row.blobPathname) await deleteStoredFile(row.blobPathname).catch(() => undefined);
  }
}
