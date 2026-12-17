import { AUDIO_EXTENSIONS, CODE_FILE_EXTENSIONS, extensionOf } from "@/lib/files/policy";

/**
 * Which reader opens a file inside HQ (16 Dec 2026, founder: every document can be read in HQ before it is
 * downloaded). Pure: the viewer, the links that offer it and scripts/check-doc-viewer.ts use the same table.
 */
export type ViewerKind = "word" | "slides" | "pdf" | "sheet" | "image" | "audio" | "text";

const KINDS: Record<string, ViewerKind> = {
  docx: "word",
  pptx: "slides",
  pdf: "pdf",
  xlsx: "sheet",
  csv: "sheet",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  ...Object.fromEntries(CODE_FILE_EXTENSIONS.map((e) => [e, "text" as const])),
  ...Object.fromEntries(AUDIO_EXTENSIONS.map((e) => [e, "audio" as const])),
};

/** null: HQ has no reader for this type (old .doc/.ppt/.xls, ZIP, anything unknown); it can still be downloaded. */
export function viewerKind(fileName: string): ViewerKind | null {
  return KINDS[extensionOf(fileName)] ?? null;
}

/** Only these open in the editor. Spreadsheets and PDFs are read only (founder-approved plan). */
export function isEditable(fileName: string): boolean {
  const kind = viewerKind(fileName);
  return kind === "word" || kind === "slides";
}

/** What to tell a reader when a file has no reader. */
export function noReaderText(fileName: string): string {
  const ext = extensionOf(fileName);
  if (["doc", "ppt", "xls"].includes(ext)) return `This is an older Office file (.${ext}), which can't be shown here. Download it to open it.`;
  if (ext === "zip") return "A ZIP file holds other files, so it can't be shown here. Download it to open it.";
  return "This type of file can't be shown here. Download it to open it.";
}
