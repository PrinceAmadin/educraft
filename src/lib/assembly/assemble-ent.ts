/**
 * An ENT business proposal or feasibility report, built as a Word document.
 *
 * The same runs and tables as a report (`assemble.ts`), laid out the way the founder's ENT samples
 * are (AgroRoute, ConXtruct, Switchly, Chidinma, Ziyad):
 *
 *   - a cover of centred bold lines: A BUSINESS PROPOSAL / ON / NAME: SUBTITLE / PREPARED BY /
 *     NAME / (MATRIC) / DEPARTMENT / UNIVERSITY / MONTH, YEAR, on its own page with no number
 *   - then straight into the EXECUTIVE SUMMARY: no certification, no contents, no references
 *   - numbered UPPER CASE headings set left (1.0 BACKGROUND, 1.1 PROBLEM DEFINITION); the summary
 *     and the conclusion centred
 *   - A4, 1 inch margins, Times New Roman 12pt justified at 1.5 lines; tables that never break
 *     across a page; a page number centred in the footer, from 1 on the first page after the cover
 *
 * The text arrives with its tables already placed by `placeTables` (ent-rules.ts), as
 * "Table 2.1: caption" and pipe rows, so the builder only lays out what it is given.
 */

import { AlignmentType, Document, Footer, HeadingLevel, ImageRun, NumberFormat, PageNumber, Paragraph, SectionType, TextRun, type ISectionOptions } from "docx";
import { logoBox, type EntLogo } from "@/lib/ent/ent-logo-image";

import { blank, dataTable, formatFor, plain, profileFor, runsFor, type AssemblyInput, type AssemblyReport, type ChapterReport, type Ctx } from "./assemble";
import { AssemblyError } from "./errors";
import { parseChapter } from "./parse-chapter";
import { BLACK, FONT, STYLE, reportStyles } from "./styles";
import { properNounsFrom } from "./text-rules";

/** Every sentence this builder writes, for the founder to read in one place. */
export const ENT_ASSEMBLY_TEXT = {
  notEnt: "This document is not an ENT report, so it cannot be built as one.",
  noText: "This report has no text written yet.",
  noCover: "This report has no cover yet.",
  leftOut: (kind: string) => `A ${kind} in the text was left out: an ENT report carries only its headings, prose and tables.`,
} as const;

/** Paragraph spacing, in twips, measured from the samples: 6pt after a paragraph, more round a heading. */
export const ENT_LAYOUT = {
  coverLine: { after: 120 },
  /** The gaps the samples leave between the cover's groups (title, author, institution, date). */
  coverGap: 960,
  coverTop: 1200,
  h1: { before: 240, after: 120 },
  h2: { before: 200, after: 100 },
  body: { before: 0, after: 120 },
  listItem: { before: 0, after: 60 },
} as const;

const CENTRED_HEADINGS = new Set(["EXECUTIVE SUMMARY", "CONCLUSION"]);

/** "[H1]" for a main heading and "[H2]" for a subsection, as the writer marks them, in the parser's levels. */
function toParserMarkup(text: string): string {
  return text.replace(/^\s*\[H2\]/gm, "[H3]").replace(/^\s*\[H1\]/gm, "[H2]");
}

function coverChildren(lines: string[], size: number, logo: EntLogo | null): Paragraph[] {
  // Which lines start a new group on the page, with space above: the title, "PREPARED BY", the department, the date.
  const gapBefore = new Set([2, 3, 6, 8]);
  // The school's logo first, centred, as in the samples; the title then sits closer below it.
  const logoParagraph = logo
    ? [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: ENT_LAYOUT.coverLine.after * 2 },
          keepNext: true,
          children: [new ImageRun({ type: logo.type, data: logo.data, transformation: logoBox(logo.width, logo.height), altText: { name: "School logo", title: "School logo", description: logo.label } })],
        }),
      ]
    : [];
  return [...logoParagraph, ...lines.map(
    (line, i) =>
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { ...ENT_LAYOUT.coverLine, line: 360, before: i === 0 ? (logo ? ENT_LAYOUT.coverGap / 2 : ENT_LAYOUT.coverTop) : gapBefore.has(i) ? ENT_LAYOUT.coverGap / 2 : 0 },
        keepNext: i < lines.length - 1,
        children: [new TextRun({ text: line, bold: true, size, sizeComplexScript: size, font: FONT, color: BLACK })],
      }),
  )];
}

