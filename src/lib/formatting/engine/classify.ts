/**
 * What every block of a student's document IS, worked out from the file itself:
 * its styles where they were used, and what was typed where they were not
 * ("CHAPTER ONE", "2.1 Background", "Table 4.2: Gender of respondents").
 *
 * Nothing is guessed silently: a line that only looks like a heading is left as
 * the student has it and named in `unsure`, for the specialist. Pure.
 */

import { all, hasDrawing, isW, kids, numberingOf, Numbering, oneLine, paraAttr, runProp, styleIdOf, textOf, textRuns, toggle, typed, type StyleSheet } from "./dom";

export type Role =
  | "cover" // before the first heading: the student's own cover and title page
  | "blank"
  | "h1"
  | "h2"
  | "h3"
  | "appendix"
  | "chapter-title" // the line under "CHAPTER ONE", joined onto it
  | "body"
  | "list"
  | "table-caption"
  | "figure-caption"
  | "plate-caption"
  | "figure"
  | "equation"
  | "reference"
  | "contents" // the student's old contents pages, rebuilt
  | "table";

export type Region = "cover" | "prelim" | "body" | "references" | "appendix";
export type ContentsKind = "contents" | "tables" | "figures" | "plates" | "appendices";

export interface Block {
  el: Element;
  role: Role;
  /** The text as typed, on one line. */
  text: string;
  /** Word's automatic number in front of it, which is not typed text. */
  marker: string | null;
  bullet: boolean;
  region: Region;
  chapter: number | null;
}

export interface Structure {
  blocks: Block[];
  /** Index of the first block of the main body (Chapter One), or -1 when there is none. */
  bodyStart: number;
  chapters: number[];
  /** Lines that may be headings but do not say so clearly. */
  unsure: string[];
  /** Headings deeper than the three levels the format has. */
  deep: string[];
  /** The contents pages found in the file, all rebuilt. */
  contentsPages: Set<ContentsKind>;
}

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ROMANS = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
export const CHAPTER = /^chapter\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2}|[ivx]{1,4})\b\s*[:.\-–—]*\s*(.*)$/i;

const FRONT =
  /^(title page|declaration|certification|certificate|approval( page)?|attestation|dedication|acknowledge?ments?|abstract|executive summary|preface|foreword|lists? of (abbreviations?|acronyms|symbols|notations?|nomenclatures?|cases|statutes)( and [a-z ]+)?|table of (cases|statutes)|abbreviations|nomenclature|glossary)$/i;
const CONTENTS: [ContentsKind, RegExp][] = [
  ["contents", /^(table of contents?|contents?)$/i],
  ["tables", /^lists? of tables?$/i],
  ["figures", /^lists? of figures?( and (illustrations?|plates?))?$/i],
  ["plates", /^lists? of plates?$/i],
  ["appendices", /^lists? of appendi(x|ces)$/i],
];
const BACK = /^(references?|bibliography|lists? of references?|reference list|works cited|selected bibliography)$/i;
const APPENDIX = /^(appendi(x|ces)|annexures?)\b/i;

export const CAPTION = /^(table|figure|fig\.?|plate)\s*(\d+(?:\s*[.\-]\s*\d+)*[a-z]?)\s*[:.\-–—]*\s*(.*)$/i;
/** "Table 4.1 shows that…" is a sentence, not a caption. */
const CAPTION_SENTENCE =
  /^(table|figure|fig\.?|plate)\s*[\d.\-]+[a-z]?\s+(and|shows?|showed|presents?|depicts?|above|below|illustrates?|gives?|is|are|was|were|reveals?|indicates?|summari[sz]es|displays?|describes?|contains?|provides?|lists?|represents?|explains?|has|have|also)\b/i;

const bare = (t: string) => t.replace(/^[\s:.*_-]+|[\s:.*_-]+$/g, "");
const capitals = (t: string) => {
  const l = t.replace(/[^\p{L}]/gu, "");
  return l.length >= 3 && l === l.toUpperCase();
};

export function chapterNumber(token: string): number {
  const t = token.toLowerCase();
  const w = NUMBER_WORDS.indexOf(t);
  if (w >= 0) return w + 1;
  const r = ROMANS.indexOf(t);
  if (r >= 0) return r + 1;
  return Number(t) || 0;
}

const contentsKind = (t: string): ContentsKind | null => CONTENTS.find(([, re]) => re.test(bare(t)))?.[0] ?? null;

/** A line of a contents page: an entry, a gap, and its page number ("2.1 Background ........ 14"). */
export function looksLikeEntry(raw: string): boolean {
  return raw.length < 320 && /\S(\s{2,}|\t+|\s*\.{3,}\s*|\s*…+\s*|\s)\s*([ivxlc]{1,7}|\d{1,3})\s*$/i.test(raw);
}

