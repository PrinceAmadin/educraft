/**
 * Where a journal paper's facts come from, and how they are read.
 *
 * In order:
 *   1. the client's own report, uploaded with the order (a .docx is preferred, then a PDF);
 *   2. the report this order is linked to (`Project.parentProjectId`, the COO's "parent" link);
 *   3. the client's one other report on HQ, when there is exactly one.
 * Anything else is refused with the reason, so the COO links the right report or asks for the file.
 *
 * A .docx is read by our own Word reader, so headings, tables, equations and every picture come
 * through as builder markup; each picture becomes an [IMAGE: key | WxH] line the paper can carry
 * (the template's "extract figures directly from the report"). A PDF goes to Claude as it is: its
 * text and numbers are read, but its figures cannot be lifted out, which the intake copy says.
 */

import crypto from "crypto";
import mammoth from "mammoth";
import { db } from "@/lib/db";
import type { ClaudeAttachmentBlock } from "@/lib/anthropic";
import { readFileBytes } from "@/lib/files/storage";
import { extensionOf } from "@/lib/files/policy";
import { roughPdfPages } from "@/lib/files/extract-text";
import { extractMedia, readChapterDocx, type ImageType } from "@/lib/assembly/read-chapter-docx";
import { SOURCE_REFERENCE_HEADING } from "./paper-rules";
import { loadAssemblyInput } from "@/lib/assembly/assemble";
import { formattedReferences, type ReferencingStyle } from "@/lib/research-references-doc";

const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;
/** Sonnet 5 reads a PDF of up to 600 pages in a 32 MB request; base64 adds a third, so 22 MB of file. */
const MAX_PDF_PAGES = 600;
const MAX_PDF_BYTES = 22 * 1024 * 1024;
/**
 * About 300,000 tokens, well inside Sonnet 5's 1M context with the paper's own calls on top: an
 * 85,000-word final-year report (538,000 characters, the founder's own) fits, as does a doctoral thesis.
 * It is cached after the first call, so the length is paid once at full price.
 */
const MAX_SOURCE_CHARS = 1_200_000;
const UPLOAD_CATEGORIES = ["from_client", "department_outline"];

export const PAPER_SOURCE_TEXT = {
  none: "There is no report to write the paper from. Upload the client's report to the project, or link the report EduCraft wrote as this order's parent project.",
  several: (codes: string[]) => `The client has several reports on HQ (${codes.join(", ")}). Link the one this paper is drawn from as the order's parent project.`,
  oldWord: "The client's report is an old Word file (.doc). Ask for a .docx or a PDF.",
  unreadable: (name: string) => `${name} could not be opened. Ask the client to send it again as a .docx.`,
  empty: (name: string) => `${name} has no readable text. Ask the client for the .docx.`,
  pdfTooLong: (pages: number) => `The report is a PDF of ${pages} pages, more than the ${MAX_PDF_PAGES} that can be read at once. Ask the client for the .docx.`,
  pdfTooLarge: "The report PDF is larger than 22 MB. Ask the client for the .docx.",
  tooLong: "The report is longer than can be read in one go (over about 300,000 tokens). Ask the client which chapters the paper is drawn from and upload those.",
  referenceList: SOURCE_REFERENCE_HEADING,
} as const;

export class PaperSourceError extends Error {}

export interface PaperSource {
  ref: string;
  label: string;
  kind: "TEXT" | "PDF";
  /** The report as Claude reads it; empty for a PDF. */
  text: string;
  hash: string;
}

const sha = (data: string | Uint8Array) => crypto.createHash("sha256").update(data).digest("hex");

function ourStoreUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com") ? url : null;
  } catch {
    return null;
  }
}

export type FileRow = { id: string; fileName: string; fileUrl: string; storage: string; blobPathname: string | null };

export async function bytesOf(file: FileRow): Promise<Uint8Array | null> {
  if (file.storage === "PRIVATE_BLOB" && file.blobPathname) return readFileBytes(file.blobPathname, MAX_DOWNLOAD_BYTES);
  const url = ourStoreUrl(file.fileUrl);
  if (!url) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  return buf.byteLength > MAX_DOWNLOAD_BYTES ? null : buf;
}