function pageNumberFooter(size: number): Footer {
  return new Footer({
    children: [
      new Paragraph({
        style: STYLE.pageNumber.id,
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size, color: BLACK })],
      }),
    ],
  });
}

/**
 * The report as a Word document. `input.chapters[0].text` is the whole report with its tables
 * placed; `cover` is the cover's lines (entCoverLines).
 */
export function buildEntDocument(input: AssemblyInput, cover: string[], logo: EntLogo | null = null): { doc: Document; report: AssemblyReport } {
  const format = formatFor(input);
  if (format.id !== "ENT") throw new AssemblyError(ENT_ASSEMBLY_TEXT.notEnt, 409, "NOT_ENT");
  const text = input.chapters[0]?.text?.trim() ?? "";
  if (!text) throw new AssemblyError(ENT_ASSEMBLY_TEXT.noText, 409, "NO_TEXT");
  if (!cover.length) throw new AssemblyError(ENT_ASSEMBLY_TEXT.noCover, 409, "NO_COVER");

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
    properNouns: properNounsFrom([text]),
    mode: null,
    thematic: input.thematicTitles,
    placement: null,
    media: input.media,
    footnotes: false,
    headings: format.headings,
    nalt: false,
  };

  const parsed = parseChapter(toParserMarkup(text), null);
  const sectionReport: ChapterReport = { number: 1, title: input.title, equations: 0, tables: 0, figures: 0, placeholders: [], warnings: [...parsed.warnings] };
  report.chapters.push(sectionReport);

  const body: ISectionOptions["children"][number][] = [];
  const add = (item: ISectionOptions["children"][number]) => {
    // Word joins two tables that touch into one: keep a paragraph between any two.
    const last = body[body.length - 1];
    if (last && !(last instanceof Paragraph) && !(item instanceof Paragraph)) body.push(blank());
    body.push(item);
  };
  const line = format.spacing.line;

  for (const block of parsed.blocks) {
    switch (block.kind) {
      case "heading": {
        const upper = block.text.replace(/\s+/g, " ").trim().toUpperCase();
        if (upper !== block.text) report.headingsRecased++;
        const main = block.level === 2;
        add(
          new Paragraph({
            heading: main ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
            alignment: main && CENTRED_HEADINGS.has(upper) ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { ...(main ? ENT_LAYOUT.h1 : ENT_LAYOUT.h2), line },
            keepNext: true,
            children: [plain(upper, { bold: true })],
          }),
        );
        break;
      }
      case "paragraph":
        add(new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: { ...ENT_LAYOUT.body, line }, children: runsFor(block.text, ctx, { prose: true }) }));
        break;
      case "list":
        for (const item of block.items) {
          const marker = /^[-–•▪◦*]$/.test(item.marker) ? "•" : item.marker;
          add(
            new Paragraph({
              alignment: AlignmentType.JUSTIFIED,
              indent: { left: 360, hanging: 360 },
              spacing: { ...ENT_LAYOUT.listItem, line },
              children: [plain(`${marker}\t`), ...runsFor(item.text, ctx, { prose: true })],
              tabStops: [{ type: "left", position: 360 }],
            }),
          );
        }
        break;
      case "table": {
        sectionReport.tables++;
        const label = /Table\s+(\d+\.\d+)/i.exec(block.caption ?? "")?.[1] ?? String(sectionReport.tables);
        for (const item of dataTable(block, label, ctx, sectionReport)) add(item);
        break;
      }
      case "figure":
        sectionReport.warnings.push(ENT_ASSEMBLY_TEXT.leftOut("figure"));
        break;
      case "equation":
        sectionReport.warnings.push(ENT_ASSEMBLY_TEXT.leftOut("equation"));
        break;
      case "endnotes":
        sectionReport.warnings.push(ENT_ASSEMBLY_TEXT.leftOut("notes block"));
        break;
    }
  }

  const page = { size: format.page.size, margin: format.page.margin };
  const doc = new Document({
    creator: "EduCraft",
    title: input.title,
    styles: reportStyles({ profile: format }),
    sections: [
      // The cover: its own page, no number.
      { properties: { page }, children: coverChildren(cover, format.titleSize, logo) },
      {
        properties: { type: SectionType.NEXT_PAGE, page: { ...page, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
        footers: { default: pageNumberFooter(format.size) },
        children: body as ISectionOptions["children"],
      },
    ],
  });
  return { doc, report };
}
