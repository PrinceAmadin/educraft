import { approvedVersion, type ChapterReviewState, type ReviewVersion } from "@/lib/chapter-review";

/** Where each chapter stands in review, for the Report tab's download and its "what happens next" steps. */
export function reportReviewSummary(chapters: { chapter: number | null; versions: readonly ReviewVersion[]; review: { state: ChapterReviewState } | null }[]): {
  notApproved: number[];
  toFix: number[];
  awaiting: number[];
} {
  const rows = chapters.filter((d) => d.chapter != null) as { chapter: number; versions: readonly ReviewVersion[]; review: { state: ChapterReviewState } | null }[];
  const state = (d: (typeof rows)[number]) => d.review?.state ?? "WRITING";
  return {
    notApproved: rows.filter((d) => !approvedVersion(d.versions)).map((d) => d.chapter),
    // The specialist's turn: an AI draft to correct, a file the COO returned, or changes asked on an approved chapter.
    toFix: rows.filter((d) => ["DRAFT_READY", "RETURNED", "CHANGES_REQUESTED"].includes(state(d))).map((d) => d.chapter),
    // The COO's turn: an uploaded version waits for approval.
    awaiting: rows.filter((d) => ["AWAITING_APPROVAL", "UPDATE_WAITING"].includes(state(d))).map((d) => d.chapter),
  };
}
