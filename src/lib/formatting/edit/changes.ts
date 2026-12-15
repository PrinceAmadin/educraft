/**
 * What is different between the client's file and the finished one (Editing & Formatting).
 *
 * On this service words may change, so nothing here blocks an order. It exists so that a
 * paragraph, a figure, a citation, a table or a picture lost by accident is seen before the
 * client sees it. It knows nothing of how the file was edited, so HQ's own copy and a
 * specialist's work in Word are judged the same way. Pure.
 */

import JSZip from "jszip";
import { classify, type Block } from "../engine/classify";
import { all, isW, kid, kids, oneLine, parseXml, readStyles, textOf, unwrap } from "../engine/dom";
import { wordsOf } from "../engine/fidelity";
import { citationKeys, numbersIn } from "./pass";

export interface ChangedParagraph {
  chapter: number | null;
  before: string;
  after: string;
}
export interface PlainParagraph {
  chapter: number | null;
  text: string;
}
export interface Fact {
  value: string;
  /** The words around it, in the file that has it. */
  where: string;
}
export interface ChangeReport {
  wordsBefore: number;
  wordsAfter: number;
  changedCount: number;
  changed: ChangedParagraph[];
  /** Paragraphs of the client's that are nowhere in the finished file, whole or in part. */
  removed: PlainParagraph[];
  added: PlainParagraph[];
  numbersLost: Fact[];
  numbersAdded: Fact[];
  citationsLost: Fact[];
  citationsAdded: Fact[];
  /** "1 picture", "2 tables": things the finished file has fewer of. */
  lost: string[];
}

const MAX_CHANGED = 150;
const MAX_LIST = 40;
const MAX_TEXT = 900;
const cut = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

interface Piece {
  text: string;
  key: string;
  chapter: number | null;
  words: Set<string>;
  /** A cell of a table: its figures are compared, the cell itself is not listed as a paragraph. */
  cell: boolean;
}
interface Doc {
  pieces: Piece[];
  counts: Record<"picture" | "embedded object" | "equation" | "footnote" | "table", number>;
}

/** A heading's number and a caption's number are set by the layout, so they are not the student's figures. */
const unnumbered = (b: Block) =>
  ["h1", "h2", "h3"].includes(b.role) ? b.text.replace(/^\s*chapter\s+(?:\d+|[ivx]+|[a-z]+)\b\s*[:.\-–—]*\s*(?=\S)/i, "").replace(/^\s*\d{1,2}(?:\.\d{1,2})*\.?\s*(?=\D)/, "") : /caption$/.test(b.role) ? b.text.replace(/^(table|figure|fig\.?|plate)\s*\d+(?:\s*[.\-]\s*\d+)*[a-z]?\s*[:.\-–—]*\s*/i, "") : b.text;

async function read(bytes: Uint8Array): Promise<Doc> {
  const zip = await JSZip.loadAsync(bytes);
  const file = async (n: string) => (await zip.file(n)?.async("string")) ?? null;
  const doc = parseXml((await file("word/document.xml")) ?? "");
  const body = kid(doc.documentElement, "body");
  if (!body) throw new Error("This file could not be opened as a Word document.");
  for (const e of all(body, "del", "moveFrom")) if (!isW(e.parentNode, "rPr")) e.parentNode?.removeChild(e);
  for (const e of all(body, "sdt")) {
    const c = kid(e, "sdtContent");
    for (const k of kids(e)) if (k !== c) e.removeChild(k);
    if (c) unwrap(c);
    unwrap(e);
  }
  const st = classify(body, readStyles(await file("word/styles.xml")), await file("word/numbering.xml"));
  const kept = st.blocks.filter((b) => b.role !== "contents");
  const pieces: Piece[] = [];
  const add = (text: string, chapter: number | null, cell: boolean) => {
    const t = oneLine(text);
    const key = wordsOf(t);
    if (key) pieces.push({ text: t, key, chapter, words: new Set(key.split(" ")), cell });
  };
  for (const b of kept) {
    if (b.role === "table") for (const p of all(b.el, "p").filter((x) => isW(x, "p"))) add(textOf(p), b.chapter, true);
    else if (b.text && !/^chapter\s+\S+$/i.test(b.text)) add(unnumbered(b), b.chapter, false);
  }
  let notes = 0;
  for (const n of ["word/footnotes.xml", "word/endnotes.xml"]) {
    const xml = await file(n);
    if (!xml) continue;
    for (const note of kids(parseXml(xml).documentElement)) {
      const t = oneLine(textOf(note));
      if (!t) continue;
      notes++;
      add(t, null, false);
    }
  }
  const count = (...names: string[]) => kept.reduce((s, b) => s + all(b.el, ...names).length, 0);
  return { pieces, counts: { picture: count("blip", "imagedata"), "embedded object": count("OLEObject", "chart"), equation: count("oMath"), footnote: notes, table: kept.filter((b) => b.role === "table").length } };
}

/** How much of the smaller paragraph's words the two share, and how alike they are overall. */
function likeness(a: Piece, b: Piece): number {
  let both = 0;
  for (const w of a.words) if (b.words.has(w)) both++;
  return (2 * both) / (a.words.size + b.words.size);
}

