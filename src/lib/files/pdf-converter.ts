/**
 * The PDF converter: Gotenberg (free, open-source, LibreOffice inside) on Render's free plan
 * (educraft-pdf, 512 MB, sleeps when idle), chosen by the founder on 18-19 Dec 2026 so PDF downloads cost
 * nothing to run (Google Cloud Run was refused: its card check holds $50). Hostinger's shared
 * hosting cannot run LibreOffice itself. HQ calls it once per approved document; the PDF is kept in
 * the private store (DocumentPdf) and every later download is served from there.
 *
 * Settings (never in code): PDF_CONVERTER_URL (the Render address), PDF_CONVERTER_USER and
 * PDF_CONVERTER_PASSWORD (Gotenberg's basic auth). Without them PDF downloads answer "not available"
 * and nothing else changes.
 */

export class PdfConverterError extends Error {
  constructor(
    message: string,
    readonly kind: "not_configured" | "timeout" | "refused" | "unavailable" | "bad_output" | "out_of_memory",
  ) {
    super(message);
    this.name = "PdfConverterError";
  }
}

export function pdfConverterConfigured(): boolean {
  return Boolean(process.env.PDF_CONVERTER_URL?.trim());
}

/** A ceiling on what HQ sends (the converter has 512 MB in all). */
export const MAX_CONVERT_BYTES = 30 * 1024 * 1024;

const TYPES: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
};

/** Turns one Word or PowerPoint file into a PDF. Throws PdfConverterError. */
export async function convertToPdf(bytes: Uint8Array, fileName: string, opts: { timeoutMs: number }): Promise<Uint8Array> {
  const base = process.env.PDF_CONVERTER_URL?.trim().replace(/\/+$/, "");
  if (!base) throw new PdfConverterError("The PDF converter is not set up", "not_configured");
  if (bytes.byteLength > MAX_CONVERT_BYTES) throw new PdfConverterError("The document is too large to convert", "refused");

  const ext = /\.([a-z0-9]{1,6})$/i.exec(fileName)?.[1]?.toLowerCase() ?? "docx";
  const form = new FormData();
  // A plain ASCII name: LibreOffice only uses it to know the format.
  form.append("files", new Blob([Buffer.from(bytes)], { type: TYPES[ext] ?? "application/octet-stream" }), `document.${ext}`);
  // Keep the document's own table of contents and lists of tables/figures as written. Left on, LibreOffice
  // rebuilds them in its own style: dotted leaders (formatting rule: never) and an extra page (checked 19 Dec 2026
  // against Word 16's own PDF of the check:assembly reports).
  form.append("updateIndexes", "false");
  // LibreOffice treats a page number restart (Chapter One = page 1) as a right-hand page and inserts a blank
  // left-hand page before it, as for a printed book. Word does not: drop those blank pages.
  form.append("skipEmptyPages", "true");

  const headers: Record<string, string> = {};
  const user = process.env.PDF_CONVERTER_USER?.trim();
  const password = process.env.PDF_CONVERTER_PASSWORD ?? "";
  if (user) headers.Authorization = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

  let res: Response;
  try {
    res = await fetch(`${base}/forms/libreoffice/convert`, {
      method: "POST",
      headers,
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new PdfConverterError("The PDF converter took too long", "timeout");
    throw new PdfConverterError(`The PDF converter could not be reached: ${error instanceof Error ? error.message : String(error)}`, "unavailable");
  }

  if (res.status === 401 || res.status === 403) throw new PdfConverterError("The PDF converter refused HQ's credentials", "refused");
  if (res.status === 400 || res.status === 413) throw new PdfConverterError(`The PDF converter could not read this document (HTTP ${res.status})`, "refused");
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // Gotenberg answers 422 "LibreOffice ran out of memory" when a document's pictures are too heavy.
    if (/out of memory/i.test(body)) throw new PdfConverterError("The PDF converter ran out of memory", "out_of_memory");
    throw new PdfConverterError(`The PDF converter failed (HTTP ${res.status})`, "unavailable");
  }

  const out = new Uint8Array(await res.arrayBuffer());
  // %PDF-
  if (out.length < 5 || out[0] !== 0x25 || out[1] !== 0x50 || out[2] !== 0x44 || out[3] !== 0x46) {
    throw new PdfConverterError("The PDF converter answered with something that is not a PDF", "bad_output");
  }
  return out;
}
