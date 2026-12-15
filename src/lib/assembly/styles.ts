/**
 * Phase D7: every style the assembled report uses, from
 * prompts/shared/formatting_rules.md (FYP_STANDARD). Times New Roman 12pt
 * black for body AND headings (F1-F5: nothing is 14pt, not even the unused
 * built-in Title / Heading 4-6 / footnote styles), line spacing exactly 2.0
 * (Word's "Double": 480, auto) with 0pt before and after everywhere (S1-S5),
 * no first-line indent (P1), justified body (AL1).
 */

import { AlignmentType, LineRuleType, type IStylesOptions } from "docx";

import type { FormatProfile } from "./format-profile";

export const FONT_NAME = "Times New Roman";
export const FONT = { ascii: FONT_NAME, hAnsi: FONT_NAME, cs: FONT_NAME, eastAsia: FONT_NAME };
/** 12pt, in half-points. */
export const SIZE = 24;
/** 10pt: NALT's footnote size, and the size the benchmark long essay sets its 446 footnotes at. */
export const FOOTNOTE_SIZE = 20;
export const BLACK = "000000";

/** S1-S5: exactly 2.0, nothing before or after. */
export const DOUBLE = { line: 480, lineRule: LineRuleType.AUTO, before: 0, after: 0 } as const;
/** Table cells may use single spacing so a table fits on one page (the S exception). */
export const SINGLE = { line: 240, lineRule: LineRuleType.AUTO, before: 0, after: 0 } as const;
/** 1.5 lines: the ENT business proposal's body (the founder's samples). */
export const ONE_AND_HALF = { line: 360, lineRule: LineRuleType.AUTO, before: 0, after: 0 } as const;

/** A4 with 1.0 inch margins (MG1-MG4). */
export const PAGE = {
  size: { width: 11906, height: 16838 },
  margin: { top: 1440, bottom: 1440, left: 1440, right: 1440, header: 720, footer: 720, gutter: 0 },
} as const;
/** The text width between the margins, in twips: where right-aligned tab stops go. */
export const TEXT_WIDTH = PAGE.size.width - PAGE.margin.left - PAGE.margin.right;

/** Style ids used in the document. The Lists of Tables and Figures are TOC fields over the caption style NAMES. */
export const STYLE = {
  tableCaption: { id: "TableCaption", name: "Table Caption" },
  figureCaption: { id: "FigureCaption", name: "Figure Caption" },
  tableText: { id: "TableText", name: "Table Text" },
  reference: { id: "Reference", name: "Reference" },
  /**
   * A primary-source entry: a case, a statute, a treaty or a resolution, in a law
   * report's LIST OF CASES, LIST OF STATUTES and the PRIMARY SOURCES part of its
   * bibliography. It looks exactly like a reference entry, but it is NOT one: the
   * R rules judge the alphabetical order and the duplicates of the reference list,
   * and a case that appears both in the list of cases and in the bibliography is
   * NALT working as intended, not a duplicate reference.
   */
  sourceEntry: { id: "SourceEntry", name: "Source Entry" },
  pageNumber: { id: "PageNumber", name: "Page Number Footer" },
  equation: { id: "EquationLine", name: "Equation" },
  prelimText: { id: "PrelimCentred", name: "Preliminary Centred" },
  /**
   * The abstract's body: single spaced, justified. NALT ("the one-page un-paragraphed abstract must be the
   * same font with the body of the essay but in single line spacing") and the professor-corrected law
   * benchmark both set it at 1.0; the founder asked for it on every report (2 Dec 2026). S1 exempts it.
   */
  abstractText: { id: "AbstractText", name: "Abstract Text" },
} as const;

/** Styles allowed a line spacing other than the document's (the formatting rule S1 skips them). */
export const SINGLE_SPACED_STYLE_IDS: ReadonlySet<string> = new Set(["AbstractText"]);

const run = { font: FONT, size: SIZE, sizeComplexScript: SIZE, color: BLACK } as const;

/**
 * The body run of a given format. For `FYP_PROFILE` this is the `run` above, value for value,
 * which is what `check:assembly`'s golden hashes prove; a journal paper's is 10pt.
 */
type StyleFields = Pick<FormatProfile, "font" | "size" | "captionSize" | "footnoteSize" | "spacing" | "textWidth"> & Partial<Pick<FormatProfile, "major" | "journal">>;

