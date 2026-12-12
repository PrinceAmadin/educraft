/**
 * The proof behind "we do not change your words": the student's own file against
 * the finished one, word for word, table for table and picture for picture.
 *
 * It knows nothing of how the file was formatted, so it judges HQ's own output
 * and a specialist's corrections in Word the same way. What it leaves out is
 * exactly what the rules ask to change: capitals, punctuation, the number in
 * front of a heading or a caption and the places that mention it, and the old
 * contents pages, which are rebuilt. Pure.
 */

import JSZip from "jszip";
import { chapterWord } from "@/lib/assembly/text-rules";
import { CAPTION, CHAPTER, chapterNumber, classify, type Block } from "./classify";
import { all, isW, kid, kids, oneLine, parseXml, readStyles, textOf, unwrap } from "./dom";

export interface Fidelity {
  ok: boolean;
  /** Words compared, so "0 differences" can be told from "nothing was read". */
  words: number;
  missing: string[];
  added: string[];
  /** Pictures, objects, equations and notes the finished file lost. */
  lost: string[];
}

interface Content {
  texts: string[];
  pictures: number;
  objects: number;
  equations: number;
  notes: string[];
}

const LABEL = /\b(tables?|figures?|figs?|plates?|sections?|sub-?sections?)\.?\s+\d+(?:[.\-]\d+)*(?:\s*(?:,|and|&)\s*\d+(?:[.\-]\d+)*)*/gi;

/** A block's words with everything the rules may change taken out. */
export function wordsOf(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[­​-‍﻿]/g, "")
    .replace(LABEL, (_m, w: string) => ` ${/^t/i.test(w) ? "table" : /^f/i.test(w) ? "figure" : /^p/i.test(w) ? "plate" : "section"} `)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function blockWords(b: Block, title: string): string {
  let t = b.text;
  if (b.role === "h1" || b.role === "chapter-title") {
    const ch = CHAPTER.exec(`${b.marker && !b.bullet ? `${b.marker} ` : ""}${t}`);
    if (ch) return wordsOf(`chapter ${chapterWord(chapterNumber(ch[1]) || 1)} ${ch[2]} ${title}`);
  }
  if (["h1", "h2", "h3"].includes(b.role)) t = t.replace(/^\s*\d{1,2}(?:\.\d{1,2})*\.?\s*(?=\D)/, "");
  if (/caption$/.test(b.role)) t = t.replace(CAPTION, (_m, w: string, _n: string, rest: string) => `${/^t/i.test(w) ? "table" : /^p/i.test(w) ? "plate" : "figure"} ${rest}`);
  return wordsOf(t);
}

async function contentOf(bytes: Uint8Array): Promise<Content> {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (n: string) => (await zip.file(n)?.async("string")) ?? null;
  const doc = parseXml((await read("word/document.xml")) ?? "");
  const body = kid(doc.documentElement, "body")!;
  for (const e of all(body, "del", "moveFrom")) if (!isW(e.parentNode, "rPr")) e.parentNode?.removeChild(e);
  for (const e of all(body, "sdt")) {
    const c = kid(e, "sdtContent");
    for (const k of kids(e)) if (k !== c) e.removeChild(k);
    if (c) unwrap(c);
    unwrap(e);
  }
  const st = classify(body, readStyles(await read("word/styles.xml")), await read("word/numbering.xml"));
  const texts: string[] = [];
  st.blocks.forEach((b, i) => {
    if (b.role === "contents" || b.role === "chapter-title" || !b.text) return;
    if (b.role === "table") {
      // Cell by cell: the way a table is ruled must not read as a change of words.
      for (const p of all(b.el, "p").filter((x) => isW(x, "p"))) {
        const t = oneLine(textOf(p));
        const w = wordsOf(t.replace(CAPTION, (_m, k: string, _n: string, rest: string) => `${/^t/i.test(k) ? "table" : /^p/i.test(k) ? "plate" : "figure"} ${rest}`));
        if (w) texts.push(w);
      }
      return;
    }
    const title = b.role === "h1" ? st.blocks.slice(i + 1).find((x) => x.role !== "blank" && x.role !== "contents") : undefined;
    const w = blockWords(b, title?.role === "chapter-title" ? title.text : "");
    if (w) texts.push(w);
  });
  const notes: string[] = [];
  for (const n of ["word/footnotes.xml", "word/endnotes.xml"]) {
    const xml = await read(n);
    if (!xml) continue;
    for (const p of all(parseXml(xml).documentElement, "p").filter((x) => isW(x, "p"))) {
      const w = wordsOf(textOf(p));
      if (w) notes.push(w);
    }
  }
  const kept = st.blocks.filter((b) => b.role !== "contents").map((b) => b.el);
  const count = (...names: string[]) => kept.reduce((n, e) => n + all(e, ...names).length, 0);
  return { texts, pictures: count("blip", "imagedata"), objects: count("OLEObject", "chart"), equations: count("oMath"), notes };
}

/** What is left over on each side once every identical piece is matched, wherever it sits. */
function leftovers(a: string[], b: string[]): [string[], string[]] {
  const count = new Map<string, number>();
  for (const t of b) count.set(t, (count.get(t) ?? 0) + 1);
  const onlyA: string[] = [];
  for (const t of a) {
    const n = count.get(t) ?? 0;
    if (n) count.set(t, n - 1);
    else onlyA.push(t);
  }
  const onlyB: string[] = [];
  for (const t of b) {
    const n = count.get(t) ?? 0;
    if (n) {
      onlyB.push(t);
      count.set(t, n - 1);
    }
  }
  return [onlyA, onlyB];
}

/** The words of one side the other does not have, as short phrases around them. */
function phrases(mine: string[], other: string[]): string[] {
  const left = new Map<string, number>();
  for (const w of other.join(" ").split(" ")) left.set(w, (left.get(w) ?? 0) + 1);
  const out: string[] = [];
  for (const t of mine) {
    const ws = t.split(" ");
    const gone = ws.map((w) => {
      const n = left.get(w) ?? 0;
      if (n) left.set(w, n - 1);
      return !n;
    });
    for (let i = 0; i < ws.length; i++) {
      if (!gone[i]) continue;
      let j = i;
      while (j + 1 < ws.length && gone[j + 1]) j++;
      out.push(ws.slice(Math.max(0, i - 3), Math.min(ws.length, Math.max(j + 4, i + 4))).slice(0, 24).join(" "));
      i = j;
    }
  }
  return out;
}

/** The finished file's words against the student's. */
export async function compareWords(original: Uint8Array, finished: Uint8Array): Promise<Fidelity> {
  const [a, b] = await Promise.all([contentOf(original), contentOf(finished)]);
  const [goneText, newText] = leftovers(a.texts, b.texts);
  const [goneNote, newNote] = leftovers(a.notes, b.notes);
  // A paragraph split or joined in Word has the same words in the same total: only the words that differ count.
  const missing = [...phrases(goneText, newText), ...phrases(goneNote, newNote)];
  const added = [...phrases(newText, goneText), ...phrases(newNote, goneNote)];
  const lost: string[] = [];
  const fewer = (name: string, x: number, y: number) => {
    if (y < x) lost.push(`${x - y} ${name}${x - y === 1 ? "" : "s"}`);
  };
  fewer("picture", a.pictures, b.pictures);
  fewer("embedded object", a.objects, b.objects);
  fewer("equation", a.equations, b.equations);
  return {
    ok: missing.length === 0 && added.length === 0 && lost.length === 0,
    words: a.texts.join(" ").split(" ").filter(Boolean).length,
    missing,
    added,
    lost,
  };
}
