/**
 * A journal paper, built as a Word document.
 *
 * It is the same marks on the page as a report - the same runs, tables, captions, equations and
 * reference list, from the same code in `assemble.ts` - laid out the way a journal expects:
 *
 *   - US Letter, 0.70 inch margins, Times New Roman 10pt single spaced and justified
 *   - a one-column front block: 14pt bold centred title, the authors, the institution, the
 *     corresponding author, the abstract, the keywords
 *   - REAL two-column Word layout (`w:cols`) from Section I onwards, so it reflows when the client
 *     edits it; a borderless table would not
 *   - major headings numbered I, II, III in capitals and centred; lettered subheads A, B in Title
 *     Case; equations numbered (1), (2) in ONE sequence through the paper
 *   - no preliminary pages and no page numbers: the journal supplies its own when it typesets
 *
 * Two things about Word shape the whole file, both learned the hard way:
 *
 *   1. **Page settings do not inherit between sections.** A section that leaves out its page size
 *      and margins comes out A4 with 1 inch margins, whatever the section before it said - so the
 *      paper would change size halfway through. `pubSection` is the only way a section is made
 *      here, and it always spreads the format page settings. Rule PUB2 checks the result.
 *   2. **OOXML has no "span both columns" paragraph.** A table too wide for one column can only be
 *      laid across the page by closing the two-column run, placing it in a one-column CONTINUOUS
 *      section, and reopening two columns after it - which is exactly what Word does for
 *      Columns -> Apply to: this section.
 */

import { ColumnBreak, Document, HeadingLevel, Paragraph, SectionType, Table, TextRun, type ISectionOptions } from "docx";

import {
  blank,
  casedHeading,
  centred,
  dataTable,
  equationTable,
  figureBlock,
  formatFor,
  plain,
  profileFor,
  referencesPages,
  runsFor,
  type AssemblyInput,
  type AssemblyReport,
  type ChapterReport,
  type Ctx,
} from "./assemble";
import { AssemblyError } from "./errors";
import { PUBLICATION_COLUMN_WIDTH, equationNumberText, type FormatProfile } from "./format-profile";
import { parseChapter, type Block } from "./parse-chapter";
import { reportStyles } from "./styles";
import { findPlaceholders, properNounsFrom, renumberEquationRefs } from "./text-rules";

/** Every sentence this builder writes, for the founder to read in one place. */
export const PUBLICATION_ASSEMBLY_TEXT = {
  correspondingAuthor: "Corresponding author",
  abstractHeading: "ABSTRACT",
  keywordsLabel: "Keywords",
  noPaperDetails: "This paper has no title block yet: it needs its authors, institution, abstract and keywords.",
  noSections: "This paper has no sections written yet.",
  notAPublication: "This document is not a journal paper, so it cannot be built as one.",
  wideTable: (label: string) => `Table ${label} is too wide for a column, so it is laid across the page.`,
  notesLeftOut: "The notes block in this section was left out: a paper cites its sources in the text.",
} as const;

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"] as const;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** I, II, III … — the paper numbers its own major headings, not the model. */
export function majorNumber(n: number): string {
  return ROMAN[n - 1] ?? String(n);
}

/** A, B, C … — and its lettered subheads. */
export function subheadLetter(n: number): string {
  return LETTERS[n - 1] ?? String(n);
}

/**
 * A table wider than this cannot sit in one column: `columnWidths` holds every column to at least
 * 700 twips, so past this many columns the table is wider than the 4932 twips a column gives it
 * and it has to go across the page instead.
 */
export const MAX_COLUMN_TABLE_COLUMNS = Math.floor(PUBLICATION_COLUMN_WIDTH / 700);

export function fitsInColumn(block: Extract<Block, { kind: "table" }>): boolean {
  const columns = Math.max(1, block.header.length, ...block.rows.map((r) => r.length));
  return columns <= MAX_COLUMN_TABLE_COLUMNS;
}

/**
 * One section of the paper. EVERY section goes through here, because the page settings have to be
 * repeated on each one (see the note at the top of this file).
 */
function pubSection(p: FormatProfile, columns: 1 | 2, children: ISectionOptions["children"], first = false): ISectionOptions {
  return {
    properties: {
      ...(first ? {} : { type: SectionType.CONTINUOUS }),
      page: { size: p.page.size, margin: p.page.margin },
      // `createColumns` silently discards `children` when `equalWidth` is true, so equal columns
      // are declared by count and space alone - which is what the journal format asks for.
      ...(columns === 2 && p.columns ? { column: { count: p.columns.count, space: p.columns.space, equalWidth: true } } : {}),
    },
    children,
  };
}