export const FILE_SELECT = { id: true, fileName: true, fileUrl: true, storage: true, blobPathname: true } as const;

/** The reference list as the report prints it: everything after its last REFERENCES (or BIBLIOGRAPHY) line. */
export function referenceListOf(rawText: string): string {
  const lines = rawText.split(/\r?\n/);
  let at = -1;
  lines.forEach((l, i) => {
    if (/^\s*(?:REFERENCES|BIBLIOGRAPHY|WORKS CITED|LIST OF REFERENCES)\s*:?\s*$/i.test(l)) at = i;
  });
  if (at < 0) return "";
  return lines
    .slice(at + 1)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * A .docx as builder markup plus the report's own reference list. Our reader stops at the first
 * REFERENCES heading; a report that prints references after every chapter would lose most of its
 * text that way, so when the markup holds far less than the whole file the plain text is used
 * instead (its pictures are then not carried, and the label says so).
 */
async function readWordReport(bytes: Uint8Array, name: string): Promise<{ text: string; pictures: boolean }> {
  const raw = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  if (!raw.trim()) throw new PaperSourceError(PAPER_SOURCE_TEXT.empty(name));
  const refs = referenceListOf(raw);
  const rawWords = raw.split(/\s+/).length;
  let markup: string | null = null;
  try {
    const read = await readChapterDocx(bytes, { chapter: 1 });
    if (read.summary.words >= rawWords * 0.6 - refs.split(/\s+/).length) markup = read.markup;
  } catch {
    markup = null;
  }
  const body = markup ?? raw;
  return { text: refs ? `${body}\n\n${PAPER_SOURCE_TEXT.referenceList}\n${refs}` : body, pictures: markup !== null };
}

async function fromUpload(file: FileRow): Promise<PaperSource> {
  const ext = extensionOf(file.fileName);
  if (ext === "doc") throw new PaperSourceError(PAPER_SOURCE_TEXT.oldWord);
  const bytes = await bytesOf(file).catch(() => null);
  if (!bytes) throw new PaperSourceError(PAPER_SOURCE_TEXT.unreadable(file.fileName));
  if (ext === "pdf") {
    if (bytes.byteLength > MAX_PDF_BYTES) throw new PaperSourceError(PAPER_SOURCE_TEXT.pdfTooLarge);
    const pages = roughPdfPages(bytes);
    if (pages !== null && pages > MAX_PDF_PAGES) throw new PaperSourceError(PAPER_SOURCE_TEXT.pdfTooLong(pages));
    return { ref: `UPLOAD:${file.id}`, label: `${file.fileName} (PDF: figures cannot be carried)`, kind: "PDF", text: "", hash: sha(bytes) };
  }
  const { text, pictures } = await readWordReport(bytes, file.fileName);
  if (text.length > MAX_SOURCE_CHARS) throw new PaperSourceError(PAPER_SOURCE_TEXT.tooLong);
  return { ref: `UPLOAD:${file.id}`, label: pictures ? file.fileName : `${file.fileName} (read as plain text: figures cannot be carried)`, kind: "TEXT", text, hash: sha(text) };
}

async function fromProject(projectDbId: string): Promise<PaperSource> {
  const input = await loadAssemblyInput(projectDbId, { source: "canonical" });
  const body = input.chapters
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((c) => c.text.trim())
    .join("\n\n");
  const refs = formattedReferences(input.references, (input.referencingStyle as ReferencingStyle) ?? "APA_7TH")
    .map((r) => r.segs.map((s) => s.text).join(""))
    .join("\n");
  const text = refs ? `${body}\n\n${PAPER_SOURCE_TEXT.referenceList}\n${refs}` : body;
  if (text.length > MAX_SOURCE_CHARS) throw new PaperSourceError(PAPER_SOURCE_TEXT.tooLong);
  return { ref: `PROJECT:${projectDbId}`, label: `${input.projectCode}: ${input.title}`, kind: "TEXT", text, hash: sha(text) };
}

/** The report other projects of this client hold: a full report or a chapter order with written chapters. */
async function clientReports(clientId: string, exceptId: string): Promise<{ id: string; code: string }[]> {
  const rows = await db.project.findMany({
    where: { clientId, id: { not: exceptId }, generationCheckpoints: { some: { status: "COMPLETED" } } },
    select: { id: true, projectId: true },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({ id: r.id, code: r.projectId }));
}

/** Which report the paper is written from, read now. Throws PaperSourceError with the reason when there is none. */
export async function resolvePaperSource(projectDbId: string): Promise<PaperSource> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      id: true,
      clientId: true,
      parentProjectId: true,
      files: { where: { deletedAt: null, category: { in: UPLOAD_CATEGORIES } }, select: FILE_SELECT, orderBy: { createdAt: "asc" } },
    },
  });
  if (!project) throw new PaperSourceError(PAPER_SOURCE_TEXT.none);

  const docx = project.files.find((f) => extensionOf(f.fileName) === "docx");
  const pdf = project.files.find((f) => extensionOf(f.fileName) === "pdf");
  const doc = project.files.find((f) => extensionOf(f.fileName) === "doc");
  if (docx) return fromUpload(docx);
  if (pdf) return fromUpload(pdf);
  if (project.parentProjectId) return fromProject(project.parentProjectId);
  if (doc) throw new PaperSourceError(PAPER_SOURCE_TEXT.oldWord);

  const others = await clientReports(project.clientId, project.id);
  if (others.length === 1) return fromProject(others[0].id);
  if (others.length > 1) throw new PaperSourceError(PAPER_SOURCE_TEXT.several(others.map((o) => o.code)));
  throw new PaperSourceError(PAPER_SOURCE_TEXT.none);
}

