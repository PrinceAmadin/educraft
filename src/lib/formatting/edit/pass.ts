/**
 * The editing pass on a student's words (Editing & Formatting, 12 Dec 2026): what is asked for,
 * and what is allowed back in. Pure; `edit-run.ts` makes the calls.
 *
 * Claude proposes small find-and-replace edits; code decides. An edit is made only when every
 * figure, citation, quotation and name in the paragraph is still there afterwards and none was
 * added, so the student's facts cannot change whatever the model writes.
 */

import { citationsIn } from "@/lib/assembly/text-rules";
import type { ProseParagraph } from "@/lib/quality/prose";
import { fixMechanicalVoice, LITERAL_RULES, scanVoice, type VoiceFinding } from "@/lib/quality/voice-scan";
import { ownAccount } from "../engine/content-issues";
import { MARKS, planEdit, withoutMarks, type EditableParagraph, type EditScript } from "./word-edits";

export const EDIT_SUBSYSTEM = "editing";
export const EDIT_STEPS = { pass: "edit_pass", again: "edit_again", references: "edit_references" } as const;
/** Words of the student's text in one call. */
export const CHUNK_WORDS = 1_500;
/** After the first pass, what the free scan still finds goes back at most this many times. */
export const MAX_AGAIN = 2;

/** What editing one order may cost: ₦30 a page, never under ₦600. The founder can set another figure on the order. */
export const CAP_PER_PAGE_NAIRA = 30;
export const MIN_CAP_NAIRA = 600;
export const MAX_CAP_NAIRA = 50_000;
export const capFor = (pages: number | null, own: number | null): number => own ?? Math.max(MIN_CAP_NAIRA, CAP_PER_PAGE_NAIRA * (pages ?? 0));

// ─── The free scan over a client's paragraphs ────────────────────────────────

/** The paragraphs as the voice scan reads them; `paragraph` in a finding is the 1-based place in `paras`. */
export function scanParagraphs(paras: readonly Pick<EditableParagraph, "chapter" | "section" | "role" | "region">[], texts: readonly string[]): VoiceFinding[] {
  const prose: ProseParagraph[] = [];
  let section: string | null | undefined;
  paras.forEach((p, k) => {
    if (p.region !== "body") return;
    prose.push({ chapter: p.chapter ?? 1, index: k + 1, section: p.section, text: withoutMarks(texts[k]), firstInSection: p.section !== section });
    section = p.section;
  });
  const own = ownAccount(prose.map((p) => p.text).join("\n"));
  return scanVoice(prose).filter((f) => f.rule !== "thin" && !(own && f.rule === "first_person"));
}

/** What would fail the quality check if it stayed. */
export const mustGo = (f: VoiceFinding) => f.severity === "MAJOR" && LITERAL_RULES.has(f.rule);

// ─── What an edit may never do ───────────────────────────────────────────────

const bag = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
};
/** The first thing the two lists do not share. */
function differs(a: string[], b: string[]): { gone?: string; came?: string } | null {
  const x = bag(a);
  const y = bag(b);
  for (const [k, n] of x) if ((y.get(k) ?? 0) < n) return { gone: k };
  for (const [k, n] of y) if ((x.get(k) ?? 0) < n) return { came: k };
  return null;
}

