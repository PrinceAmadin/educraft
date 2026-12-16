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

import { AlignmentType, Document, HeadingLevel, ImageRun, LevelFormat, Paragraph, SectionType, Table, TextRun, type ISectionOptions } from "docx";

import {
  blank,
  casedHeading,
  centred,
  dataTable,
  equationTable,
  formatFor,
  plain,
  profileFor,
  runsFor,
  tableCaptionText,
  type AssemblyInput,
  type AssemblyReport,
  type ChapterReport,
  type Ctx,
} from "./assemble";
import { AssemblyError } from "./errors";
import { PUBLICATION_COLUMN_WIDTH, columnWidth, equationNumberText, type FormatProfile } from "./format-profile";
import { apaCitations, apaReference, ieeeReference, numberCitations, vancouverReference } from "./journal-citations";
import { parseChapter, type Block } from "./parse-chapter";
import { STYLE, reportStyles } from "./styles";
import { METHODS_HEADING } from "@/lib/publication/journal-rules";
import type { DocReference } from "@/lib/research-references-doc";
import { citedReferences, findPlaceholders, properNounsFrom, renumberEquationRefs, sentenceCase } from "./text-rules";

/** Every sentence this builder writes, for the founder to read in one place. */
export const PUBLICATION_ASSEMBLY_TEXT = {
  correspondingAuthor: "Corresponding author",
  abstractHeading: "ABSTRACT",
  abstractLabel: "ABSTRACT: ",
  keywordsLabel: "KEYWORDS: ",
  referencesHeading: "REFERENCES",
  pictureMissing: (n: number) => `Figure ${n}: the picture could not be loaded, so a placeholder stands in its place.`,
  noCaption: (n: number) => `Figure ${n} had no caption; one was made.`,
  noPaperDetails: "This paper has no title block yet: it needs its authors, institution, abstract and keywords.",
  noSections: "This paper has no sections written yet.",
  notAPublication: "This document is not a journal paper, so it cannot be built as one.",
  wideTable: (label: string) => `Table ${label} is too wide for a column, so it is laid across the page.`,
  wideFigure: (n: number) => `Figure ${n} is wide, so it is laid across the page where it can be read.`,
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

export function fitsInColumn(block: Extract<Block, { kind: "table" }>, p?: FormatProfile): boolean {
  const columns = Math.max(1, block.header.length, ...block.rows.map((r) => r.length));
  return columns <= (p ? Math.floor(columnWidth(p) / 700) : MAX_COLUMN_TABLE_COLUMNS);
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

/**
 * The founder's accepted journal papers (Pubilication papers/, Sept 2026), measured from their Word
 * files: what every paragraph kind carries, in twips. A paper set with 0 before and 0 after everywhere
 * reads as one block (the first HQ paper, EC-00035, 3 Dec 2026), so every kind states its own.
 */
export const JOURNAL_LAYOUT = {
  title: { after: 160 },
  authorLine: { after: 40 },
  affiliation: { after: 40 },
  frontGap: { after: 160 },
  abstract: { before: 0, after: 120 },
  keywords: { before: 0, after: 200 },
  major: { before: 240, after: 120 },
  subhead: { before: 160, after: 80 },
  body: { before: 0, after: 120 },
  /** Every paragraph after a section's first is indented 0.2 inch, as the accepted papers set them. */
  paragraphIndent: 288,
  listItem: { before: 0, after: 60 },
  picture: { before: 80, after: 40 },
  figureCaption: { before: 20, after: 140 },
  reference: { before: 0, after: 60 },
  /** The accepted papers hold every figure inside its column, 2.3 to 3.8 inches wide. */
  figureMaxWidthPx: 320,
  figureMaxHeightPx: 300,
  /**
   * A wide figure squeezed into a column cannot be read (EC-00035's PRISMA and architecture diagrams,
   * 3 Dec 2026), so it is laid across the page instead, as journals do with two-column figures.
   */
  wideFigureMaxWidthPx: 624,
  wideFigureMaxHeightPx: 336,
  wideFigureRatio: 1.2,
  /** [1], [2] hanging 0.3 inch, as the accepted papers number their reference lists. */
  referenceIndent: 432,
} as const;

const REFERENCE_NUMBERING = "journal-references";

/** The title, the authors, the institution, the corresponding author, the abstract, the keywords. */
function frontBlock(input: AssemblyInput, ctx: Ctx): Paragraph[] {
  const paper = input.paper;
  if (!paper) throw new AssemblyError(PUBLICATION_ASSEMBLY_TEXT.noPaperDetails, 409, "PAPER_DETAILS_MISSING");
  const p = ctx.format;
  const L = JOURNAL_LAYOUT;
  const ieee = paper.layout === "IEEE";
  const sized = (text: string, half: number, extra: { bold?: boolean; italics?: boolean } = {}) =>
    new TextRun({ text, size: half, sizeComplexScript: half, color: "000000", ...extra });
  const line = (children: (TextRun | ReturnType<typeof runsFor>[number])[], spacing: { before?: number; after?: number }) =>
    new Paragraph({ alignment: AlignmentType.CENTER, spacing, children });

  const out: Paragraph[] = [
    line([sized(input.title?.trim() || input.projectCode, p.titleSize, { bold: !ieee })], L.title),
    line([sized(paper.authors.join(", "), p.size)], L.authorLine),
    line([sized(paper.affiliation, p.affiliationSize, { italics: true })], L.affiliation),
  ];
  if (paper.correspondingEmail?.trim()) {
    out.push(line([sized(`${PUBLICATION_ASSEMBLY_TEXT.correspondingAuthor}: ${paper.correspondingEmail.trim()}`, p.affiliationSize, { italics: true })], L.affiliation));
  }
  out.push(new Paragraph({ spacing: L.frontGap, children: [] }));
  // ABSTRACT: and KEYWORDS: run in, bold, on justified paragraphs, as the accepted papers set them.
  // A structured abstract is one paragraph per part, its label run in, when the journal asks for one.
  const parts = paper.abstractParts?.length ? paper.abstractParts : [{ label: "", text: paper.abstract }];
  parts.forEach((part, i) =>
    out.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: L.abstract,
        children: [
          ...(i === 0 ? [plain(PUBLICATION_ASSEMBLY_TEXT.abstractLabel, { bold: true })] : []),
          ...(part.label ? [plain(`${part.label}: `, { bold: true })] : []),
          ...runsFor(ctxCitations(ctx)(part.text), ctx, { prose: true }),
        ],
      }),
    ),
  );
  if (paper.keywords.length) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: L.keywords,
        children: [plain(PUBLICATION_ASSEMBLY_TEXT.keywordsLabel, { bold: true }), ...runsFor(paper.keywords.join(", "), ctx)],
      }),
    );
  }
  return out;
}