/** The title, the authors, the institution, the corresponding author, the abstract, the keywords. */
function frontBlock(input: AssemblyInput, ctx: Ctx): Paragraph[] {
  const paper = input.paper;
  if (!paper) throw new AssemblyError(PUBLICATION_ASSEMBLY_TEXT.noPaperDetails, 409, "PAPER_DETAILS_MISSING");
  const p = ctx.format;
  const sized = (text: string, half: number, extra: { bold?: boolean; italics?: boolean } = {}) =>
    new TextRun({ text, size: half, sizeComplexScript: half, color: "000000", ...extra });

  const out: Paragraph[] = [
    centred([sized(input.title?.trim() || input.projectCode, p.titleSize, { bold: true })]),
    blank(),
    centred([sized(paper.authors.join(", "), p.size)]),
    centred([sized(paper.affiliation, p.affiliationSize, { italics: true })]),
  ];
  if (paper.correspondingEmail?.trim()) {
    out.push(centred([sized(`${PUBLICATION_ASSEMBLY_TEXT.correspondingAuthor}: ${paper.correspondingEmail.trim()}`, p.affiliationSize)]));
  }
  out.push(blank());
  // The abstract heading is not a numbered major heading - I. INTRODUCTION is the first of those -
  // so it is a bold centred line rather than a Heading 1.
  out.push(centred([plain(PUBLICATION_ASSEMBLY_TEXT.abstractHeading, { bold: true })]));
  out.push(new Paragraph({ children: runsFor(paper.abstract, ctx, { prose: true }) }));
  if (paper.keywords.length) {
    out.push(
      new Paragraph({
        children: [
          plain(`${PUBLICATION_ASSEMBLY_TEXT.keywordsLabel}: `, { bold: true, italics: true }),
          ...runsFor(paper.keywords.join(", "), ctx),
        ],
      }),
    );
  }
  return out;
}

/** What a run of content is: the two-column body, or one float laid across the page. */
type Flow = { width: "column" | "page"; items: (Paragraph | Table)[] };

/**
 * The paper sections, as the marks that go on the page, split into runs wherever something is too
 * wide for a column. Numbering runs through the whole paper: Section I, Table 1, Eq. (1).
 */
