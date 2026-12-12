/**
 * Merged chapter downloads, staff and specialist side: which chapters may be picked together.
 * Kept out of chapter-merge.ts because the client's page loads that file and must not carry
 * the chapter review rules. Pure: no database.
 */
import { approvedVersion, currentVersion, isAiDraft, isWordFile, type ReviewVersion } from "@/lib/chapter-review";
import { mergeRuns } from "@/lib/chapter-merge";

/** A chapter item as the Documents tabs hold it (staff and specialists). */
export interface ReviewedChapterItem {
  kind: string;
  chapter: number | null;
  archived?: boolean;
  review: unknown;
  versions: readonly (Pick<ReviewVersion, "submittedByRole" | "version" | "status" | "releaseNo" | "fileName"> & { readback: { blocking: readonly unknown[] } | null })[];
}

/**
 * The ranges staff and specialists may pick (12 Dec 2026, founder): only chapters that are written.
 * latest = each chapter's newest file, approved or not; approved = chapters with an approved version.
 * An upload the reader could not carry is left out until it is fixed (the file itself still downloads).
 */
export function reviewedRuns(items: readonly ReviewedChapterItem[]): { latest: number[][]; approved: number[][] } {
  const chapters = items.filter((d) => d.kind === "CHAPTER" && d.chapter != null && !d.archived && d.review != null);
  return {
    latest: mergeRuns(
      chapters.map((d) => {
        const v = currentVersion(d.versions);
        return { number: d.chapter as number, open: v != null, wordReady: v != null && isWordFile(v.fileName) && (isAiDraft(v) || !v.readback?.blocking.length) };
      }),
    ),
    approved: mergeRuns(chapters.map((d) => ({ number: d.chapter as number, open: approvedVersion(d.versions) != null, wordReady: true }))),
  };
}