interface Look {
  styleLevel: number;
  toc: boolean;
  captionStyle: boolean;
  bold: boolean;
  centred: boolean;
}

function lookOf(p: Element, styles: StyleSheet): Look {
  let styleLevel = 0;
  let toc = false;
  let captionStyle = false;
  for (const s of styles.chain(styleIdOf(p))) {
    const name = s.name.toLowerCase();
    const h = /^heading\s*([1-9])$/.exec(name);
    if (h) styleLevel ||= Number(h[1]);
    if (name === "appendix heading" || name === "prelim heading") styleLevel ||= 1;
    if (/^toc\s*\d|^table of (figures|authorities)/.test(name)) toc = true;
    if (/caption$/.test(name)) captionStyle = true;
  }
  if (!styleLevel) {
    const o = paraAttr(p, "outlineLvl", "val", styles);
    if (o !== null && Number(o) < 9) styleLevel = Number(o) + 1;
  }
  const runs = textRuns(p);
  return {
    styleLevel,
    toc,
    captionStyle,
    bold: runs.length > 0 && runs.every((r) => toggle(runProp(r, p, "b", styles)) === true),
    centred: paraAttr(p, "jc", "val", styles) === "center",
  };
}

/** The body-level paragraphs that sit inside a Word contents field. */
function insideTocField(paras: Element[]): Set<Element> {
  const inside = new Set<Element>();
  const stack: { toc: boolean; instr: string }[] = [];
  for (const p of paras) {
    let hit = stack.some((f) => f.toc);
    for (const e of all(p, "fldChar", "instrText", "fldSimple")) {
      if (e.localName === "fldSimple") {
        if (/^\s*TOC\b/.test(e.getAttribute("w:instr") ?? "")) hit = true;
        continue;
      }
      if (e.localName === "instrText") {
        const f = stack[stack.length - 1];
        if (f) {
          f.instr += e.textContent ?? "";
          if (/^\s*TOC\b/.test(f.instr)) {
            f.toc = true;
            hit = true;
          }
        }
        continue;
      }
      const type = e.getAttribute("w:fldCharType");
      if (type === "begin") stack.push({ toc: false, instr: "" });
      else if (type === "end") stack.pop();
    }
    if (hit) inside.add(p);
  }
  return inside;
}