type JournalCtx = Ctx & {
  cite?: (text: string) => string;
  /** The works in the order they were first cited, for a numbered list. */
  citeOrder?: () => readonly DocReference[];
};

/** The same citation style in a table's cells, a caption and a source line as in the text. */
function withCitations<B extends Block>(block: B, cite: (t: string) => string): B {
  const b = { ...block } as Record<string, unknown>;
  for (const k of ["caption", "source"]) if (typeof b[k] === "string") b[k] = cite(b[k] as string);
  if (Array.isArray(b.rows)) b.rows = (b.rows as string[][]).map((r) => r.map(cite));
  return b as unknown as B;
}
/** How this paper writes a citation: the accepted papers' form unless the journal's style says otherwise. */
const ctxCitations = (ctx: JournalCtx) => ctx.cite ?? journalCitations;

/**
 * In-text citations the way the accepted papers write them: "(Holma and Toskala, 2010)", never "&".
 * Only an ampersand between two author names before a year inside parentheses is touched, so a
 * company name such as "Johnson & Johnson" in running prose is left as written.
 */
export function journalCitations(text: string): string {
  return text.replace(/\(([^()]*?\d{4}[a-z]?[^()]*)\)/g, (whole: string, inner: string) =>
    inner.includes("&") ? `(${inner.replace(/\s*&\s*/g, " and ")})` : whole,
  ).replace(/\b(\p{Lu}[\p{L}'\-]+)\s*&\s*(\p{Lu}[\p{L}'\-]+)\s*\((\d{4}[a-z]?)\)/gu, "$1 and $2 ($3)");
}