function runOf(p: StyleFields) {
  return { font: { ascii: p.font, hAnsi: p.font, cs: p.font, eastAsia: p.font }, size: p.size, sizeComplexScript: p.size, color: BLACK } as const;
}

function heading(level: 1 | 2 | 3, p: StyleFields) {
  return {
    run: { ...runOf(p), bold: p.major?.bold ?? true, italics: false },
    paragraph: {
      alignment: level === 1 && p.major?.align !== "left" ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: p.spacing,
      indent: { left: 0, firstLine: 0 },
      keepNext: true,
      keepLines: true,
      outlineLevel: level - 1,
    },
  };
}

/** The same body look for a built-in style the document never uses, so none is left at another size. */
function plainBuiltInOf(p: StyleFields) {
  return { run: { ...runOf(p) }, paragraph: { spacing: p.spacing } };
}

/**
 * `footnotes: true` (MODE_C, a NALT or doctrinal Law report) sets the footnote
 * styles to NALT's 10pt, single spaced. Every other report leaves them at 12pt,
 * where they are never rendered, so F3's "nothing is any other size" still holds.
 */
/**
 * The fields of the FYP format that the styles need, from this module's own constants. It is the
 * same format `FYP_PROFILE` describes — both are built from the constants above, so they cannot
 * drift, and `check:publication` asserts field by field that they agree. It is declared here rather
 * than imported so the dependency stays one way: `format-profile.ts` reads `styles.ts`, never the
 * reverse.
 */
export const FYP_STYLE_DEFAULTS = {
  font: FONT_NAME,
  size: SIZE,
  captionSize: SIZE,
  footnoteSize: FOOTNOTE_SIZE,
  spacing: DOUBLE,
  textWidth: TEXT_WIDTH,
} as const;

/**
 * "APPENDIX A: TITLE" (10 Dec 2026): Heading 1's look and outline level, under its own name so the
 * List of Appendices can be a TOC field over it (LA2) while the Table of Contents still reads it as a
 * first-level heading. Only a report with appendices carries the style.
 */
export const APPENDIX_HEADING_STYLE = { id: "AppendixHeading", name: "Appendix Heading" } as const;

