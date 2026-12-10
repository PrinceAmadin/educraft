/**
 * "Fix these points" for an uploaded chapter that failed its check (10 Dec 2026, founder).
 *
 * The founder uploads chapters written outside HQ (EC-00010) so the client can see them; some fail the
 * chapter gate on a handful of points. Writing the chapter again would change everything in it, so
 * this fixes ONLY the points the check names, then checks the fixed version again, on its own:
 *
 *   1. Code fixes, exact and free: a file that also holds another chapter keeps only its own chapter
 *      (EC-00010's "Chapter 5" file opened with the whole of Chapter Four), and headings numbered for
 *      the wrong chapter or with gaps are renumbered (with the same chapter's "section x.y" mentions).
 *   2. One Claude call for what needs words: find/replace edits copied verbatim from the chapter (the
 *      surgical repair's discipline: an anchor must occur exactly once, a replacement is an edit, not a
 *      rewrite), plus whole sections only where the check says a required section is missing.
 *   3. The free layers of the check run on the result (formatting, structure, citation matching, the
 *      phrase scan - every VOICE failure comes from the scan). Anything still failing goes back to
 *      Claude once with what was missed, then a table or figure still never mentioned is introduced by
 *      code. Only then is the fixed version saved and the full check (with its AI reviews) run.
 *
 * Pure and browser-safe: the service (src/lib/services/upload-fix.ts) loads, calls Claude and saves.
 * Every sentence sent to Claude is in FIX_TEXT; every sentence a person reads is in FIX_VIEW_TEXT.
 */

import { applyRepairs, type RefusedPatch, type RepairPatch } from "./chapter-repair";
import { TEXT_DRIVEN_FORMATTING } from "./chapter-gate";
import type { QualityItem } from "./types";
import { BANNED_OPENERS, CROSS_REF, FIRST_PERSON, META_PHRASES, PROMOTIONAL, REMAINS_CLAIM, REMAINS_LINK } from "./voice-scan";

/** The AI usage log step of the fix call (subsystem quality_gate). */
export const UPLOAD_FIX_STEP = "upload_fix";
/** Claude calls in one round: the fix, then one more for what the free re-check still finds. */
export const MAX_FIX_CALLS_PER_ROUND = 2;
/** Rounds per click: a round ends with the full check of a new version; a failed one is fixed again once. */
export const MAX_FIX_ROUNDS = 2;
/** A fix that has not reported back in this long has died with its process: it may be started again. */
export const FIX_LEASE_MS = 15 * 60_000;
/** Limits on a section Claude adds (a missing required section is a short section, not a chapter). */
export const MAX_ADDED_SECTIONS = 6;
export const MAX_SECTION_PARAGRAPHS = 4;
export const MAX_SECTION_CHARS = 4_000;
export const MAX_PARAGRAPH_CHARS = 1_600;

// ─── Which failures can be fixed, and how ────────────────────────────────────

export type FixRoute = "code" | "ai" | "none";

/** Checks that need the whole report: they never apply to one chapter, and nothing here can fix them. */
const WHOLE_REPORT = new Set(["ST1", "ST9", "ST12"]);

export function fixRouteFor(item: Pick<QualityItem, "id" | "layer">): { route: FixRoute; reason?: string } {
  if (item.layer === "formatting" && !TEXT_DRIVEN_FORMATTING.has(item.id)) return { route: "none", reason: FIX_VIEW_TEXT.left.builder };
  if (item.id === "ST16") return { route: "none", reason: FIX_VIEW_TEXT.left.placeholder };
  if (WHOLE_REPORT.has(item.id)) return { route: "none", reason: FIX_VIEW_TEXT.left.wholeReport };
  if (item.id === "ST2") return { route: "code" };
  return { route: "ai" };
}

/** At least one failure can be fixed here (the button shows only then). */
export function anyFixable(failures: Pick<QualityItem, "id" | "layer">[]): boolean {
  return failures.some((f) => fixRouteFor(f).route !== "none");
}

/** A failure's identity across two checks of different texts (the message names the point, not the place). */
export const failureKey = (f: Pick<QualityItem, "id" | "message">) => `${f.id}|${f.message}`;

/** The AI support review's verdict: the only failure the free layers cannot see again. */
export const isSupportFailure = (f: Pick<QualityItem, "id" | "message">) => f.id === "REF" && /\bdoes not support the sentence citing it\b/.test(f.message);

// ─── Code fix 1: a file that holds more than one chapter ─────────────────────

const NUMBER_WORDS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10 };
const WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const CHAPTER_LINE = /^\[H1\]\s*CHAPTER\s+([A-Za-z]+|\d{1,2})\s*$/i;

export function chapterNumberOfLine(line: string): number | null {
  const m = CHAPTER_LINE.exec(line.trim());
  if (!m) return null;
  const v = m[1].toUpperCase();
  return /^\d+$/.test(v) ? Number(v) : (NUMBER_WORDS[v] ?? null);
}

/**
 * A file uploaded as Chapter N that also holds another chapter (its own "CHAPTER FOUR" heading) keeps
 * only Chapter N: from its CHAPTER heading to the next chapter's. Null when the file holds one chapter,
 * or does not hold Chapter N at all (that file is simply the wrong file: nothing here can fix it).
 */
export function isolateChapter(text: string, chapter: number): { text: string; dropped: number[] } | null {
  const lines = text.split("\n");
  const marks = lines.map((l, i) => ({ i, n: chapterNumberOfLine(l) })).filter((m): m is { i: number; n: number } => m.n !== null);
  const mine = marks.findIndex((m) => m.n === chapter);
  if (mine === -1 || !marks.some((m) => m.n !== chapter)) return null;
  const start = marks[mine].i;
  const next = marks.slice(mine + 1).find((m) => m.n !== chapter);
  const end = next ? next.i : lines.length;
  const kept = lines.slice(start, end).join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
  const dropped = [...new Set(marks.filter((m) => m.n !== chapter).map((m) => m.n))].sort((a, b) => a - b);
  return { text: `${kept}\n`, dropped };
}

/** The file holds none of Chapter N's own heading, only another chapter's (the wrong file was uploaded). */
export function wrongChapterFile(text: string, chapter: number): number | null {
  const found = text.split("\n").map(chapterNumberOfLine).filter((n): n is number => n !== null);
  return found.length && !found.includes(chapter) ? found[0] : null;
}