/**
 * True when a figure's picture is wide (at least 1.2 times as wide as tall) and would have to shrink to
 * fit a column: it then goes across the page. A tall or square picture, or a placeholder, stays in its column.
 */
export function figureSpansPage(block: Extract<Block, { kind: "figure" }>): boolean {
  const img = block.image;
  if (!img || img.width <= 0 || img.height <= 0) return false;
  return img.width / img.height >= JOURNAL_LAYOUT.wideFigureRatio && img.width > JOURNAL_LAYOUT.figureMaxWidthPx;
}

/** A figure in its column or across the page: scaled to fit, its shape kept, captioned "Figure 1. Caption." below. */
function journalFigure(block: Extract<Block, { kind: "figure" }>, n: number, ctx: Ctx, report: ChapterReport, across = false): Paragraph[] {
  const L = JOURNAL_LAYOUT;
  const page = across || !ctx.format.columns;
  const maxW = page ? L.wideFigureMaxWidthPx : L.figureMaxWidthPx;
  const maxH = page ? L.wideFigureMaxHeightPx : L.figureMaxHeightPx;
  const description = /\[FIGURE PLACEHOLDER:\s*([^\]]*)\]/i.exec(block.placeholder)?.[1]?.trim() ?? "";
  const caption = tableCaptionText(block.caption ?? (description || null), String(n), "Figure", true);
  if (!block.caption) report.warnings.push(PUBLICATION_ASSEMBLY_TEXT.noCaption(n));
  const picture = block.image ? ctx.media?.get(block.image.key) : undefined;
  if (block.image && !picture) report.warnings.push(PUBLICATION_ASSEMBLY_TEXT.pictureMissing(n));
  let figure: Paragraph;
  if (picture && block.image) {
    const w = Math.max(1, block.image.width);
    const h = Math.max(1, block.image.height);
    const scale = Math.min(1, maxW / w, maxH / h);
    figure = new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: L.picture,
      children: [new ImageRun({ type: picture.type, data: picture.data, transformation: { width: Math.round(w * scale), height: Math.round(h * scale) } })],
    });
  } else {
    figure = new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: L.picture, children: [plain(block.image ? "[FIGURE PLACEHOLDER: picture missing]" : block.placeholder)] });
  }
  const out = [figure, new Paragraph({ style: STYLE.figureCaption.id, spacing: L.figureCaption, children: runsFor(caption.text, ctx, { bold: true }) })];
  if (block.source) out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 140 }, children: runsFor(`Source: ${block.source}`, ctx, { inTable: true }) }));
  return out;
}

