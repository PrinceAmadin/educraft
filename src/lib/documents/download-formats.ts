/**
 * Download format picker (founder, 18 Dec 2026). Every APPROVED document downloads in the format the
 * person chooses: its editable format (the default: .docx, or .pptx for a deck) or .pdf. A document
 * that is not approved yet only ever downloads in the format it can be edited in, with no choice.
 *
 * Pure: no database, no network. Used by the download routes (which enforce the rule) and by the
 * dropdown beside the Download button (which only offers it). `npm run check:pdf-download`.
 */

export type DownloadFormat = "original" | "pdf";

export interface FormatOption {
  value: DownloadFormat;
  label: string;
}

/** The editable formats HQ turns into PDF. Spreadsheets are left out (founder's scope: they print poorly). */
export const PDF_SOURCE_EXTENSIONS = ["docx", "doc", "pptx", "ppt"] as const;

function extension(fileName: string): string {
  const m = /\.([a-z0-9]{1,6})$/i.exec(fileName.trim());
  return m ? m[1].toLowerCase() : "";
}

/** True when HQ can make a PDF of this file. */
export function canMakePdf(fileName: string): boolean {
  return (PDF_SOURCE_EXTENSIONS as readonly string[]).includes(extension(fileName));
}

/** The choices for the dropdown, the editable format first (the default), or null when there is nothing to choose. */
export function formatOptions(fileName: string): FormatOption[] | null {
  if (!canMakePdf(fileName)) return null;
  return [
    { value: "original", label: `.${extension(fileName)}` },
    { value: "pdf", label: ".pdf" },
  ];
}

/** The download address for the chosen format (keeps any query string the address already has). */
export function withFormat(href: string, format: DownloadFormat): string {
  const hashAt = href.indexOf("#");
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const [path, query = ""] = base.split("?", 2);
  const params = new URLSearchParams(query);
  params.delete("format");
  if (format === "pdf") params.set("format", "pdf");
  const q = params.toString();
  return `${path}${q ? `?${q}` : ""}${hash}`;
}

/** What a download route was asked for. Anything but "pdf" is the original. */
export function requestedFormat(params: URLSearchParams): DownloadFormat {
  return params.get("format")?.toLowerCase() === "pdf" ? "pdf" : "original";
}

/** The same download name with a .pdf extension. */
export function pdfName(downloadAs: string): string {
  const trimmed = downloadAs.trim();
  return /\.[a-z0-9]{1,6}$/i.test(trimmed) ? trimmed.replace(/\.[a-z0-9]{1,6}$/i, ".pdf") : `${trimmed}.pdf`;
}

/** What a project file is, as far as approval goes: the file of a version, or the formatted copy of one. */
export interface FileApprovalFacts {
  /** The file is a deliverable version's own upload. */
  asVersion: { releaseNo: number | null; formattedFileId: string | null } | null;
  /** The file is the formatted copy of a deliverable version (the chapter gate's rebuilt copy). */
  asFormattedCopy: { releaseNo: number | null } | null;
}

/**
 * Approved = released to the client (`releaseNo` set). Only the file the client receives counts:
 * the formatted copy when there is one, else the version's own upload. A specialist's raw upload
 * behind a formatted copy, a version still waiting for review, returned or replaced, and every
 * file that is not a deliverable (brief files, chat attachments, data) never get the PDF choice.
 */
export function isApprovedFile(f: FileApprovalFacts): boolean {
  if (f.asFormattedCopy) return f.asFormattedCopy.releaseNo != null;
  if (f.asVersion) return f.asVersion.releaseNo != null && !f.asVersion.formattedFileId;
  return false;
}

/** The topic approval page is approved once EduCraft has sent it to the client (and stays so after the supervisor approves). */
export function topicPageApproved(stage: string): boolean {
  return stage === "AWAITING_SUPERVISOR" || stage === "APPROVED" || stage === "UPGRADED";
}

export const PDF_TEXT = {
  notApproved: "PDF is offered once this document is approved.",
  notConvertible: "This document is only available in its own format.",
  preparing: "Your PDF is being prepared. Try again in a minute.",
  unavailable: "PDF downloads aren't available right now. Download it in its own format, or try again later.",
} as const;
