import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { chapterWord } from "@/lib/assembly/text-rules";

/**
 * Editing a range of chapters as one Word file (founder, 18 Dec 2026). The range is built exactly as
 * "Download chapters together" builds it (cover, title page, contents, the chapters, the references);
 * when it is saved, it is cut back into one Word file per chapter here, and only the chapters whose
 * text changed become new versions (services/range-edit.ts).
 *
 * A chapter runs from its "CHAPTER ONE" heading (a Heading 1 paragraph, as the builder writes it) to the
 * next Heading 1 of any kind: the next chapter, REFERENCES, ENDNOTES or an appendix. What sits before the
 * first chapter (cover, title page, contents) is rebuilt every time, so changes there are not kept.
 *
 * Each chapter's file keeps the whole package (styles, numbering, footers, pictures, footnotes) and only
 * its own part of the body, ending with the document's last section (the chapters' page numbering), so
 * the chapter reader (read-chapter-docx.ts) reads it as it reads any uploaded chapter.
 *
 * Pure apart from the zip: no database, no network. Tested by scripts/check-range-edit.ts.
 */

export const RANGE_EDIT_TEXT = {
  frontNotKept: "Edit the chapters here. The cover, title page and contents are rebuilt each time, so changes to them are not kept.",
  noChapters: "No chapter headings were found in the file. Each chapter must keep its heading (for example CHAPTER ONE).",
  missing: (n: number[]) => `${listOf(n)} ${n.length === 1 ? "has" : "have"} lost ${n.length === 1 ? "its" : "their"} heading (for example CHAPTER ${chapterWord(n[0] ?? 1)}). Put it back, then save again.`,
  extra: (n: number[]) => `${listOf(n)} ${n.length === 1 ? "is" : "are"} not part of this range. Edit ${n.length === 1 ? "it" : "them"} from ${n.length === 1 ? "its" : "their"} own range.`,
  endnotes:
    "This report keeps one numbered list of notes for the whole document, so its chapters can't be edited together. Edit each chapter on its own.",
  nothingChanged: "Nothing in the chapters changed, so no new version was saved.",
  newer: (n: number[]) => `${listOf(n)} ${n.length === 1 ? "was" : "were"} saved again while you were editing. Nothing was saved. Your changes are kept on this device: open the range again, then copy them across.`,
  saved: (changed: number[], unchanged: number[]) =>
    `${listOf(changed)} saved as ${changed.length === 1 ? "a new version" : "new versions"}.` + (unchanged.length ? ` ${listOf(unchanged)} had no changes.` : ""),
  workerClosed: "You can't send new versions of these chapters right now.",
  tooFew: "Pick at least two chapters in a row to edit them together.",
  notInProject: (n: number[]) => `${listOf(n)} ${n.length === 1 ? "is" : "are"} not part of this project.`,
} as const;

