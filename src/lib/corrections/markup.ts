/**
 * Correction Arm, Phase 2: what a supervisor marked in a Word file. Pure (no
 * database, no Claude): the reading job and scripts/check-corrections.ts share it.
 *
 *   readSupervisorMarkup  the file's comments (with the text each one is anchored
 *                         to), its tracked insertions and deletions (with the words
 *                         around them), and its paragraphs as they read BEFORE the
 *                         tracked changes (so they line up with our version).
 *   compareWithOurs       lines the file's paragraphs up with the chapters the
 *                         client received from us: which chapter each comment and
 *                         change sits in, and the paragraphs someone changed
 *                         WITHOUT Track Changes (edited in place).
 *
 * We always patch OUR approved version, never the client's file (founder's plan,
 * 10 Dec 2026): the file only tells us what the supervisor asked for.
 */
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";

export interface MarkupComment {
  /** 1-based, in the order the comments appear in the document. */
  number: number;
  author: string | null;
  /** What the supervisor wrote in the comment. */
  text: string;
  /** The document text the comment is attached to ("" when it marks a point, not a span). */
  anchored: string;
  /** Index into `paragraphs` where the comment starts (null: not found in the body). */
  paragraph: number | null;
}

export interface MarkupChange {
  number: number;
  author: string | null;
  /** Text the reviewer struck out ("" for a pure insertion). */
  deleted: string;
  /** Text the reviewer added ("" for a pure deletion). */
  inserted: string;
  /** Up to CONTEXT_CHARS of the paragraph before and after the change, as it read before the change. */
  before: string;
  after: string;
  paragraph: number;
}

export interface SupervisorMarkup {
  /** Every body paragraph (tables included) as it read before the tracked changes. Empty ones are kept so indexes stay stable. */
  paragraphs: string[];
  comments: MarkupComment[];
  changes: MarkupChange[];
}

export class MarkupError extends Error {}

const CONTEXT_CHARS = 80;
const MAX_ANCHORED_CHARS = 600;
/** More than this many comments or changes in one file is kept, but the rest are dropped from the reading (and counted). */
export const MAX_MARKS_PER_FILE = 300;

type El = {
  nodeType: number;
  nodeName: string;
  childNodes: ArrayLike<El>;
  textContent: string | null;
  getAttribute(name: string): string | null;
  getElementsByTagName(name: string): ArrayLike<El>;
};

const ELEMENT = 1;

function children(el: El): El[] {
  const out: El[] = [];
  for (let i = 0; i < el.childNodes.length; i++) if (el.childNodes[i].nodeType === ELEMENT) out.push(el.childNodes[i]);
  return out;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function parseXml(xml: string): El {
  const doc = new DOMParser({ onError: () => undefined } as never).parseFromString(xml, "text/xml") as unknown as { documentElement: El | null };
  if (!doc.documentElement) throw new MarkupError("The Word file's text could not be read.");
  return doc.documentElement;
}

/** The comments' own text, by Word's comment id. */
function readComments(xml: string | null): Map<string, { author: string | null; text: string }> {
  const out = new Map<string, { author: string | null; text: string }>();
  if (!xml) return out;
  const root = parseXml(xml);
  const list = root.getElementsByTagName("w:comment");
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const id = c.getAttribute("w:id");
    if (id == null) continue;
    const paras = c.getElementsByTagName("w:p");
    const lines: string[] = [];
    for (let j = 0; j < paras.length; j++) lines.push(squash(paragraphText(paras[j])));
    out.set(id, { author: c.getAttribute("w:author") || null, text: lines.filter(Boolean).join("\n") });
  }
  return out;
}

/** Plain text of a paragraph (comments.xml): every w:t and w:delText. */
function paragraphText(p: El): string {
  let s = "";
  const walk = (el: El) => {
    for (const c of children(el)) {
      if (c.nodeName === "w:t" || c.nodeName === "w:delText") s += c.textContent ?? "";
      else if (c.nodeName === "w:tab" || c.nodeName === "w:br") s += " ";
      else walk(c);
    }
  };
  walk(p);
  return s;
}

