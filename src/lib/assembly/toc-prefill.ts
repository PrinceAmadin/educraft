/**
 * The table of contents, filled in before anyone opens the file (2 Dec 2026, founder).
 *
 * The report's Table of Contents and its Lists of Tables and Figures are Word
 * TOC fields. Until a word processor updates them they are EMPTY: Word asks
 * "update fields?" on opening, and a "No", WPS Office, Google Docs or a phone
 * viewer leave a blank page under the heading. EC-00033's draft was read that
 * way and looked as if it had no table of contents at all.
 *
 * So each field is given a cached result: one entry per heading (or caption),
 * at the TOC style's level, with a page number ESTIMATED from a simple layout
 * model (lines per page from the paragraph's own spacing, page breaks, section
 * restarts and Roman numbering). Word replaces the whole result with the exact
 * one the moment the fields are updated, so the estimate only ever shows where
 * nothing updates the field, and there it is close (a page or so) rather than
 * missing. Pure: XML string in, XML string out.
 */

const XML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => XML_ESC[c]);
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Body lines on an A4 page with 1-inch margins at single spacing, Times New Roman 12pt. */
const SINGLE_LINES_PER_PAGE = 50;
/** Characters on one line of a 6.27-inch text width at 12pt. */
const CHARS_PER_LINE = 88;

type Block = { kind: "p" | "tbl" | "sdt"; xml: string };

/** The body's top-level blocks, in order. */
function blocks(body: string): Block[] {
  const out: Block[] = [];
  const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:sdt>[\s\S]*?<\/w:sdt>|<w:p\b[\s\S]*?<\/w:p>/g;
  for (const m of body.matchAll(re)) {
    const x = m[0];
    out.push({ kind: x.startsWith("<w:tbl") ? "tbl" : x.startsWith("<w:sdt") ? "sdt" : "p", xml: x });
  }
  return out;
}

function textOf(xml: string): string {
  return unesc(
    xml
      .replace(/<w:br\b[^>]*\/>/g, " ")
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, "")
      .match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|\s/g)
      ?.map((t) => t.replace(/<[^>]+>/g, ""))
      .join("") ?? "",
  )
    .replace(/\s+/g, " ")
    .trim();
}

const styleOf = (xml: string) => /<w:pStyle w:val="([^"]+)"/.exec(xml)?.[1] ?? null;
const lineOf = (xml: string) => {
  const m = /<w:spacing\b[^>]*w:line="(\d+)"/.exec(xml);
  return m ? Number(m[1]) : null;
};

function roman(n: number): string {
  const map: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let out = "";
  let v = n;
  for (const [k, r] of map) while (v >= k) {
    out += r;
    v -= k;
  }
  return out || "i";
}

interface SectionNumbering {
  fmt: "roman" | "arabic";
  start: number | null;
}

function numberingOf(sectPr: string): SectionNumbering {
  const pg = /<w:pgNumType\b([^>]*)\/?>/.exec(sectPr)?.[1] ?? "";
  const fmt = /w:fmt="lowerRoman"/.test(pg) ? "roman" : "arabic";
  const start = /w:start="(\d+)"/.exec(pg);
  return { fmt, start: start ? Number(start[1]) : null };
}

export interface TocEntry {
  level: number;
  text: string;
  page: string;
  /** Which TOC field it belongs to: the headings, the table captions, the figure captions or the appendix headings. */
  source: "heading" | "table" | "figure" | "plate" | "appendix";
}

/**
 * Every heading and caption with an estimated page label. `styleLine` gives a style's own
 * line spacing (240 = single, 480 = double); a paragraph's direct spacing wins.
 */
