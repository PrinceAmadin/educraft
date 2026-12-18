/**
 * A document's format, as one object: page size, margins, type sizes, spacing, columns, heading
 * case, equation numbering and whether it has preliminary pages. Pure — no docx, no database, no
 * Claude — so the assembly, the quality gate's Layer 1 and `npm run check:publication` all read the
 * same figures (the `src/lib/law/nalt.ts` idiom).
 *
 * Why a profile at all: EduCraft shipped two formats in a week (the FYP standard and NALT law), and
 * both are read back out of Word XML by the gate. A journal paper is the third, and it differs in
 * almost every number — US Letter instead of A4, 0.70in margins instead of 1.0, 10pt single spaced
 * instead of 12pt double, two columns instead of one, and equation numbers that DO carry
 * parentheses, which is the exact opposite of the house rule.
 *
 * The move that makes that safe is to ADD this file rather than change the constants: `FYP_PROFILE`
 * is built FROM the existing exports in styles.ts, so there is one source of truth and nothing to
 * transcribe wrongly, and `check:assembly`'s golden hashes prove an existing report is unmoved.
 *
 * Nothing imports this yet. It is the foundation Appendix A's later steps thread through the
 * assembly, one call site at a time, with the hashes as the gate at every step.
 *
 * Source for the publication numbers: the founder's own
 * `DATA/QUALITY CHECK SYSTEM/EDUCRAFT_STRUCTURAL_QUALITY_v1.1` §3.11, plus his two calls of
 * 26 Nov 2026 — real Word columns (`w:cols`) rather than §3.11's borderless table, so the paper
 * reflows when the client edits it, and author-date citations rather than IEEE numbering.
 */

import { HOUSE_HEADINGS, type HeadingCase, type HeadingProfile } from "@/lib/law/nalt";

import { DOUBLE, FONT_NAME, FOOTNOTE_SIZE, ONE_AND_HALF, PAGE, SINGLE, SIZE, TEXT_WIDTH } from "./styles";

/** Which format a document is built to. The first two are the formats that shipped. */
export const FORMAT_PROFILE_IDS = ["FYP_STANDARD", "ENGINEERING", "PUBLICATION", "ENT", "JOURNAL_SINGLE", "JOURNAL_IEEE"] as const;
export type FormatProfileId = (typeof FORMAT_PROFILE_IDS)[number];

/**
 * How a heading level is cased. The same type the law rules use (`src/lib/law/nalt.ts`), so a
 * format's heading cases and NALT's are one vocabulary that the gate can compare — two spellings of
 * "upper case" in one codebase is the sort of thing that silently stops matching.
 */
export type { HeadingCase, HeadingProfile };

export interface FormatProfile {
  id: FormatProfileId;
  font: string;
  /** Half-points, as Word stores them: 24 = 12pt, 20 = 10pt. */
  size: number;
  titleSize: number;
  captionSize: number;
  affiliationSize: number;
  footnoteSize: number;
  spacing: typeof DOUBLE | typeof SINGLE | typeof ONE_AND_HALF;
  page: { size: { width: number; height: number }; margin: Record<string, number> };
  /** Page width less both margins, in twips: what a full-width table or equation has to fit. */
  textWidth: number;
  /** null = one column. A paper's body runs in two, with `space` twips between them. */
  columns: { count: 2; space: number } | null;
  /** Top, header-rule and bottom borders only: every report and paper since 10 Dec 2026. */
  threeLineTables: boolean;
  headings: HeadingProfile;
  /** "none" = 1.1, 1.1.1 numbering; "roman-letter" = I. INTRODUCTION with A. lettered subheads. */
  headingNumbering: "none" | "roman-letter" | "decimal";
  /** How a paper sets its major headings; a report's are always centred, bold capitals. */
  major: { align: "center" | "left"; case: HeadingCase; bold: boolean };
  /** A journal paper, whatever its columns: its own spacing, captions and equation numbers, and no page numbers. */
  journal: boolean;
  equationNumbers: {
    /** The house rule is NO parentheses (3.1); a publication is the documented exception ((1)). */
    parenthesised: boolean;
    /** Chapter.n restarting each chapter, or one sequence 1..N for the whole document. */
    perChapter: boolean;
    /** How the prose refers to one: "Equation 3.1" or "Eq. (1)". */
    reference: string;
  };
  /** Cover, title page, declaration, certification, dedication, abstract, TOC, the lists. */
  prelims: boolean;
}

/**
 * The format every EduCraft report has been built to. Every value comes from the shipped constants,
 * so this object cannot drift from what the assembly actually does.
 */
