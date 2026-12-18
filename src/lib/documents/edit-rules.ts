import { isEditable } from "@/lib/documents/viewer-kinds";

/**
 * Who may edit which document inside HQ (16 Dec 2026, phase 4). Pure: the edit page, the draft routes and
 * scripts/check-doc-viewer.ts share it. Editing always ends in a new version through the normal upload path,
 * so every check an upload gets, an edit gets too.
 */
export interface EditFacts {
  side: "ADMIN" | "WORKER";
  fileName: string;
  /** The file is a version of a chapter or document (or that version's checked copy). */
  isVersionFile: boolean;
  deliverableKind: "CHAPTER" | "FINAL" | "OTHER";
  archived: boolean;
  /** A worker may upload to this item now (canSubmitDeliverable, and not a chapter still being written). */
  workerMaySubmit: boolean;
  /** Why a worker may not, as the upload panel says it. */
  workerClosedReason: string | null;
  /** The project's report is built from approved chapters, so its complete document is never edited by hand. */
  builtFromChapters: boolean;
}

export const EDIT_TEXT = {
  notVersion: "Only a chapter or a document of this project can be edited here. Download this file to change it.",
  notEditable: "Only Word (.docx) and PowerPoint (.pptx) files can be edited in HQ. Download this file to change it.",
  archived: "This document has been removed from the project's list, so it can't be edited.",
  builtFromChapters: "The complete report is built from the approved chapters. Edit the chapter instead, then rebuild the report.",
  workerClosed: "You can't send a new version of this document right now.",
  review:
    "This file has comments or tracked changes, which HQ can't show. Accept or reject them in Word, upload that copy, then edit it here.",
  newer: (n: number) => `Someone saved version ${n} while you were editing. Your changes are kept as a draft: open version ${n}, then copy your changes across.`,
  phone: "Editing works best on a computer. Small fixes are fine on a phone.",
} as const;

/** Why this person may not edit this file, or null when they may. */
export function editRefusal(f: EditFacts): string | null {
  if (!f.isVersionFile) return EDIT_TEXT.notVersion;
  if (!isEditable(f.fileName)) return EDIT_TEXT.notEditable;
  if (f.archived) return EDIT_TEXT.archived;
  if (f.deliverableKind === "FINAL" && f.builtFromChapters) return EDIT_TEXT.builtFromChapters;
  if (f.side === "WORKER" && !f.workerMaySubmit) return f.workerClosedReason ?? EDIT_TEXT.workerClosed;
  return null;
}

/** A save as a new version must start from the newest version, or someone's work would be lost. */
export function isStaleBase(basedOnVersionId: string | null | undefined, latestVersionId: string | null): boolean {
  return basedOnVersionId != null && basedOnVersionId !== latestVersionId;
}

/**
 * Who may view and who may also edit a document (founder, 18 Dec 2026). One table for every screen:
 *   client uploads, built-from-data pages and older versions: view only, for everyone;
 *   the current version of a chapter or document, a chapter range, a chapter-built report ("Edit chapters")
 *   and HQ's own drafts (paper, ENT report, deck): view + edit for the founder and the COO, and for the
 *   specialist while they may send a version; clients always view only;
 *   PDFs, spreadsheets, pictures, code and audio: view only (no free editor).
 * `editRefusal` still has the last word on one file (archived, comments, a report built from chapters).
 */
export type DocumentSource = "client-upload" | "version" | "range" | "built-report" | "hq-draft" | "built-from-data";

export interface AccessFacts {
  side: "ADMIN" | "WORKER" | "CLIENT";
  source: DocumentSource;
  fileName: string;
  /** The newest version of its document (always true for a range, a built report or a draft). */
  isCurrent: boolean;
  /** A specialist may send a new version of it now. */
  workerMaySubmit: boolean;
}

export function documentAccess(f: AccessFacts): "view" | "view-edit" {
  if (f.side === "CLIENT") return "view";
  if (f.source === "client-upload" || f.source === "built-from-data") return "view";
  if (!isEditable(f.fileName)) return "view";
  if (f.source === "version" && !f.isCurrent) return "view";
  if (f.side === "WORKER" && !f.workerMaySubmit) return "view";
  return "view-edit";
}

export const OLDER_VERSION_TEXT = "Older version: view only. Edit the newest version instead.";