/** "Pozar, D. M." / "Holma, H. and Toskala, A." / "Cho, Y. J.; Kim, K. H. and Park, S. O." */
export function journalAuthors(authors: string | null): string {
  const raw = (authors ?? "").split(/\s*;\s*/).map((a) => a.trim()).filter(Boolean);
  const etAl = raw.some((a) => /^(?:&\s*)?et\.?\s*al\.?$/i.test(a) || /\bet\.?\s*al\.?$/i.test(a));
  const names = raw
    .map((a) => a.replace(/^&\s*/, "").replace(/,?\s*(?:&\s*)?et\.?\s*al\.?$/i, "").trim())
    .filter((a) => a && !/^et\.?\s*al\.?$/i.test(a));
  if (!names.length) return "";
  if (etAl) return `${names.join("; ")} et al.`;
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join("; ")} and ${names[names.length - 1]}`;
}

/** "Journal Name, 7(1), 56-60" split into the name (italic) and its volume and pages (plain). */
function venueParts(venue: string | null): { name: string; rest: string } | null {
  const v = (venue ?? "").replace(/\s+/g, " ").replace(/\s*https?:\/\/\S+/g, "").replace(/[.\s]+$/, "").trim();
  if (!v) return null;
  const m = /^(.*?)(,\s*(?:\d|vol\.?|pp\.?|[A-Z]?\d).*)$/i.exec(v);
  return m && m[1].trim() ? { name: m[1].trim(), rest: m[2] } : { name: v, rest: "" };
}

const stopAfter = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

/**
 * One entry of the reference list in the accepted papers' form:
 * "Holma, H. and Toskala, A. (2010). WCDMA for UMTS. *Journal*, 7(1), 56-60." No DOI link: none of
 * the accepted papers prints one.
 */
export function journalReference(r: DocReference): { text: string; italics?: boolean }[] {
  const authors = journalAuthors(r.authors);
  const year = r.year ? String(r.year) : "n.d.";
  const title = stopAfter((r.title ?? r.proposedTitle ?? "").replace(/\s+/g, " ").trim());
  const venue = venueParts(r.journal);
  const head = authors ? `${authors} (${year}). ` : `(${year}). `;
  const segs: { text: string; italics?: boolean }[] = [];
  const at = head.indexOf("et al.");
  if (at >= 0) segs.push({ text: head.slice(0, at) }, { text: "et al.", italics: true }, { text: head.slice(at + 6) });
  else segs.push({ text: head });
  segs.push({ text: `${title} ` });
  if (venue) segs.push({ text: venue.name, italics: true }, { text: `${venue.rest}.` });
  return segs;
}

function journalReferences(input: AssemblyInput, ctx: JournalCtx, order: readonly DocReference[] | null): Paragraph[] {
  // Only the works the paper cites (in its sections or its abstract), as before: an uncited entry is a
  // reviewer's first complaint.
  const texts = [...input.chapters.map((c) => journalCitations(c.text)), journalCitations(input.paper?.abstract ?? "")];
  const { cited, uncited, unmatched } = citedReferences(input.references, texts);
  const seen = new Set<string>();
  // A work with no number (its citation names two works) goes last, so no printed [n] is ever wrong.
  const place = (r: DocReference) => (order!.includes(r) ? order!.indexOf(r) : order!.length);
  const refs = cited
    .filter((r) => {
      const key = `${(r.title ?? r.proposedTitle ?? "").toLowerCase().replace(/\W+/g, "")}|${r.year ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (order ? place(a) - place(b) : 0) || (a.authors ?? a.title ?? "").localeCompare(b.authors ?? b.title ?? "", "en", { sensitivity: "base" }));
  const style = input.paper?.references ?? null;
  ctx.report.references = { style: input.referencingStyle, listedAs: input.referencingStyle, listed: refs.length, leftOut: uncited.length, unmatchedCitations: unmatched };
  if (!refs.length) return [];
  return [
    new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: JOURNAL_LAYOUT.major, children: [plain(majorCase("REFERENCES", ctx), { bold: ctx.format.major.bold })] }),
    ...refs.map((r) => {
      const segs = style === "IEEE" ? ieeeReference(r) : style === "VANCOUVER" ? vancouverReference(r) : style === "APA_7TH" ? apaReference(r) : journalReference(r);
      ctx.report.etAl += segs.filter((s) => s.italics && s.text === "et al.").length;
      return new Paragraph({
        style: STYLE.reference.id,
        alignment: AlignmentType.JUSTIFIED,
        spacing: JOURNAL_LAYOUT.reference,
        // An APA list is alphabetical and carries no numbers; every other form is numbered [1], [2].
        ...(style === "APA_7TH" ? { indent: { left: 720, hanging: 720 } } : { numbering: { reference: REFERENCE_NUMBERING, level: 0 } }),
        children: segs.map((s) => new TextRun({ text: s.text, ...(s.italics ? { italics: true } : {}), ...(style === "IEEE" ? { size: ctx.format.captionSize, sizeComplexScript: ctx.format.captionSize } : {}) })),
      });
    }),
  ];
}