// ─── Code fix 2: heading numbers ─────────────────────────────────────────────

const NUMBERED_HEADING = /^\[(H2|H3)\]\s*(\d+)\.(\d+)(?:\.(\d+))?\.?(\s+)(.*)$/;

/**
 * Renumbers the chapter's numbered H2/H3 headings in order: N.0 or N.1 first, each N.x.y under its N.x,
 * no gaps or repeats (ST2's own rule, read by the number's shape as ST2 reads it). A "section 5.4"
 * mention of one of this chapter's renumbered headings is renumbered with it; another chapter's
 * sections are left alone.
 */
export function renumberHeadings(text: string, chapter: number): { text: string; changes: { from: string; to: string }[] } {
  const lines = text.split("\n");
  const changes: { from: string; to: string }[] = [];
  let section = -1;
  let sub = 0;
  let first = true;
  for (let i = 0; i < lines.length; i++) {
    const m = NUMBERED_HEADING.exec(lines[i]);
    if (!m) continue;
    const [, level, ch, sec, subNo, gap, title] = m;
    const from = subNo ? `${ch}.${sec}.${subNo}` : `${ch}.${sec}`;
    let to: string;
    if (!subNo) {
      section = first ? (Number(sec) === 0 ? 0 : 1) : section + 1;
      first = false;
      sub = 0;
      to = `${chapter}.${section}`;
    } else if (section === -1) {
      to = `${chapter}.${sec}.${subNo}`;
    } else {
      sub += 1;
      to = `${chapter}.${section}.${sub}`;
    }
    if (to !== from) {
      lines[i] = `[${level}] ${to}${gap}${title}`;
      changes.push({ from, to });
    }
  }
  let out = lines.join("\n");
  const own = new Map(changes.filter((c) => c.from.startsWith(`${chapter}.`)).map((c) => [c.from, c.to]));
  if (own.size) {
    out = out
      .split("\n")
      .map((line) =>
        line.startsWith("[H")
          ? line
          : line.replace(/\b((?:[Ss]ub-?)?[Ss]ections?\s+)(\d+\.\d+(?:\.\d+)?)\b/g, (whole, lead: string, num: string) => (own.has(num) ? `${lead}${own.get(num)}` : whole)),
      )
      .join("\n");
  }
  return { text: out, changes };
}

// ─── Code fix 3 (the fallback): a table or figure never mentioned ────────────

const CAPTION = (kind: "Table" | "Figure", num: string) => new RegExp(`^\\**\\s*${kind === "Table" ? "Table" : "Fig(?:ure|\\.)?"}\\s+${num.replace(".", "\\.")}\\b\\s*[:.\\-–—]?\\s*(.*)$`, "i");

/** "Comparison of techniques … (Author, 2026)." → "the comparison of techniques …". */
export function captionPhrase(caption: string): string {
  let s = caption.replace(/\s*\((?:[^()]*?,\s*)?(?:\d{4}[a-z]?|n\.d\.)\)\.?\s*$/i, "").replace(/[.\s]+$/, "").trim();
  if (!s) return "";
  const firstWord = s.split(/\s+/)[0];
  // Keep an acronym or a proper name ("TF-IDF", "React", "ERD") as written; lower-case an ordinary first word.
  if (!/^[A-Z0-9-]{2,}$/.test(firstWord) && /^[A-Z][a-z]/.test(firstWord)) s = s[0].toLowerCase() + s.slice(1);
  return /^(?:the|a|an)\s/i.test(s) ? s : `the ${s}`;
}

const isProseLine = (line: string) => {
  const t = line.trim();
  return t.length > 0 && !t.startsWith("[") && !t.startsWith("|") && !/^(?:Table|Figure|Fig\.)\s+\d+\.\d+/i.test(t) && !/^(?:\d{1,2}[.)]|[•▪◦*-])\s/.test(t);
};

/**
 * Introduces each table or figure the text never mentions, by code: one sentence ("Table 2.1 presents
 * the comparison of …") added to the end of the paragraph just before it, or as its own line where no
 * paragraph comes first. The last resort after Claude's own wording did not clear ST14.
 */