export const FYP_PROFILE: FormatProfile = {
  id: "FYP_STANDARD",
  font: FONT_NAME,
  size: SIZE,
  titleSize: SIZE,
  captionSize: SIZE,
  affiliationSize: SIZE,
  footnoteSize: FOOTNOTE_SIZE,
  spacing: DOUBLE,
  page: PAGE,
  textWidth: TEXT_WIDTH,
  columns: null,
  // Every report's tables are three-line: a rule above the header, one under it, one at the foot, nothing
  // else (founder, 10 Dec 2026, from EC-00010's Table 2.1). Until then only Engineering had them and every
  // other report printed a full grid.
  threeLineTables: true,
  // The house rules themselves (`formatting_rules.md` AL2-AL4), which the gate also reads, so a
  // report's format and the rule it is judged by cannot drift apart. A NALT report overrides them
  // through `headingProfileFor`, as it always has; a journal paper has its own below.
  headings: HOUSE_HEADINGS,
  headingNumbering: "none",
  major: { align: "center", case: "upper", bold: true },
  journal: false,
  equationNumbers: { parenthesised: false, perChapter: true, reference: "Equation" },
  prelims: true,
};

/**
 * The ENGINEERING section's report. Since every report took three-line tables (10 Dec 2026) it differs
 * from the standard only in its id, kept so the gate and the logs still name the section.
 */
export const ENGINEERING_PROFILE: FormatProfile = { ...FYP_PROFILE, id: "ENGINEERING", threeLineTables: true };

// ─── The journal paper (§3.11) ───────────────────────────────────────────────

/** US Letter, 8.5 x 11in, in twips. */
const LETTER = { width: 12240, height: 15840 } as const;
/** 0.70in, the margin §3.11 sets on all four sides. */
export const PUBLICATION_MARGIN = 1008;
/** 0.25in between the two columns. */
export const COLUMN_GAP = 360;

export const PUBLICATION_TEXT_WIDTH = LETTER.width - 2 * PUBLICATION_MARGIN;
/** Each equal column. A table or equation in the body has to fit THIS, not the text width. */
export const PUBLICATION_COLUMN_WIDTH = (PUBLICATION_TEXT_WIDTH - COLUMN_GAP) / 2;

export const PUBLICATION_PROFILE: FormatProfile = {
  id: "PUBLICATION",
  font: FONT_NAME,
  size: 20, // 10pt body
  titleSize: 28, // 14pt bold centred title
  captionSize: 18, // 9pt bold centred captions
  affiliationSize: 18, // 9pt italic centred affiliation
  footnoteSize: FOOTNOTE_SIZE,
  spacing: SINGLE,
  page: {
    size: LETTER,
    margin: {
      top: PUBLICATION_MARGIN,
      bottom: PUBLICATION_MARGIN,
      left: PUBLICATION_MARGIN,
      right: PUBLICATION_MARGIN,
      header: 720,
      footer: 720,
      gutter: 0,
    },
  },
  textWidth: PUBLICATION_TEXT_WIDTH,
  columns: { count: 2, space: COLUMN_GAP },
  threeLineTables: true,
  // "I. INTRODUCTION" is centred, bold and upper case; "A. Theoretical basis" is left, bold italic.
  // Capitals for the major headings (I. INTRODUCTION), Title Case for the lettered subheads
  // (A. Theoretical basis). The same shape NALT arrived at, for entirely separate reasons, so it is
  // written out here rather than borrowed from the law rules.
  headings: { h1: "upper", h2: "upper", h3: "title" },
  headingNumbering: "roman-letter",
  major: { align: "center", case: "upper", bold: true },
  journal: true,
  equationNumbers: { parenthesised: true, perChapter: false, reference: "Eq." },
  prelims: false,
};

// ─── The journal layouts (15 Dec 2026) ───────────────────────────────────────
//
// Journals do not share one format (src/lib/publication/journal-rules.ts). PUBLICATION above stays the
// general manuscript, for a paper with no journal chosen; these two follow the confirmed journal.

/** One plain column, double spaced, numbered headings: what most Elsevier and Springer journals take at submission. */
export const JOURNAL_SINGLE_PROFILE: FormatProfile = {
  ...PUBLICATION_PROFILE,
  id: "JOURNAL_SINGLE",
  size: 24,
  titleSize: 32,
  captionSize: 20,
  affiliationSize: 22,
  spacing: DOUBLE,
  page: PAGE,
  textWidth: TEXT_WIDTH,
  columns: null,
  headings: { h1: "sentence", h2: "sentence", h3: "sentence" },
  headingNumbering: "decimal",
  major: { align: "left", case: "sentence", bold: true },
};

/** IEEE's two columns: US Letter, 0.75 inch top, 1 inch bottom, 0.625 inch sides, two 3.5 inch columns. */
export const JOURNAL_IEEE_PROFILE: FormatProfile = {
  ...PUBLICATION_PROFILE,
  id: "JOURNAL_IEEE",
  titleSize: 48,
  captionSize: 16,
  affiliationSize: 18,
  page: { size: LETTER, margin: { top: 1080, bottom: 1440, left: 900, right: 900, header: 720, footer: 720, gutter: 0 } },
  textWidth: LETTER.width - 1800,
  major: { align: "center", case: "upper", bold: false },
};

/** The width a paper's table, figure or equation sits in: one column, or the page when there is one. */
export function columnWidth(p: FormatProfile): number {
  return p.columns ? (p.textWidth - p.columns.space) / 2 : p.textWidth;
}

// ─── The ENT business proposal / feasibility report ──────────────────────────

