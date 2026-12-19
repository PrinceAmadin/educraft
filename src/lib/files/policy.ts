/**
 * Who may upload what, and when a client may download a released document.
 * Pure (no database): pages, API routes and scripts/check-client-access.ts all
 * use these, so the screen and the server can never disagree about a lock.
 */

export type AccessName = "DOWNPAYMENT" | "BALANCE" | "WITH_COMPLETE" | "ALWAYS" | "WITHHELD";

/** with_complete: a full report's Chapter 3 onwards, which the client only ever gets inside the complete project. */
export type LockReason = "downpayment" | "balance" | "with_complete" | "withheld" | "closed";

export type Gate = { state: "hidden" } | { state: "locked"; reason: LockReason } | { state: "open" };

export interface GateProject {
  status: string;
  downpaymentStatus: string;
  balanceStatus: string;
  /** Delivered from the balance hold by the CEO or COO with the balance still owed (src/lib/balance-hold.ts). */
  deliveredOnTrustAt?: Date | string | null;
}

/**
 * Whether the client can download a deliverable's released version. First
 * match wins:
 *  1. nothing released yet: hidden
 *  2. refunded: locked
 *  3. withheld by an admin: locked
 *  4. released early by a super admin: open (the founder's override, even for Chapter 3 onwards)
 *  5. cancelled: locked
 *  6. a full report's Chapter 3 onwards: locked, it comes in the complete project
 *  7. downpayment not verified: locked
 *  8. downpayment tier: open
 *  9. balance tier: open once the balance is verified (both legs paid: 100%), or once the CEO or COO
 *     delivered it from the balance hold with the balance still owed
 * Pro bono projects have both payments verified, so everything but rule 6 opens.
 * "Released" is the COO's approval for a generated report's chapters (chapter-review.ts).
 */
export function deliverableGate(released: boolean, access: AccessName, project: GateProject): Gate {
  if (!released) return { state: "hidden" };
  if (project.status === "REFUNDED") return { state: "locked", reason: "closed" };
  if (access === "WITHHELD") return { state: "locked", reason: "withheld" };
  if (access === "ALWAYS") return { state: "open" };
  if (project.status === "CANCELLED") return { state: "locked", reason: "closed" };
  if (access === "WITH_COMPLETE") return { state: "locked", reason: "with_complete" };
  if (project.downpaymentStatus !== "Verified") return { state: "locked", reason: "downpayment" };
  if (access === "DOWNPAYMENT") return { state: "open" };
  return project.balanceStatus === "Verified" || project.deliveredOnTrustAt ? { state: "open" } : { state: "locked", reason: "balance" };
}

/** Both legs verified: the client has paid 100% (pro bono counts). */
export function isFullyPaid(project: Pick<GateProject, "downpaymentStatus" | "balanceStatus">): boolean {
  return project.downpaymentStatus === "Verified" && project.balanceStatus === "Verified";
}

export { LOCK_TEXT } from "@/lib/client-document-text";

// ── Uploads ──────────────────────────────────────────────────

/**
 * deliverable: a chapter or document version. message: an attachment in the client thread.
 * data: a data file at a report pipeline pause (D3c/D4): sent by the client, checked and
 * added to by the specialist.
 * report: a company's annual report (PDF) the specialist uploads for a Mode 5 company study.
 * correction: the client's supervisor corrections (Correction Arm): a voice note, the
 * supervisor's marked-up Word file, photos or a scan of the printed pages.
 */
export type UploadPurpose = "deliverable" | "message" | "data" | "correction" | "report";
export type UploaderRole = "WORKER" | "ADMIN" | "CLIENT";

export const UPLOAD_PURPOSES: readonly UploadPurpose[] = ["deliverable", "message", "data", "correction", "report"];

/** Everything the private store holds: uploads plus server-written files.
 * - "source": court judgment PDFs (D3b) and Mode 5 datasets (D5).
 * - "receipt": one PDF per verified client payment (D10), rendered on Verify and streamed on click.
 * - "research": open-access PDFs fetched by the research pipeline's Step 4 (one per kept reference).
 * - "bank_confirmation": a bank-transfer confirmation a finance user attaches to a payout batch (Phase 5).
 * - "statement": a generated weekly financial statement, PDF or spreadsheet (Phase 7).
 * - "pdf": the PDF copy of an approved document, made by the converter (DocumentPdf, 18 Dec 2026). */
export type StoredPurpose = UploadPurpose | "source" | "receipt" | "research" | "bank_confirmation" | "statement" | "pdf" | "connect";

/** What the caller's route knows about the upload (D4): whose project it is and whether it is paused for data. */
export interface UploadContext {
  /** The uploader is the client who owns the project. */
  ownsProject?: boolean;
  /** The project has a data pause waiting for the client's files. */
  activeDataPause?: boolean;
  /** The project's questionnaire is with the client: they may attach their supervisor's marked-up copy. */
  questionnaireWithClient?: boolean;
  /** Correction Arm: the client has received work they can send supervisor corrections on (corrections/rules.ts). */
  correctionsOpen?: boolean;
}