export function referToItems(text: string, items: { kind: "Table" | "Figure"; num: string }[]): { text: string; added: string[] } {
  const lines = text.split("\n");
  const added: string[] = [];
  for (const it of items) {
    const re = CAPTION(it.kind, it.num);
    const at = lines.findIndex((l) => re.test(l.trim()));
    if (at === -1) continue;
    const phrase = captionPhrase(re.exec(lines[at].trim())?.[1] ?? "");
    const sentence = `${it.kind} ${it.num} ${it.kind === "Table" ? "presents" : "shows"} ${phrase || `the ${it.kind === "Table" ? "data" : "illustration"} that follows`}.`;
    // A figure's caption sits under its picture: the sentence goes before the picture.
    let anchor = at;
    let j = at - 1;
    while (j >= 0 && !lines[j].trim()) j--;
    if (it.kind === "Figure" && j >= 0 && /^\[IMAGE:/i.test(lines[j].trim())) {
      anchor = j;
      j--;
      while (j >= 0 && !lines[j].trim()) j--;
    }
    const before = itemSkeleton(lines.join("\n"));
    const attempt = [...lines];
    if (j >= 0 && isProseLine(attempt[j])) {
      attempt[j] = `${attempt[j].replace(/\s+$/, "")} ${sentence}`;
    } else {
      attempt.splice(anchor, 0, sentence, "");
    }
    if (!sameSkeleton(itemSkeleton(attempt.join("\n")), before)) continue;
    lines.splice(0, lines.length, ...attempt);
    added.push(`${it.kind} ${it.num}`);
  }
  return { text: lines.join("\n"), added };
}

// ─── What no fix may change: each table, figure and equation held to its caption ──

const FIGURE_CAPTION = /^\**\s*(?:Figure|Fig\.)\s+(\d+\.\d+)\b\s*[:.\-–—]?\s*(.*)$/i;
const TABLE_CAPTION = /^\**\s*Table\s+(\d+\.\d+)\b\s*[:.\-–—]?\s*(.*)$/i;
const IMAGE = /^\[IMAGE:/i;
const LONE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/**
 * "Figure 4.5: The profile wizard" or "Figure 4.5 The profile wizard" is a caption; "Figure 4.5 shows the
 * second step …" is a sentence about it.
 */
function isCaptionLine(t: string): boolean {
  const rest = /^\**\s*(?:Figure|Fig\.|Table)\s+\d+\.\d+\b(.*)$/i.exec(t)?.[1] ?? "";
  if (!rest.trim() || /^\s*[:.\-–—]/.test(rest)) return true;
  return !/^\s*(?:and|to|also|above|below|then|shows?|presents?|illustrates?|displays?|depicts?|compares?|summari[sz]es?|gives?|lists?|reports?|outlines?|contains?|captures?|confirms?|is|are|was|were|has|have)\b/i.test(rest);
}

type LineKind ="image" | "figure" | "table" | "row" | "equation" | "heading" | "text";
function lineKind(line: string): LineKind {
  const t = line.trim();
  if (IMAGE.test(t)) return "image";
  if (/^\[EQ\]/i.test(t)) return "equation";
  if (/^\[H[1-3]\]/.test(t)) return "heading";
  if (FIGURE_CAPTION.test(t) && isCaptionLine(t)) return "figure";
  if (TABLE_CAPTION.test(t) && isCaptionLine(t)) return "table";
  if (t.startsWith("|")) return "row";
  return "text";
}

/**
 * The chapter's items as the builder pairs them: every picture with the line under it, every figure
 * caption with the line over it, every table caption with the line under it, in order. A fix may add and
 * change sentences, never this: on EC-00010 (10 Dec 2026) a sentence put between a picture and its caption
 * gave the picture an empty caption and moved every later caption down one picture.
 */
export function itemSkeleton(text: string): string[] {
  const L = text.split("\n").map((l) => l.trim()).filter((l) => l && !LONE_RULE.test(l));
  const out: string[] = [];
  const label = (l: string | undefined) => {
    if (l === undefined) return "end";
    const k = lineKind(l);
    if (k === "figure") return `Figure ${FIGURE_CAPTION.exec(l)![1]}`;
    if (k === "table") return `Table ${TABLE_CAPTION.exec(l)![1]}`;
    return k === "text" || k === "heading" ? "text" : k;
  };
  for (let i = 0; i < L.length; i++) {
    const k = lineKind(L[i]);
    if (k === "image") out.push(`image ${L[i].replace(/^\[IMAGE:\s*/i, "").split("|")[0].trim()} > ${label(L[i + 1])}`);
    else if (k === "figure") out.push(`${label(L[i])} < ${label(L[i - 1])}`);
    else if (k === "table") out.push(`${label(L[i])} > ${label(L[i + 1])}`);
    else if (k === "equation") out.push(`equation ${L[i]}`);
  }
  return out;
}

const sameSkeleton = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export const SKELETON_REFUSAL = "it would separate a table, figure or equation from its caption";

/** Drops the "|---|---|" lines that belong to no table (read back from a piped equation's Word file). */
export function dropLoneRules(text: string): { text: string; dropped: number } {
  const lines = text.split("\n");
  let dropped = 0;
  const out = lines.filter((l, i) => {
    if (!LONE_RULE.test(l)) return true;
    const prev = (lines.slice(0, i).reverse().find((x) => x.trim()) ?? "").trim();
    const next = (lines.slice(i + 1).find((x) => x.trim()) ?? "").trim();
    // The rule line of a real table sits between two pipe rows.
    if (prev.startsWith("|") && !LONE_RULE.test(prev) && next.startsWith("|") && lines[i - 1]?.trim() && lines[i + 1]?.trim()) return true;
    dropped++;
    return false;
  });
  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n"), dropped };
}

/**
 * Puts pictures and their captions back together after an earlier edit split them (EC-00010 Chapter 4):
 * a bare "Figure 4.5" with no title is the builder's stand-in for a missing caption and goes when the
 * real titled caption is elsewhere; then, from the first picture with no caption under it, the pictures
 * and titled captions that follow are paired again in order, but only when they come out one for one
 * with consecutive numbers before the next heading. A sentence that sat between a picture and its
 * caption is moved above the picture. Anything less certain is left alone. Healthy text is unchanged.
 */
export function repairCaptionPairing(text: string): { text: string; repaired: string[] } {
  let lines = text.split("\n");
  const titled = new Set<string>();
  for (const l of lines) {
    const m = FIGURE_CAPTION.exec(l.trim());
    if (m && lineKind(l) === "figure" && m[2].trim()) titled.add(m[1]);
  }
  let bare = 0;
  lines = lines.filter((l) => {
    const m = FIGURE_CAPTION.exec(l.trim());
    if (m && !m[2].trim() && titled.has(m[1])) {
      bare++;
      return false;
    }
    return true;
  });
  const repaired: string[] = [];
  if (bare) repaired.push(`${bare} empty caption line${bare === 1 ? "" : "s"} removed`);

  const nb = () => lines.map((l, i) => ({ l: l.trim(), i })).filter((x) => x.l);
  for (let guard = 0; guard < 20; guard++) {
    const rows = nb();
    const start = rows.findIndex((r, k) => lineKind(r.l) === "image" && lineKind(rows[k + 1]?.l ?? "") !== "figure");
    if (start === -1) break;
    const images: number[] = [];
    const captions: number[] = [];
    let end = -1;
    for (let k = start; k < rows.length; k++) {
      const kind = lineKind(rows[k].l);
      if (kind === "heading" || kind === "table") break;
      if (kind === "image") images.push(k);
      if (kind === "figure") {
        captions.push(k);
        if (captions.length === images.length) {
          end = k;
          break;
        }
      }
    }
    const nums = captions.map((k) => FIGURE_CAPTION.exec(rows[k].l)![1]);
    const consecutive = nums.every((n, j) => j === 0 || (n.split(".")[0] === nums[0].split(".")[0] && Number(n.split(".")[1]) === Number(nums[j - 1].split(".")[1]) + 1));
    if (end === -1 || images.length < 2 || !consecutive) break;
    // Rebuild the span: each picture with its caption, a sentence that followed a picture moved above it.
    const span = rows.slice(start, end + 1);
    const out: string[] = [];
    let img = 0;
    let pendingAbove: string[] = [];
    let afterImage = false;
    const flushImage = () => {
      if (!afterImage) return;
      out.push(...pendingAbove.flatMap((p) => [p, ""]), rows[images[img]].l, "", rows[captions[img]].l, "");
      pendingAbove = [];
      img++;
      afterImage = false;
    };
    for (const r of span) {
      const kind = lineKind(r.l);
      if (kind === "image") {
        flushImage();
        afterImage = true;
      } else if (kind === "figure") {
        // its caption is placed with its picture
      } else if (afterImage) {
        pendingAbove.push(r.l);
      } else {
        out.push(r.l, "");
      }
    }
    flushImage();
    const first = rows[start].i;
    const last = rows[end].i;
    lines = [...lines.slice(0, first), ...out, ...lines.slice(last + 1)];
    repaired.push(`Figures ${nums[0]} to ${nums[nums.length - 1]} put back under their pictures`);
  }
  return { text: lines.join("\n").replace(/\n{3,}/g, "\n\n"), repaired };
}

/** The tables and figures ST14 says are never mentioned. */
export function unreferencedItems(failures: Pick<QualityItem, "id" | "message">[]): { kind: "Table" | "Figure"; num: string }[] {
  const out: { kind: "Table" | "Figure"; num: string }[] = [];
  for (const f of failures) {
    if (f.id !== "ST14") continue;
    const m = /^(Table|Figure) (\d+\.\d+) is never referred to in the text\./.exec(f.message);
    if (m) out.push({ kind: m[1] as "Table" | "Figure", num: m[2] });
  }
  return out;
}

// ─── The precise instruction for each failure ────────────────────────────────

const stripEllipsis = (q: string) => q.replace(/(?:…|\.\.\.)\s*$/, "").trim();

/** The exact words the phrase scan caught in a sentence, so Claude changes those and nothing else. */
export function voiceTrigger(quote: string): string | null {
  const q = stripEllipsis(quote);
  for (const w of PROMOTIONAL) {
    const m = w.pattern.exec(q);
    if (m && !(w.except && w.except.test(q))) return m[0];
  }
  const claim = REMAINS_CLAIM.exec(q);
  if (claim) return claim[0];
  const link = REMAINS_LINK.exec(q);
  if (link) return link[0];
  for (const o of BANNED_OPENERS) {
    const m = o.pattern.exec(q);
    if (m) return m[0];
  }
  for (const p of META_PHRASES) {
    const m = p.pattern.exec(q);
    if (m) return m[0];
  }
  const opener = /^(?:Moreover|Furthermore|Additionally|What is more|In addition|Besides|Firstly|Secondly|Thirdly)\b/.exec(q);
  if (opener) return opener[0];
  const fp = FIRST_PERSON.exec(q);
  return fp ? fp[0] : null;
}

/**
 * The whole sentence a (possibly cut-short) quote starts, from the chapter text: the scan's quote stops at
 * 200 characters, and the banned word can sit after the cut ("… a subword representation remains available").
 */
export function fullSentence(text: string, quote: string): string {
  const head = stripEllipsis(quote).slice(0, 80);
  if (head.length < 12) return stripEllipsis(quote);
  const at = text.indexOf(head);
  if (at === -1) return stripEllipsis(quote);
  const lineEnd = text.indexOf("\n", at);
  const rest = text.slice(at, lineEnd === -1 ? undefined : lineEnd);
  const end = /[.!?](?:["”’)\]]*)(?=\s+["“(]?[A-Z0-9]|\s*$)/.exec(rest.slice(Math.min(rest.length, head.length - 1)));
  return end ? rest.slice(0, Math.min(rest.length, head.length - 1) + end.index + end[0].length) : rest;
}

/** The chapter's own table and figure captions, by number ("Figure 4.30" → its caption). */
export function captionsIn(text: string, kind: "Table" | "Figure"): { num: string; caption: string }[] {
  const out: { num: string; caption: string }[] = [];
  const re = kind === "Table" ? /^\**\s*Table\s+(\d+\.\d+)\b\s*[:.\-–—]?\s*(.*)$/i : /^\**\s*Fig(?:ure|\.)?\s+(\d+\.\d+)\b\s*[:.\-–—]?\s*(.*)$/i;
  for (const line of text.split("\n")) {
    const m = re.exec(line.trim());
    if (m) out.push({ num: m[1], caption: m[2].slice(0, 90) });
  }
  return out;
}

/** The heading a missing required section should carry so ST3-ST7 find it ("System / Acceptance Testing" → "System and Acceptance Testing"). */
export const headingForLabel = (label: string) => label.replace(/\s*\/\s*/g, " and ");

/** "Kukkar (2020) does not support…" → { surname: "Kukkar", year: "2020" }. */
export function citedWork(message: string): { surname: string; year: string } | null {
  const m = /^\(?([\p{L}'’-]+)(?:\s+et al\.)?(?:'s)?,?\s*\(?(\d{4}[a-z]?)\)?/u.exec(message.trim());
  return m ? { surname: m[1].replace(/['’]s$/, ""), year: m[2] } : null;
}

/**
 * One line per failure, saying precisely what to change: the banned words themselves, the citation and
 * what to do with it, the section to add and the words its heading must contain. Generic lines are the
 * gate's own (message, example, fix).
 */
export function fixInstructions(failures: QualityItem[], chapter: number, text = ""): string[] {
  const lines: string[] = [];
  for (const f of failures) {
    if (fixRouteFor(f).route === "none") continue;
    const quote = f.locations.find((l) => l.quote)?.quote ?? null;
    const q = quote ? stripEllipsis(quote) : null;
    if (f.id === "VOICE" && /^Section cross-references/.test(f.message)) {
      const refs = (quote ?? "").match(new RegExp(CROSS_REF.source, "gi")) ?? [];
      lines.push(FIX_TEXT.line.crossRefs(f.message.replace(/^Section cross-references instead of explanation/, "").replace(/\.$/, "").trim(), refs));
      continue;
    }
    if (f.id === "VOICE" && q) {
      const sentence = text ? fullSentence(text, q) : q;
      const trigger = voiceTrigger(sentence) ?? voiceTrigger(q);
      lines.push(FIX_TEXT.line.voice(q.slice(0, 160), trigger, f.message));
      continue;
    }
    if (f.id === "REF" && isSupportFailure(f)) {
      lines.push(FIX_TEXT.line.notSupported(f.message, q));
      continue;
    }
    if (f.id === "REF" && /is cited but is not among the verified references/.test(f.message)) {
      lines.push(FIX_TEXT.line.notVerified(f.message.replace(/ is cited but is not among the verified references\.$/, ""), q));
      continue;
    }
    const missing = /^Chapter \w+ has no "(.+)" section\.$/.exec(f.message);
    if (/^ST[3-7]$/.test(f.id) && missing) {
      lines.push(FIX_TEXT.line.missingSection(f.id, chapter, missing[1], headingForLabel(missing[1])));
      continue;
    }
    const tocMissing = /^Section (\d+(?:\.\d+)+) (.*) from the supervisor's table of contents is missing\.$/.exec(f.message);
    if (/^ST[3-7]$/.test(f.id) && tocMissing) {
      lines.push(FIX_TEXT.line.tocSection(f.id, tocMissing[1], tocMissing[2]));
      continue;
    }
    const never = /^(Table|Figure) (\d+\.\d+) is never referred to in the text\.$/.exec(f.message);
    if (f.id === "ST14" && never) {
      lines.push(FIX_TEXT.line.neverReferred(never[1], never[2], q));
      continue;
    }
    const absent = /^The text refers to (Table|Figure) (\d+\.\d+), which does not exist\.$/.exec(f.message);
    if (f.id === "ST14" && absent) {
      lines.push(FIX_TEXT.line.absent(absent[1], absent[2], captionsIn(text, absent[1] as "Table" | "Figure")));
      continue;
    }
    // ST15 names every equation in one finding: one instruction for each, or only the first is fixed.
    const equations = f.id === "ST15" ? f.locations.map((l) => l.quote).filter((x): x is string => Boolean(x)).map(stripEllipsis) : [];
    if (f.id === "ST15" && /symbols are not defined/.test(f.message)) {
      lines.push(...(equations.length ? equations : [q]).map((e) => FIX_TEXT.line.defineSymbols(e)));
      continue;
    }
    if (f.id === "ST15" && /not introduced/.test(f.message)) {
      lines.push(...(equations.length ? equations : [q]).map((e) => FIX_TEXT.line.introduceEquation(e)));
      continue;
    }
    lines.push(`[${f.id}] ${f.message}${q ? ` Example: "${q}"` : ""}${f.fix ? ` Fix: ${f.fix}` : ""}`);
  }
  return lines;
}

// ─── What Claude sends back, and applying it safely ──────────────────────────

export interface AddedSection {
  /** An existing section's heading (with or without its number) to add this under, or "" for the chapter's end. */
  under: string;
  heading: string;
  paragraphs: string[];
}

export interface FixOps {
  edits: RepairPatch[];
  sections: AddedSection[];
}

export const FIX_TEXT = {
  system: [
    "You correct one chapter of a Nigerian university final year report that failed EduCraft's quality check. The chapter was written and approved by a person; your job is to fix ONLY the points listed, so the chapter passes the check, and to leave every other word exactly as it is.",
    "You are given the chapter exactly as it is stored: [H1]/[H2]/[H3] mark headings, lines starting with | are table rows, [IMAGE: …] lines are pictures, and a caption line (\"Table 2.1: …\", \"Figure 4.5: …\") belongs to its table or picture.",
    "Return your changes with the record_fixes tool:",
    "- edits: find/replace pairs. Each `find` is copied CHARACTER FOR CHARACTER from the chapter (same spelling, punctuation, spacing and markers) and is long enough to occur only once — a whole sentence is the usual anchor. Each `replace` is that text corrected. To insert a sentence or a paragraph, anchor on the text just before it and repeat that text at the start of `replace`.",
    "- sections: ONLY for a point that says a required section is missing. Give the heading (it must contain the words the point names), the existing section it belongs under (copy that heading's words) or \"\" to add it at the end of the chapter, and 1 to 4 paragraphs of at least three sentences each. The numbering is added for you: never write a number or a [H2]/[H3] marker yourself.",
    "Rules for every word you write:",
    "- Smallest change that clears the point. Do not rewrite, reorder or shorten anything the points do not name.",
    "- Write only what the chapter already supports. A new section or sentence restates, explains or organises facts, results and choices the chapter already gives; never invent results, figures, sources, dates or tests that are not in the chapter.",
    "- Plain academic British English, third person, past or present tense as the chapter uses. Never use: remain/remains as a linking verb (write is/are instead), \"remains one of the\", promotional words (groundbreaking, revolutionary, cutting-edge, state-of-the-art, game-changing, transformative, pivotal role, remarkable advancement), sentence openers such as Moreover, Furthermore, Additionally, \"It is important to note\", \"It should be noted\", first person (we, our, us, my, I), meta-commentary (\"this section will discuss\"), or more than one \"section x.y\"/\"Chapter N\" mention in a paragraph.",
    "- A citation may only name a work on the VERIFIED REFERENCES list. When a cited work is not on the list, or does not support its sentence, take the citation out (every time that citation appears, in brackets or as a name in the sentence) and let the sentence stand as the chapter's own plain statement, softened if it claimed too much; use a listed work instead only when its title plainly fits the sentence. Never invent a source.",
    "- No hyphen or dash between clauses (use a comma); keep \"et al.\" as written.",
    "If a point truly cannot be fixed with an edit or a short section from what the chapter says, leave it out rather than guessing.",
  ].join("\n"),
  user: (a: {
    chapter: number;
    title: string;
    text: string;
    lines: string[];
    references: string[] | null;
    aim: string | null;
    objectives: string[];
    previous: string[] | null;
  }) =>
    [
      `CHAPTER ${WORDS[a.chapter]?.toUpperCase() ?? a.chapter} OF "${a.title}" — AS STORED:`,
      "<<<CHAPTER",
      a.text,
      "CHAPTER>>>",
      "",
      a.previous?.length ? "YOUR PREVIOUS CHANGES WERE APPLIED, BUT THE CHECK STILL FINDS THESE POINTS IN THE TEXT ABOVE. FIX THEM NOW:" : "THE POINTS TO FIX (each one, and nothing else):",
      ...a.lines.map((l) => `- ${l}`),
      ...(a.previous?.length ? ["", "(Already changed in the text above, keep as it is:)", ...a.previous.slice(0, 15).map((p) => `- ${p}`)] : []),
      ...(a.aim || a.objectives.length ? ["", "THE APPROVED AIM AND OBJECTIVES (word for word, if a point concerns them):", ...(a.aim ? [`Aim: ${a.aim}`] : []), ...a.objectives.map((o, i) => `${i + 1}. ${o}`)] : []),
      ...(a.references ? ["", "VERIFIED REFERENCES (the only works a citation may name):", ...(a.references.length ? a.references.map((r) => `- ${r}`) : ["(none)"])] : []),
      "",
      "Call record_fixes with the edits (and sections, only for a missing required section) that clear every point above.",
    ].join("\n"),
  toolName: "record_fixes",
  toolDescription: "The changes that fix the listed points: verbatim find/replace edits, and any missing required sections to add.",
  line: {
    voice: (sentence: string, trigger: string | null, message: string) =>
      trigger
        ? `[VOICE] ${message} In the sentence beginning "${sentence}", the banned words are "${trigger}". Reword that one sentence so it no longer contains "${trigger}" (nor any other banned wording), keeping its meaning.`
        : `[VOICE] ${message} Reword the sentence beginning "${sentence}" so it carries no banned wording, keeping its meaning.`,
    crossRefs: (where: string, refs: string[]) =>
      `[VOICE] A paragraph${where ? ` ${where}` : ""} points to ${refs.length > 1 ? `${refs.length} other sections or chapters (${refs.map((r) => `"${r}"`).join(", ")})` : "other sections or chapters"}. In that paragraph keep at most ONE such mention: replace each other one with a few words stating the point itself (e.g. "the requirements" instead of "section 3.4"). Do not touch other paragraphs.`,
    notVerified: (cite: string, sentence: string | null) =>
      `[REF] ${cite} is cited but is not on the verified references list${sentence ? ` (e.g. "${sentence.slice(0, 140)}")` : ""}. Remove that citation everywhere it appears in this chapter (in brackets or named in the sentence), rewording each sentence so it still reads well, or replace it with a listed work whose title plainly fits.`,
    notSupported: (message: string, sentence: string | null) =>
      `[REF] ${message}${sentence ? ` The sentence: "${sentence.slice(0, 180)}".` : ""} Take that citation out of that sentence (reword it so it still reads well and claims no more than the chapter shows), or replace it with a listed work that plainly supports it.`,
    missingSection: (id: string, chapter: number, label: string, heading: string) =>
      `[${id}] Chapter ${WORDS[chapter] ?? chapter} has no section on "${label}". Add one under "sections" with the heading "${heading}" (or a heading that contains those words). Put it under the existing section that already deals with this subject if there is one (copy that section's heading), otherwise at the end of the chapter; write it only from what the chapter already says on the subject.`,
    tocSection: (id: string, number: string, heading: string) =>
      `[${id}] The supervisor's table of contents has section ${number} ${heading}, which is missing. Add it under "sections" with the heading "${heading}", under the section ${number.split(".").slice(0, -1).join(".") || "it belongs to"} if it is a sub-section, written only from what the chapter already says.`,
    neverReferred: (kind: string, num: string, caption: string | null) =>
      `[ST14] ${kind} ${num}${caption ? ` ("${caption.slice(0, 120)}")` : ""} is never mentioned in the text. Add one sentence at the end of the paragraph just before it that introduces it and uses the exact words "${kind} ${num}" (e.g. "${kind} ${num} ${kind === "Table" ? "compares" : "shows"} …").`,
    absent: (kind: string, num: string, existing: { num: string; caption: string }[]) =>
      `[ST14] The text mentions ${kind} ${num}, but the chapter has no ${kind} ${num}${existing.length ? ` (its ${kind.toLowerCase()}s are: ${existing.slice(0, 40).map((e) => `${e.num} "${e.caption}"`).join("; ")})` : ""}. Change each mention of "${kind} ${num}" to the number of the ${kind.toLowerCase()} it means (match what the sentence describes to a caption), or remove the mention if none fits.`,
    defineSymbols: (equation: string | null) =>
      `[ST15] The equation${equation ? ` "${equation.slice(0, 140)}"` : ""} is not followed by a definition of its symbols. Directly after the equation's own line (the "[EQ] … [/EQ]" or "| … | n.n |" line), insert a new paragraph that begins with the word "where" and says what every symbol in it stands for, from what the chapter already explains. If a paragraph already follows that explains the symbols without starting with "where", change its start so it begins "where", keeping its meaning.`,
    introduceEquation: (equation: string | null) =>
      `[ST15] The equation${equation ? ` "${equation.slice(0, 140)}"` : ""} has no sentence before it. Insert a short sentence just before it saying what relationship it gives.`,
  },
} as const;

/** The record_fixes tool schema (closed by toStrictSchema; the limits are checked in code). */
export const FIXES_SCHEMA = {
  type: "object",
  properties: {
    edits: {
      type: "array",
      description: "Verbatim find/replace edits, in the order they appear in the chapter.",
      items: {
        type: "object",
        properties: {
          find: { type: "string", description: "Text copied character for character from the chapter, long enough to occur exactly once." },
          replace: { type: "string", description: "The corrected text that replaces it." },
        },
        required: ["find", "replace"],
      },
    },
    sections: {
      type: "array",
      description: "Only for a point that says a required section is missing; otherwise an empty list.",
      items: {
        type: "object",
        properties: {
          under: { type: "string", description: "The heading of the existing section it belongs under, copied from the chapter, or \"\" for the end of the chapter." },
          heading: { type: "string", description: "The new section's heading, without a number or marker." },
          paragraphs: { type: "array", items: { type: "string" }, description: "1 to 4 paragraphs of at least three sentences each." },
        },
        required: ["under", "heading", "paragraphs"],
      },
    },
  },
  required: ["edits", "sections"],
} as const;

/** Tolerant reader: the tool input, or the same object wrapped in a JSON string. */
export function parseFixOps(raw: unknown): FixOps {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { edits: [], sections: [] };
    }
  }
  const obj = value && typeof value === "object" ? (value as { edits?: unknown; sections?: unknown }) : {};
  const edits: RepairPatch[] = [];
  for (const e of Array.isArray(obj.edits) ? obj.edits : []) {
    if (e && typeof e === "object" && typeof (e as RepairPatch).find === "string" && typeof (e as RepairPatch).replace === "string") edits.push({ find: (e as RepairPatch).find, replace: (e as RepairPatch).replace });
  }
  const sections: AddedSection[] = [];
  for (const s of Array.isArray(obj.sections) ? obj.sections : []) {
    if (!s || typeof s !== "object") continue;
    const x = s as { under?: unknown; heading?: unknown; paragraphs?: unknown };
    const paragraphs = Array.isArray(x.paragraphs) ? x.paragraphs.filter((p): p is string => typeof p === "string") : [];
    if (typeof x.heading === "string") sections.push({ under: typeof x.under === "string" ? x.under : "", heading: x.heading, paragraphs });
  }
  return { edits, sections: sections.slice(0, MAX_ADDED_SECTIONS) };
}

const bareHeading = (line: string) =>
  line
    .replace(/^\[H[1-3]\]\s*/, "")
    .replace(/^\d+(?:\.\d+)*\.?\s+/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Why a section Claude wrote is refused, or null. */
export function sectionRefusal(s: AddedSection): string | null {
  const heading = s.heading.trim();
  if (heading.length < 3 || heading.length > 120) return "the heading is empty or too long";
  if (/^\[|^\d+(?:\.\d+)+\s/.test(heading)) return "the heading carries a marker or a number";
  const paragraphs = s.paragraphs.map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length) return "the section has no text";
  if (paragraphs.length > MAX_SECTION_PARAGRAPHS) return `more than ${MAX_SECTION_PARAGRAPHS} paragraphs — a fix adds a short section, not a chapter`;
  if (paragraphs.some((p) => p.length > MAX_PARAGRAPH_CHARS)) return "a paragraph is far too long";
  if (paragraphs.join("").length > MAX_SECTION_CHARS) return "the section is far too long";
  if (paragraphs.some((p) => /^\s*(?:\[|\|)/m.test(p))) return "a paragraph carries markup";
  return null;
}

/**
 * Adds the sections, each numbered by code: under an existing section it becomes that section's next
 * sub-section (N.x.k), otherwise the chapter's next section (N.x), before a closing References heading.
 */
export function addSections(text: string, sections: AddedSection[], chapter: number): { text: string; added: string[]; refused: { heading: string; reason: string }[] } {
  let lines = text.replace(/\s+$/, "").split("\n");
  const added: string[] = [];
  const refused: { heading: string; reason: string }[] = [];
  for (const s of sections) {
    const reason = sectionRefusal(s);
    if (reason) {
      refused.push({ heading: s.heading, reason });
      continue;
    }
    const paragraphs = s.paragraphs.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
    const want = bareHeading(s.under);
    let parent = -1;
    if (want) {
      const hit = lines.findIndex((l) => /^\[H[23]\]/.test(l) && bareHeading(l) === want);
      if (hit !== -1) {
        parent = hit;
        // Under a sub-section means under its section.
        if (lines[hit].startsWith("[H3]")) for (let k = hit; k >= 0; k--) if (lines[k].startsWith("[H2]")) { parent = k; break; }
        if (!lines[parent].startsWith("[H2]")) parent = -1;
      }
    }
    let at: number;
    let headingLine: string;
    if (parent !== -1) {
      at = lines.findIndex((l, k) => k > parent && /^\[H[12]\]/.test(l));
      if (at === -1) at = lines.length;
      const parentNo = /^\[H2\]\s*(\d+\.\d+)\b/.exec(lines[parent])?.[1] ?? null;
      let last = 0;
      for (let k = parent + 1; k < at; k++) {
        const m = /^\[H3\]\s*\d+\.\d+\.(\d+)\b/.exec(lines[k]);
        if (m) last = Math.max(last, Number(m[1]));
      }
      headingLine = parentNo ? `[H3] ${parentNo}.${last + 1} ${s.heading.trim()}` : `[H3] ${s.heading.trim()}`;
    } else {
      const refs = lines.findIndex((l, k) => k > 0 && /^\[H1\]\s*(?:REFERENCES|BIBLIOGRAPHY|WORKS CITED)\s*$/i.test(l.trim()));
      at = refs === -1 ? lines.length : refs;
      let last: number | null = null;
      for (let k = 0; k < at; k++) {
        const m = /^\[H2\]\s*\d+\.(\d+)\b/.exec(lines[k]);
        if (m) last = Number(m[1]);
      }
      headingLine = last !== null ? `[H2] ${chapter}.${last + 1} ${s.heading.trim()}` : `[H2] ${s.heading.trim()}`;
    }
    const block = [headingLine, "", ...paragraphs.flatMap((p) => [p, ""])];
    const before = lines.slice(0, at);
    while (before.length && !before[before.length - 1].trim()) before.pop();
    lines = [...before, "", ...block, ...lines.slice(at)];
    added.push(headingLine.replace(/^\[H[23]\]\s*/, ""));
  }
  return { text: `${lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "")}\n`, added, refused };
}

/** Applies Claude's edits (the surgical repair's safety rules), then its sections. */
export function applyFixOps(
  text: string,
  ops: FixOps,
  chapter: number,
): { text: string; edits: number; applied: RepairPatch[]; refused: RefusedPatch[]; sectionsAdded: string[]; sectionsRefused: { heading: string; reason: string }[] } {
  // One edit at a time, each refused if it moves a table, figure or equation away from its caption.
  const skeleton = itemSkeleton(text);
  let current = text;
  const applied: RepairPatch[] = [];
  const refused: RefusedPatch[] = [];
  for (const p of ops.edits) {
    const one = applyRepairs(current, [p]);
    if (!one.applied.length) {
      refused.push(...one.refused);
      continue;
    }
    if (!sameSkeleton(itemSkeleton(one.text), skeleton)) {
      refused.push({ ...p, reason: SKELETON_REFUSAL });
      continue;
    }
    current = one.text;
    applied.push(p);
  }
  const sectionsAdded: string[] = [];
  const sectionsRefused: { heading: string; reason: string }[] = [];
  for (const s of ops.sections) {
    const one = addSections(current, [s], chapter);
    sectionsRefused.push(...one.refused);
    if (!one.added.length) continue;
    if (!sameSkeleton(itemSkeleton(one.text), skeleton)) {
      sectionsRefused.push({ heading: s.heading, reason: SKELETON_REFUSAL });
      continue;
    }
    current = one.text;
    sectionsAdded.push(...one.added);
  }
  return { text: current, edits: applied.length, applied, refused, sectionsAdded, sectionsRefused };
}

/** One applied edit as a short line ("…old…" → "…new…"), for the second call's "already changed" list. */
export const editLine = (p: RepairPatch) => `"${p.find.slice(0, 70)}${p.find.length > 70 ? "…" : ""}" → "${p.replace.slice(0, 70)}${p.replace.length > 70 ? "…" : ""}"`;

/**
 * Whether a "does not support" citation is still in its sentence after the fix (the support review is
 * AI; this reads the free citation matching instead): a matched use of the same author and year whose
 * sentence still starts as the failure's quote did.
 */
export function supportStillCited(item: Pick<QualityItem, "message" | "locations">, matched: { use: { sentence: string; author: string; year: string } }[]): boolean {
  const work = citedWork(item.message);
  const quote = item.locations.find((l) => l.quote)?.quote;
  if (!work || !quote) return false;
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const head = norm(stripEllipsis(quote)).slice(0, 50);
  return matched.some((m) => m.use.year === work.year && norm(m.use.author).includes(work.surname.toLowerCase()) && norm(m.use.sentence).startsWith(head));
}

// ─── The job's state (kept in one Setting row per chapter) ──────────────────

export const fixSettingKey = (projectDbId: string, chapter: number) => `chapter_fix:${projectDbId}:${chapter}`;

export type FixStage = "fixing" | "checking" | "approving" | "done";
export type FixOutcome = "passed" | "approved" | "failed" | "error";

export interface UploadFixState {
  status: "RUNNING" | "DONE";
  stage: FixStage;
  round: number;
  sourceVersionId: string;
  latestVersionId: string | null;
  startedAt: string;
  lockedUntil: string;
  finishedAt: string | null;
  byUserId: string;
  byRole: "ADMIN" | "WORKER";
  approveIfPassed: boolean;
  outcome: FixOutcome | null;
  /** What was changed, one line each, for the card and the new version's note. */
  fixed: string[];
  /** What is left for a person (cannot be fixed here, or still failing). */
  left: string[];
  error: string | null;
  costNaira: number;
}

export function parseFixState(value: string | null | undefined): UploadFixState | null {
  if (!value) return null;
  try {
    const s = JSON.parse(value) as UploadFixState;
    return s && typeof s === "object" && typeof s.sourceVersionId === "string" && (s.status === "RUNNING" || s.status === "DONE") ? s : null;
  } catch {
    return null;
  }
}

/** A running fix whose process is still reporting (a dead one may be started again). */
export const fixIsLive = (s: UploadFixState | null, now: Date) => Boolean(s && s.status === "RUNNING" && new Date(s.lockedUntil).getTime() > now.getTime());

/** What the card shows (no cost for the specialist). */
export interface UploadFixView {
  live: boolean;
  stage: FixStage;
  round: number;
  outcome: FixOutcome | null;
  fixed: string[];
  left: string[];
  error: string | null;
  finishedAt: string | null;
  /** The fix ended on this version (so an older card does not claim it). */
  latestVersionId: string | null;
  sourceVersionId: string;
  costNaira?: number;
}

export function fixView(s: UploadFixState | null, now: Date, withCost: boolean): UploadFixView | null {
  if (!s) return null;
  const live = fixIsLive(s, now);
  return {
    live,
    stage: live ? s.stage : "done",
    round: s.round,
    outcome: live ? null : (s.outcome ?? (s.status === "RUNNING" ? "error" : null)),
    fixed: s.fixed.slice(0, 30),
    left: s.left.slice(0, 20),
    error: !live && s.status === "RUNNING" ? (s.error ?? FIX_VIEW_TEXT.stopped) : s.error,
    finishedAt: s.finishedAt,
    latestVersionId: s.latestVersionId,
    sourceVersionId: s.sourceVersionId,
    ...(withCost ? { costNaira: s.costNaira } : {}),
  };
}

// ─── Words a person reads ────────────────────────────────────────────────────

/** The running fix's status line ("Checking the fixed version…"), shared by every place that shows it. */
export function fixRunningText(view: Pick<UploadFixView, "live" | "stage" | "round"> | null | undefined): string {
  if (!view?.live) return FIX_VIEW_TEXT.running.fixing(1);
  if (view.stage === "checking") return FIX_VIEW_TEXT.running.checking;
  if (view.stage === "approving") return FIX_VIEW_TEXT.running.approving;
  return FIX_VIEW_TEXT.running.fixing(view.round);
}

export const FIX_VIEW_TEXT = {
  button: "Fix these points",
  hint: "HQ changes only the points listed above (nothing else in the chapter), saves the result as a new version and checks it again. About ₦100 to ₦300.",
  approveToggle: "Approve it when it passes",
  running: { fixing: (round: number) => (round > 1 ? "Fixing what the new check still found…" : "Fixing the points listed…"), checking: "Checking the fixed version…", approving: "Approving the fixed version…", done: "Done" },
  outcome: {
    passed: "Fixed: the new version passed its check.",
    approved: "Fixed and approved: the new version passed its check.",
    failed: "Fixed what could be fixed; the new version still has the points below.",
    error: "The fix did not finish.",
  },
  stopped: "The fix stopped before it finished (the server restarted). Press Fix these points again.",
  left: {
    builder: "set by our Word builder, not by the chapter's text (the founder is told)",
    placeholder: "a placeholder needs the real data or figure; fill it in Word",
    wholeReport: "a whole-report check, not the chapter's",
  },
  fixedLines: {
    isolated: (chapter: number, dropped: number[]) =>
      `The file also held Chapter ${dropped.map((d) => WORDS[d] ?? d).join(" and ")}: only Chapter ${WORDS[chapter] ?? chapter} was kept (check that Chapter ${dropped.map((d) => WORDS[d] ?? d).join("/")}'s own upload is complete).`,
    renumbered: (n: number, chapter: number) => `${n} heading number${n === 1 ? "" : "s"} corrected to run ${chapter}.0/${chapter}.1 onwards without gaps.`,
    edits: (n: number) => `${n} passage${n === 1 ? "" : "s"} corrected in place (only the points the check named).`,
    section: (heading: string) => `Section added: ${heading}.`,
    introduced: (items: string[]) => `${items.join(", ")} now introduced in the text.`,
    captions: (what: string[]) => `Captions repaired: ${what.join("; ")}.`,
    rules: (n: number) => `${n} stray "|---|---|" line${n === 1 ? "" : "s"} removed (left under an equation).`,
  },
  note: (fromVersion: number, lines: string[]) => [`Fixed by EduCraft HQ from upload ${fromVersion}: only the points its check named were changed.`, ...lines].join("\n"),
} as const;