/**
 * The founder's ENT samples (AgroRoute, ConXtruct, Switchly, Chidinma, Ziyad; Dec 2026): A4, 1 inch
 * margins, Times New Roman 12pt body at 1.5 line spacing, numbered UPPER CASE headings ("1.0
 * BACKGROUND", "1.1 PROBLEM DEFINITION") set left, tables that do not break, a page number in the
 * footer. No preliminary pages: the cover, then the Executive Summary. Headings stay 12pt (the
 * samples' 14pt headings were their only size change; the brief asked for 12 throughout); the
 * cover's lines are 14pt bold.
 */
export const ENT_PROFILE: FormatProfile = {
  ...FYP_PROFILE,
  id: "ENT",
  titleSize: 28,
  spacing: ONE_AND_HALF,
  headings: { h1: "upper", h2: "upper", h3: "upper" },
  prelims: false,
};

export const FORMAT_PROFILES: Record<FormatProfileId, FormatProfile> = {
  FYP_STANDARD: FYP_PROFILE,
  ENGINEERING: ENGINEERING_PROFILE,
  PUBLICATION: PUBLICATION_PROFILE,
  ENT: ENT_PROFILE,
  JOURNAL_SINGLE: JOURNAL_SINGLE_PROFILE,
  JOURNAL_IEEE: JOURNAL_IEEE_PROFILE,
};

/**
 * Which profile a document is built to. The section decides between the two report formats, as it
 * always has; `documentFormat` is a second axis, because a publication exists in every department
 * and so cannot be derived from the section at all.
 */
export function formatProfileFor(input: { section?: string | null; documentFormat?: "REPORT" | "PUBLICATION" | "ENT" | null; paper?: { layout?: "SINGLE" | "IEEE" | null; headingNumbers?: "ARABIC" | "ROMAN" | null } | null }): FormatProfile {
  if (input.documentFormat === "PUBLICATION") {
    const base = input.paper?.layout === "SINGLE" ? JOURNAL_SINGLE_PROFILE : input.paper?.layout === "IEEE" ? JOURNAL_IEEE_PROFILE : PUBLICATION_PROFILE;
    // A journal may set its own heading numbers over its layout's (AJERD: two columns, 1. INTRODUCTION).
    const wanted = input.paper?.headingNumbers === "ARABIC" ? "decimal" : input.paper?.headingNumbers === "ROMAN" ? "roman-letter" : null;
    return wanted && wanted !== base.headingNumbering ? { ...base, headingNumbering: wanted } : base;
  }
  if (input.documentFormat === "ENT") return ENT_PROFILE;
  return input.section === "ENGINEERING" ? ENGINEERING_PROFILE : FYP_PROFILE;
}

// ─── Derived figures, as functions of the profile ────────────────────────────
//
// These were module-level constants computed from TEXT_WIDTH at load time, which is why they could
// not vary by format. As functions they return the identical integers for FYP_PROFILE, which is
// what the golden hashes check.

/** The equation column of the borderless two-column equation table: 85% of the width it sits in. */
export function equationCellWidth(p: FormatProfile): number {
  const within = columnWidth(p);
  return Math.round(within * 0.85);
}

/** The number column beside it. */
export function equationNumberCellWidth(p: FormatProfile): number {
  const within = columnWidth(p);
  return within - equationCellWidth(p);
}

/** How an equation number is written in the number cell: "3.1" or "(1)". */
export function equationNumberText(p: FormatProfile, chapter: number, n: number): string {
  if (p.equationNumbers.perChapter) return `${chapter}.${n}`;
  return p.equationNumbers.parenthesised ? `(${n})` : String(n);
}

/** How the prose refers to it: "Equation 3.1" or "Eq. (1)". */
export function equationReference(p: FormatProfile, chapter: number, n: number): string {
  return `${p.equationNumbers.reference} ${equationNumberText(p, chapter, n)}`;
}

/** Every type size a document of this format may legally use, for the gate's F3 allow-set. */
export function allowedSizes(p: FormatProfile, opts: { footnotes?: boolean } = {}): number[] {
  const sizes = new Set<number>([p.size, p.titleSize, p.captionSize, p.affiliationSize]);
  if (opts.footnotes) sizes.add(p.footnoteSize);
  return [...sizes].sort((a, b) => a - b);
}

/** Every sentence this module writes about a format, for the founder to read in one place. */
export const FORMAT_PROFILE_TEXT = {
  publicationSummary:
    "A journal paper: US Letter, 0.70 inch margins, Times New Roman 10pt single spaced and justified, in two columns from Section I onwards, with a 14pt bold centred title. It has no preliminary pages and no page numbering: a journal supplies its own.",
  /** Why a publication's equation numbers break the house rule. */
  equationException:
    "A publication numbers its equations (1), (2), (3) with parentheses and in one sequence for the whole paper. That is the documented exception to EduCraft's rule that equation numbers never carry parentheses, which applies to reports.",
  /** The trap that made this a profile rather than a branch. */
  pageInheritance:
    "Page size and margins do NOT inherit between Word sections: a section whose properties leave them out comes out A4 with 1 inch margins, whatever the section before it said. Every section of a publication must therefore carry the same page settings, or the paper changes size halfway through and the margin checks read a mixture.",
} as const;