export function estimateEntries(documentXml: string, styleLine: (styleId: string | null) => number, headingStyles: Record<string, number>, captions: { table: string; figure: string; plate?: string; appendix?: string }): TocEntry[] {
  const bodyStart = documentXml.indexOf("<w:body>");
  const body = bodyStart === -1 ? documentXml : documentXml.slice(bodyStart);
  const list = blocks(body);
  // The sections' numbering, in order: each sectPr closes the section it describes; the last is the body's own.
  const sectPrs = [...body.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].map((m) => numberingOf(m[0]));
  let section = 0;
  let pageInSection = 1;
  let linesOnPage = 0;
  let numbered = sectPrs[0]?.start ?? 1;
  const label = () => {
    const n = sectPrs[section] ?? { fmt: "arabic", start: null };
    return n.fmt === "roman" ? roman(numbered) : String(numbered);
  };
  const newPage = () => {
    pageInSection++;
    numbered++;
    linesOnPage = 0;
  };
  const addLines = (lines: number) => {
    linesOnPage += lines;
    while (linesOnPage > SINGLE_LINES_PER_PAGE) {
      linesOnPage -= SINGLE_LINES_PER_PAGE;
      pageInSection++;
      numbered++;
    }
  };
  const out: TocEntry[] = [];
  for (const b of list) {
    if (b.kind === "tbl") {
      const rows = (b.xml.match(/<w:tr\b/g) ?? []).length;
      const chars = textOf(b.xml).length;
      addLines(Math.max(rows, Math.ceil(chars / CHARS_PER_LINE)) * 1.2);
      continue;
    }
    if (b.kind === "sdt") {
      // A TOC field: its own (empty) result takes no room yet; a heading inside an sdt is rare.
      continue;
    }
    const style = styleOf(b.xml);
    if (/<w:pageBreakBefore\/>/.test(b.xml) && linesOnPage > 0) newPage();
    const text = textOf(b.xml);
    const level = style ? headingStyles[style] : undefined;
    if (level && text) out.push({ level, text, page: label(), source: "heading" });
    // An appendix heading is in the Table of Contents (a first-level heading) AND in the List of Appendices.
    if (captions.appendix && style === captions.appendix && text) out.push({ level: 1, text, page: label(), source: "appendix" });
    else if (style === captions.table && text) out.push({ level: 1, text, page: label(), source: "table" });
    else if (style === captions.figure && text) out.push({ level: 1, text, page: label(), source: "figure" });
    else if (captions.plate && style === captions.plate && text) out.push({ level: 1, text, page: label(), source: "plate" });
    const spacing = (lineOf(b.xml) ?? styleLine(style)) / 240;
    const brs = (b.xml.match(/<w:br\b(?![^>]*w:type="page")[^>]*\/>/g) ?? []).length;
    addLines((Math.max(1, Math.ceil(text.length / CHARS_PER_LINE)) + brs) * spacing);
    if (/<w:br w:type="page"\/>/.test(b.xml)) newPage();
    if (/<w:sectPr\b/.test(b.xml)) {
      section++;
      pageInSection = 1;
      linesOnPage = 0;
      const next = sectPrs[section];
      numbered = next?.start ?? numbered + 1;
    }
  }
  return out;
}

function entryXml(e: TocEntry, styleId: string, opening = ""): string {
  return (
    `<w:p><w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>${opening}` +
    `<w:r><w:t xml:space="preserve">${esc(e.text)}</w:t></w:r>` +
    `<w:r><w:tab/></w:r>` +
    `<w:r><w:t xml:space="preserve">${esc(e.page)}</w:t></w:r></w:p>`
  );
}

/**
 * document.xml with every EMPTY TOC field given a cached result. A field that already holds
 * entries (Word updated it) is left alone, so the step is safe to run twice.
 */
export function prefillTocFields(documentXml: string, opts: { styleLine: (styleId: string | null) => number; headingStyles: Record<string, number>; captions: { table: string; figure: string; plate?: string; appendix?: string } }): string {
  if (!/<w:instrText[^>]*>\s*TOC\b/.test(documentXml)) return documentXml;
  const entries = estimateEntries(documentXml, opts.styleLine, opts.headingStyles, opts.captions);
  // An empty field as the docx library writes it: begin/instr/separate in one paragraph, end in the next
  // (which may also carry the section break that closes the preliminary pages: the formatting arm puts it there).
  const field = /(<w:p>(?:(?!<\/w:p>)[\s\S])*?<w:instrText[^>]*>([^<]*)<\/w:instrText><w:fldChar w:fldCharType="separate"\/><\/w:r><\/w:p>)(<w:p>(?:<w:pPr>(?:(?!<\/w:p>)[\s\S])*?<\/w:pPr>)?<w:r><w:fldChar w:fldCharType="end"\/><\/w:r><\/w:p>)/g;
  const filled = documentXml.replace(field, (whole, open: string, instr: string, close: string) => {
    const i = unesc(instr);
    const wanted = /\\t\s+"[^"]*Table/i.test(i) ? "table" : /\\t\s+"[^"]*Figure/i.test(i) ? "figure" : /\\t\s+"[^"]*Plate/i.test(i) ? "plate" : /\\t\s+"[^"]*Appendix/i.test(i) ? "appendix" : /\\o\b/.test(i) ? "heading" : null;
    if (!wanted) return whole;
    const mine = entries.filter((e) => e.source === wanted && (wanted !== "heading" || e.level <= 3));
    if (!mine.length) return whole;
    const style = (e: TocEntry) => (wanted === "heading" || wanted === "appendix" ? `TOC${e.level}` : "TableofFigures");
    // The runs that open the field go INSIDE the first entry, as Word writes them. In a paragraph of their own
    // they left a blank double-spaced line between the page title and its list (founder, 16 Dec 2026).
    const opening = open.replace(/^<w:p>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?/, "").replace(/<\/w:p>$/, "");
    return mine.map((e, n) => entryXml(e, style(e), n === 0 ? opening : "")).join("") + close;
  });
  // The docx library wraps each list in a content control. WPS Office, on refreshing a list inside one, puts the
  // blank opening line back; without the wrapper the list stays on the next line in Word and in WPS (measured in both).
  return filled.replace(/<w:sdt>(?:<w:sdtPr>(?:(?!<\/w:sdtPr>)[\s\S])*<\/w:sdtPr>)?<w:sdtContent>((?:(?!<\/?w:sdt>|<\/w:sdtContent>)[\s\S])*)<\/w:sdtContent><\/w:sdt>/g, (whole, inner: string) => (/<w:instrText[^>]*>\s*TOC\b/.test(inner) ? inner : whole));
}