/**
 * Who may upload what. Chapters: workers and admins only. Message attachments:
 * clients and admins. Data files: workers and admins, and a client only on
 * their own project while it waits for their data (the one narrow exception).
 */
export function canUpload(role: UploaderRole, purpose: UploadPurpose, ctx: UploadContext = {}): boolean {
  if (purpose === "deliverable" || purpose === "report") return role === "WORKER" || role === "ADMIN";
  // Supervisor corrections come from the client, on their own project, while corrections are open.
  if (purpose === "correction") return role === "CLIENT" && ctx.ownsProject === true && ctx.correctionsOpen === true;
  if (purpose === "data") {
    if (role === "CLIENT") return ctx.ownsProject === true && (ctx.activeDataPause === true || ctx.questionnaireWithClient === true);
    return role === "WORKER" || role === "ADMIN";
  }
  // message: the client chat (client, staff) and the Team chat (the specialist, staff); the chat routes check which.
  return role === "CLIENT" || role === "ADMIN" || role === "WORKER";
}

/** Program code accepted at a data pause, as plain text (no HTML, no SVG, nothing a browser runs). */
export const CODE_FILE_EXTENSIONS = ["py", "js", "ts", "jsx", "tsx", "java", "php", "ino", "c", "cpp", "h", "cs", "kt", "dart", "sql", "r", "m", "txt", "swift", "go", "vb"] as const;

/** Extension -> content type we serve it as. Nothing executable, no HTML/SVG. */
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  csv: "text/csv",
  // Voice notes: WhatsApp (.ogg/.opus), Android Chrome's recorder (.webm), iPhone's (.m4a), and common phone formats.
  ogg: "audio/ogg",
  opus: "audio/ogg",
  webm: "audio/webm",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  // Program code a client sends at a data pause (the appendix writer prints it as a listing, 10 Dec
  // 2026). Always stored and served as plain text, so nothing in it can run in a browser.
  ...Object.fromEntries(CODE_FILE_EXTENSIONS.map((e) => [e, "text/plain"])),
};

/** The audio extensions a voice note may have. */
export const AUDIO_EXTENSIONS = ["ogg", "opus", "webm", "m4a", "mp3", "wav", "aac"] as const;

const EXTENSIONS: Record<StoredPurpose, readonly string[]> = {
  deliverable: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "png", "jpg", "jpeg"],
  // Chat files: documents, photos and voice notes (17 Dec 2026).
  message: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "png", "jpg", "jpeg", "webp", ...AUDIO_EXTENSIONS],
  // Written by the server only, never uploaded: judgment PDFs (D3b), the fetched Mode 5 dataset (D5) and the diagrams HQ draws (chapter-figures.ts).
  source: ["pdf", "csv", "png"],
  // What Claude can read directly (PDF, images) or what we turn into text (Word, Excel, CSV).
  data: ["pdf", "docx", "xlsx", "csv", "png", "jpg", "jpeg", ...CODE_FILE_EXTENSIONS],
  report: ["pdf"],
  // Supervisor corrections: voice notes, the marked-up Word file (.docx: its comments and tracked changes are read), photos, a PDF scan.
  correction: [...AUDIO_EXTENSIONS, "docx", "pdf", "png", "jpg", "jpeg", "webp"],
  // Receipt PDFs generated by the server on payment Verify (D10). Never uploaded.
  receipt: ["pdf"],
  // Research PDFs the pipeline downloads from open-access hosts. Never uploaded.
  research: ["pdf"],
  // A finance user's bank-transfer confirmation for a payout batch (Phase 5).
  bank_confirmation: ["pdf", "png", "jpg", "jpeg", "webp"],
  // A generated weekly financial statement (Phase 7), server-written.
  statement: ["pdf", "csv", "xlsx"],
  // The PDF copy of an approved document (download format picker). Server-written only.
  pdf: ["pdf"],
  // EduCraft Connect chats (1.11): everything a project chat takes, plus phone videos.
  connect: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "png", "jpg", "jpeg", "webp", ...AUDIO_EXTENSIONS, "mp4", "mov", "3gp"],
};

const MB = 1024 * 1024;
const MAX_BYTES: Record<StoredPurpose, number> = { deliverable: 50 * MB, message: 25 * MB, source: 25 * MB, data: 25 * MB, correction: 25 * MB, report: 50 * MB, receipt: 512 * 1024, research: 25 * MB, bank_confirmation: 10 * MB, statement: 25 * MB, pdf: 100 * MB, connect: 100 * MB };

export function maxBytesFor(purpose: StoredPurpose): number {
  return MAX_BYTES[purpose];
}

