/**
 * The formatter (12 Dec 2026): takes a student's own Word file and lays it out to
 * EduCraft's formatting rules, IN PLACE.
 *
 * The file is never rebuilt. Every word, picture, table, embedded object and
 * footnote stays where it is because nothing takes it out; only how it looks
 * changes: styles, spacing, margins, headings, captions, the contents pages and
 * the page numbers. `fidelity.ts` then proves the words are the same, and
 * `checks.ts` measures the result.
 *
 * What it changes in the text is only what the rules ask for: the case of a
 * heading, the number in front of a caption, a dash between two clauses (a
 * comma), and the old contents pages (rebuilt from the headings). Anything it
 * cannot settle on its own goes to the specialist in `todo`. Pure.
 */

import { Document as WordFile, Packer } from "docx";
import JSZip from "jszip";
import { finalizeDocx } from "@/lib/assembly/finalize-docx";
import { FONT_NAME, FOOTNOTE_SIZE, PAGE, reportStyles, SIZE, STYLE, TEXT_WIDTH } from "@/lib/assembly/styles";
import { chapterWord, properNounsFrom, sentenceCase, titleCase } from "@/lib/assembly/text-rules";
import { headingProfileFor, type HeadingCase } from "@/lib/law/nalt";
import { CAPTION, cellCaptionRole, CHAPTER, chapterNumber, classify, type Block, type ContentsKind, type Structure } from "./classify";
import { all, el, hasDrawing, isW, kid, kids, oneLine, paraAttr, parseXml, R_NS, readStyles, recase, remove, runProp, serialize, setText, spliceText, styleIdOf, textNodes, textRuns, toggle, typed, unwrap, val, type StyleSheet } from "./dom";

export interface FormatOptions {
  /** A law report (NALT): headings in capitals, footnotes in 10pt. */
  law?: boolean;
  /** APA, Harvard and the like list references by surname; a numbered style keeps the order of citation. */
  numberedReferences?: boolean;
}

export interface FormatOutcome {
  buffer: Buffer;
  /** What HQ changed, in plain words, for the staff screens. */
  done: string[];
  /** What a person must settle in Word. */
  todo: string[];
}

export const PLATE_CAPTION = { id: "PlateCaption", name: "Plate Caption" } as const;
const TITLES: Record<ContentsKind, string> = {
  contents: "TABLE OF CONTENTS",
  tables: "LIST OF TABLES",
  figures: "LIST OF FIGURES",
  plates: "LIST OF PLATES",
  appendices: "LIST OF APPENDICES",
};

const SYMBOL_FONT = /symbol|wingdings|webdings|marlett|mt extra|cambria math/i;
const MAX_IMAGE_EMU = TEXT_WIDTH * 635;

export const CANNOT_OPEN = "This file could not be opened as a Word document. Ask the client to save it again as .docx and send it.";

// ─── The house styles ────────────────────────────────────────────────────────

const styleCache = new Map<boolean, Promise<string>>();

/** styles.xml exactly as HQ's own reports carry it, plus a caption style for plates. */
async function houseStyles(footnotes: boolean): Promise<string> {
  let hit = styleCache.get(footnotes);
  if (!hit) {
    hit = (async () => {
      const doc = new WordFile({ styles: reportStyles({ footnotes, appendices: true }), sections: [{ children: [] }] });
      const zip = await JSZip.loadAsync(await finalizeDocx(await Packer.toBuffer(doc)));
      const xml = await zip.file("word/styles.xml")!.async("string");
      const figure = new RegExp(`<w:style [^>]*w:styleId="${STYLE.figureCaption.id}"[^>]*>[\\s\\S]*?</w:style>`).exec(xml)![0];
      const plate = figure.replace(`w:styleId="${STYLE.figureCaption.id}"`, `w:styleId="${PLATE_CAPTION.id}"`).replace(`w:val="${STYLE.figureCaption.name}"`, `w:val="${PLATE_CAPTION.name}"`);
      return xml.replace("</w:styles>", `${plate}</w:styles>`);
    })();
    styleCache.set(footnotes, hit);
  }
  return hit;
}

// ─── Paragraph and run properties ────────────────────────────────────────────

const PPR_ORDER = ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "widowControl", "numPr", "pBdr", "shd", "tabs", "bidi", "spacing", "ind", "contextualSpacing", "jc", "outlineLvl", "rPr", "sectPr"];

interface ParaLook {
  style?: string | null;
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  numPr?: { numId: string; ilvl: number } | null;
  spacing?: Record<string, string | number>;
  ind?: Record<string, string | number>;
  jc?: string;
  tabs?: Element | null;
}

/** Replace a paragraph's properties with exactly these (a section break inside it is never lost here: sections are rebuilt). */
function setPara(p: Element, look: ParaLook) {
  const doc = p.ownerDocument!;
  const old = kid(p, "pPr");
  const made: Record<string, Element | null> = {
    pStyle: look.style ? el(doc, "pStyle", { val: look.style }) : null,
    keepNext: look.keepNext ? el(doc, "keepNext") : null,
    keepLines: look.keepLines ? el(doc, "keepLines") : null,
    pageBreakBefore: look.pageBreakBefore ? el(doc, "pageBreakBefore") : null,
    numPr: look.numPr ? el(doc, "numPr", {}, [el(doc, "ilvl", { val: look.numPr.ilvl }), el(doc, "numId", { val: look.numPr.numId })]) : null,
    tabs: look.tabs ? (look.tabs.cloneNode(true) as Element) : null,
    spacing: look.spacing ? el(doc, "spacing", look.spacing) : null,
    ind: look.ind ? el(doc, "ind", look.ind) : null,
    jc: look.jc ? el(doc, "jc", { val: look.jc }) : null,
  };
  const pPr = el(doc, "pPr");
  for (const name of PPR_ORDER) if (made[name]) pPr.appendChild(made[name]!);
  if (old) p.replaceChild(pPr, old);
  else p.insertBefore(pPr, p.firstChild);
}

/** The paragraph's own shape, read before its style goes: used where the student's layout is kept (cover, text boxes). */
function frozenLook(p: Element, styles: StyleSheet): ParaLook {
  const spacing: Record<string, string> = {};
  for (const a of ["before", "after", "line", "lineRule"]) {
    const v = paraAttr(p, "spacing", a, styles);
    if (v !== null) spacing[a] = v;
  }
  if (!spacing.line) Object.assign(spacing, { line: "240", lineRule: "auto" });
  spacing.before ??= "0";
  spacing.after ??= "0";
  const ind: Record<string, string> = {};
  for (const a of ["left", "right", "hanging"]) {
    const v = paraAttr(p, "ind", a, styles) ?? (a === "left" ? paraAttr(p, "ind", "start", styles) : null);
    if (v !== null) ind[a] = v;
  }
  return { spacing, ind: { left: 0, firstLine: 0, ...ind }, jc: paraAttr(p, "jc", "val", styles) ?? "left", tabs: kid(kid(p, "pPr"), "tabs") };
}

interface RunLook {
  /** Bold and italic come from the style (a heading, a caption), so the run carries neither. */
  fromStyle?: boolean;
  keepSize?: boolean;
  size?: number;
}

/** Every run of a paragraph: the house font, 12pt, black. The emphasis the student gave a word stays. */
function setRuns(p: Element, styles: StyleSheet, look: RunLook = {}) {
  const doc = p.ownerDocument!;
  const runs = all(p, "r").filter((r) => isW(r, "r") && nearestPara(r) === p);
  const words = runs.filter((r) => kids(r).some((k) => isW(k, "t") && (k.textContent ?? "").trim()));
  const on = (r: Element, name: string) => toggle(runProp(r, p, name, styles)) === true;
  const allItalic = look.fromStyle && words.length > 0 && words.every((r) => on(r, "i"));
  for (const r of runs) {
    const old = kid(r, "rPr");
    const note = all(r, "footnoteReference", "endnoteReference", "footnoteRef", "endnoteRef").length > 0;
    const rPr = el(doc, "rPr");
    const add = (name: string, attrs: Record<string, string | number> = {}) => rPr.appendChild(el(doc, name, attrs));
    const font = val(runProp(r, p, "rFonts", styles), "ascii") ?? "";
    if (note) add("rStyle", { val: "FootnoteReference" });
    if (SYMBOL_FONT.test(font)) rPr.appendChild(runProp(r, p, "rFonts", styles)!.cloneNode(true));
    else if (look.keepSize) add("rFonts", { ascii: FONT_NAME, hAnsi: FONT_NAME, cs: FONT_NAME, eastAsia: FONT_NAME });
    if (!look.fromStyle && on(r, "b")) add("b");
    if (on(r, "i") && !allItalic) add("i");
    if (on(r, "caps") && !look.fromStyle) add("caps");
    if (on(r, "smallCaps") && !look.fromStyle) add("smallCaps");
    if (on(r, "strike")) add("strike");
    if (on(r, "vanish")) add("vanish");
    if (look.keepSize || look.size) {
      const size = look.size ?? Number(val(runProp(r, p, "sz", styles)) ?? 22);
      add("color", { val: "000000" });
      add("sz", { val: size });
      add("szCs", { val: size });
    }
    const u = val(runProp(r, p, "u", styles));
    if (!look.fromStyle && u && u !== "none" && !inHyperlink(r)) add("u", { val: "single" });
    const va = val(runProp(r, p, "vertAlign", styles));
    if (note) add("vertAlign", { val: "superscript" });
    else if (va && va !== "baseline") add("vertAlign", { val: va });
    if (old) r.removeChild(old);
    if (rPr.firstChild) r.insertBefore(rPr, r.firstChild);
  }
}