/** A major heading's words in the format's own case. */
function majorCase(text: string, ctx: Ctx): string {
  return ctx.format.major.case === "upper" ? text.toUpperCase() : sentenceCase(text, ctx.properNouns);
}

/** The paper's statements: a bold label run in, then the text. */
function statements(list: NonNullable<NonNullable<AssemblyInput["paper"]>["statements"]>, ctx: Ctx): Paragraph[] {
  return list.map(
    (s) =>
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { before: 120, after: 120 },
        children: [plain(`${s.heading}: `, { bold: true }), ...runsFor(s.text, ctx, { prose: true })],
      }),
  );
}

/** What a run of content is: the two-column body, or one float laid across the page. */
type Flow = { width: "column" | "page"; items: (Paragraph | Table)[] };

/**
 * The paper sections, as the marks that go on the page, split into runs wherever something is too
 * wide for a column. Numbering runs through the whole paper: Section I, Table 1, Eq. (1).
 */
function paperFlows(input: AssemblyInput, ctx: JournalCtx): Flow[] {
  const cite = ctxCitations(ctx);
  const decimal = ctx.format.headingNumbering === "decimal";
  // With one column there is nothing to lay across: a wide figure or table already has the page.
  const oneColumn = !ctx.format.columns;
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
  // The first paragraph under a heading, a table or a figure starts flush; the ones after it are indented.
  let indentNext = false;
  let equationNo = 0;
  let tableNo = 0;
  let figureNo = 0;
  const all = input.paper?.statements ?? [];
  // Closing the Methods section; a paper that has none carries them before the references.
  let forMethods = all.filter((s) => s.place === "METHODS");
  let inMethods = false;
  const closeMethods = () => {
    if (!inMethods) return;
    for (const item of statements(forMethods, ctx)) add(item);
    forMethods = [];
    inMethods = false;
  };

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
            closeMethods();
            inMethods = forMethods.length > 0 && METHODS_HEADING.test(block.text);
            major++;
            subhead = 0;
            const text = `${decimal ? major : majorNumber(major)}. ${majorCase(block.text, ctx)}`;
            if (text !== block.text) ctx.report.headingsRecased++;
            sectionReport.title = text;
            add(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: JOURNAL_LAYOUT.major, children: [plain(text, { bold: ctx.format.major.bold })] }));
            indentNext = false;
          } else {
            // A lettered subhead: left, Title Case, bold italic.
            subhead++;
            const cased = casedHeading(block.text, 3, ctx);
            if (cased !== block.text) ctx.report.headingsRecased++;
            add(
              new Paragraph({
                heading: HeadingLevel.HEADING_3,
                spacing: JOURNAL_LAYOUT.subhead,
                children: [plain(decimal ? `${major}.${subhead} ${cased}` : `${subheadLetter(subhead)}. ${cased}`, { bold: ctx.format.major.bold, italics: true })],
              }),
            );
            indentNext = false;
          }
          break;
        }
        case "paragraph":
          add(
            new Paragraph({
              alignment: AlignmentType.JUSTIFIED,
              spacing: JOURNAL_LAYOUT.body,
              ...(indentNext ? { indent: { firstLine: JOURNAL_LAYOUT.paragraphIndent } } : {}),
              children: runsFor(cite(renumberEquationRefs(block.text, numberMap)), ctx, { prose: true }),
            }),
          );
          indentNext = true;
          break;
        case "list":
          for (const item of block.items) {
            add(
              new Paragraph({
                indent: { left: 360, hanging: 360 },
                alignment: AlignmentType.JUSTIFIED,
                spacing: JOURNAL_LAYOUT.listItem,
                children: [plain(`${item.marker} `), ...runsFor(cite(renumberEquationRefs(item.text, numberMap)), ctx, { prose: true })],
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
          const width = oneColumn || fitsInColumn(block, ctx.format) ? "column" : "page";
          if (width === "page") sectionReport.warnings.push(PUBLICATION_ASSEMBLY_TEXT.wideTable(String(tableNo)));
          for (const item of dataTable(withCitations(block, cite), String(tableNo), ctx, sectionReport)) add(item, width);
          indentNext = false;
          break;
        }
        case "figure":
          figureNo++;
          sectionReport.figures++;
          const across = !oneColumn && figureSpansPage(block);
          if (across) sectionReport.warnings.push(PUBLICATION_ASSEMBLY_TEXT.wideFigure(figureNo));
          for (const item of journalFigure(withCitations(block, cite), figureNo, ctx, sectionReport, across)) add(item, across ? "page" : "column");
          indentNext = false;
          break;
        case "endnotes":
          // A paper cites author-date in the text; there are no notes to place.
          sectionReport.warnings.push(PUBLICATION_ASSEMBLY_TEXT.notesLeftOut);
          break;
      }
    }
  }

  // The reference list closes the paper inside the columns, numbered [1], [2] as the accepted papers do.
  closeMethods();
  for (const item of statements([...all.filter((s) => s.place !== "METHODS"), ...forMethods], ctx)) add(item);
  for (const item of journalReferences(input, ctx, ctx.citeOrder?.() ?? null)) add(item);
  return flows.filter((f) => f.items.length > 0);
}

