/**
 * Editing a student's own Word file in place (Editing & Formatting, 12 Dec 2026).
 *
 * The edits are kept, never a file: a list of "paragraph n read this, now reads that",
 * replayed on the client's original each time the copy is built. Only the characters that
 * change are touched, inside the runs that hold them, so bold, italics, pictures, equations,
 * notes, links and fields stay exactly where they are. An edit that would have to cross one
 * of those is refused, not forced. Pure.
 */

import JSZip from "jszip";
import { isDiagramCode } from "../engine/content-issues";
import { classify, type Role, type Structure } from "../engine/classify";
import { all, isW, kid, kids, oneLine, parseXml, readStyles, serialize, spliceText, unwrap } from "../engine/dom";
import { wordDiff } from "./word-diff";

export interface TextEdit {
  /** The paragraph's place among every w:p of the client's file. */
  i: number;
  before: string;
  after: string;
}

/** What stands in the text for something that is not words: a picture, an equation, a note, a tab. */
const MARK = (n: number) => `⟦${n}⟧`;
export const MARKS = /⟦\d+⟧/g;
export const withoutMarks = (s: string) => oneLine(s.replace(MARKS, " "));

interface Shown {
  text: string;
  /** For each character: its place in the paragraph's typed text, or -1 when it may not be touched. */
  at: number[];
}

const OBJECTS = new Set(["drawing", "pict", "object", "footnoteReference", "endnoteReference", "oMath", "oMathPara", "sym", "commentReference", "AlternateContent", "ptab"]);
const SKIP = new Set(["del", "moveFrom", "pPr", "rPr", "Fallback", "instrText"]);

/**
 * A paragraph as it is read: its words, with a mark for each object. Text inside a field or a link
 * (a citation manager's entry, "Table 3.1" kept by Word) is read but may not be edited: Word would
 * write over it the next time it updates the field. Follows `textNodes` character for character.
 */
export function shownText(p: Element): Shown {
  let text = "";
  const at: number[] = [];
  let typedAt = 0;
  let marks = 0;
  let field = 0;
  const put = (s: string, editable: boolean) => {
    for (let k = 0; k < s.length; k++) at.push(editable ? typedAt + k : -1);
    text += s;
  };
  const walk = (n: Element, locked: boolean) => {
    for (const c of kids(n)) {
      if (SKIP.has(c.localName)) continue;
      if (isW(c, "t")) {
        const s = c.textContent ?? "";
        put(s, !locked && field === 0);
        typedAt += s.length;
      } else if (isW(c, "fldChar")) {
        const type = c.getAttribute("w:fldCharType");
        if (type === "begin") field++;
        else if (type === "end") field = Math.max(0, field - 1);
      } else if (OBJECTS.has(c.localName)) {
        put(MARK(++marks), false);
        // Its text is not shown, but `textNodes` still counts what it can reach.
        typedAt += reachable(c);
      } else if (["tab", "br", "cr"].includes(c.localName) && n.localName === "r") put(" ", false);
      else if (c.localName === "noBreakHyphen") put("-", false);
      else walk(c, locked || c.localName === "hyperlink" || c.localName === "fldSimple");
    }
  };
  walk(p, false);
  return { text, at };
}

/** The characters `textNodes` finds inside an object. */
function reachable(e: Element): number {
  let n = 0;
  const walk = (x: Element) => {
    for (const c of kids(x)) {
      if (["del", "moveFrom", "txbxContent", "pPr", "rPr", "Fallback"].includes(c.localName)) continue;
      if (isW(c, "t")) n += (c.textContent ?? "").length;
      else walk(c);
    }
  };
  walk(e);
  return n;
}

/** The character changes that turn the paragraph into `after`, or why it cannot be done here. */
export function planEdit(shown: Shown, after: string): { ok: true; splices: { start: number; end: number; text: string }[] } | { ok: false; reason: string } {
  const free = (k: number) => k >= 0 && k < shown.at.length && shown.at[k] >= 0;
  const splices: { start: number; end: number; text: string }[] = [];
  for (const h of wordDiff(shown.text, after)) {
    let { from, to, text } = h;
    if (from === to) {
      // New words join the character beside them, so they can never land on the far side of a picture or a note.
      if (free(from - 1)) {
        from--;
        text = shown.text[from] + text;
      } else if (free(to)) {
        text += shown.text[to];
        to++;
      } else return { ok: false, reason: "there is no text beside it to join" };
    }
    for (let k = from; k < to; k++) if (!free(k)) return { ok: false, reason: "it would touch a picture, an equation, a note, a link or a field" };
    for (let k = from + 1; k < to; k++) if (shown.at[k] !== shown.at[k - 1] + 1) return { ok: false, reason: "it would touch a picture, an equation, a note, a link or a field" };
    splices.push({ start: shown.at[from], end: shown.at[to - 1] + 1, text });
  }
  return { ok: true, splices };
}

const paragraphs = (body: Element) => all(body, "p").filter((p) => isW(p, "p"));

async function openBody(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (n: string) => (await zip.file(n)?.async("string")) ?? null;
  const doc = parseXml((await read("word/document.xml")) ?? "");
  const body = kid(doc.documentElement, "body");
  if (!body) throw new Error("This file could not be opened as a Word document.");
  return { zip, read, doc, body };
}