function nearestPara(n: Node): Element | null {
  for (let c = n.parentNode; c; c = c.parentNode) if (isW(c, "p")) return c as Element;
  return null;
}

const inHyperlink = (r: Element) => isW(r.parentNode, "hyperlink");

const inTextBox = (p: Element): boolean => {
  for (let c = p.parentNode; c; c = c.parentNode) if ((c as Element).localName === "txbxContent") return true;
  return false;
};

/** Italicise characters [start, end) of a paragraph, splitting runs where they begin and end. */
function italicise(p: Element, start: number, end: number): boolean {
  let at = 0;
  let changed = false;
  for (const t of textNodes(p)) {
    const s = t.textContent ?? "";
    const a = Math.max(start, at) - at;
    const b = Math.min(end, at + s.length) - at;
    at += s.length;
    if (a >= b) continue;
    const run = t.parentNode as Element;
    if (toggle(kid(kid(run, "rPr"), "i")) === true) continue;
    changed = true;
    const piece = (from: number, to: number): Element => {
      const r = run.cloneNode(false) as Element;
      const rPr = kid(run, "rPr");
      if (rPr) r.appendChild(rPr.cloneNode(true));
      const nt = t.cloneNode(false) as Element;
      setText(nt, s.slice(from, to));
      r.appendChild(nt);
      return r;
    };
    // The run may hold more than this text: what stands before and after it keeps its own run.
    const before = run.cloneNode(false) as Element;
    const after = run.cloneNode(false) as Element;
    const rPr = kid(run, "rPr");
    if (rPr) {
      before.appendChild(rPr.cloneNode(true));
      after.appendChild(rPr.cloneNode(true));
    }
    let seen = false;
    for (const k of kids(run)) {
      if (isW(k, "rPr")) continue;
      if (k === t) {
        seen = true;
        continue;
      }
      (seen ? after : before).appendChild(k);
    }
    const mid = piece(a, b);
    const midPr = kid(mid, "rPr") ?? (mid.insertBefore(el(run.ownerDocument!, "rPr"), mid.firstChild) as Element);
    const bold = kid(midPr, "b");
    const i = el(run.ownerDocument!, "i");
    const anchor = bold ? bold.nextSibling : (kid(midPr, "rFonts")?.nextSibling ?? kid(midPr, "rStyle")?.nextSibling ?? midPr.firstChild);
    midPr.insertBefore(i, anchor);
    const parent = run.parentNode!;
    const real = (r: Element) => kids(r).some((k) => !isW(k, "rPr"));
    for (const r of [real(before) ? before : null, a > 0 ? piece(0, a) : null, mid, b < s.length ? piece(b, s.length) : null, real(after) ? after : null]) if (r) parent.insertBefore(r, run);
    parent.removeChild(run);
  }
  return changed;
}

/** Word's page breaks and its remembered ones: a page now starts where a heading says so. */
function dropBreaks(p: Element): boolean {
  let dropped = false;
  for (const b of all(p, "br", "lastRenderedPageBreak")) {
    if (b.localName === "br" && !["page", "column"].includes(val(b, "type") ?? "")) continue;
    if (b.localName === "br") dropped = true;
    remove(b);
  }
  return dropped;
}

/** Bookmarks a removed paragraph carried move to its neighbour, so a cross-reference never points at nothing. */
function saveBookmarks(from: Element, to: Element | null) {
  if (!to) return;
  for (const b of all(from, "bookmarkStart", "bookmarkEnd")) {
    const name = val(b, "name") ?? "";
    if (b.localName === "bookmarkStart" && /^_(Toc|GoBack)/.test(name)) continue;
    const pPr = kid(to, "pPr");
    to.insertBefore(b, isW(to, "p") ? (pPr ? pPr.nextSibling : to.firstChild) : null);
  }
}

// ─── Text the rules correct ──────────────────────────────────────────────────

