/**
 * The ENT business proposal / feasibility report order (founder, 8 Dec 2026).
 * ENT-PROJ and BIZ-PROP were merged into one service (BIZ-PROP); its form
 * asks first whether the student already has a business idea. With none, they
 * start at the topic stage (₦2,500, credited to the report). With one, the form
 * collects what the report is built from, in the order the ENT template and
 * the founder's sample reports use (cover, the business, the money, people).
 *
 * Pure: the form, the validation, the admin's intake view and the ENT writing
 * pipeline read these keys. No word count: the samples run 4,000 to 7,700
 * words, set by the template, not by the student.
 */

export const ENT_SERVICE_CODE = "BIZ-PROP";
export const ENT_TEMPLATE = "academic_ent";

/** The cover's first line: "A BUSINESS PROPOSAL ON" or "A FEASIBILITY REPORT ON". */
export const ENT_COVER_WORDINGS = [
  { value: "PROPOSAL", label: "Business proposal", cover: "A BUSINESS PROPOSAL ON" },
  { value: "FEASIBILITY", label: "Feasibility report", cover: "A FEASIBILITY REPORT ON" },
] as const;

export type EntCoverWording = (typeof ENT_COVER_WORDINGS)[number]["value"];

export const ENT_FUNDING_SOURCES = ["Personal savings", "Grant", "Bank loan", "Investors", "Family and friends"] as const;

export const ENT_TEXT = {
  hasIdeaQuestion: "Do you already have a business idea?",
  hasIdeaYes: "Yes, I have one",
  hasIdeaNo: "No, help me find one",
  noIdeaTitle: "First, we find your business idea",
  noIdeaBody:
    "We send you three business ideas that fit your course and your city, for ₦2,500. The ₦2,500 comes off your report when you order it.",
  noIdeaAction: "Get business ideas",
  noIdeaRefusal: "Start with the business idea stage first, or choose \"Yes, I have one\".",
} as const;

/** The topic stage, opened for an ENT report (the idea stage). */
export const ENT_IDEA_STAGE_HREF = `/intake/TOPIC?intended=${ENT_SERVICE_CODE}`;

export function entCoverLine(wording: string | null | undefined): string {
  return ENT_COVER_WORDINGS.find((w) => w.value === wording)?.cover ?? ENT_COVER_WORDINGS[0].cover;
}