function paperFlows(input: AssemblyInput, ctx: Ctx): Flow[] {
  const flows: Flow[] = [{ width: "column", items: [] }];
  const add = (item: Paragraph | Table, width: "column" | "page" = "column") => {
    const last = flows[flows.length - 1];
    if (last.width === width) {
      // Word joins two tables that touch into one: keep a paragraph between any two.
      if (item instanceof Table && last.items[last.items.length - 1] instanceof Table) last.items.push(blank());
      last.items.push(item);
      return;
    }
    flows.push({ width, items: [item] });
  };

  let major = 0;
  let subhead = 0;
  let equationNo = 0;
  let tableNo = 0;
  let figureNo = 0;

  for (const section of input.chapters) {
    const parsed = parseChapter(section.text, section.number);
    const sectionReport: ChapterReport = {
      number: section.number,
      title: (parsed.title ?? "").toUpperCase(),
      equations: 0,
      tables: 0,
      figures: 0,
      placeholders: findPlaceholders(section.text),
      warnings: [...parsed.warnings],
    };
    ctx.report.chapters.push(sectionReport);

    // The model own equation numbers map onto the paper running sequence for in-text references.
    const numberMap = new Map<string, string>();
    let ahead = equationNo;
    for (const b of parsed.blocks) {
      if (b.kind !== "equation") continue;
      ahead++;
      if (b.modelNumber && !numberMap.has(b.modelNumber)) numberMap.set(b.modelNumber, equationNumberText(ctx.format, 0, ahead));
    }

    for (let i = 0; i < parsed.blocks.length; i++) {
      const block = parsed.blocks[i];
      switch (block.kind) {
        case "heading": {
          if (block.level === 2) {
            // A major heading: centred, in capitals, numbered I, II, III - so a Heading 1, which is
            // the level the gate judges as centred and capitalised.
            major++;
            subhead = 0;
            const text = `${majorNumber(major)}. ${block.text.toUpperCase()}`;
            if (text !== block.text) ctx.report.headingsRecased++;
            sectionReport.title = text;
            add(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [plain(text, { bold: true })] }));
          } else {
            // A lettered subhead: left, Title Case, bold italic.
            subhead++;
            const cased = casedHeading(block.text, 3, ctx);
            if (cased !== block.text) ctx.report.headingsRecased++;
            add(
              new Paragraph({
                heading: HeadingLevel.HEADING_3,
                children: [plain(`${subheadLetter(subhead)}. ${cased}`, { bold: true, italics: true })],
              }),
            );
          }
          break;
        }
        case "paragraph":
          add(new Paragraph({ children: runsFor(renumberEquationRefs(block.text, numberMap), ctx, { prose: true }) }));
          break;
        case "list":
          for (const item of block.items) {
            add(
              new Paragraph({
                indent: { left: 360, hanging: 360 },
                children: [plain(`${item.marker} `), ...runsFor(renumberEquationRefs(item.text, numberMap), ctx, { prose: true })],
              }),
            );
          }
          break;
        case "equation": {
          const run: { text: string; number: string }[] = [];
          for (let k = i; k < parsed.blocks.length; k++) {
            const b = parsed.blocks[k];
            if (b.kind !== "equation") break;
            equationNo++;
            sectionReport.equations++;
            run.push({ text: b.text, number: equationNumberText(ctx.format, 0, equationNo) });
            i = k;
          }
          add(equationTable(run, ctx));
          break;
        }
        case "table": {
          tableNo++;
          sectionReport.tables++;
          const width = fitsInColumn(block) ? "column" : "page";
          if (width === "page") sectionReport.warnings.push(PUBLICATION_ASSEMBLY_TEXT.wideTable(String(tableNo)));
          for (const item of dataTable(block, String(tableNo), ctx, sectionReport)) add(item, width);
          break;
        }
        case "figure":
          figureNo++;
          sectionReport.figures++;
          for (const item of figureBlock(block, String(figureNo), ctx, sectionReport)) add(item);
          break;
        case "endnotes":
          // A paper cites author-date in the text; there are no notes to place.
          sectionReport.warnings.push(PUBLICATION_ASSEMBLY_TEXT.notesLeftOut);
          break;
      }
    }
  }

  // The reference list closes the paper inside the columns, with no page break before it.
  for (const item of referencesPages(input, ctx, new Set(), { pageBreak: false })) add(item);
  return flows.filter((f) => f.items.length > 0);
}

/**
 * The paper as a Word document. It carries no preliminary pages, no table of contents and no page
 * numbers, so none of the report front matter runs.
 */
export function buildPublicationDocument(input: AssemblyInput): { doc: Document; report: AssemblyReport } {
  const format = formatFor(input);
  if (!format.columns) throw new AssemblyError(PUBLICATION_ASSEMBLY_TEXT.notAPublication, 409, "NOT_A_PUBLICATION");
  if (!input.chapters.length) throw new AssemblyError(PUBLICATION_ASSEMBLY_TEXT.noSections, 409, "NO_SECTIONS");

  const report: AssemblyReport = {
    profile: profileFor(input),
    chapters: [],
    prelimPlaceholders: [],
    etAl: 0,
    dashesFixed: 0,
    headingsRecased: 0,
    equationsAsText: 0,
    references: { style: input.referencingStyle, listedAs: input.referencingStyle, listed: 0, leftOut: 0, unmatchedCitations: [] },
    notes: [],
  };
  const ctx: Ctx = {
    profile: report.profile,
    format,
    report,
    properNouns: properNounsFrom(input.chapters.map((c) => c.text)),
    mode: input.mode,
    thematic: input.thematicTitles,
    placement: input.citationPlacement,
    media: input.media,
    footnotes: false,
    headings: format.headings,
    nalt: false,
  };

  const flows = paperFlows(input, ctx);
  const sections: ISectionOptions[] = [pubSection(format, 1, frontBlock(input, ctx), true)];
  for (let i = 0; i < flows.length; i++) {
    const flow = flows[i];
    const columns: 1 | 2 = flow.width === "page" ? 1 : 2;
    const children = [...flow.items];
    // Balance the columns where the body is about to be interrupted by a full-width float, so it
    // does not leave a short left column against an empty right one.
    if (columns === 2 && flows[i + 1]?.width === "page") children.push(new Paragraph({ children: [new ColumnBreak()] }));
    sections.push(pubSection(format, columns, children as ISectionOptions["children"]));
  }

  const doc = new Document({
    creator: "EduCraft",
    title: input.title ?? input.projectCode,
    styles: reportStyles({ profile: format }),
    sections,
  });
  return { doc, report };
}
