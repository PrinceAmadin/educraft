/**
 * A blank line straight after a heading (founder, 16 Dec 2026). The report's only spacing is 2.0, so an
 * empty paragraph under a heading shows as an extra double-spaced gap. EC-00032's contents page and its
 * lists had one each: the paragraph that opens the TOC field holds no text but takes a whole line.
 * Pure: document.xml in, the text of each heading with a gap under it out.
 */
const PARAGRAPH = /<w:p(?:\s[^>]*)?\/>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
/** Anything that makes a paragraph without words worth its line: a picture, an equation, a note mark, a page or section break. */
const CARRIES = /<w:drawing\b|<w:pict\b|<w:object\b|<m:oMath|<mc:AlternateContent|<w:sym\b|<w:(?:foot|end)noteReference\b|<w:br\b[^>]*w:type=|<w:sectPr\b/;

const textOf = (xml: string) =>
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:br\s*\/>/g)]
    .map((m) => m[1] ?? " ")
    .join("")
    .replace(/&amp;/g, "&")
    .trim();

export function headingsWithBlankLine(documentXml: string, isHeading: (styleId: string) => boolean): string[] {
  const out: string[] = [];
  let heading: { text: string; end: number } | null = null;
  for (const m of documentXml.matchAll(PARAGRAPH)) {
    const xml = m[0];
    const text = textOf(xml);
    // Directly after: only a content control's wrapper may stand between the two, never a table.
    if (heading && !text && !CARRIES.test(xml) && !/<w:tbl>/.test(documentXml.slice(heading.end, m.index))) out.push(heading.text);
    const style = /<w:pStyle w:val="([^"]+)"/.exec(xml)?.[1];
    heading = text && style && isHeading(style) ? { text, end: (m.index ?? 0) + xml.length } : null;
  }
  return out;
}