/** A dash between two clauses becomes a comma (P2, P3). Ranges, hyphenated words and lone dashes stay. */
export function dashSpots(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(/(?<=[\p{L}\p{N})\]'’"”%])(\s*[—]\s*|\s+[–]\s+|\s+-{1,2}\s+|\p{Zs}*[–](?=\p{L}{4,})(?<=\p{L}{4,}\p{Zs}*[–]))(?=[\p{L}('‘"“])/gu)) {
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/** Names and abbreviations as the student's own prose writes them, so a heading's change of case never spoils one. */
export interface Names {
  nouns: ReadonlySet<string>;
  /** "Zuri Retail", "Microsoft Office": two capitalised words side by side inside a sentence. */
  pairs: ReadonlySet<string>;
  /** SIWES, CUMS: written in capitals in the prose. */
  short: ReadonlySet<string>;
  /** "siwes" to SIWES. */
  long: ReadonlyMap<string, string>;
}

const bareWord = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

export function namesIn(prose: string[]): Names {
  const pairs = new Set<string>();
  const short = new Set<string>();
  for (const text of prose) {
    const words = text.split(/\s+/);
    words.forEach((w, i) => {
      const a = bareWord(w);
      if (/^\p{Lu}[\p{Lu}\p{N}]+$/u.test(a)) short.add(a);
      const b = bareWord(words[i + 1] ?? "");
      // Not across a full stop, and not from the first word of a sentence.
      if (i > 0 && !/[.!?:]$/.test(words[i - 1]) && !/[.,;:!?]$/.test(w) && /^\p{Lu}\p{L}*\p{Ll}/u.test(a) && /^\p{Lu}\p{L}*\p{Ll}/u.test(b)) pairs.add(`${a} ${b}`);
    });
  }
  // "Siwes" in a heading is SIWES everywhere else: longer ones are put right, unless the prose also uses the plain word.
  const plain = new Set(prose.flatMap((t) => t.split(/\s+/).map(bareWord)).filter((w) => w === w.toLowerCase()));
  const long = new Map([...short].filter((s) => s.length >= 4 && !plain.has(s.toLowerCase())).map((s) => [s.toLowerCase(), s]));
  return { nouns: properNounsFrom(prose), pairs, short, long };
}

function caseOf(want: HeadingCase, text: string, names: Names): string {
  if (want === "upper") return text.toUpperCase();
  const next = (want === "title" ? titleCase(text) : sentenceCase(text, names.nouns)).split(/(\s+)/);
  const was = text.split(/(\s+)/);
  if (next.length !== was.length) return next.join("");
  const letters = text.replace(/[^A-Za-z]/g, "");
  const shouted = letters.length >= 4 && letters === letters.toUpperCase();
  return next
    .map((w, i) => {
      const full = names.long.get(bareWord(w).toLowerCase());
      if (full) return w.replace(bareWord(w), full);
      w = w.replace(/(?<=\p{Ll})(['’])S$/u, "$1s");
      if (shouted) return names.short.has(bareWord(was[i])) ? was[i] : w;
      const here = bareWord(was[i]);
      return names.pairs.has(`${here} ${bareWord(was[i + 2] ?? "")}`) || names.pairs.has(`${bareWord(was[i - 2] ?? "")} ${here}`) ? was[i] : w;
    })
    .join("");
}
export const HEADING_NUMBER = /^\s*(\d{1,2}(?:\.\d{1,2})*)\.?[\s ]*(?=[^\d.\s])/;

/** The heading's words in the case its level asks for, letter for letter, and "2.1 " in front of it. */
export function casedHeading(text: string, want: HeadingCase, names: Names): string {
  const n = HEADING_NUMBER.exec(text);
  const words = text.slice(n ? n[0].length : 0);
  const next = caseOf(want, words, names);
  return (n ? n[0] : "") + (next.length === words.length ? next : words);
}

const trimPara = (p: Element) => {
  const s = typed(p);
  const lead = /^\s+/.exec(s)?.[0].length ?? 0;
  if (lead) spliceText(p, 0, lead, "");
  const t = typed(p);
  const tail = /\s+$/.exec(t)?.[0].length ?? 0;
  if (tail && t.length > tail) spliceText(p, t.length - tail, t.length, "");
};

/** Tabs and line breaks inside a heading or a caption read as one space. */
const flatten = (p: Element) => {
  const doc = p.ownerDocument!;
  for (const b of all(p, "tab", "br", "cr")) {
    if (!isW(b.parentNode, "r")) continue;
    const t = el(doc, "t");
    setText(t, " ");
    b.parentNode!.replaceChild(t, b);
  }
  const s = typed(p);
  const doubles = [...s.matchAll(/[\s ]{2,}/g)].reverse();
  for (const d of doubles) spliceText(p, d.index, d.index + d[0].length, " ");
  trimPara(p);
};

// ─── Captions ────────────────────────────────────────────────────────────────

type CaptionKind = "table" | "figure" | "plate";
const kindOf = (role: string): CaptionKind => (role === "table-caption" ? "table" : role === "plate-caption" ? "plate" : "figure");
const WORD: Record<CaptionKind, string> = { table: "Table", figure: "Figure", plate: "Plate" };

interface Caption {
  p: Element;
  kind: CaptionKind;
  chapter: number | null;
  label: string;
}

/** The label each caption should carry: 4.1, 4.2 by chapter, or 1, 2, 3 in a paper with no chapters. */
export function expectedLabels(captions: { kind: CaptionKind; chapter: number | null; label: string }[], byChapter: boolean): string[] {
  const count = new Map<string, number>();
  return captions.map((c) => {
    // One chapter sent on its own has no "CHAPTER FOUR" line, but its captions already say 4.1, 4.2.
    const typedChapter = /^(\d+)\.\d/.exec(c.label)?.[1];
    const chapter = byChapter ? String(c.chapter) : (typedChapter ?? null);
    const key = `${c.kind}:${chapter}`;
    const n = (count.get(key) ?? 0) + 1;
    count.set(key, n);
    return chapter ? `${chapter}.${n}` : String(n);
  });
}

const MENTION = /\b(tables?|figures?|figs?\.?|plates?)(\s+)(\d+(?:[.\-]\d+)*(?:\s*(?:,|and|&)\s*\d+(?:[.\-]\d+)*)*)/gi;

// ─── The formatter ───────────────────────────────────────────────────────────

export async function formatDocument(bytes: Uint8Array, opts: FormatOptions = {}): Promise<FormatOutcome> {
  const zip = await JSZip.loadAsync(bytes).catch(() => null);
  const read = async (name: string) => (await zip?.file(name)?.async("string")) ?? null;
  const xml = await read("word/document.xml");
  if (!zip || !xml) throw new Error(CANNOT_OPEN);
  const styles = readStyles(await read("word/styles.xml"));
  const doc = parseXml(xml);
  const body = kid(doc.documentElement, "body");
  if (!body) throw new Error(CANNOT_OPEN);
  const done: string[] = [];
  const todo: string[] = [];
  const headings = headingProfileFor({ referencingStyle: opts.law ? "NALT" : null });

  settle(doc, body, done);
  const st = classify(body, styles, await read("word/numbering.xml"));
  const hasFront = st.blocks.some((b) => b.region === "cover" || b.region === "prelim");
  const byChapter = st.chapters.length > 0;
  const names = namesIn(proseOf(st));

  // ── Wide pages (a landscape table) keep their own section ──
  const wide = landscapeRanges(body, st);

  // ── Every block its look, read from the old styles before they go ──
  const coverBreaks = new Set(st.blocks.filter((b) => b.region === "cover" && kid(kid(b.el, "pPr"), "sectPr") && val(kid(kid(kid(b.el, "pPr"), "sectPr"), "type")) !== "continuous").map((b) => b.el));
  let dashes = 0;
  let etAl = 0;
  let abstract = false;
  const numbers = headingNumbers(st);
  const captions: Caption[] = [];
  const order = st.blocks.filter((b) => b.role !== "contents");
  order.forEach((b, i) => {
    const next = order[i + 1];
    if (isW(b.el, "tbl")) {
      formatTable(b, styles, captions, byChapter);
      return;
    }
    const p = b.el;
    for (const box of all(p, "p").filter((x) => isW(x, "p") && inTextBox(x))) {
      const look = frozenLook(box, styles);
      setRuns(box, styles, { keepSize: true });
      setPara(box, look);
    }
    fitPictures(p);
    if (b.region !== "appendix" && b.region !== "cover") dropBreaks(p);
    const numPr = b.marker && b.role === "list" ? numPrOf(p, styles) : null;
    if (b.role === "h1" || b.role === "chapter-title" || b.role === "appendix") abstract = /^abstract$/i.test(b.text.replace(/[:.\s]+$/, ""));
    switch (b.role) {
      case "cover": {
        // The cover and the title page keep the layout the student gave them, page for page.
        const look = frozenLook(p, styles);
        const prev = order[i - 1];
        const startsPage = kid(kid(p, "pPr"), "pageBreakBefore") !== null || Boolean(prev && coverBreaks.has(prev.el));
        setRuns(p, styles);
        setPara(p, { ...look, pageBreakBefore: startsPage });
        return;
      }
      case "blank":
        // Empty lines under a floating picture are the room it stands in.
        if (floats(order, i)) {
          setPara(p, frozenLook(p, styles));
          return;
        }
        setPara(p, {});
        return;
      case "h1":
      case "chapter-title":
      case "appendix": {
        // A number Word typed itself becomes part of the heading, so the contents page shows it everywhere.
        if (b.marker && !b.bullet) prepend(p, `${b.marker.replace(/\.$/, "")} `);
        setRuns(p, styles, { fromStyle: true });
        flatten(p);
        recase(p, typed(p).toUpperCase().length === typed(p).length ? typed(p).toUpperCase() : typed(p));
        const ownPage = byChapter || b.region !== "body" || b.role === "appendix" || CHAPTER.test(b.text);
        setPara(p, { style: b.role === "appendix" ? "AppendixHeading" : "Heading1", pageBreakBefore: ownPage && b.role !== "chapter-title" });
        return;
      }
      case "h2":
      case "h3": {
        const typedNumber = HEADING_NUMBER.exec(typed(p));
        if (!typedNumber && b.marker && !b.bullet && /\d/.test(b.marker)) prepend(p, `${b.marker.replace(/\.$/, "")} `);
        else if (!typedNumber && numbers.fill.get(p)) prepend(p, `${numbers.fill.get(p)} `);
        setRuns(p, styles, { fromStyle: true });
        flatten(p);
        const n = HEADING_NUMBER.exec(typed(p));
        if (n) spliceText(p, 0, n[0].length, `${n[1]} `);
        recase(p, casedHeading(typed(p), b.role === "h2" ? headings.h2 : headings.h3, names));
        setPara(p, { style: b.role === "h2" ? "Heading2" : "Heading3" });
        return;
      }
      case "table-caption":
      case "figure-caption":
      case "plate-caption":
        caption(p, kindOf(b.role), b.chapter, styles, captions);
        return;
      case "figure":
      case "equation":
        setRuns(p, styles);
        setPara(p, { keepNext: b.role === "figure" && Boolean(next && /figure-caption|plate-caption/.test(next.role)), spacing: { before: 0, after: 0, line: 480, lineRule: "auto" }, ind: { left: 0, firstLine: 0 }, jc: "center" });
        return;
      case "reference":
        setRuns(p, styles);
        trimPara(p);
        setPara(p, { style: opts.law ? STYLE.sourceEntry.id : STYLE.reference.id });
        break;
      default: {
        setRuns(p, styles);
        if (b.region === "appendix") {
          setPara(p, { ...frozenLook(p, styles), numPr: numPrOf(p, styles) });
          break;
        }
        trimPara(p);
        if (b.region === "body") {
          for (const [from, to] of dashSpots(typed(p)).reverse()) {
            spliceText(p, from, to, ", ");
            dashes++;
          }
        }
        const signature = b.region === "prelim" && !abstract && b.text.length < 100;
        if (b.role === "list") setPara(p, { numPr, ind: { left: 720 + (numPr?.ilvl ?? 0) * 360, hanging: 360 } });
        else if (signature) setPara(p, { ind: { left: 0, firstLine: 0 }, jc: paraAttr(p, "jc", "val", styles) === "center" ? "center" : "left", tabs: kid(kid(p, "pPr"), "tabs") });
        else setPara(p, { style: abstract && b.region === "prelim" ? STYLE.abstractText.id : null });
      }
    }
  });

  for (const p of all(body, "p").filter((x) => isW(x, "p"))) {
    for (const m of [...typed(p).matchAll(/\bet\.?\s+al\b\.?/g)].reverse()) if (italicise(p, m.index, m.index + m[0].length)) etAl++;
  }
  if (dashes) done.push(`${dashes} dash${dashes === 1 ? "" : "es"} between clauses changed to ${dashes === 1 ? "a comma" : "commas"}.`);
  if (etAl) done.push(`${etAl} "et al." set in italics.`);
  if (numbers.fill.size) done.push(`${numbers.fill.size} section headings had no number; they are numbered in order.`);
  todo.push(...numbers.todo);

  joinChapterTitles(doc, order, todo);
  labelCaptions(body, captions, byChapter, done, todo);
  placeCaptions(order, done);
  equations(doc, order, todo);
  sortReferences(order, opts, done, todo);
  dropBlanks(order);
  contentsPages(doc, body, st, captions, hasFront, done);
  sections(doc, body, st, wide);

  if (st.deep.length) todo.push(`${st.deep.length} heading${st.deep.length === 1 ? " goes" : "s go"} deeper than three levels (for example "${st.deep[0]}"). They are set as third-level headings: check each one.`);
  if (st.unsure.length) todo.push(`${st.unsure.length} bold line${st.unsure.length === 1 ? " looks" : "s look"} like a heading with no number: ${st.unsure.slice(0, 6).map((u) => `"${u.slice(0, 60)}"`).join(", ")}. If one is a heading, give it Heading 2 or Heading 3.`);
  if (st.bodyStart < 0) todo.push("No chapter or numbered section was found in this file, so its headings could not be set. Apply Heading 1, 2 and 3 in Word.");

  // ── The other parts ──
  zip.file("word/styles.xml", await mergedStyles(await houseStyles(Boolean(opts.law)), styles, body));
  for (const name of ["word/footnotes.xml", "word/endnotes.xml"]) {
    const notes = await read(name);
    if (notes) zip.file(name, formatNotes(notes, styles, Boolean(opts.law)));
  }
  const numbering = await read("word/numbering.xml");
  if (numbering) zip.file("word/numbering.xml", plainNumbering(numbering));
  await footers(zip, doc, body);
  zip.file("word/document.xml", serialize(doc));
  await refreshFields(zip);
  const buffer = await closeFields(await finalizeDocx(await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })));
  if (st.blocks.some((b) => b.region === "body" && isW(b.el, "p") && all(b.el, "wrapNone").length)) todo.push("Some pictures or shapes in this file float over the page instead of standing in the text. Check that none covers any words; if one does, right-click it, Wrap Text, Top and Bottom.");
  return { buffer, done: [...new Set(done)], todo: [...new Set(todo)] };
}

/** The student's own sentences in the main body, which say how names are written. */
export const proseOf = (st: Structure) => st.blocks.filter((b) => ["body", "list"].includes(b.role) && b.region === "body").map((b) => b.text);

/** Accept tracked changes, drop comments, and take content controls and smart tags off the text they hold. */
function settle(doc: Document, body: Element, done: string[]) {
  const tracked = all(body, "ins", "del", "moveFrom", "moveTo").filter((e) => !isW(e.parentNode, "rPr"));
  for (const e of tracked) if (["del", "moveFrom"].includes(e.localName)) remove(e);
  for (const e of tracked) if (["ins", "moveTo"].includes(e.localName) && e.parentNode) unwrap(e);
  if (tracked.length) done.push("Tracked changes in the file were accepted.");
  const comments = all(body, "commentRangeStart", "commentRangeEnd", "commentReference");
  for (const c of comments) remove(c);
  if (comments.length) done.push("Comments in the margin were taken out of the finished copy.");
  for (const e of all(body, "sdt")) {
    const content = kid(e, "sdtContent");
    for (const k of kids(e)) if (k !== content) remove(k);
    if (content) unwrap(content);
    unwrap(e);
  }
  for (const e of all(body, "smartTag", "customXml")) {
    for (const k of kids(e)) if (/Pr$/.test(k.localName)) remove(k);
    unwrap(e);
  }
  for (const e of all(body, "proofErr", "permStart", "permEnd", "pPrChange", "rPrChange", "tblPrChange", "tcPrChange", "trPrChange", "sectPrChange")) remove(e);
  void doc;
}

function numPrOf(p: Element, styles: StyleSheet): { numId: string; ilvl: number } | null {
  let numId: string | null = null;
  let ilvl: string | null = null;
  const own = kid(kid(p, "pPr"), "numPr");
  numId = val(kid(own, "numId"));
  ilvl = val(kid(own, "ilvl"));
  for (const s of styles.chain(styleIdOf(p))) {
    const n = kid(s.pPr, "numPr");
    numId ??= val(kid(n, "numId"));
    ilvl ??= val(kid(n, "ilvl"));
  }
  return numId && numId !== "0" ? { numId, ilvl: Number(ilvl ?? 0) } : null;
}

function prepend(p: Element, text: string) {
  const first = textNodes(p)[0];
  if (first) setText(first, text + (first.textContent ?? "").replace(/^\s+/, ""));
}

/** A picture wider than the text between the margins is scaled to fit, keeping its shape. */
function fitPictures(scope: Element) {
  for (const inline of all(scope, "inline")) {
    const ext = kids(inline).find((k) => k.localName === "extent");
    const cx = Number(ext?.getAttribute("cx") ?? 0);
    if (!ext || cx <= MAX_IMAGE_EMU) continue;
    const k = MAX_IMAGE_EMU / cx;
    for (const e of [ext, ...all(inline, "ext")]) {
      const w = Number(e.getAttribute("cx") ?? 0);
      const h = Number(e.getAttribute("cy") ?? 0);
      if (!w || !h) continue;
      e.setAttribute("cx", String(Math.round(w * k)));
      e.setAttribute("cy", String(Math.round(h * k)));
    }
  }
}

// ─── Headings ────────────────────────────────────────────────────────────────

/** Section numbers: filled in when the file has none at all, reported when they run out of order. */
function headingNumbers(st: Structure): { fill: Map<Element, string>; todo: string[] } {
  const fill = new Map<Element, string>();
  const todo: string[] = [];
  const list = st.blocks.filter((b) => (b.role === "h2" || b.role === "h3") && b.region === "body" && b.chapter !== null);
  const numberOf = (b: Block) => HEADING_NUMBER.exec(b.text)?.[1] ?? (b.marker && !b.bullet && /\d/.test(b.marker) ? b.marker.replace(/\.$/, "") : null);
  const none = list.filter((b) => !numberOf(b));
  if (!list.length) return { fill, todo };
  if (none.length === list.length && st.chapters.length) {
    let chapter = -1;
    let two = 0;
    let three = 0;
    for (const b of list) {
      if (b.chapter !== chapter) {
        chapter = b.chapter as number;
        two = three = 0;
      }
      if (b.role === "h2") {
        two++;
        three = 0;
        fill.set(b.el, `${chapter}.${two}`);
      } else {
        three++;
        fill.set(b.el, `${chapter}.${Math.max(1, two)}.${three}`);
      }
    }
  } else if (none.length) {
    todo.push(`${none.length} section heading${none.length === 1 ? " has" : "s have"} no number while the others are numbered (for example "${none[0].text.slice(0, 70)}"). Number ${none.length === 1 ? "it" : "them"} in order.`);
  }
  return { fill, todo };
}

/** "CHAPTER ONE" and the title typed under it become one heading on two lines, as the contents page needs. */
function joinChapterTitles(doc: Document, order: Block[], todo: string[]) {
  order.forEach((b, i) => {
    if (b.role !== "h1") return;
    const p = b.el;
    const m = CHAPTER.exec(oneLine(typed(p)));
    if (!m) return;
    const s = typed(p);
    const head = /^\s*chapter\s+[a-z0-9]+\b[\s:.\-–—]*/i.exec(s)!;
    spliceText(p, 0, head[0].length, "");
    const rest = all(p, "r").filter((r) => isW(r, "r"));
    const title = order.slice(i + 1).find((x) => x.role !== "blank");
    const under = title?.role === "chapter-title" ? title.el : null;
    const pPr = kid(p, "pPr");
    const word = el(doc, "t");
    setText(word, `CHAPTER ${chapterWord(chapterNumber(m[1]) || 1)}`.toUpperCase());
    const first = el(doc, "r", {}, [word]);
    p.insertBefore(first, pPr ? pPr.nextSibling : p.firstChild);
    if (under) for (const k of kids(under)) if (!isW(k, "pPr")) p.appendChild(k);
    if (oneLine(typed(p)).length > (word.textContent ?? "").length) {
      // The space is for the contents page, where Word drops the line break: "CHAPTER ONE INTRODUCTION".
      setText(word, `${word.textContent} `);
      first.appendChild(el(doc, "br"));
    } else {
      todo.push(`Chapter ${chapterNumber(m[1])} has no title under "CHAPTER ${chapterWord(chapterNumber(m[1]) || 1).toUpperCase()}". Ask the client for it.`);
    }
    for (const r of rest) if (!kids(r).some((k) => !isW(k, "rPr"))) remove(r);
    if (under && title) {
      remove(under);
      title.role = "blank";
    }
  });
}

// ─── Captions and tables ─────────────────────────────────────────────────────

function caption(p: Element, kind: CaptionKind, chapter: number | null, styles: StyleSheet, out: Caption[]) {
  setRuns(p, styles, { fromStyle: true });
  flatten(p);
  const m = CAPTION.exec(typed(p));
  if (m) {
    const head = /^(table|figure|fig\.?|plate)\s*\d+(?:\s*[.\-]\s*\d+)*[a-z]?\s*[:.\-–—]*\s*/i.exec(typed(p))!;
    const label = m[2].replace(/\s+/g, "").replace(/-/g, ".");
    spliceText(p, 0, head[0].length, `${WORD[kind]} ${label}${m[3] ? ": " : ""}`);
    out.push({ p, kind, chapter, label });
  }
  setPara(p, { style: kind === "table" ? STYLE.tableCaption.id : kind === "plate" ? PLATE_CAPTION.id : STYLE.figureCaption.id });
}

const RULE = { val: "single", sz: 4, space: 0, color: "000000" };
const NONE = { val: "nil" };

/** Is this table a grid of data, or a frame the student used to place pictures or text? */
export function tableKind(tbl: Element): "data" | "pictures" | "frame" {
  if (hasDrawing(tbl)) return "pictures";
  const rows = kids(tbl).filter((k) => isW(k, "tr"));
  const cells = rows.map((r) => kids(r).filter((k) => isW(k, "tc")).length);
  return rows.length >= 2 && Math.max(0, ...cells) >= 2 ? "data" : "frame";
}

function formatTable(b: Block, styles: StyleSheet, captions: Caption[], byChapter: boolean) {
  const tbl = b.el;
  const doc = tbl.ownerDocument!;
  const kind = tableKind(tbl);
  const data = kind === "data" && b.region === "body";
  fitPictures(tbl);
  for (const p of all(tbl, "p").filter((x) => isW(x, "p"))) {
    const role = b.region === "body" && !inTextBox(p) ? cellCaptionRole(p) : null;
    if (role && !data) {
      caption(p, kindOf(role), byChapter ? b.chapter : null, styles, captions);
      continue;
    }
    const frozen = frozenLook(p, styles);
    const numPr = numPrOf(p, styles);
    setRuns(p, styles, inTextBox(p) ? { keepSize: true } : {});
    if (data) setPara(p, { style: STYLE.tableText.id, numPr, ind: numPr ? { left: 360, hanging: 360 } : undefined, jc: frozen.jc && ["center", "right", "end"].includes(frozen.jc) ? frozen.jc : undefined });
    else if (kind === "pictures" && hasDrawing(p)) setPara(p, { keepNext: true, spacing: { before: 0, after: 0, line: 240, lineRule: "auto" }, ind: { left: 0, firstLine: 0 }, jc: "center" });
    else setPara(p, { ...frozen, numPr });
    dropBreaks(p);
  }
  if (b.region === "cover" || b.region === "appendix") return;
  const tblPr = kid(tbl, "tblPr") ?? (tbl.insertBefore(el(doc, "tblPr"), tbl.firstChild) as Element);
  const rows = kids(tbl).filter((k) => isW(k, "tr"));
  fitColumns(tbl, rows);
  if (kind === "pictures" && b.region === "body") {
    // The frame around a picture is not part of the figure.
    setTblPr(tblPr, "tblBorders", el(doc, "tblBorders", {}, ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => el(doc, s, NONE))));
    setTblPr(tblPr, "jc", el(doc, "jc", { val: "center" }));
    setTblPr(tblPr, "tblInd", null);
    for (const tc of all(tbl, "tcBorders")) remove(tc);
  }
  if (!data) return;
  setTblPr(tblPr, "tblStyle", null);
  setTblPr(tblPr, "tblLook", null);
  setTblPr(tblPr, "shd", null);
  setTblPr(tblPr, "tblInd", null);
  setTblPr(tblPr, "tblpPr", null);
  setTblPr(tblPr, "tblCellSpacing", null);
  setTblPr(tblPr, "tblCellMar", el(doc, "tblCellMar", {}, [el(doc, "left", { w: 80, type: "dxa" }), el(doc, "right", { w: 80, type: "dxa" })]));
  setTblPr(tblPr, "jc", el(doc, "jc", { val: "center" }));
  setTblPr(tblPr, "tblBorders", el(doc, "tblBorders", {}, [el(doc, "top", RULE), el(doc, "left", NONE), el(doc, "bottom", RULE), el(doc, "right", NONE), el(doc, "insideH", NONE), el(doc, "insideV", NONE)]));
  const head = headerRows(rows);
  rows.forEach((tr, r) => {
    const trPr = kid(tr, "trPr") ?? (tr.insertBefore(el(doc, "trPr"), kids(tr).find((k) => !isW(k, "tblPrEx")) ?? null) as Element);
    for (const name of ["cantSplit", "tblHeader", "trHeight"]) {
      const e = kid(trPr, name);
      if (e) remove(e);
    }
    trPr.insertBefore(el(doc, "cantSplit"), trPr.firstChild);
    if (r < head) trPr.insertBefore(el(doc, "tblHeader"), trPr.firstChild!.nextSibling);
    for (const tc of kids(tr).filter((k) => isW(k, "tc"))) {
      const tcPr = kid(tc, "tcPr") ?? (tc.insertBefore(el(doc, "tcPr"), tc.firstChild) as Element);
      for (const name of ["tcBorders", "shd"]) {
        const e = kid(tcPr, name);
        if (e) remove(e);
      }
      const sides: Element[] = [];
      if (r === 0) sides.push(el(doc, "top", RULE));
      if (r === head - 1) sides.push(el(doc, "bottom", RULE));
      if (sides.length) tcPr.insertBefore(el(doc, "tcBorders", {}, sides), kids(tcPr).find((k) => ["noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark"].includes(k.localName)) ?? null);
      for (const p of all(tc, "p").filter((x) => isW(x, "p"))) {
        if (r < head) boldRuns(p);
        if (rows.length - 1 <= 40 && r < rows.length - 1) keepWithNext(p);
      }
    }
  });
}

/** The header is the first row, and any row its cells run down into. */
export function headerRows(rows: Element[]): number {
  let n = 1;
  while (n < rows.length - 1 && n < 3 && all(rows[n], "vMerge").some((v) => val(v) !== "restart") && all(rows[n - 1], "vMerge").length) n++;
  return n;
}

const TBLPR_ORDER = ["tblStyle", "tblpPr", "tblOverlap", "bidiVisual", "tblStyleRowBandSize", "tblStyleColBandSize", "tblW", "jc", "tblCellSpacing", "tblInd", "tblBorders", "shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription"];

function setTblPr(tblPr: Element, name: string, next: Element | null) {
  const old = kid(tblPr, name);
  if (old) remove(old);
  if (!next) return;
  const after = TBLPR_ORDER.slice(TBLPR_ORDER.indexOf(name) + 1);
  tblPr.insertBefore(next, kids(tblPr).find((k) => after.includes(k.localName)) ?? null);
}

/** A table wider than the margins allow is narrowed, every column by the same share. */
function fitColumns(tbl: Element, rows: Element[]) {
  const doc = tbl.ownerDocument!;
  const grid = kid(tbl, "tblGrid");
  const cols = grid ? kids(grid).filter((k) => isW(k, "gridCol")) : [];
  const total = cols.reduce((n, c) => n + Number(val(c, "w") ?? 0), 0);
  if (total <= TEXT_WIDTH) return;
  const k = TEXT_WIDTH / total;
  const scale = (e: Element) => e.setAttribute("w:w", String(Math.max(1, Math.floor(Number(val(e, "w") ?? 0) * k))));
  cols.forEach(scale);
  for (const tr of rows) for (const tc of kids(tr).filter((c) => isW(c, "tc"))) {
    const w = kid(kid(tc, "tcPr"), "tcW");
    if (w && val(w, "type") === "dxa") scale(w);
  }
  const tblPr = kid(tbl, "tblPr");
  if (tblPr) {
    setTblPr(tblPr, "tblW", el(doc, "tblW", { w: 5000, type: "pct" }));
    setTblPr(tblPr, "tblInd", null);
  }
}

function boldRuns(p: Element) {
  const doc = p.ownerDocument!;
  for (const r of textRuns(p)) {
    const rPr = kid(r, "rPr") ?? (r.insertBefore(el(doc, "rPr"), r.firstChild) as Element);
    if (!kid(rPr, "b")) rPr.insertBefore(el(doc, "b"), kids(rPr).find((k) => !["rStyle", "rFonts"].includes(k.localName)) ?? null);
  }
}

function keepWithNext(p: Element) {
  const pPr = kid(p, "pPr");
  if (pPr && !kid(pPr, "keepNext")) pPr.insertBefore(el(p.ownerDocument!, "keepNext"), kids(pPr).find((k) => !isW(k, "pStyle")) ?? null);
}

/** Captions numbered 4.1, 4.2 by chapter, with every mention in the text moved to the same number. */
function labelCaptions(body: Element, captions: Caption[], byChapter: boolean, done: string[], todo: string[]) {
  const want = expectedLabels(captions, byChapter);
  const maps = new Map<CaptionKind, Map<string, string>>();
  for (const kind of ["table", "figure", "plate"] as const) {
    const mine = captions.map((c, i) => ({ c, next: want[i] })).filter((x) => x.c.kind === kind);
    if (mine.every((x) => x.c.label === x.next)) continue;
    const map = new Map<string, string>();
    const twice = mine.filter((x, i) => mine.findIndex((y) => y.c.label === x.c.label) !== i);
    if (twice.length) {
      todo.push(`Two ${WORD[kind].toLowerCase()}s are both numbered ${WORD[kind]} ${twice[0].c.label}, so a mention of it in the text could mean either. Number the ${WORD[kind].toLowerCase()}s in order and correct the mentions.`);
      continue;
    }
    for (const x of mine) map.set(x.c.label, x.next);
    maps.set(kind, map);
    for (const x of mine) {
      const head = /^(\w+) ([\d.]+[a-z]?)/i.exec(typed(x.c.p));
      if (head) spliceText(x.c.p, 0, head[0].length, `${WORD[kind]} ${x.next}`);
    }
    done.push(`${WORD[kind]}s renumbered in order (${mine.filter((x) => x.c.label !== x.next).slice(0, 3).map((x) => `${x.c.label} is now ${x.next}`).join(", ")}${mine.length > 3 ? " and so on" : ""}), in the captions and where the text mentions them.`);
  }
  if (!maps.size) return;
  const skip = new Set(captions.map((c) => c.p));
  for (const p of all(body, "p").filter((x) => isW(x, "p") && !skip.has(x))) {
    for (const m of [...typed(p).matchAll(MENTION)].reverse()) {
      const kind: CaptionKind = /^t/i.test(m[1]) ? "table" : /^p/i.test(m[1]) ? "plate" : "figure";
      const map = maps.get(kind);
      if (!map) continue;
      const next = m[3].replace(/\d+(?:[.\-]\d+)*/g, (n) => map.get(n.replace(/-/g, ".")) ?? n);
      const at = m.index + m[1].length + m[2].length;
      if (next !== m[3]) spliceText(p, at, at + m[3].length, next);
    }
  }
}

/** A table's caption sits above it and a figure's below it (T6, FG2). */
function placeCaptions(order: Block[], done: string[]) {
  let moved = 0;
  const real = order.filter((b) => b.role !== "blank" && b.role !== "chapter-title" && b.role !== "contents");
  const run = (caption: string[], thing: (b?: Block) => boolean, right: 1 | -1) => {
    const at = real.map((b, i) => (caption.includes(b.role) ? i : -1)).filter((i) => i >= 0);
    const only = (side: number) => at.filter((i) => thing(real[i + side]) && !thing(real[i - side])).length;
    // Where a caption stands between two tables, the way this student captions settles whose it is.
    const habit = only(-right) > only(right) ? -right : right;
    const claimed = new Set<Block>();
    for (const i of at) {
      const side = [habit, -habit].find((s) => thing(real[i + s]) && !claimed.has(real[i + s]));
      if (!side) continue;
      const target = real[i + side];
      claimed.add(target);
      if (side === right) continue;
      const parent = target.el.parentNode!;
      parent.insertBefore(real[i].el, right === 1 ? target.el : target.el.nextSibling);
      moved++;
    }
  };
  run(["table-caption"], (b) => Boolean(b && isW(b.el, "tbl") && tableKind(b.el) !== "pictures"), 1);
  run(["figure-caption", "plate-caption"], (b) => Boolean(b && (b.role === "figure" || (isW(b.el, "tbl") && tableKind(b.el) === "pictures"))), -1);
  if (moved) done.push(`${moved} caption${moved === 1 ? "" : "s"} moved to the right side: above a table, below a figure.`);
}

// ─── Equations ───────────────────────────────────────────────────────────────

/** A numbered equation goes into a borderless two-column line: the equation, then its number (EQ1-EQ3). */
function equations(doc: Document, order: Block[], todo: string[]) {
  let bare = 0;
  for (const b of order) {
    if (b.role !== "equation" || b.region !== "body") continue;
    const p = b.el;
    const number = /(\d+(?:\.\d+)*)/.exec(typed(p))?.[1];
    const math = all(p, "oMathPara", "oMath").filter((m) => !["oMathPara", "oMath"].includes((m.parentNode as Element).localName));
    if (!number || math.length !== 1) {
      if (!number) bare++;
      continue;
    }
    const centred = (jc: string, ...children: Node[]) => el(doc, "p", {}, [el(doc, "pPr", {}, [el(doc, "pStyle", { val: STYLE.equation.id }), el(doc, "jc", { val: jc })]), ...children]);
    const inner = math[0].localName === "oMathPara" ? (kids(math[0]).find((k) => k.localName === "oMath") ?? math[0]) : math[0];
    const t = el(doc, "t");
    setText(t, number);
    const cell = (w: number, ...c: Node[]) => el(doc, "tc", {}, [el(doc, "tcPr", {}, [el(doc, "tcW", { w, type: "dxa" }), el(doc, "vAlign", { val: "center" })]), ...c]);
    const left = TEXT_WIDTH - 1100;
    const table = el(doc, "tbl", {}, [
      el(doc, "tblPr", {}, [el(doc, "tblW", { w: TEXT_WIDTH, type: "dxa" }), el(doc, "tblBorders", {}, ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => el(doc, s, NONE))), el(doc, "tblLayout", { type: "fixed" })]),
      el(doc, "tblGrid", {}, [el(doc, "gridCol", { w: left }), el(doc, "gridCol", { w: 1100 })]),
      el(doc, "tr", {}, [el(doc, "trPr", {}, [el(doc, "cantSplit")]), cell(left, centred("center", inner)), cell(1100, centred("right", el(doc, "r", {}, [t])))]),
    ]);
    p.parentNode!.replaceChild(table, p);
    b.el = table;
  }
  if (bare) todo.push(`${bare} equation${bare === 1 ? " has" : "s have"} no number. If the text refers to ${bare === 1 ? "it" : "them"}, add the number at the right (3.1, 3.2).`);
}

// ─── References ──────────────────────────────────────────────────────────────

/** How Word and a reader sort a reference: by its letters, capitals and accents aside. */
export const referenceKey = (text: string) => text.normalize("NFD").replace(/[^\p{L}\p{N} ]/gu, "").toLowerCase().trim();

function sortReferences(order: Block[], opts: FormatOptions, done: string[], todo: string[]) {
  const refs = order.filter((b) => b.role === "reference");
  if (refs.length < 2 || opts.numberedReferences || opts.law) return;
  if (refs.some((b) => b.marker || /^\s*(\[\d+\]|\d+[.)])\s/.test(b.text))) return;
  const keys = refs.map((b) => referenceKey(b.text));
  if (keys.every((k, i) => i === 0 || keys[i - 1].localeCompare(k) <= 0)) return;
  const odd = refs.filter((b) => !/\b(1[89]|20)\d\d[a-z]?\b|\bn\.?\s?d\b|in press|forthcoming/i.test(b.text));
  if (odd.length) {
    todo.push(`The references are not in alphabetical order, and ${odd.length} line${odd.length === 1 ? " does" : "s do"} not look like a whole reference (for example "${odd[0].text.slice(0, 70)}"), so they were not sorted. Join broken entries, then sort the list.`);
    return;
  }
  const parent = refs[0].el.parentNode!;
  const sorted = refs.map((b, i) => ({ el: b.el, key: keys[i], i })).sort((a, b) => a.key.localeCompare(b.key) || a.i - b.i);
  const marks = refs.map((b) => parent.insertBefore(b.el.ownerDocument!.createTextNode(""), b.el));
  sorted.forEach((s, i) => parent.insertBefore(s.el, marks[i]));
  marks.forEach(remove);
  done.push("The references were sorted alphabetically.");
}