/**
 * The paper as a Word document. It carries no preliminary pages, no table of contents and no page
 * numbers, so none of the report front matter runs.
 */
export function buildPublicationDocument(input: AssemblyInput): { doc: Document; report: AssemblyReport } {
  const format = formatFor(input);
  if (!format.journal) throw new AssemblyError(PUBLICATION_ASSEMBLY_TEXT.notAPublication, 409, "NOT_A_PUBLICATION");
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
  const ctx: JournalCtx = {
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

  const style = input.paper?.references ?? null;
  if (style === "APA_7TH") ctx.cite = apaCitations;
  else if (style) {
    const numbered = numberCitations(input.references);
    ctx.cite = numbered.cite;
    ctx.citeOrder = numbered.order;
  }

  // The front block first: an abstract comes before the text, so its citations would be numbered first.
  const front = frontBlock(input, ctx);
  const flows = paperFlows(input, ctx);
  const sections: ISectionOptions[] = [pubSection(format, 1, front, true)];
  for (let i = 0; i < flows.length; i++) {
    const flow = flows[i];
    const columns: 1 | 2 = flow.width === "page" ? 1 : 2;
    const children = [...flow.items];
    // No column break before a full-width float: Word balances the two columns by itself at a continuous
    // section break. A forced break did the opposite, ending the left column there and leaving the right
    // one empty above the float (seen in Word on EC-00035, 3 Dec 2026: 9 pages became 11).
    sections.push(pubSection(format, columns, children as ISectionOptions["children"]));
  }

  const doc = new Document({
    creator: "EduCraft",
    title: input.title ?? input.projectCode,
    styles: reportStyles({ profile: format }),
    numbering: {
      config: [
        {
          reference: REFERENCE_NUMBERING,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "[%1]",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: JOURNAL_LAYOUT.referenceIndent, hanging: JOURNAL_LAYOUT.referenceIndent } } },
            },
          ],
        },
      ],
    },
    sections,
  });
  return { doc, report };
}
