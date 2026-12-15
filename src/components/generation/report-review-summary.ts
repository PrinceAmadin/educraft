import { approvedVersion, type ChapterReviewState, type ReviewVersion } from "@/lib/chapter-review";

/** Where each chapter stands in review, for the Report tab's download and its "what happens next" steps. */
export function reportReviewSummary(chapters: { chapter: number | null; versions: readonly ReviewVersion[]; review: { state: ChapterReviewState } | null }[]): {
  notApproved: number[];
} {
  const rows = chapters.filter((d) => d.chapter != null) as { chapter: number; versions: readonly ReviewVersion[]; review: { state: ChapterReviewState } | null }[];
  return {
    notApproved: rows.filter((d) => !approvedVersion(d.versions)).map((d) => d.chapter),
  };
}