// ─── Blank lines, contents pages, sections ───────────────────────────────────

/** Is this empty line beside a picture that floats over the page? */
function floats(order: Block[], i: number): boolean {
  const beside = (step: number) => {
    let j = i + step;
    while (order[j]?.role === "blank") j += step;
    const e = order[j]?.el;
    return Boolean(e && isW(e, "p") && all(e, "anchor").some((a) => all(a, "wrapNone").length > 0));
  };
  return beside(-1) || beside(1);
}

/** Empty lines used as spacing go; in the preliminary pages they hold signature gaps, so only those beside a heading do. */
function dropBlanks(order: Block[]) {
  const kept = new Set(order.filter((b, i) => b.role === "blank" && floats(order, i)));
  const near = (i: number, step: number): Block | undefined => {
    let j = i + step;
    while (order[j]?.role === "blank") j += step;
    return order[j];
  };
  const heading = (b?: Block) => !b || ["h1", "h2", "h3", "appendix"].includes(b.role);
  order.forEach((b, i) => {
    if (b.role !== "blank" || !b.el.parentNode || kept.has(b)) return;
    if (b.region === "appendix" && !heading(near(i, 1)) && !heading(near(i, -1))) return;
    if (b.region === "prelim" && !heading(near(i, 1)) && !heading(near(i, -1))) return;
    const next = near(i, 1)?.el ?? near(i, -1)?.el ?? null;
    if (next && isW(b.el.parentNode, "body")) {
      saveBookmarks(b.el, isW(next, "p") && next.parentNode ? next : null);
      remove(b.el);
    }
  });
  // Trailing blanks on the cover would spill onto a page of their own.
  const cover = order.filter((b) => b.region === "cover" && b.el.parentNode);
  // So would the empty lines (and the old section break) just before the title page starts its own.
  for (let i = cover.length - 1; i > 0; i--) {
    if (!isW(cover[i].el, "p") || !kid(kid(cover[i].el, "pPr"), "pageBreakBefore")) continue;
    for (let j = i - 1; j > 0 && isW(cover[j].el, "p") && !cover[j].text && !hasDrawing(cover[j].el); j--) {
      saveBookmarks(cover[j].el, cover[i].el);
      remove(cover[j].el);
    }
  }
  for (let i = cover.length - 1; i >= 0 && isW(cover[i].el, "p") && !cover[i].text && !hasDrawing(cover[i].el); i--) {
    saveBookmarks(cover[i].el, null);
    remove(cover[i].el);
  }
}

