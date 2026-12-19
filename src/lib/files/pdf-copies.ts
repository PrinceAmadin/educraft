import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { waitUntil } from "@/lib/background";
import { rateLimited } from "@/lib/rate-limit";
import { documentContentHash } from "@/lib/documents/content-hash";
import { canMakePdf, PDF_TEXT, pdfName } from "@/lib/documents/download-formats";
import { buildPrivatePath } from "@/lib/files/paths";
import { contentDisposition } from "@/lib/files/policy";
import { putPrivateFile, readFile, readFileBytes } from "@/lib/files/storage";
import { convertToPdf, MAX_CONVERT_BYTES, PdfConverterError, pdfConverterConfigured } from "@/lib/files/pdf-converter";
import { PDF_PICTURE_DPI, PDF_PICTURE_DPI_LOW, shrinkPicturesForPdf } from "@/lib/files/pdf-pictures";

/**
 * The PDF copies of approved documents (download format picker, 18 Dec 2026): made once, kept in the
 * private store under projects/{project}/pdf/..., listed in DocumentPdf by content hash.
 *
 * A download asks `pdfDownloadResponse`. A PDF already made streams at once. Otherwise HQ converts it
 * there and then, within DOWNLOAD_WAIT_MS (inside Hostinger's 60 s request cut); a conversion that
 * takes longer carries on in the background and the person is told to try again in a minute.
 * `preparePdfForFile` makes the PDF ahead of time, when a document is approved.
 */

const TAG = "[pdf]";
/** How long a download waits for a fresh conversion before answering "being prepared". */
const DOWNLOAD_WAIT_MS = 40_000;
/** How long a background conversion may take (a long report on a cold converter). */
const BACKGROUND_TIMEOUT_MS = 280_000;
/** Fresh conversions one person may start in an hour (a PDF already made never counts). */
const CONVERSIONS_PER_HOUR = 30;

/** Conversions running in this process, by content hash, so two clicks never convert twice. */
const running = new Map<string, Promise<string>>();

/**
 * Pictures at 200 dpi of their printed size first; if the converter still runs out of memory, once more at
 * 120 dpi. The cache key stays the hash of the original file.
 */
async function convertShrunk(bytes: Uint8Array, fileName: string, timeoutMs: number): Promise<Uint8Array> {
  const started = Date.now();
  try {
    return await convertToPdf(await shrinkPicturesForPdf(bytes, PDF_PICTURE_DPI), fileName, { timeoutMs });
  } catch (error) {
    const left = timeoutMs - (Date.now() - started);
    if (!(error instanceof PdfConverterError) || error.kind !== "out_of_memory" || left < 20_000) throw error;
    return convertToPdf(await shrinkPicturesForPdf(bytes, PDF_PICTURE_DPI_LOW), fileName, { timeoutMs: left });
  }
}

/** The stored path of the PDF for this content, making it if needed. Throws PdfConverterError. */
async function makePdf(input: { projectId: string; hash: string; bytes: Uint8Array; fileName: string; sourceFileId?: string | null; timeoutMs: number }): Promise<string> {
  const existing = await db.documentPdf.findUnique({ where: { sourceHash: input.hash }, select: { blobPathname: true } });
  if (existing) return existing.blobPathname;

  const pdf = await convertShrunk(input.bytes, input.fileName, input.timeoutMs);
  const pathname = buildPrivatePath({
    projectDbId: input.projectId,
    purpose: "pdf",
    targetId: input.hash.slice(0, 32),
    random: crypto.randomBytes(12).toString("hex"),
    ext: "pdf",
  });
  await putPrivateFile(pathname, pdf, "application/pdf");
  try {
    await db.documentPdf.create({
      data: { sourceHash: input.hash, projectId: input.projectId, sourceFileId: input.sourceFileId ?? null, blobPathname: pathname, size: pdf.byteLength },
    });
    return pathname;
  } catch {
    // Another process made the same PDF first: use theirs (ours stays as an orphan in the store, harmless).
    const winner = await db.documentPdf.findUnique({ where: { sourceHash: input.hash }, select: { blobPathname: true } });
    if (winner) return winner.blobPathname;
    throw new PdfConverterError("The PDF could not be saved", "unavailable");
  }
}

function startPdf(input: Omit<Parameters<typeof makePdf>[0], "timeoutMs">): Promise<string> {
  const already = running.get(input.hash);
  if (already) return already;
  const job = makePdf({ ...input, timeoutMs: BACKGROUND_TIMEOUT_MS }).finally(() => running.delete(input.hash));
  running.set(input.hash, job);
  return job;
}

