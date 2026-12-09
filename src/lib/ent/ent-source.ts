/**
 * The student's own material for an ENT report: a lecturer's template or guide, notes, pictures of
 * a sample, whatever was uploaded with the order. Read at start and frozen on the run, as the
 * publication arm freezes its source.
 *
 *   .docx            read to text (mammoth) and sent in the prompt
 *   .pdf             sent to Claude as it is (its pages and tables read), up to two
 *   .png / .jpg      sent as pictures (a photographed template, a handout), up to four
 *
 * Nothing here is required: most ENT orders upload nothing, and the brief alone is enough.
 */

import crypto from "crypto";
import mammoth from "mammoth";
import { db } from "@/lib/db";
import type { ClaudeAttachmentBlock } from "@/lib/anthropic";
import { extensionOf } from "@/lib/files/policy";
import { FILE_SELECT, bytesOf } from "@/lib/publication/paper-source";

const CATEGORIES = ["from_client", "department_outline"];
const MAX_TEXT_CHARS = 60_000;
const MAX_PDFS = 2;
const MAX_IMAGES = 4;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3_500_000;

export const ENT_SOURCE_TEXT = {
  none: "No files from the student",
  label: (names: string[]) => names.join(", "),
  unreadable: (name: string) => `${name} could not be read and was left out.`,
  tooMany: (name: string) => `${name} was left out: only ${MAX_PDFS} PDFs and ${MAX_IMAGES} pictures are sent.`,
} as const;

export interface EntSource {
  text: string;
  /** "UPLOAD:<projectFileId>" for each PDF or picture sent as it is. */
  refs: string[];
  label: string;
  hash: string;
  notes: string[];
}

export async function readEntSource(projectDbId: string): Promise<EntSource> {
  const files = await db.projectFile.findMany({
    where: { projectId: projectDbId, deletedAt: null, category: { in: CATEGORIES } },
    select: FILE_SELECT,
    orderBy: { createdAt: "asc" },
  });
  const texts: string[] = [];
  const refs: string[] = [];
  const used: string[] = [];
  const notes: string[] = [];
  let pdfs = 0;
  let images = 0;
  for (const f of files) {
    const ext = extensionOf(f.fileName);
    if (ext === "docx") {
      const bytes = await bytesOf(f).catch(() => null);
      const text = bytes ? await mammoth.extractRawText({ buffer: Buffer.from(bytes) }).then((r) => r.value.replace(/\n{3,}/g, "\n\n").trim()).catch(() => "") : "";
      if (!text) {
        notes.push(ENT_SOURCE_TEXT.unreadable(f.fileName));
        continue;
      }
      texts.push(`--- ${f.fileName} ---\n${text.slice(0, MAX_TEXT_CHARS)}`);
      used.push(f.fileName);
    } else if (ext === "pdf" || ext === "png" || ext === "jpg" || ext === "jpeg") {
      const isPdf = ext === "pdf";
      if ((isPdf && pdfs >= MAX_PDFS) || (!isPdf && images >= MAX_IMAGES)) {
        notes.push(ENT_SOURCE_TEXT.tooMany(f.fileName));
        continue;
      }
      if (isPdf) pdfs++;
      else images++;
      refs.push(`UPLOAD:${f.id}`);
      used.push(f.fileName);
    }
  }
  const text = texts.join("\n\n").slice(0, MAX_TEXT_CHARS * 2);
  return {
    text,
    refs,
    label: used.length ? ENT_SOURCE_TEXT.label(used) : ENT_SOURCE_TEXT.none,
    hash: crypto.createHash("sha256").update(`${text}\n${refs.join(",")}`).digest("hex"),
    notes,
  };
}

/** The PDFs and pictures, as Claude reads them; one that can no longer be read is left out. */
export async function entAttachments(refs: string[]): Promise<ClaudeAttachmentBlock[]> {
  const out: ClaudeAttachmentBlock[] = [];
  for (const ref of refs) {
    const id = ref.startsWith("UPLOAD:") ? ref.slice("UPLOAD:".length) : null;
    const file = id ? await db.projectFile.findUnique({ where: { id }, select: FILE_SELECT }) : null;
    const bytes = file ? await bytesOf(file).catch(() => null) : null;
    if (!file || !bytes) continue;
    const ext = extensionOf(file.fileName);
    const data = Buffer.from(bytes).toString("base64");
    if (ext === "pdf") {
      if (bytes.byteLength <= MAX_PDF_BYTES) out.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data }, title: file.fileName });
    } else if (bytes.byteLength <= MAX_IMAGE_BYTES) {
      out.push({ type: "image", source: { type: "base64", media_type: ext === "png" ? "image/png" : "image/jpeg", data } });
    }
  }
  return out;
}