function tocField(doc: Document, instr: string): Element[] {
  const ch = (type: string) => el(doc, "fldChar", { fldCharType: type });
  const code = el(doc, "instrText");
  code.setAttribute("xml:space", "preserve");
  code.appendChild(doc.createTextNode(instr));
  return [el(doc, "p", {}, [el(doc, "r", {}, [ch("begin"), code, ch("separate")])]), el(doc, "p", {}, [el(doc, "r", {}, [ch("end")])])];
}

/** The old contents pages out, and new ones in their place, built from the headings and captions. */
function contentsPages(doc: Document, body: Element, st: Structure, captions: Caption[], hasFront: boolean, done: string[]) {
  const old = st.blocks.filter((b) => b.role === "contents");
  const headings = st.blocks.filter((b) => ["h1", "h2", "h3", "appendix"].includes(b.role));
  const firstBody = st.bodyStart >= 0 ? st.blocks[st.bodyStart].el : null;
  const wanted = old.length > 0 || (hasFront && st.chapters.length > 1);
  const anchor = old[0]?.el ?? firstBody;
  if (wanted && anchor && headings.length) {
    const kinds: [ContentsKind, string][] = [["contents", 'TOC \\o "1-3" \\h \\z \\u']];
    const has = (k: CaptionKind) => captions.some((c) => c.kind === k);
    if (has("table")) kinds.push(["tables", `TOC \\h \\z \\t "${STYLE.tableCaption.name},1"`]);
    if (has("figure")) kinds.push(["figures", `TOC \\h \\z \\t "${STYLE.figureCaption.name},1"`]);
    if (has("plate")) kinds.push(["plates", `TOC \\h \\z \\t "${PLATE_CAPTION.name},1"`]);
    if (st.blocks.some((b) => b.role === "appendix")) kinds.push(["appendices", 'TOC \\h \\z \\t "Appendix Heading,1"']);
    for (const [kind, instr] of kinds) {
      const t = el(doc, "t");
      setText(t, TITLES[kind]);
      const title = el(doc, "p", {}, [el(doc, "pPr", {}, [el(doc, "pStyle", { val: "Heading1" }), el(doc, "pageBreakBefore")]), el(doc, "r", {}, [t])]);
      for (const n of [title, ...tocField(doc, instr)]) anchor.parentNode!.insertBefore(n, anchor);
    }
    done.push(`${kinds.map(([k]) => TITLES[k].toLowerCase().replace(/^./, (c) => c.toUpperCase())).join(", ")} rebuilt from the headings and captions.`);
  }
  const after = firstBody;
  for (const b of old) {
    saveBookmarks(b.el, after);
    if (b.el.parentNode) remove(b.el);
  }
  void body;
}

