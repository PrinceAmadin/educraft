/**
 * Merged chapter downloads (founder, 6 Dec 2026): a continuous range of chapters
 * (1-2, 1-3, 2-3 …) as one Word file, the cover page, title page and table of contents in front.
 *
 * A merge needs nobody's approval. It only packages chapters the viewer can
 * already download one by one: for a client, each chapter must be released and
 * open under deliverableGate (files/policy.ts) — Chapters 1-2 of a full report
 * after the downpayment, the rest with the complete project unless the founder
 * releases one early; every chapter of a chapter-based order after the balance.
 * A chapter can be merged only when its file is a Word file HQ read back cleanly
 * (an old PDF or pasted-link chapter cannot be rebuilt into one document).
 *
 * Pure: no database. The routes build the chapter list and call checkRange.
 * Every sentence a person reads is in MERGE_TEXT (scanned by check:client-copy).
 */

export interface MergeChapter {
  number: number;
  /** The viewer may download this chapter on its own. */
  open: boolean;
  /** Its current file is a Word file read back cleanly, so it can be rebuilt. */
  wordReady: boolean;
}

export const MIN_MERGE = 2;

export const MERGE_TEXT = {
  heading: "Download chapters together",
  intro: "Pick a range and get those chapters as one Word file, with your cover page, title page and table of contents in front.",
  adminIntro: "Pick a range and get those chapters as one Word file, with the cover page, title page and table of contents in front.",
  from: "From",
  to: "To",
  chapter: (n: number) => `Chapter ${n}`,
  button: (from: number, to: number) => `Download Chapters ${from} to ${to}`,
  editButton: (from: number, to: number) => `Edit Chapters ${from} to ${to}`,
  approvedOnly: "Approved chapters only",
  workingCopy: "Working copy",
  workingCopyHint: "Uses each chapter's newest file: the specialist's upload, or the draft where there is none. For your own reading, not for the client.",
  specialistIntro: "Pick a range and get those chapters as one Word file. Each chapter comes in its newest version: your upload where there is one, the draft where there is none.",
  specialistHint: "For reading the chapters together. Upload your corrections chapter by chapter below.",
  refusal: {
    badRange: "Pick a range of chapters, for example Chapter 1 to Chapter 3.",
    tooFew: "Pick at least two chapters to download them together.",
    notWritten: (n: number[]) => `${listChapters(n)} ${n.length === 1 ? "is" : "are"} not written yet.`,
    notOpen: (n: number[]) => `${listChapters(n)} ${n.length === 1 ? "is" : "are"} not available to download yet.`,
    notReady: (n: number[]) => `${listChapters(n)} cannot be joined with the others yet. Download ${n.length === 1 ? "it" : "them"} on ${n.length === 1 ? "its" : "their"} own.`,
  },
} as const;

function listChapters(n: number[]): string {
  if (n.length === 1) return `Chapter ${n[0]}`;
  return `Chapters ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

/** The chapters that can be part of a merge, in order. */
export function mergeChoices(chapters: readonly MergeChapter[]): number[] {
  return chapters
    .filter((c) => c.open && c.wordReady)
    .map((c) => c.number)
    .sort((a, b) => a - b);
}

/**
 * Ranges worth offering: the longest runs of consecutive mergeable chapters that
 * hold at least two. The picker only lets From and To fall inside one run.
 */
export function mergeRuns(chapters: readonly MergeChapter[]): number[][] {
  const runs: number[][] = [];
  for (const n of mergeChoices(chapters)) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === n - 1) last.push(n);
    else runs.push([n]);
  }
  return runs.filter((r) => r.length >= MIN_MERGE);
}

export type RangeCheck =
  | { ok: true; chapters: number[] }
  | { ok: false; status: 400 | 403 | 409; code: "BAD_RANGE" | "TOO_FEW" | "NOT_OPEN" | "NOT_READY"; error: string; chapters?: number[] };

/** Parse "?from=1&to=3" strictly: whole numbers 1-9 only. */
export function parseRange(from: string | null, to: string | null): { from: number; to: number } | null {
  if (!from || !to || !/^\d$/.test(from) || !/^\d$/.test(to)) return null;
  const f = Number(from);
  const t = Number(to);
  if (f < 1 || t < 1) return null;
  return { from: f, to: t };
}

export function checkRange(chapters: readonly MergeChapter[], from: number, to: number): RangeCheck {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    return { ok: false, status: 400, code: "BAD_RANGE", error: MERGE_TEXT.refusal.badRange };
  }
  const wanted: number[] = [];
  for (let n = from; n <= to; n++) wanted.push(n);
  if (wanted.length < MIN_MERGE) return { ok: false, status: 400, code: "TOO_FEW", error: MERGE_TEXT.refusal.tooFew };

  const byNumber = new Map(chapters.map((c) => [c.number, c]));
  const notOpen = wanted.filter((n) => !byNumber.get(n)?.open);
  if (notOpen.length) return { ok: false, status: 403, code: "NOT_OPEN", error: MERGE_TEXT.refusal.notOpen(notOpen), chapters: notOpen };
  const notReady = wanted.filter((n) => !byNumber.get(n)?.wordReady);
  if (notReady.length) return { ok: false, status: 409, code: "NOT_READY", error: MERGE_TEXT.refusal.notReady(notReady), chapters: notReady };
  return { ok: true, chapters: wanted };
}

/** The chapter number of a deliverable key ("ch3" -> 3), else null. */
export function chapterOfKey(key: string): number | null {
  const m = /^ch(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}