export function listOf(n: readonly number[]): string {
  if (n.length === 0) return "No chapter";
  if (n.length === 1) return `Chapter ${n[0]}`;
  return `Chapters ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const ELEMENT = 1;

const NUMBER_OF_WORD = new Map<string, number>();
for (let n = 1; n <= 40; n++) NUMBER_OF_WORD.set(chapterWord(n).toUpperCase().replace(/\s+/g, "-"), n);

/** "CHAPTER THREE…" / "Chapter 3…" → 3; anything else → null. */
export function chapterNumberOf(headingText: string): number | null {
  const m = /^\s*chapter\s+([a-z]+(?:[\s-][a-z]+)?|\d{1,2})\b/i.exec(headingText);
  if (!m) return null;
  const word = m[1].toUpperCase().replace(/\s+/g, "-");
  if (/^\d+$/.test(word)) return Number(word);
  return NUMBER_OF_WORD.get(word) ?? NUMBER_OF_WORD.get(word.split("-")[0]) ?? null;
}

function kids(node: Node): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const c = node.childNodes.item(i);
    if (c && c.nodeType === ELEMENT) out.push(c as Element);
  }
  return out;
}

function wKid(el: Element | null, local: string): Element | null {
  if (!el) return null;
  return kids(el).find((k) => k.localName === local) ?? null;
}

function wAttr(el: Element | null, local: string): string | null {
  if (!el) return null;
  return el.getAttributeNS(W_NS, local) || el.getAttribute(`w:${local}`) || null;
}

/** Style ids whose name is "heading 1" or which carry outline level 0 (Word translates ids, never names). */
export function heading1StyleIds(stylesXml: string | null): Set<string> {
  const ids = new Set<string>(["Heading1"]);
  if (!stylesXml) return ids;
  const doc = new DOMParser().parseFromString(stylesXml, "text/xml");
  const styles = doc.getElementsByTagNameNS(W_NS, "style");
  for (let i = 0; i < styles.length; i++) {
    const s = styles.item(i);
    if (!s) continue;
    const id = wAttr(s, "styleId");
    const name = wAttr(wKid(s, "name"), "val")?.toLowerCase().trim();
    const outline = wAttr(wKid(wKid(s, "pPr"), "outlineLvl"), "val");
    if (id && (name === "heading 1" || outline === "0")) ids.add(id);
  }
  return ids;
}

function textOf(el: Element): string {
  let out = "";
  const walk = (node: Node) => {
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes.item(i);
      if (!c || c.nodeType !== ELEMENT) continue;
      const e = c as Element;
      if (e.localName === "t") out += e.textContent ?? "";
      // A line break inside the heading ("CHAPTER ONE" / "INTRODUCTION") reads as a space.
      else if (e.localName === "br" || e.localName === "tab" || e.localName === "cr") out += " ";
      else walk(e);
    }
  };
  walk(el);
  return out;
}

function isHeading1(el: Element, ids: Set<string>): boolean {
  if (el.localName !== "p") return false;
  const pPr = wKid(el, "pPr");
  const style = wAttr(wKid(pPr, "pStyle"), "val");
  if (style && ids.has(style)) return true;
  return wAttr(wKid(pPr, "outlineLvl"), "val") === "0";
}

export interface ChapterSlice {
  chapter: number;
  /** Index of the chapter's heading among the body's children. */
  start: number;
  /** Index after its last element. */
  end: number;
}

export interface RangeLayout {
  slices: ChapterSlice[];
  /** Heading 1 texts after the chapters ("REFERENCES", "ENDNOTES"…), upper case. */
  after: string[];
}

/** Where each chapter sits in a range document's body. */
export function layoutOf(documentXml: string, stylesXml: string | null): RangeLayout {
  const doc = new DOMParser().parseFromString(documentXml, "text/xml");
  const body = doc.getElementsByTagNameNS(W_NS, "body").item(0);
  if (!body) return { slices: [], after: [] };
  const ids = heading1StyleIds(stylesXml);
  const children = kids(body);
  const slices: ChapterSlice[] = [];
  const after: string[] = [];
  let open: ChapterSlice | null = null;
  children.forEach((el, i) => {
    if (el.localName === "sectPr") {
      if (open) open.end = i;
      open = null;
      return;
    }
    if (!isHeading1(el, ids)) return;
    if (open) {
      open.end = i;
      open = null;
    }
    const n = chapterNumberOf(textOf(el));
    if (n != null) {
      open = { chapter: n, start: i, end: children.length };
      slices.push(open);
    } else if (slices.length) {
      after.push(textOf(el).trim().toUpperCase());
    }
  });
  return { slices, after };
}

/** One chapter of a range document as its own Word file: the same package with only its part of the body. */
export async function sliceChapter(bytes: Uint8Array, documentXml: string, slice: ChapterSlice): Promise<Uint8Array> {
  const doc = new DOMParser().parseFromString(documentXml, "text/xml");
  const body = doc.getElementsByTagNameNS(W_NS, "body").item(0);
  if (!body) throw new Error("The document has no body.");
  const children = kids(body);
  const finalSect = children.length && children[children.length - 1].localName === "sectPr" ? children[children.length - 1] : null;
  children.forEach((el, i) => {
    if (el === finalSect) return;
    if (i < slice.start || i >= slice.end) body.removeChild(el);
  });
  // A section break carried inside the chapter's last paragraph would end the file in the wrong section.
  const kept = kids(body).filter((el) => el !== finalSect);
  const last = kept[kept.length - 1];
  const lastSect = last ? wKid(wKid(last, "pPr"), "sectPr") : null;
  if (lastSect && finalSect) lastSect.parentNode?.removeChild(lastSect);
  const out = await JSZip.loadAsync(bytes);
  out.file("word/document.xml", new XMLSerializer().serializeToString(doc));
  return new Uint8Array(await out.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
}

export interface SplitRange {
  /** Chapter number → its own Word file. */
  files: Map<number, Uint8Array>;
  layout: RangeLayout;
}

/** Cuts a range document into its chapters. */
export async function splitRange(bytes: Uint8Array): Promise<SplitRange> {
  const zip = await JSZip.loadAsync(bytes);
  const documentXml = await zip.file("word/document.xml")?.async("string");
  if (!documentXml) throw new RangeEditError(RANGE_EDIT_TEXT.noChapters);
  const stylesXml = (await zip.file("word/styles.xml")?.async("string")) ?? null;
  const layout = layoutOf(documentXml, stylesXml);
  const files = new Map<number, Uint8Array>();
  for (const s of layout.slices) {
    if (files.has(s.chapter)) continue;
    files.set(s.chapter, await sliceChapter(bytes, documentXml, s));
  }
  return { files, layout };
}

/** A report whose notes are one list for the whole document (MODE_B) can't be cut into chapters. */
export function hasDocumentEndnotes(layout: RangeLayout): boolean {
  return layout.after.some((h) => h === "ENDNOTES" || h === "NOTES");
}

/** The chapters the save must hold: refuses a lost heading or a chapter from outside the range. */
export function checkChapters(found: readonly number[], from: number, to: number): string | null {
  const expected: number[] = [];
  for (let n = from; n <= to; n++) expected.push(n);
  if (found.length === 0) return RANGE_EDIT_TEXT.noChapters;
  const missing = expected.filter((n) => !found.includes(n));
  if (missing.length) return RANGE_EDIT_TEXT.missing(missing);
  const extra = [...new Set(found.filter((n) => n < from || n > to))].sort((a, b) => a - b);
  if (extra.length) return RANGE_EDIT_TEXT.extra(extra);
  return null;
}

/** Which chapters changed, by the reader's hash of each chapter (text and pictures). */
export function changedChapters(before: ReadonlyMap<number, string>, after: ReadonlyMap<number, string>): { changed: number[]; unchanged: number[] } {
  const changed: number[] = [];
  const unchanged: number[] = [];
  for (const n of [...after.keys()].sort((a, b) => a - b)) (before.get(n) === after.get(n) ? unchanged : changed).push(n);
  return { changed, unchanged };
}

/** The chapters whose newest version is no longer the one editing began from. */
export function staleChapters(bases: ReadonlyMap<number, string | null>, latest: ReadonlyMap<number, string | null>, chapters: readonly number[]): number[] {
  return chapters.filter((n) => (bases.get(n) ?? null) !== (latest.get(n) ?? null));
}

export class RangeEditError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code: string | null = null,
  ) {
    super(message);
  }
}
