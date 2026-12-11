/**
 * Counting the words in a client's Word file, for the per-page price
 * (`rules.ts`). Server and checks only: it opens the .docx.
 *
 * What counts: the visible text of the document body, `word/document.xml`,
 * which is the preliminary pages, the chapters, tables, the references and the
 * appendices. What does not: headers and footers (the same line on every page),
 * comments, footnotes, deleted tracked changes (`w:delText`) and field codes
 * (`w:instrText`), because none of it is text we lay out page by page.
 */

import JSZip from "jszip";
import { pagesFromWords, wordCountProblem } from "./rules";

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && ZIP_MAGIC.every((b, i) => bytes[i] === b);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** The words in a `document.xml` string: text runs joined per paragraph, split on spaces. */
export function countWordsInDocumentXml(xml: string): number {
  let words = 0;
  for (const para of xml.split(/<\/w:p>/)) {
    let text = "";
    // <w:t> text in order, never <w:tbl>/<w:delText>/<w:instrText>; a <w:tab/>, <w:br/> or
    // <w:cr/> between runs separates words ("1.1<tab/>Background" is two words).
    for (const m of para.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br|cr)\b[^>]*\/>/g)) {
      text += m[1] !== undefined ? decode(m[1]) : " ";
    }
    text = text.replace(/\u00a0/g, " ");
    for (const token of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) words += 1;
  }
  return words;
}

export type DocxCount =
  | { ok: true; words: number; pages: number }
  | { ok: false; error: string };

export const NOT_DOCX =
  "Please upload your project as a Word file (.docx). If you have an older .doc or a PDF, open it in Word, choose Save As, pick Word Document (.docx), and upload that.";

/** Count a .docx's words and the pages they bill as. Never throws. */
export async function countDocx(bytes: Uint8Array): Promise<DocxCount> {
  if (!looksLikeZip(bytes)) return { ok: false, error: NOT_DOCX };
  let xml: string | undefined;
  try {
    const zip = await JSZip.loadAsync(bytes);
    xml = await zip.file("word/document.xml")?.async("string");
  } catch {
    return { ok: false, error: NOT_DOCX };
  }
  if (!xml) return { ok: false, error: NOT_DOCX };
  const words = countWordsInDocumentXml(xml);
  const problem = wordCountProblem(words);
  if (problem) return { ok: false, error: problem };
  return { ok: true, words, pages: pagesFromWords(words) };
}