/** Elements whose content is not text of the document (properties, field codes, the second copy of a drawing). */
const SKIP = new Set(["w:pPr", "w:rPr", "w:sectPr", "w:instrText", "w:delInstrText", "mc:Fallback", "w:tblPr", "w:tblGrid", "w:trPr", "w:tcPr"]);

/**
 * The comments, tracked changes and paragraphs of a supervisor's Word file.
 * Throws MarkupError when the file is not a Word document.
 */
export async function readSupervisorMarkup(bytes: Uint8Array): Promise<SupervisorMarkup> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new MarkupError("This is not a Word file (.docx), or it is damaged.");
  }
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) throw new MarkupError("This is not a Word file (.docx), or it is damaged.");
  const commentText = readComments((await zip.file("word/comments.xml")?.async("string")) ?? null);

  const root = parseXml(docXml);
  const body = root.getElementsByTagName("w:body")[0];
  if (!body) throw new MarkupError("The Word file has no text.");

  const paragraphs: string[] = [];
  const changes: MarkupChange[] = [];
  /** Comment id -> where it starts and the text it covers so far. */
  const ranges = new Map<string, { paragraph: number; text: string; open: boolean }>();
  const order: string[] = [];
  const noteComment = (id: string, paragraph: number) => {
    if (!ranges.has(id)) {
      ranges.set(id, { paragraph, text: "", open: false });
      order.push(id);
    }
  };

  // One paragraph at a time; text boxes inside a paragraph are read as part of it.
  const readParagraph = (p: El) => {
    const index = paragraphs.length;
    let original = "";
    type Open = { deleted: string; inserted: string; author: string | null; start: number };
    let current: Open | null = null;
    const done: (Open & { end: number })[] = [];
    const close = () => {
      if (current) done.push({ ...current, end: original.length });
      current = null;
    };
    const emit = (text: string, kind: "same" | "ins" | "del", author: string | null) => {
      if (!text) return;
      if (kind !== "ins") {
        for (const r of ranges.values()) if (r.open) r.text += text;
      }
      if (kind === "same") {
        close();
        original += text;
        return;
      }
      if (!current) current = { deleted: "", inserted: "", author, start: original.length };
      if (kind === "del") {
        current.deleted += text;
        original += text;
      } else current.inserted += text;
      current.author ??= author;
    };
    const walk = (el: El, kind: "same" | "ins" | "del", author: string | null) => {
      for (const c of children(el)) {
        const name = c.nodeName;
        if (SKIP.has(name)) continue;
        if (name === "w:ins" || name === "w:moveTo") walk(c, "ins", c.getAttribute("w:author"));
        else if (name === "w:del" || name === "w:moveFrom") walk(c, "del", c.getAttribute("w:author"));
        else if (name === "w:t") emit(c.textContent ?? "", kind, author);
        else if (name === "w:delText") emit(c.textContent ?? "", "del", author);
        else if (name === "w:tab" || name === "w:br" || name === "w:cr") emit(" ", kind === "del" ? "del" : kind, author);
        else if (name === "w:commentRangeStart") {
          const id = c.getAttribute("w:id");
          if (id != null) {
            noteComment(id, index);
            ranges.get(id)!.open = true;
          }
        } else if (name === "w:commentRangeEnd") {
          const id = c.getAttribute("w:id");
          const r = id != null ? ranges.get(id) : undefined;
          if (r) r.open = false;
        } else if (name === "w:commentReference") {
          const id = c.getAttribute("w:id");
          if (id != null) noteComment(id, index);
        } else walk(c, kind, author);
      }
    };
    walk(p, "same", null);
    close();
    for (const r of ranges.values()) if (r.open) r.text += "\n";
    paragraphs.push(squash(original));
    for (const d of done) {
      if (!squash(d.deleted) && !squash(d.inserted)) continue;
      changes.push({
        number: changes.length + 1,
        author: d.author || null,
        deleted: squash(d.deleted),
        inserted: squash(d.inserted),
        before: squash(original.slice(Math.max(0, d.start - CONTEXT_CHARS), d.start)),
        after: squash(original.slice(d.end, d.end + CONTEXT_CHARS)),
        paragraph: index,
      });
    }
  };

  const walkBlocks = (el: El) => {
    for (const c of children(el)) {
      if (c.nodeName === "w:p") readParagraph(c);
      else if (!SKIP.has(c.nodeName)) walkBlocks(c); // tables, rows, cells, content controls
    }
  };
  walkBlocks(body);

  const comments: MarkupComment[] = [];
  for (const id of order) {
    const r = ranges.get(id)!;
    const own = commentText.get(id);
    if (!own) continue;
    const anchored = squash(r.text);
    comments.push({
      number: comments.length + 1,
      author: own.author,
      text: own.text,
      anchored: anchored.length > MAX_ANCHORED_CHARS ? `${anchored.slice(0, MAX_ANCHORED_CHARS)}…` : anchored,
      paragraph: r.paragraph,
    });
  }
  // A comment in comments.xml that the body never points to (rare: a damaged or hand-made file).
  for (const [id, own] of commentText) {
    if (ranges.has(id)) continue;
    comments.push({ number: comments.length + 1, author: own.author, text: own.text, anchored: "", paragraph: null });
  }
  return { paragraphs, comments, changes };
}