/** The client's file with the edits made. An edit whose paragraph no longer reads as it did is left out and counted. */
export async function applyEdits(bytes: Uint8Array, edits: readonly TextEdit[]): Promise<{ buffer: Uint8Array; applied: number; missed: number }> {
  if (!edits.length) return { buffer: bytes, applied: 0, missed: 0 };
  const { zip, doc, body } = await openBody(bytes);
  const paras = paragraphs(body);
  let applied = 0;
  let missed = 0;
  for (const e of edits) {
    const p = paras[e.i];
    const shown = p ? shownText(p) : null;
    const plan = shown && shown.text === e.before ? planEdit(shown, e.after) : null;
    if (!plan?.ok) {
      missed++;
      continue;
    }
    for (const s of [...plan.splices].reverse()) spliceText(p, s.start, s.end, s.text);
    applied++;
  }
  zip.file("word/document.xml", serialize(doc));
  return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), applied, missed };
}

// ─── Which paragraphs may be edited ──────────────────────────────────────────

export interface EditableParagraph {
  i: number;
  shown: Shown;
  text: string;
  role: Role;
  region: "prelim" | "body";
  chapter: number | null;
  section: string | null;
}
/** The document in reading order: what may be edited, and the headings and captions around it. */
export interface EditScript {
  items: ({ kind: "edit"; para: EditableParagraph } | { kind: "context"; role: Role; text: string; chapter: number | null })[];
  structure: Structure;
  /** Every word of the file, lower case: a name that is not among them was invented. */
  vocabulary: Set<string>;
}

/** The student's own pages that are prose. A declaration or certification has a fixed wording and signatures. */
const PROSE_PAGES = /^(abstract|executive summary|preface|foreword|acknowledge?ments?|dedication)\b/i;
/** Program code, a command, a rule or a formula: never edited as prose. */
export function isCode(text: string): boolean {
  if (isDiagramCode(text)) return true;
  if (/-->|=>|;\s*\}|\)\s*\{|<\/?[a-z]+[^>]*>|^\s*(?:#include|import |from \S+ import|def |function |public |private |SELECT |CREATE |INSERT |sudo |apt(?:-get)? |npm |pip |git |alert \w+ )/.test(text)) return true;
  const odd = (text.match(/[;{}<>$=\\|^~_]/g) ?? []).length;
  if (odd >= 3 && odd / text.length > 0.02) return true;
  // "Precision = TP / (TP + FP)"
  return /\S\s=\s\S/.test(text) && /[/×*+−^]/.test(text) && text.length < 160;
}

export async function editScript(bytes: Uint8Array): Promise<EditScript> {
  const { read, body } = await openBody(bytes);
  const index = new Map(paragraphs(body).map((p, i) => [p, i]));
  const shown = new Map<Element, Shown>();
  for (const p of index.keys()) if (p.parentNode === body) shown.set(p, shownText(p));
  // A paragraph inside a content control is read where it stands, before the control is opened for classifying.
  for (const p of index.keys()) if (!shown.has(p) && isW(p.parentNode, "sdtContent")) shown.set(p, shownText(p));
  for (const e of all(body, "del", "moveFrom")) if (!isW(e.parentNode, "rPr")) e.parentNode?.removeChild(e);
  for (const e of all(body, "sdt")) {
    const c = kid(e, "sdtContent");
    for (const k of kids(e)) if (k !== c) e.removeChild(k);
    if (c) unwrap(c);
    unwrap(e);
  }
  const structure = classify(body, readStyles(await read("word/styles.xml")), await read("word/numbering.xml"));
  const items: EditScript["items"] = [];
  const vocabulary = new Set<string>();
  let section: string | null = null;
  let page: string | null = null;
  for (const b of structure.blocks) {
    for (const w of b.text.match(/[\p{L}\p{N}]+/gu) ?? []) vocabulary.add(w.toLowerCase());
    if (["h1", "h2", "h3", "appendix"].includes(b.role)) {
      section = b.text;
      if (b.role !== "h2" && b.role !== "h3") page = b.text;
      if (b.region === "body" || (b.region === "prelim" && PROSE_PAGES.test(b.text))) items.push({ kind: "context", role: b.role, text: b.text, chapter: b.chapter });
      continue;
    }
    if (b.region === "body" && ["table-caption", "figure-caption", "plate-caption"].includes(b.role)) {
      items.push({ kind: "context", role: b.role, text: b.text, chapter: b.chapter });
      continue;
    }
    if (b.role !== "body" && b.role !== "list") continue;
    const prose = b.region === "body" || (b.region === "prelim" && PROSE_PAGES.test(page ?? ""));
    const s = shown.get(b.el);
    const i = index.get(b.el);
    if (!prose || !s || i === undefined || isCode(b.text) || withoutMarks(s.text).split(" ").length < 3) continue;
    items.push({ kind: "edit", para: { i, shown: s, text: s.text, role: b.role, region: b.region as "prelim" | "body", chapter: b.chapter, section } });
  }
  return { items, structure, vocabulary };
}

export const editableOf = (s: EditScript): EditableParagraph[] => s.items.flatMap((x) => (x.kind === "edit" ? [x.para] : []));