/** A PDF source, sent to Claude as it is on every call of the run (cached with the rest of the prefix). */
export async function pdfAttachment(ref: string): Promise<ClaudeAttachmentBlock> {
  const fileId = ref.startsWith("UPLOAD:") ? ref.slice("UPLOAD:".length) : null;
  const file = fileId ? await db.projectFile.findUnique({ where: { id: fileId }, select: FILE_SELECT }) : null;
  const bytes = file ? await bytesOf(file).catch(() => null) : null;
  if (!file || !bytes) throw new PaperSourceError(PAPER_SOURCE_TEXT.unreadable(file?.fileName ?? "The report"));
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") }, title: file.fileName, cache_control: { type: "ephemeral" } };
}

const IMAGE_KEY = /^\[IMAGE:\s*([^|\]]+?)\s*\|/gm;

/** The pictures the paper carries, read again from the source when the paper is built. */
export async function paperMedia(ref: string, paperText: string): Promise<Map<string, { data: Uint8Array; type: ImageType }>> {
  const keys = [...new Set([...paperText.matchAll(IMAGE_KEY)].map((m) => m[1]))];
  const out = new Map<string, { data: Uint8Array; type: ImageType }>();
  if (!keys.length) return out;
  if (ref.startsWith("PROJECT:")) {
    const input = await loadAssemblyInput(ref.slice("PROJECT:".length), { source: "canonical" });
    for (const k of keys) {
      const m = input.media?.get(k);
      if (m) out.set(k, m);
    }
    return out;
  }
  const fileId = ref.slice("UPLOAD:".length);
  const file = await db.projectFile.findUnique({ where: { id: fileId }, select: FILE_SELECT });
  const bytes = file && extensionOf(file.fileName) === "docx" ? await bytesOf(file).catch(() => null) : null;
  if (!bytes) return out;
  const read = await readChapterDocx(bytes, { chapter: 1 });
  const types = new Map(read.assets.map((a) => [a.key, a.type]));
  const data = await extractMedia(bytes, keys.filter((k) => types.has(k)));
  for (const [k, d] of data) out.set(k, { data: d, type: types.get(k)! });
  return out;
}