function streamPdf(stored: { stream: ReadableStream<Uint8Array>; size: number }, downloadAs: string): Response {
  return new Response(stored.stream, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(stored.size),
      "Content-Disposition": contentDisposition(pdfName(downloadAs)),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}

const refuse = (status: number, error: string, code: string) => NextResponse.json({ error, code }, { status });

/**
 * The PDF of an APPROVED document as a download. The caller has already decided the person may have
 * the document and that it is approved; this only converts and serves.
 */
export async function pdfDownloadResponse(input: {
  projectId: string;
  bytes: Uint8Array;
  /** The name the original would download under; the PDF takes the same name with .pdf. */
  downloadAs: string;
  /** The source's own name, for its format (defaults to downloadAs). */
  sourceName?: string;
  sourceFileId?: string | null;
  userId: string;
}): Promise<Response> {
  const sourceName = input.sourceName ?? input.downloadAs;
  if (!canMakePdf(sourceName)) return refuse(409, PDF_TEXT.notConvertible, "PDF_NOT_OFFERED");
  if (input.bytes.byteLength > MAX_CONVERT_BYTES) return refuse(409, PDF_TEXT.unavailable, "PDF_TOO_LARGE");

  const hash = await documentContentHash(input.bytes);
  const existing = await db.documentPdf.findUnique({ where: { sourceHash: hash }, select: { blobPathname: true } });
  if (existing) {
    const stored = await readFile(existing.blobPathname);
    if (stored) return streamPdf(stored, input.downloadAs);
    // The stored copy is gone: forget it and make it again.
    await db.documentPdf.delete({ where: { sourceHash: hash } }).catch(() => undefined);
  }

  if (!pdfConverterConfigured()) return refuse(503, PDF_TEXT.unavailable, "PDF_NOT_CONFIGURED");
  if (!running.has(hash)) {
    const limited = await rateLimited(input.userId, "pdf-convert", CONVERSIONS_PER_HOUR);
    if (limited) return limited;
  }

  const job = startPdf({ projectId: input.projectId, hash, bytes: input.bytes, fileName: sourceName, sourceFileId: input.sourceFileId });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = await Promise.race([
    job.then((p) => ({ done: true as const, pathname: p })),
    new Promise<{ done: false }>((resolve) => {
      timer = setTimeout(() => resolve({ done: false }), DOWNLOAD_WAIT_MS);
    }),
  ])
    .catch((error: unknown) => ({ done: true as const, error }))
    .finally(() => clearTimeout(timer));

  if (!waited.done) {
    waitUntil(job.catch((error) => console.error(TAG, "a background conversion failed", error instanceof Error ? error.message : error)));
    return refuse(409, PDF_TEXT.preparing, "PDF_PREPARING");
  }
  if ("error" in waited) {
    console.error(TAG, "a conversion failed", waited.error instanceof Error ? waited.error.message : waited.error);
    return refuse(503, PDF_TEXT.unavailable, "PDF_FAILED");
  }
  const stored = await readFile(waited.pathname);
  if (!stored) return refuse(503, PDF_TEXT.unavailable, "PDF_MISSING");
  return streamPdf(stored, input.downloadAs);
}

/**
 * Makes the PDF of a stored file ahead of time (when it is approved, and the backfill). Never throws:
 * a failure is logged and the download converts on demand instead. Returns what happened.
 */
export async function preparePdfForFile(fileId: string): Promise<"made" | "exists" | "skipped" | "failed"> {
  try {
    if (!pdfConverterConfigured()) return "skipped";
    const file = await db.projectFile.findUnique({
      where: { id: fileId },
      select: { id: true, projectId: true, fileName: true, storage: true, blobPathname: true, deletedAt: true },
    });
    if (!file || file.deletedAt || file.storage !== "PRIVATE_BLOB" || !file.blobPathname || !canMakePdf(file.fileName)) return "skipped";
    const bytes = await readFileBytes(file.blobPathname, MAX_CONVERT_BYTES);
    if (!bytes) return "skipped";
    const hash = await documentContentHash(bytes);
    if (await db.documentPdf.findUnique({ where: { sourceHash: hash }, select: { id: true } })) return "exists";
    await startPdf({ projectId: file.projectId, hash, bytes, fileName: file.fileName, sourceFileId: file.id });
    return "made";
  } catch (error) {
    console.error(TAG, "could not make a PDF ahead of time", fileId, error instanceof Error ? error.message : error);
    return "failed";
  }
}

/** Fire-and-forget: make these files' PDFs in the background (called when a version is released). */
export function preparePdfsInBackground(fileIds: Array<string | null | undefined>): void {
  const ids = [...new Set(fileIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length || !pdfConverterConfigured()) return;
  waitUntil(
    (async () => {
      for (const id of ids) await preparePdfForFile(id);
    })(),
  );
}