/** "6 months" and "six months" are the same figure. */
const AS_DIGITS: Record<string, string> = { two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", fifteen: "15", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90" };
const NUMBER_WORD = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|half|quarter|third|double|triple|twice)s?\b/gi;
export const numbersIn = (s: string): string[] => [...(s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,(?=\d{3}\b)/g, "")), ...(s.match(NUMBER_WORD) ?? []).map((w) => AS_DIGITS[w.toLowerCase()] ?? w.toLowerCase())];
export const citationKeys = (s: string): string[] => citationsIn(s).map((c) => `${c.author.replace(/['’]s$/, "")}, ${c.year}`);
const bracketCites = (s: string): string[] => (s.match(/\[\d[\d,\s–-]*\]/g) ?? []).map((x) => x.replace(/\s/g, ""));
const quotes = (s: string): string[] => [...s.matchAll(/“([^”]{3,})”|"([^"]{3,})"/g)].map((m) => oneSpace(m[1] ?? m[2]));
const oneSpace = (s: string) => s.replace(/\s+/g, " ").trim();
const negations = (s: string) => (s.toLowerCase().replace(/\bcan not\b/g, "cannot").replace(/\bnot only\b/g, "").match(/\b(?:not|no|never|cannot|without|neither|nor|none)\b|n['’]t\b|\b(?:do|does|did|ca|wo|is|are|was|were|has|have|had|could|would|should)nt\b/g) ?? []).length;
/** Words that make a claim wider, narrower or less sure. One that comes in changes what the student said. */
const SCOPE = /\b(?:often|usually|always|sometimes|rarely|seldom|mostly|mainly|largely|most|all|every|only|some|partly|part of|likely|probably|possibly|perhaps|may|might|significantly|substantially|greatly)\b/gi;
const scopeWords = (s: string): string[] => (s.match(SCOPE) ?? []).map((w) => w.toLowerCase());

/** Letters that must change to turn one word into another, counted only as far as 3. */
function farApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return true;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] > 2;
}

/** Why this paragraph may not become that one; null when every fact in it is still there and none was added. */
export function editRefusal(before: string, after: string): string | null {
  if (before === after) return "nothing changes";
  if (!withoutMarks(after)) return "it would empty the paragraph";
  if ((before.match(MARKS) ?? []).join() !== (after.match(MARKS) ?? []).join()) return "a picture, equation or note would be lost";
  const b = withoutMarks(before);
  const a = withoutMarks(after);
  const n = differs(numbersIn(b), numbersIn(a));
  if (n) return n.gone ? `the figure "${n.gone}" would be lost` : `the figure "${n.came}" would be added`;
  const c = differs([...citationKeys(b), ...bracketCites(b)], [...citationKeys(a), ...bracketCites(a)]);
  if (c) return c.gone ? `the citation "${c.gone}" would be lost` : `the citation "${c.came}" would be added`;
  const q = differs(quotes(b), quotes(a));
  if (q) return "a quotation would change";
  if (negations(a) !== negations(b)) return 'a "not" would be added or lost, which can turn the meaning round';
  const had = bag(scopeWords(b));
  for (const [w, k] of bag(scopeWords(a))) if ((had.get(w) ?? 0) < k) return `"${w}" would be added, which changes how far the claim goes`;
  // A name or an abbreviation that is not in this paragraph: a place or a body put in is a new claim, even when the student names it elsewhere.
  const own = (b.match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.toLowerCase());
  for (const m of a.matchAll(/(?<=[\p{L}\p{N},;:)”"'’]\s+)\p{Lu}[\p{L}\p{N}]+|\b\p{Lu}{2,}\b/gu)) {
    const w = m[0].toLowerCase();
    if (!own.some((o) => o === w || (w.length > 4 && !farApart(o, w)))) return `the name "${m[0]}" is not in that paragraph`;
  }
  if (a.length > b.length * 1.4 + 60) return "it is much longer than what the student wrote";
  if (b.length > 120 && a.length < b.length * 0.45) return "it would cut too much of what the student wrote";
  return null;
}

// ─── The request ─────────────────────────────────────────────────────────────

export const EDIT_TEXT = {
  system: (rules: string) =>
    [
      "You are the copy editor of a Nigerian university student's own project. The student wrote it and will defend it. You correct the writing; the topic, argument, method, results and facts are the student's and stay exactly as they are.",
      "",
      "CORRECT, wherever it occurs:",
      "- spelling, grammar, tense, agreement, articles and punctuation;",
      "- sentences that are unclear, too long or badly joined, so they read easily;",
      "- text that reads as machine-written or copied: stock openings, promotional words, announcements of what a section will do, empty general statements. Say the same thing in the plain, specific words of a careful student;",
      "- everything in the list FOUND BY OUR CHECK, when there is one.",
      "Use British spelling, as Nigerian universities do, unless the student plainly uses American spelling throughout.",
      "A sentence that is already correct and natural is left alone. Do not polish for its own sake.",
      "",
      "NEVER:",
      "- add, remove or change a fact, figure, date, unit, name, finding, claim, citation, reference or quotation. If a claim needs a source, or a figure looks wrong, write a note; never supply one yourself;",
      "- make a sentence say more, or less, than it says. No cause, effect, reason, place, amount or limit that is not in the sentence already ('part of', 'most', 'in Nigeria', 'which reduces losses'). When a sentence is empty or promotional, keep its one plain point and drop the rest: 'plays a crucial role in the ever-evolving landscape of food security' becomes 'is important to food security', never a benefit you thought of;",
      "- turn what is planned into what was done, or the reverse: a proposal stays in the future tense;",
      "- change technical terms, names of tools and standards, abbreviations, or words inside quotation marks;",
      "- change headings, captions or tables. They are shown only so you know where you are;",
      "- remove or move a mark such as ⟦1⟧: it stands for a picture, an equation or a note.",
      "",
      "HOW TO ANSWER: call record_edits once. Each edit names the paragraph number after ¶ and gives `find`, copied character for character from that paragraph and occurring there only once, and `replace`, the text that takes its place. Keep each edit as small as the correction needs: a few words, or the whole sentence when the sentence must be rewritten. Never return a whole paragraph to change one word. A lone space or punctuation mark cannot be found, so include the word beside it.",
      "`notes` are for the editor who finishes the document by hand: only what you could not correct without the student, such as a sentence whose meaning is lost, two statements that contradict each other, a claim that needs a source, or a mistake in a heading, caption or table. Plain words, one sentence each, at most 8. Leave it empty when there is nothing.",
      "",
      "THE WRITING RULES OF THE HOUSE (they were written for authors; as an editor, apply them to the student's sentences without breaking anything above):",
      rules,
    ].join("\n"),
  user: (a: { title: string; kind: string | null; text: string; found: string[] }) =>
    [
      `THE WORK: "${a.title}"${a.kind ? ` (${a.kind})` : ""}`,
      "",
      "THE TEXT. Only the paragraphs marked ¶ may be edited.",
      a.text,
      ...(a.found.length ? ["", "FOUND BY OUR CHECK. Each of these must be gone after your edits. Where the advice asks for a fact, figure or source, do not supply one and do not write a note about it: say the plain point and drop the rest.", ...a.found.map((f) => `- ${f}`)] : []),
    ].join("\n"),
  again: (refused: string[]) => ["", "THESE EDITS WERE REFUSED BEFORE. Correct the sentence another way, with every figure, citation and name kept:", ...refused.map((r) => `- ${r}`)].join("\n"),
  toolName: "record_edits",
  toolDescription: "The corrections to the student's text, each a find-and-replace inside one numbered paragraph, and notes for the editor.",
} as const;

export const EDITS_SCHEMA = {
  type: "object",
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          paragraph: { type: "integer", description: "The number after ¶." },
          find: { type: "string", description: "Copied character for character from that paragraph; occurs there only once." },
          replace: { type: "string", description: "What takes its place." },
        },
        required: ["paragraph", "find", "replace"],
      },
    },
    notes: {
      type: "array",
      items: {
        type: "object",
        properties: { paragraph: { type: "integer", description: "The nearest paragraph number." }, note: { type: "string" } },
        required: ["paragraph", "note"],
      },
    },
  },
  required: ["edits", "notes"],
} as const;