export function classify(body: Element, styles: StyleSheet, numberingXml: string | null): Structure {
  const numbering = new Numbering(numberingXml);
  const els = kids(body).filter((k) => isW(k, "p") || isW(k, "tbl"));
  const looks = new Map<Element, Look>();
  const inField = insideTocField(els.filter((e) => isW(e, "p")));
  const blocks: Block[] = els.map((e) => {
    const para = isW(e, "p");
    let marker: string | null = null;
    let bullet = false;
    for (const p of para ? [e] : all(e, "p")) {
      const n = numberingOf(p, styles);
      const m = n ? numbering.next(n.numId, n.ilvl) : null;
      if (para && m) {
        marker = oneLine(m.marker) || null;
        bullet = m.bullet;
      }
    }
    if (para) looks.set(e, lookOf(e, styles));
    return { el: e, role: para ? "body" : "table", text: oneLine(textOf(e)), marker, bullet, region: "cover", chapter: null };
  });

  const n = blocks.length;
  const isPara = (i: number) => isW(blocks[i]?.el, "p");
  const look = (i: number) => looks.get(blocks[i].el) as Look;
  const full = (i: number) => (blocks[i].marker && !blocks[i].bullet ? `${blocks[i].marker} ${blocks[i].text}` : blocks[i].text);
  const real = (i: number) => blocks[i].role !== "contents" && Boolean(blocks[i].text || hasDrawing(blocks[i].el));
  const nextReal = (i: number) => {
    for (let j = i + 1; j < n; j++) if (real(j)) return j;
    return -1;
  };
  const prevReal = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (real(j)) return j;
    return -1;
  };

  // ── The old contents pages ──
  const contentsPages = new Set<ContentsKind>();
  const chapterLine = (i: number) => isPara(i) && CHAPTER.test(full(i)) && full(i).length <= 160;
  /** Does real prose follow soon? A contents entry named "CHAPTER ONE" is followed by more entries. */
  const proseSoon = (i: number) => {
    for (let j = i + 1, seen = 0; j < n && seen < 10; j++) {
      if (!blocks[j].text) continue;
      seen++;
      if (isPara(j) && blocks[j].text.length > 160 && !inField.has(blocks[j].el)) return true;
      if (chapterLine(j)) return false;
    }
    return false;
  };
  for (let i = 0; i < n; i++) if (isPara(i) && (inField.has(blocks[i].el) || look(i).toc)) blocks[i].role = "contents";
  for (let i = 0; i < n; i++) {
    const kind = isPara(i) && blocks[i].role !== "contents" && blocks[i].text.length < 60 ? contentsKind(blocks[i].text) : null;
    if (!kind) continue;
    let end = i + 1;
    let entries = 0;
    let lines = 0;
    for (; end < n; end++) {
      const t = blocks[end].text;
      if (blocks[end].role === "contents") {
        if (t) {
          entries++;
          lines++;
        }
        continue;
      }
      if (!isPara(end)) {
        const rows = all(blocks[end].el, "tr").map((r) => oneLine(textOf(r)));
        if (rows.length && rows.filter(looksLikeEntry).length >= rows.length * 0.6) {
          entries += rows.length;
          lines += rows.length;
          continue;
        }
        break;
      }
      if (!t) continue;
      // A list of appendices often gives the titles and no page numbers.
      const entry = looksLikeEntry(textOf(blocks[end].el, "\t").trim()) || (kind === "appendices" && APPENDIX.test(t) && t.length <= 200 && !proseSoon(end));
      if (!entry) {
        if (contentsKind(t) || t.length > 220) break;
        if ((FRONT.test(bare(t)) || BACK.test(bare(t)) || chapterLine(end) || look(end).styleLevel === 1) && proseSoon(end)) break;
        if (FRONT.test(bare(t)) && (look(end).styleLevel === 1 || look(end).centred)) break;
      }
      lines++;
      if (entry) entries++;
    }
    if (lines === 0 || (entries >= 1 && entries >= lines * 0.4)) {
      contentsPages.add(kind);
      for (let j = i; j < end; j++) if (blocks[j].text || j === i) blocks[j].role = "contents";
    }
  }

  // ── Headings ──
  const unsure: string[] = [];
  const deep: string[] = [];
  const emphasis = (i: number) => look(i).styleLevel > 0 || look(i).bold || look(i).centred || capitals(blocks[i].text);
  const anyChapter = blocks.some((b, i) => b.role !== "contents" && chapterLine(i) && emphasis(i));
  const chapters: number[] = [];
  let sawHeading = false;
  let bodyStart = -1;
  let region = "cover" as Region;
  let chapter = null as number | null;
  for (let i = 0; i < n; i++) {
    const b = blocks[i];
    if (b.role === "contents" && region === "cover" && b.text) {
      region = "prelim";
      sawHeading = true;
    }
    b.region = region;
    b.chapter = chapter;
    if (b.role === "contents" || !isPara(i)) continue;
    const l = look(i);
    const t = full(i);
    if (!b.text) {
      b.role = hasDrawing(b.el) ? "figure" : all(b.el, "oMath").length ? "equation" : "blank";
      continue;
    }
    if (all(b.el, "oMath").length && typed(b.el).replace(/[\s\d().]/g, "").length < 3) {
      b.role = "equation";
      continue;
    }
    const strong = emphasis(i);
    const enter = (r: Region, c: number | null) => {
      region = r;
      chapter = c;
      b.region = r;
      b.chapter = c;
      sawHeading = true;
      if (r === "body" && bodyStart < 0) bodyStart = i;
    };
    const ch = CHAPTER.exec(t);
    if (ch && t.length <= 160 && strong && !(ch[2].length > 60 && /[.;,]$/.test(ch[2]))) {
      b.role = "h1";
      enter("body", chapterNumber(ch[1]) || (chapter ?? 0) + 1);
      chapters.push(b.chapter as number);
      // The title on the next line belongs to the chapter heading.
      const nx = nextReal(i);
      if (!ch[2] && nx > 0 && isPara(nx)) {
        const nt = full(nx);
        if (nt.length <= 160 && !CHAPTER.test(nt) && !/^\d+\.\d/.test(nt) && !hasDrawing(blocks[nx].el) && emphasis(nx)) {
          for (let j = i + 1; j <= nx; j++) {
            blocks[j].region = "body";
            blocks[j].chapter = chapter;
            if (blocks[j].role !== "contents") blocks[j].role = j === nx ? "chapter-title" : "blank";
          }
          i = nx;
        }
      }
      continue;
    }
    const name = bare(b.text);
    if (b.text.length <= 70 && strong && FRONT.test(name) && region !== "references" && (region !== "body" || l.styleLevel === 1)) {
      b.role = "h1";
      if (region !== "body") enter("prelim", null);
      continue;
    }
    if (b.text.length <= 70 && BACK.test(name) && (strong || i > n * 0.5) && (bodyStart >= 0 || i > n * 0.4)) {
      b.role = "h1";
      enter("references", null);
      continue;
    }
    if (b.text.length <= 200 && APPENDIX.test(b.text) && strong && !/[.;]$/.test(b.text) && (region === "references" || region === "appendix" || l.styleLevel === 1 || i > n * 0.75)) {
      b.role = /^(appendi(x|ces)|annexures?)$/i.test(name) ? "h1" : "appendix";
      enter("appendix", null);
      continue;
    }
    if (region === "appendix") continue; // an instrument or a listing: left as the student laid it out
    const cap = CAPTION.exec(b.text);
    if (cap && b.text.length <= 300 && !CAPTION_SENTENCE.test(b.text)) {
      const word = cap[1].toLowerCase();
      const near = (j: number) => j >= 0 && (isW(blocks[j].el, "tbl") || hasDrawing(blocks[j].el));
      if (l.captionStyle || near(nextReal(i)) || near(prevReal(i))) {
        b.role = word === "table" ? "table-caption" : word === "plate" ? "plate-caption" : "figure-caption";
        continue;
      }
    }
    const num = /^(\d{1,2})((?:\.\d{1,2})+)\.?\s*(?=[\p{L}"'“‘(])/u.exec(t);
    const depth = num ? num[2].split(".").length : 0; // "2.1" = 2, "2.1.3" = 3
    const short = b.text.length <= 170 && !(b.text.length > 70 && /[.;:,]$/.test(b.text));
    if (l.styleLevel > 0 && b.text.length <= 240 && !l.captionStyle && region !== "references") {
      if (region === "cover" && !num) continue; // a title set in a heading style on the cover
      // The number typed in front says the level better than the style does.
      let level = num ? Math.max(2, depth) : l.styleLevel;
      if (level > 3) deep.push(b.text.slice(0, 80));
      level = Math.min(level, 3);
      b.role = level === 1 ? "h1" : level === 2 ? "h2" : "h3";
      const lead = /^(\d{1,2})\.?\s/.exec(t);
      if (!anyChapter && level === 1 && lead && (region === "prelim" || region === "body")) enter("body", Number(lead[1]));
      else if ((region === "prelim" || region === "cover") && num && !anyChapter) enter("body", Number(num[1]));
      else if (region === "prelim" && level === 1 && !anyChapter) enter("body", 1);
      continue;
    }
    if (num && short && region !== "references" && (region === "body" || !anyChapter) && (strong || b.text.length <= 110)) {
      if (depth > 3) deep.push(b.text.slice(0, 80));
      b.role = depth >= 3 ? "h3" : "h2";
      if (region !== "body") enter("body", Number(num[1]));
      continue;
    }
    if (!anyChapter && region !== "references" && /^\d{1,2}\.?\s+\p{L}/u.test(t) && b.text.length <= 90 && (l.bold || capitals(b.text)) && !b.bullet && !/[.;:]$/.test(b.text)) {
      b.role = "h1";
      enter("body", Number(/^\d+/.exec(t)?.[0]));
      continue;
    }
    if (hasDrawing(b.el) && b.text.length < 40) {
      b.role = "figure";
      continue;
    }
    if (region === "references") {
      b.role = "reference";
      continue;
    }
    if (b.marker) {
      b.role = "list";
      continue;
    }
    if (region === "body" && l.bold && b.text.length <= 90 && !/[.;,:]$/.test(b.text)) unsure.push(b.text);
  }

  // One chapter sent on its own opens with its title ("RESULTS"), which is a heading and no cover.
  const front = blocks.filter((b) => b.region === "cover" && b.text);
  if (!anyChapter && front.length === 1 && isW(front[0].el, "p") && front[0].text.length <= 80 && emphasis(blocks.indexOf(front[0])) && bodyStart > 0) {
    for (const b of blocks) if (b.region === "cover") b.region = "body";
    front[0].role = "h1";
    bodyStart = blocks.indexOf(front[0]);
  }

  // Everything before the first heading is the student's own cover; a file with no heading at all has no cover.
  if (sawHeading) for (const b of blocks) if (b.region === "cover" && ["body", "blank", "figure", "list"].includes(b.role)) b.role = "cover";
  return { blocks, bodyStart, chapters: [...new Set(chapters)], unsure, deep, contentsPages };
}

/** A caption written inside a table's cell ("Plate 3.1: …" under each photo). */
export function cellCaptionRole(p: Element): "table-caption" | "figure-caption" | "plate-caption" | null {
  const text = oneLine(typed(p));
  const m = CAPTION.exec(text);
  if (!m || text.length > 300 || CAPTION_SENTENCE.test(text)) return null;
  const w = m[1].toLowerCase();
  return w === "table" ? "table-caption" : w === "plate" ? "plate-caption" : "figure-caption";
}