interface Wide {
  from: Element;
  to: Element;
  sectPr: Element;
}

/** Landscape pages in the student's file, by the first and last block on them. */
function landscapeRanges(body: Element, st: Structure): Wide[] {
  const out: Wide[] = [];
  let start = 0;
  st.blocks.forEach((b, i) => {
    const sectPr = kid(kid(b.el, "pPr"), "sectPr");
    if (!sectPr) return;
    if (val(kid(sectPr, "pgSz"), "orient") === "landscape") {
      const inside = st.blocks.slice(start, i + 1).filter((x) => x.role !== "blank" && x.role !== "contents");
      if (inside.length && inside[0].region !== "cover") out.push({ from: inside[0].el, to: inside[inside.length - 1].el, sectPr: sectPr.cloneNode(true) as Element });
    }
    start = i + 1;
  });
  void body;
  return out;
}

const FOOTER_RID = "rIdHqPageNumber";
const EMPTY_RID = "rIdHqNoNumber";

function sectPr(doc: Document, o: { fmt: "lowerRoman" | "decimal"; start?: number; footer: string; landscape?: boolean }): Element {
  const ref = el(doc, "footerReference", { type: "default" });
  ref.setAttributeNS(R_NS, "r:id", o.footer);
  const m = PAGE.margin;
  return el(doc, "sectPr", {}, [
    ref,
    el(doc, "type", { val: "nextPage" }),
    o.landscape ? el(doc, "pgSz", { w: PAGE.size.height, h: PAGE.size.width, orient: "landscape" }) : el(doc, "pgSz", { w: PAGE.size.width, h: PAGE.size.height }),
    el(doc, "pgMar", { top: m.top, right: m.right, bottom: m.bottom, left: m.left, header: m.header, footer: m.footer, gutter: 0 }),
    el(doc, "pgNumType", { fmt: o.fmt, ...(o.start ? { start: o.start } : {}) }),
  ]);
}