export function reportStyles(opts: { footnotes?: boolean; profile?: FormatProfile; appendices?: boolean } = {}): IStylesOptions {
  const p = opts.profile ?? FYP_STYLE_DEFAULTS;
  const run = runOf(p);
  const DOUBLE = p.spacing;
  const TEXT_WIDTH = p.textWidth;
  const plainBuiltIn = plainBuiltInOf(p);
  const captionRun = { ...run, size: p.captionSize, sizeComplexScript: p.captionSize };
  const footnoteRun = opts.footnotes ? { ...run, size: p.footnoteSize, sizeComplexScript: p.footnoteSize } : { ...run };
  return {
    default: {
      document: {
        run: { ...run },
        paragraph: { spacing: DOUBLE, alignment: AlignmentType.JUSTIFIED, indent: { left: 0, firstLine: 0 } },
      },
      heading1: heading(1, p),
      heading2: heading(2, p),
      heading3: heading(3, p),
      heading4: { ...plainBuiltIn, run: { ...run, bold: true } },
      heading5: { ...plainBuiltIn, run: { ...run, bold: true } },
      heading6: { ...plainBuiltIn, run: { ...run, bold: true } },
      title: { run: { ...run, bold: true }, paragraph: { spacing: DOUBLE, alignment: AlignmentType.CENTER } },
      listParagraph: plainBuiltIn,
      // MODE_C page footnotes (NALT and doctrinal Law). NALT: "The footnote automatically converts
      // into font size 10; but the font face may have to be converted manually into Times New Roman."
      // Single spaced and left aligned, as the benchmark long essay sets them. A report with no
      // footnotes never renders this style, so it is safe to set for every report.
      footnoteText: {
        run: footnoteRun,
        paragraph: opts.footnotes ? { spacing: SINGLE, alignment: AlignmentType.LEFT, indent: { left: 0, firstLine: 0 } } : { spacing: DOUBLE },
      },
      footnoteTextChar: { run: footnoteRun },
      footnoteReference: { run: { ...footnoteRun, superScript: true } },
      endnoteText: plainBuiltIn,
      endnoteTextChar: { run: { ...run } },
      hyperlink: { run: { color: BLACK, underline: {} } },
    },
    paragraphStyles: [
      ...(opts.appendices
        ? [{ id: APPENDIX_HEADING_STYLE.id, name: APPENDIX_HEADING_STYLE.name, basedOn: "Heading1", next: "Normal", quickFormat: true, ...heading(1, p) }]
        : []),
      // TOC entries: Word writes them from these styles when it updates the field. A right tab at the
      // margin with NO leader (TOC5: no dotted lines); level 2 and 3 indented.
      ...[1, 2, 3].map((level) => ({
        id: `TOC${level}`,
        name: `toc ${level}`,
        basedOn: "Normal",
        next: "Normal",
        uiPriority: 39,
        run: { ...run, bold: false },
        paragraph: {
          alignment: AlignmentType.LEFT,
          spacing: DOUBLE,
          indent: { left: (level - 1) * 360, right: 720, hanging: 0 },
          rightTabStop: TEXT_WIDTH,
        },
      })),
      {
        id: "TableofFigures",
        name: "table of figures",
        basedOn: "Normal",
        next: "Normal",
        run: { ...run },
        paragraph: { alignment: AlignmentType.LEFT, spacing: DOUBLE, indent: { left: 0, right: 720 }, rightTabStop: TEXT_WIDTH },
      },
      // T6/T7: caption ABOVE the table, centred, kept with the table.
      {
        id: STYLE.tableCaption.id,
        name: STYLE.tableCaption.name,
        basedOn: "Normal",
        next: "Normal",
        quickFormat: true,
        run: { ...captionRun, bold: true },
        paragraph: { alignment: AlignmentType.CENTER, spacing: DOUBLE, keepNext: true, keepLines: true },
      },
      // FG2/FG3: caption BELOW the figure, centred.
      {
        id: STYLE.figureCaption.id,
        name: STYLE.figureCaption.name,
        basedOn: "Normal",
        next: "Normal",
        quickFormat: true,
        run: { ...captionRun, bold: true },
        paragraph: { alignment: AlignmentType.CENTER, spacing: DOUBLE, keepLines: true },
      },
      {
        id: STYLE.tableText.id,
        name: STYLE.tableText.name,
        basedOn: "Normal",
        next: STYLE.tableText.id,
        // A journal paper sets its table text at the caption size (9pt), as the accepted papers do; a report keeps the body size.
        run: "journal" in p && p.journal ? { ...captionRun } : { ...run },
        paragraph: { alignment: AlignmentType.LEFT, spacing: SINGLE, indent: { left: 0, firstLine: 0 } },
      },
      // R3: hanging indent, 0.5 inch.
      {
        id: STYLE.reference.id,
        name: STYLE.reference.name,
        basedOn: "Normal",
        next: STYLE.reference.id,
        run: { ...run },
        paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: DOUBLE, indent: { left: 720, hanging: 720 } },
      },
      // The same look as a reference entry, for a law report's primary sources.
      {
        id: STYLE.sourceEntry.id,
        name: STYLE.sourceEntry.name,
        basedOn: "Normal",
        next: STYLE.sourceEntry.id,
        run: { ...run },
        paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: DOUBLE, indent: { left: 720, hanging: 720 } },
      },
      // PN4: page numbers centred in the footer.
      {
        id: STYLE.pageNumber.id,
        name: STYLE.pageNumber.name,
        basedOn: "Normal",
        run: { ...run },
        paragraph: { alignment: AlignmentType.CENTER, spacing: SINGLE, indent: { left: 0, firstLine: 0 } },
      },
      {
        id: STYLE.equation.id,
        name: STYLE.equation.name,
        basedOn: "Normal",
        run: { ...run },
        paragraph: { alignment: AlignmentType.CENTER, spacing: DOUBLE, keepLines: true },
      },
      {
        id: STYLE.abstractText.id,
        name: STYLE.abstractText.name,
        basedOn: "Normal",
        next: STYLE.abstractText.id,
        run: { ...run },
        paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: SINGLE, indent: { left: 0, firstLine: 0 } },
      },
      {
        id: STYLE.prelimText.id,
        name: STYLE.prelimText.name,
        basedOn: "Normal",
        run: { ...run },
        paragraph: { alignment: AlignmentType.CENTER, spacing: DOUBLE },
      },
    ],
  };
}