export function extensionOf(fileName: string): string {
  const m = /\.([a-z0-9]{1,6})$/i.exec(fileName.trim());
  return m ? m[1].toLowerCase() : "";
}

/** The content type for an allowed file, or null when this purpose doesn't take that kind of file. */
export function contentTypeFor(purpose: StoredPurpose, fileName: string): string | null {
  const ext = extensionOf(fileName);
  return EXTENSIONS[purpose].includes(ext) ? TYPES[ext] : null;
}

export function allowedContentTypes(purpose: UploadPurpose): string[] {
  return [...new Set(EXTENSIONS[purpose].map((e) => TYPES[e]))];
}

/** For the file picker's `accept` attribute. */
export function acceptAttribute(purpose: UploadPurpose | "connect"): string {
  return EXTENSIONS[purpose].map((e) => `.${e}`).join(",");
}

export function allowedKindsLabel(purpose: UploadPurpose): string {
  if (purpose === "data") return "PDF, Word, Excel, CSV, images (PNG, JPG) or program code (.py, .js, .java, .php…), up to 25 MB each";
  if (purpose === "report") return "PDF, up to 50 MB each";
  if (purpose === "correction") return "Voice notes, Word (.docx), PDF or photos, up to 25 MB each";
  return purpose === "deliverable"
    ? "Word, PDF, PowerPoint, Excel, ZIP or images, up to 50 MB"
    : "Word, PDF, PowerPoint, Excel or photos, up to 25 MB";
}

/**
 * Does a file's first bytes match what its extension claims? Blocks an HTML
 * page or a script renamed to .pdf. Office files are ZIP (docx, pptx, xlsx)
 * or the old compound-file format (doc, ppt, xls).
 */
export function magicMatches(fileName: string, head: Uint8Array): boolean {
  const ext = extensionOf(fileName);
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  switch (ext) {
    case "pdf":
      return starts(0x25, 0x50, 0x44, 0x46, 0x2d); // %PDF-
    case "docx":
    case "xlsx":
    case "pptx":
    case "zip":
      return starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06);
    case "doc":
    case "xls":
    case "ppt":
      return starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    case "png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "jpg":
    case "jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "webp":
      return starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50;
    // Audio: Ogg (WhatsApp, .opus), WebM/Matroska (Chrome's recorder), MP4/M4A (iPhone), MP3, WAV, AAC (ADTS).
    case "ogg":
    case "opus":
      return starts(0x4f, 0x67, 0x67, 0x53); // OggS
    case "webm":
      return starts(0x1a, 0x45, 0xdf, 0xa3);
    case "m4a":
    case "mp4":
    case "mov":
    case "3gp":
      return head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70; // ....ftyp
    case "mp3":
      return starts(0x49, 0x44, 0x33) || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0); // ID3, or a frame sync
    case "wav":
      return starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x41 && head[10] === 0x56 && head[11] === 0x45;
    case "aac":
      return head[0] === 0xff && (head[1] & 0xf6) === 0xf0; // ADTS sync
    case "csv": {
      // Plain text: no NUL bytes, and not an HTML page renamed to .csv.
      if (head.length === 0 || head.some((b) => b === 0)) return false;
      const start = new TextDecoder().decode(head).replace(/^\uFEFF/, "").trimStart().toLowerCase();
      return !start.startsWith("<");
    }
    default: {
      if (!(CODE_FILE_EXTENSIONS as readonly string[]).includes(ext)) return false;
      // Program code: plain text (no NUL bytes); a PHP file may open with "<?php", an HTML page may not.
      if (head.length === 0 || head.some((b) => b === 0)) return false;
      const start = new TextDecoder().decode(head).replace(/^\uFEFF/, "").trimStart().toLowerCase();
      return !start.startsWith("<") || start.startsWith("<?php");
    }
  }
}

/** A file name safe for a Content-Disposition header and a download dialog. */
export function downloadName(parts: string[], ext: string): string {
  const base = parts
    .filter(Boolean)
    .join(" ")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return ext ? `${base || "EduCraft file"}.${ext}` : base || "EduCraft file";
}

/**
 * A stored file named after the project's title ("<long title> Chapter 3 (AI draft).docx")
 * leads with the project code instead ("EC-00032 Chapter 3 (AI draft).docx"), so the chapter
 * number shows in a downloads folder however long the title is. Other names are kept.
 */
export function codeFirstName(fileName: string, projectTitle: string | null | undefined, projectCode: string): string {
  const title = downloadName([projectTitle?.trim() ?? ""], "");
  if (!projectTitle?.trim() || title === "EduCraft file" || !fileName.startsWith(title)) return fileName;
  const rest = fileName.slice(title.length).trim();
  if (!rest || rest.startsWith(".")) return `${projectCode}${rest}`;
  return `${projectCode} ${rest}`;
}

export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