/** Cover (counted, not shown), preliminary pages in Roman numerals, the body from 1 at Chapter One (PN1-PN4, MG1-MG4). */
function sections(doc: Document, body: Element, st: Structure, wide: Wide[]) {
  for (const s of all(body, "sectPr")) remove(s);
  const here = () => kids(body);
  const endWith = (last: Element | null, s: Element) => {
    let p = last;
    if (!p) return;
    if (!isW(p, "p")) p = body.insertBefore(el(doc, "p", {}, [el(doc, "pPr", {}, [el(doc, "spacing", { before: 0, after: 0, line: 480, lineRule: "auto" })])]), p.nextSibling) as Element;
    const pPr = kid(p, "pPr") ?? (p.insertBefore(el(doc, "pPr"), p.firstChild) as Element);
    pPr.appendChild(s);
  };
  const before = (e: Element | null | undefined) => {
    const list = here();
    const i = e ? list.indexOf(e) : -1;
    return i > 0 ? list[i - 1] : null;
  };
  const live = st.blocks.filter((b) => b.el.parentNode === (body as unknown as Node));
  const firstBody = st.bodyStart >= 0 ? st.blocks[st.bodyStart].el : null;
  const coverLast = live.filter((b) => b.region === "cover").pop()?.el ?? null;
  const list = here();
  const bodyAt = firstBody ? list.indexOf(firstBody) : -1;
  const coverAt = coverLast ? list.indexOf(coverLast) : -1;
  const hasPrelim = bodyAt > 0 && bodyAt - 1 > coverAt;
  let footer = FOOTER_RID;
  if (coverLast && (bodyAt > coverAt || bodyAt < 0)) endWith(coverLast, sectPr(doc, { fmt: "lowerRoman", start: 1, footer: EMPTY_RID }));
  else footer = FOOTER_RID;
  if (hasPrelim) endWith(before(firstBody), sectPr(doc, { fmt: "lowerRoman", ...(coverLast ? {} : { start: 1 }), footer }));
  // Landscape pages inside the body.
  let numbered = false;
  for (const w of wide) {
    const now = here();
    const from = now.indexOf(w.from);
    const to = now.indexOf(w.to);
    if (from < 0 || to < from || from <= bodyAt) continue;
    const prev = now[from - 1];
    if (prev && !kid(kid(prev, "pPr"), "sectPr")) {
      endWith(prev, sectPr(doc, { fmt: "decimal", ...(numbered ? {} : { start: 1 }), footer }));
      numbered = true;
    }
    endWith(w.to, sectPr(doc, { fmt: "decimal", footer, landscape: true }));
  }
  body.appendChild(sectPr(doc, { fmt: "decimal", ...(numbered ? {} : { start: 1 }), footer }));
  // The first block of a section already starts a page.
  for (const b of [firstBody, kids(body)[0]]) {
    const brk = kid(kid(b, "pPr"), "pageBreakBefore");
    if (brk) remove(brk);
  }
}