export interface ProposedEdit {
  paragraph: number;
  find: string;
  replace: string;
}

/** The reply, however it was wrapped (a list sent as a JSON string has been seen live on other tools). */
export function parseEdits(raw: unknown): { edits: ProposedEdit[]; notes: { paragraph: number; note: string }[] } {
  const open = (v: unknown): unknown => {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  };
  const root = open(raw) as { edits?: unknown; notes?: unknown } | null;
  const list = (v: unknown): Record<string, unknown>[] => {
    const x = open(v);
    return Array.isArray(x) ? x.filter((y): y is Record<string, unknown> => Boolean(y) && typeof y === "object") : [];
  };
  return {
    edits: list(root?.edits).flatMap((e) => (typeof e.find === "string" && typeof e.replace === "string" && Number.isInteger(Number(e.paragraph)) ? [{ paragraph: Number(e.paragraph), find: e.find, replace: e.replace }] : [])),
    notes: list(root?.notes)
      .flatMap((e) => (typeof e.note === "string" && e.note.trim() ? [{ paragraph: Number(e.paragraph) || 0, note: oneSpace(e.note).slice(0, 400) }] : []))
      .slice(0, 8),
  };
}

// ─── The work, in pieces ─────────────────────────────────────────────────────

/** The paragraphs of one call: 0-based places in the list of editable paragraphs. */
export function chunksOf(paras: readonly EditableParagraph[], words = CHUNK_WORDS): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let n = 0;
  paras.forEach((p, k) => {
    const w = p.text.split(/\s+/).length;
    // A new chapter starts a new call once the current one has a fair amount in it.
    const turn = cur.length > 0 && (n + w > words || (n > words * 0.6 && paras[k - 1].chapter !== p.chapter));
    if (turn) {
      out.push(cur);
      cur = [];
      n = 0;
    }
    cur.push(k);
    n += w;
  });
  if (cur.length) out.push(cur);
  return out;
}