const trigrams = (key: string): string[] => {
  const w = key.split(" ");
  return w.length < 3 ? [w.join(" ")] : w.slice(2).map((_, i) => `${w[i]} ${w[i + 1]} ${w[i + 2]}`);
};
/** Is most of this paragraph inside the other file, joined to another paragraph or split over two? */
const isInside = (p: Piece, theirs: Set<string>): boolean => {
  const t = trigrams(p.key);
  return t.filter((x) => theirs.has(x)).length >= t.length * 0.6;
};

const LABEL = /\b(?:tables?|figures?|figs?|plates?|sections?|sub-?sections?|chapters?|appendi(?:x|ces)|equations?|eqn?s?)\.?\s+\d+(?:[.\-]\d+)*(?:\s*(?:,|and|&|to|-|–)\s*\d+(?:[.\-]\d+)*)*/gi;

/** `touched` first, so the sentence quoted beside a figure is the one that changed, not another that has the same figure. */
function facts(pieces: Piece[], touched: ReadonlySet<Piece>, of: (text: string) => string[]): Map<string, { n: number; where: string }> {
  const m = new Map<string, { n: number; where: string }>();
  for (const p of [...pieces.filter((x) => touched.has(x)), ...pieces.filter((x) => !touched.has(x))]) {
    for (const v of of(p.text)) {
      const at = Math.max(0, p.text.indexOf(v.split(",")[0]));
      const hit = m.get(v) ?? { n: 0, where: cut(p.text.slice(Math.max(0, at - 60), at + 90).replace(at > 60 ? /^\S*\s/ : /^/, ""), 160) };
      hit.n++;
      m.set(v, hit);
    }
  }
  return m;
}
function fewer(a: Map<string, { n: number; where: string }>, b: Map<string, { n: number; where: string }>): Fact[] {
  const out: Fact[] = [];
  for (const [value, x] of a) {
    const gone = x.n - (b.get(value)?.n ?? 0);
    if (gone > 0) out.push({ value: gone > 1 ? `${value} (${gone} times)` : value, where: x.where });
  }
  return out.slice(0, MAX_LIST);
}
const digits = (t: string) => numbersIn(t.replace(LABEL, " "));

/** The finished file against the client's. */
export async function changeReport(original: Uint8Array, finished: Uint8Array): Promise<ChangeReport> {
  const [a, b] = await Promise.all([read(original), read(finished)]);
  // Identical paragraphs first, wherever they now stand.
  const spare = new Map<string, Piece[]>();
  for (const p of b.pieces) spare.set(p.key, [...(spare.get(p.key) ?? []), p]);
  const leftA: Piece[] = [];
  for (const p of a.pieces) if (!spare.get(p.key)?.shift()) leftA.push(p);
  const leftB = new Set([...spare.values()].flat());
  const touchedA = new Set(leftA);
  const touchedB = new Set(leftB);

  const changed: ChangedParagraph[] = [];
  const alone: Piece[] = [];
  for (const p of leftA.filter((x) => !x.cell)) {
    let best: Piece | null = null;
    let score = 0.45;
    for (const q of leftB) {
      if (q.cell) continue;
      const s = likeness(p, q);
      if (s > score) {
        best = q;
        score = s;
      }
    }
    if (best) {
      leftB.delete(best);
      changed.push({ chapter: p.chapter, before: cut(p.text), after: cut(best.text) });
    } else alone.push(p);
  }
  const inA = new Set(a.pieces.flatMap((p) => trigrams(p.key)));
  const inB = new Set(b.pieces.flatMap((p) => trigrams(p.key)));
  const plain = (p: Piece): PlainParagraph => ({ chapter: p.chapter, text: cut(p.text, 400) });
  const words = (d: Doc) => d.pieces.reduce((n, p) => n + p.key.split(" ").length, 0);
  // A paragraph listed whole is not listed again figure by figure.
  const removed = alone.filter((p) => !isInside(p, inB)).slice(0, MAX_LIST);
  const added = [...leftB].filter((p) => !p.cell && !isInside(p, inA)).slice(0, MAX_LIST);
  const ofA = a.pieces.filter((p) => !removed.includes(p));
  const ofB = b.pieces.filter((p) => !added.includes(p));
  const inEach = (of: (text: string) => string[]) => [facts(ofA, touchedA, of), facts(ofB, touchedB, of)] as const;
  const [numbersA, numbersB] = inEach(digits);
  const [citesA, citesB] = inEach(citationKeys);
  const lost = (Object.keys(a.counts) as (keyof Doc["counts"])[]).flatMap((k) => {
    const n = a.counts[k] - b.counts[k];
    return n > 0 ? [`${n} ${k}${n === 1 ? "" : "s"}`] : [];
  });
  return {
    wordsBefore: words(a),
    wordsAfter: words(b),
    changedCount: changed.length,
    changed: changed.slice(0, MAX_CHANGED),
    removed: removed.map(plain),
    added: added.map(plain),
    numbersLost: fewer(numbersA, numbersB),
    numbersAdded: fewer(numbersB, numbersA),
    citationsLost: fewer(citesA, citesB),
    citationsAdded: fewer(citesB, citesA),
    lost,
  };
}

/** Is there anything a person must look at before the client does? */
export const needsALook = (c: ChangeReport) => Boolean(c.removed.length || c.added.length || c.numbersLost.length || c.numbersAdded.length || c.citationsLost.length || c.citationsAdded.length || c.lost.length);