// ─── Lining the file up with our version ────────────────────────────────────

export interface OurChapter {
  number: number;
  /** The chapter's text as HQ holds it (the approved version's read-back). */
  text: string;
}

export interface UntrackedDifference {
  chapter: number | null;
  /** Our paragraph ("" when the file added a paragraph). */
  ours: string;
  /** The file's paragraph ("" when the file dropped one of ours). */
  theirs: string;
}

export interface Comparison {
  /** The chapter each of the file's paragraphs sits in (null: outside what we could line up, e.g. preliminary pages). */
  chapterOf: (number | null)[];
  differences: UntrackedDifference[];
  /** Share of the file's substantial paragraphs that match ours word for word (0..1). Low: probably not our document. */
  matchedShare: number;
  /** More differences than MAX_DIFFERENCES were found; only the first are kept. */
  truncated: boolean;
}

/** Paragraphs shorter than this many words are left out of the comparison (headings, table cells, captions). */
const MIN_WORDS = 6;
export const MAX_DIFFERENCES = 60;
/** Two paragraphs at the same place sharing at least this share of their words are the same paragraph, changed. */
const SAME_PARAGRAPH = 0.5;
/** More of our paragraphs than this in a row missing from the file is a part left out of the file, not deleted text. */
const MAX_DROPPED_RUN = 8;

/** Our read-back markup as plain paragraphs: one per line, the [H2] style tags and emphasis marks removed. */
export function ourParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.replace(/^\s*\[(?:H[1-6]|TABLE|\/TABLE|FIG|\/FIG|EQ|\/EQ)\]\s*/i, "").replace(/\*\*|__/g, ""))
    .map(squash)
    .filter(Boolean);
}