// ─── The other parts of the file ─────────────────────────────────────────────

/** HQ's styles, with any table style a kept table still leans on (its fonts and spacing taken off). */
async function mergedStyles(house: string, styles: StyleSheet, body: Element): Promise<string> {
  const keep = new Set<string>();
  for (const t of all(body, "tblStyle")) {
    const id = val(t);
    if (!id || !styles.byId.has(id)) {
      remove(t);
      continue;
    }
    for (const s of styles.chain(id)) if (s.type === "table") keep.add(s.id);
  }
  const extra: string[] = [];
  for (const id of keep) {
    if (house.includes(`w:styleId="${id}"`)) continue;
    const s = styles.byId.get(id)!.el.cloneNode(true) as Element;
    for (const e of all(s, "rPr", "pPr", "shd")) remove(e);
    const d = parseXml('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>');
    d.documentElement.appendChild(d.importNode(s, true));
    extra.push(/<w:style\b[\s\S]*<\/w:style>/.exec(serialize(d))?.[0].replace(/ xmlns:w="[^"]+"/g, "") ?? "");
  }
  return house.replace("</w:styles>", `${extra.join("")}</w:styles>`);
}

/** Footnotes: the house font, 10pt and single spaced in a law report, 12pt elsewhere. */
function formatNotes(xml: string, styles: StyleSheet, law: boolean): string {
  const doc = parseXml(xml);
  for (const p of all(doc.documentElement, "p").filter((x) => isW(x, "p"))) {
    if (all(p, "separator", "continuationSeparator").length) continue;
    setRuns(p, styles, { keepSize: true, size: law ? FOOTNOTE_SIZE : SIZE });
    setPara(p, { style: "FootnoteText", spacing: { before: 0, after: 0, line: 240, lineRule: "auto" } });
    for (const m of [...typed(p).matchAll(/\bet\.?\s+al\b\.?/g)].reverse()) italicise(p, m.index, m.index + m[0].length);
  }
  return serialize(doc);
}

/** List markers in the house font, size and colour; a bullet keeps its symbol font. */
function plainNumbering(xml: string): string {
  const doc = parseXml(xml);
  for (const lvl of all(doc.documentElement, "lvl")) {
    const link = kid(lvl, "pStyle");
    if (link) remove(link);
    const rPr = kid(lvl, "rPr");
    if (!rPr) continue;
    for (const k of kids(rPr)) {
      const symbol = k.localName === "rFonts" && (SYMBOL_FONT.test(val(k, "ascii") ?? "") || /courier/i.test(val(k, "ascii") ?? ""));
      if (!symbol) remove(k);
    }
  }
  return serialize(doc);
}

/** Two footers: the page number, centred, and an empty one for the cover. The student's own headers and footers are no longer used. */
async function footers(zip: JSZip, doc: Document, body: Element) {
  const used = Object.keys(zip.files).map((f) => Number(/^word\/footer(\d+)\.xml$/.exec(f)?.[1] ?? 0));
  const n = Math.max(0, ...used);
  const rels = (await zip.file("word/_rels/document.xml.rels")?.async("string")) ?? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const dropped = [...rels.matchAll(/<Relationship\b[^>]*\/>/g)].map((m) => m[0]).filter((r) => /relationships\/(?:header|footer)"/.test(r));
  let nextRels = rels;
  for (const r of dropped) {
    nextRels = nextRels.replace(r, "");
    const target = /Target="([^"]+)"/.exec(r)?.[1].replace(/^\/word\//, "");
    if (target) {
      zip.remove(`word/${target}`);
      zip.remove(`word/_rels/${target}.rels`);
    }
  }
  const open = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="${STYLE.pageNumber.id}"/><w:jc w:val="center"/></w:pPr>`;
  const r = (x: string) => `<w:r>${x}</w:r>`;
  const page = r('<w:fldChar w:fldCharType="begin"/>') + r('<w:instrText xml:space="preserve"> PAGE </w:instrText>') + r('<w:fldChar w:fldCharType="separate"/>') + r("<w:t>1</w:t>") + r('<w:fldChar w:fldCharType="end"/>');
  zip.file(`word/footer${n + 1}.xml`, `${open}${page}</w:p></w:ftr>`);
  zip.file(`word/footer${n + 2}.xml`, `${open}</w:p></w:ftr>`);
  const rel = (id: string, k: number) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer${k}.xml"/>`;
  zip.file("word/_rels/document.xml.rels", nextRels.replace("</Relationships>", `${rel(FOOTER_RID, n + 1)}${rel(EMPTY_RID, n + 2)}</Relationships>`));
  const ct = (await zip.file("[Content_Types].xml")!.async("string")).replace(/<Override\b[^>]*PartName="\/word\/(?:header|footer)\d*\.xml"[^>]*\/>/g, "");
  const over = (k: number) => `<Override PartName="/word/footer${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>`;
  zip.file("[Content_Types].xml", ct.replace("</Types>", `${over(n + 1)}${over(n + 2)}</Types>`));
  void doc;
  void body;
}

/** The line that closes a contents field takes no height, so a list that fills its page never leaves an empty one behind. */
async function closeFields(bytes: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")!.async("string");
  const end = '<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
  if (!xml.includes(end)) return bytes;
  zip.file("word/document.xml", xml.split(end).join('<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Word updates the contents pages when the file opens, and odd and even pages no longer take different footers. */
async function refreshFields(zip: JSZip) {
  const file = zip.file("word/settings.xml");
  if (!file) return;
  const doc = parseXml(await file.async("string"));
  const root = doc.documentElement;
  for (const name of ["updateFields", "evenAndOddHeaders", "trackRevisions", "mirrorMargins", "documentProtection"]) {
    const e = kid(root, name);
    if (e) remove(e);
  }
  const after = ["hdrShapeDefaults", "footnotePr", "endnotePr", "compat", "docVars", "rsids", "mathPr", "attachedSchema", "themeFontLang", "clrSchemeMapping", "doNotIncludeSubdocsInStats", "shapeDefaults", "decimalSymbol", "listSeparator"];
  root.insertBefore(el(doc, "updateFields", { val: "true" }), kids(root).find((k) => after.includes(k.localName)) ?? null);
  zip.file("word/settings.xml", serialize(doc));
}