/** The text of one call: its paragraphs as they read now, under their headings. */
export function chunkText(script: EditScript, texts: readonly string[], chunk: readonly number[]): string {
  const want = new Set(chunk);
  const out: string[] = [];
  let k = -1;
  let pending: string[] = [];
  for (const it of script.items) {
    if (it.kind === "context") {
      pending.push(`[${/caption/.test(it.role) ? "caption" : "heading"}] ${it.text}`);
      continue;
    }
    k++;
    if (!want.has(k)) {
      // Only the heading right above matters.
      pending = [];
      continue;
    }
    if (pending.length) out.push("", ...pending);
    pending = [];
    out.push(`¶${k + 1}${it.para.role === "list" ? " (list item)" : ""} ${texts[k]}`);
  }
  return out.join("\n").trim();
}

export const foundLine = (f: VoiceFinding) => `¶${f.paragraph}: ${f.fix} "${f.quote}"`;

/** What code can correct by itself, before anything is asked of Claude. */
export function mechanicalEdits(paras: readonly EditableParagraph[], texts: string[]): number {
  let fixed = 0;
  paras.forEach((p, k) => {
    const r = fixMechanicalVoice(texts[k]);
    if (!r.fixed || editRefusal(texts[k], r.text) || !planEdit(p.shown, r.text).ok) return;
    texts[k] = r.text;
    fixed += r.fixed;
  });
  return fixed;
}

export interface RefusedEdit {
  paragraph: number;
  find: string;
  reason: string;
}

/** Makes the proposed edits on `texts` (in place), one by one, refusing any that is not safe. */
export function applyProposed(paras: readonly EditableParagraph[], texts: string[], chunk: readonly number[], edits: readonly ProposedEdit[]): { made: number; refused: RefusedEdit[] } {
  const allowed = new Set(chunk);
  const refused: RefusedEdit[] = [];
  let made = 0;
  for (const e of edits) {
    const k = e.paragraph - 1;
    const no = (reason: string) => refused.push({ paragraph: e.paragraph, find: e.find.slice(0, 160), reason });
    if (!allowed.has(k)) {
      no("that paragraph was not sent for editing");
      continue;
    }
    const now = texts[k];
    const at = e.find ? now.indexOf(e.find) : -1;
    if (at < 0) {
      no("those words are not in the paragraph");
      continue;
    }
    if (now.indexOf(e.find, at + 1) >= 0) {
      no("those words are in the paragraph more than once");
      continue;
    }
    if (/[—]/.test(e.replace) && !/[—]/.test(e.find)) e.replace = e.replace.replace(/\s*—\s*/g, ", ");
    const next = now.slice(0, at) + e.replace + now.slice(at + e.find.length);
    if (next === now) continue;
    const why = editRefusal(now, next);
    if (why) {
      no(why);
      continue;
    }
    const plan = planEdit(paras[k].shown, next);
    if (!plan.ok) {
      no(plan.reason);
      continue;
    }
    texts[k] = next;
    made++;
  }
  return { made, refused };
}

