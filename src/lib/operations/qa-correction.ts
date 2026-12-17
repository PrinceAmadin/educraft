/**
 * Fixing a chapter while QA reviews a report built from chapters (16 Dec 2026, phase 5). Pure wording and
 * rules; the founder and the COO only (the QA page and its routes are theirs).
 *
 *   1. On the QA page, "Edit a chapter" opens the chapter in HQ's editor (front pages: the Preliminary pages card).
 *   2. Saved as a new version, the chapter is read back and checked as any upload is.
 *   3. "Approve and rebuild": the chapter is approved as a QA correction and the report rebuilt from the chapters.
 *   4. The rebuilt report becomes the version under review; the project stays in QA; the ticks start again.
 *   5. Until the rebuild passes, QA approval is refused, so an out-of-date report can never be delivered.
 */
const LIST = (ns: readonly number[]) => (ns.length === 1 ? `Chapter ${ns[0]}` : `Chapters ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);

export const QA_CORRECTION_TEXT = {
  stale: (chapters: readonly number[]) => `${LIST(chapters)} ${chapters.length === 1 ? "was" : "were"} corrected after this report was built. Rebuild the report, then review the new version before approving.`,
  banner: (chapters: readonly number[]) => `${LIST(chapters)} ${chapters.length === 1 ? "was" : "were"} corrected after this report was built, so the report under review is out of date. Rebuild it to review the corrected report.`,
  editChapter: "Edit a chapter",
  editHint: "Fix a chapter here, save it as a new version, then approve it and the report is rebuilt for you. QA's ticks start again on the new report.",
  frontPages: "Front pages (abstract, acknowledgement, abbreviations)",
  approveInQa: "This is a QA correction: once approved, the complete report is rebuilt from the approved chapters and QA reviews the new version.",
  rebuilding: "Approved. Rebuilding the report from the approved chapters…",
  rebuilt: "The report was rebuilt. QA reviews the new version.",
  rebuildFailed: "The chapter is approved, but the rebuilt report did not pass its quality check. Open the Report tab to see why; QA approval stays closed until a rebuild passes.",
  rebuild: "Rebuild the report",
} as const;

/** Whether a chapter approval right now is a QA correction (the review has started). */
export const isQaCorrection = (projectStatus: string) => projectStatus === "IN_QA_REVIEW";