/** The form two paragraphs are compared in: lower case, letters and digits only. */
export function comparable(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const wordCount = (s: string) => (s ? s.split(" ").length : 0);

function wordOverlap(a: string, b: string): number {
  const wa = new Set(a.split(" "));
  const wb = new Set(b.split(" "));
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.max(1, Math.max(wa.size, wb.size));
}

/**
 * Lines the file's paragraphs up with our chapters (longest common run of
 * identical paragraphs). Differences are taken only BETWEEN two matched
 * paragraphs: what comes before the first match or after the last one is
 * another part of the work (preliminary pages, chapters not sent), not a change.
 */
export function compareWithOurs(theirParagraphs: readonly string[], ours: readonly OurChapter[]): Comparison {
  const A: { norm: string; raw: string; chapter: number }[] = [];
  for (const ch of [...ours].sort((a, b) => a.number - b.number)) {
    for (const raw of ourParagraphs(ch.text)) {
      const norm = comparable(raw);
      if (wordCount(norm) >= MIN_WORDS) A.push({ norm, raw, chapter: ch.number });
    }
  }
  // The file's substantial paragraphs, with their index in the full list.
  const B: { norm: string; raw: string; at: number }[] = [];
  theirParagraphs.forEach((raw, at) => {
    const norm = comparable(raw);
    if (wordCount(norm) >= MIN_WORDS) B.push({ norm, raw, at });
  });

  const n = A.length;
  const m = B.length;
  const chapterOf: (number | null)[] = theirParagraphs.map(() => null);
  if (n === 0 || m === 0) return { chapterOf, differences: [], matchedShare: 0, truncated: false };

  // LCS table, filled from the end so the walk below goes forwards.
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] = A[i].norm === B[j].norm ? dp[(i + 1) * width + j + 1] + 1 : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (A[i].norm === B[j].norm) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) i++;
    else j++;
  }

  // Each of the file's paragraphs takes the chapter of the nearest matched paragraph before it (or after, at the start).
  if (pairs.length) {
    const matchedAt = pairs.map(([i, j]) => ({ at: B[j].at, chapter: A[i].chapter }));
    let k = 0;
    for (let at = 0; at < theirParagraphs.length; at++) {
      while (k + 1 < matchedAt.length && matchedAt[k + 1].at <= at) k++;
      const prev = matchedAt[k];
      const inside = at >= matchedAt[0].at && at <= matchedAt[matchedAt.length - 1].at;
      // Before the first match or after the last: only a short line right next to it (the chapter's own heading),
      // never a paragraph of text (that is another part: preliminary pages, references, a chapter we did not send).
      const edge = at < matchedAt[0].at ? matchedAt[0].at : prev.at;
      const short = wordCount(comparable(theirParagraphs[at])) < MIN_WORDS;
      if (inside || (short && Math.abs(at - edge) <= 3)) chapterOf[at] = at < matchedAt[0].at ? matchedAt[0].chapter : prev.chapter;
    }
  }

  const differences: UntrackedDifference[] = [];
  let truncated = false;
  const push = (d: UntrackedDifference) => {
    if (differences.length >= MAX_DIFFERENCES) truncated = true;
    else differences.push(d);
  };
  for (let p = 0; p + 1 < pairs.length; p++) {
    const [i0, j0] = pairs[p];
    const [i1, j1] = pairs[p + 1];
    const oursGap = A.slice(i0 + 1, i1);
    const theirsGap = B.slice(j0 + 1, j1);
    if (!oursGap.length && !theirsGap.length) continue;
    // A long stretch of ours with nothing of theirs is a part the file left out (a chapter not in it), not a deletion.
    if (!theirsGap.length && oursGap.length > MAX_DROPPED_RUN) continue;
    const chapter = A[i0].chapter === A[i1].chapter ? A[i0].chapter : A[i0].chapter;
    // Pair each of their paragraphs with the first unused one of ours that shares enough words.
    const used = new Set<number>();
    for (const t of theirsGap) {
      const k = oursGap.findIndex((o, idx) => !used.has(idx) && wordOverlap(o.norm, t.norm) >= SAME_PARAGRAPH);
      if (k >= 0) {
        used.add(k);
        push({ chapter: oursGap[k].chapter, ours: oursGap[k].raw, theirs: t.raw });
      } else push({ chapter, ours: "", theirs: t.raw });
    }
    oursGap.forEach((o, idx) => {
      if (!used.has(idx)) push({ chapter: o.chapter, ours: o.raw, theirs: "" });
    });
  }

  return { chapterOf, differences, matchedShare: pairs.length / m, truncated };
}
