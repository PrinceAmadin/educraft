import { fixSentenceDashes } from "@/lib/assembly/text-rules";

/**
 * "Fix only what failed" (17 Dec 2026, founder): one repair engine for every report service. A failed check
 * is fixed where the text stands, never by writing the document again:
 *
 *   1. free code fixes first, for the mechanical rules (dashes, et al., spacing);
 *   2. Claude returns find→replace edits for the sentences the failures name, each applied only where its
 *      `find` occurs exactly once, with numbers, citations, headings and figures locked;
 *   3. the document is rebuilt and checked again, automatically;
 *   4. it repeats while the failures keep shrinking, up to MAX_ROUNDS, and stops (listing what is left)
 *      the moment a round fixes nothing.
 *
 * Pure and browser-safe. The service (src/lib/repair/run.ts) makes the Claude call; each report service
 * supplies how to read, save and check its own text.
 */

export const MAX_ROUNDS = 3;
export const MAX_PATCHES = 40;
export const MIN_FIND_CHARS = 8;
/** An edit may grow its anchor, never into a new section. */
export const MAX_GROWTH = (findLength: number) => findLength * 4 + 300;

/** A document as the engine sees it: named texts (the abstract, the body, a chapter…). */
export type RepairDoc = Record<string, string>;

export interface RepairFailure {
  /** The check's own id (PQ3, P2, VOICE…). */
  id: string;
  /** What failed, as the check says it. */
  message: string;
  /** Quotes or values behind it, when the check gives them. */
  details?: string[];
  /** The part it belongs to, when known. */
  part?: string;
  /** What this failure's fix may remove (never add or change): numbers, citations. */
  mayDrop?: ("numbers" | "citations")[];
}

export interface RepairPatch {
  part: string;
  find: string;
  replace: string;
}

export interface Refused extends RepairPatch {
  reason: string;
}

// ─── Locks ───────────────────────────────────────────────────────────────────

const NUMBER = /(?<![\p{L}\d])\d+(?:[.,]\d+)*\s?%?/gu;
const CITATION = /\[\d+(?:\s*[,–-]\s*\d+)*\]|\((?:[^()]*?\p{L}[^()]*?),?\s+(?:\d{4}[a-z]?|n\.d\.)(?:[;,][^()]*)?\)/gu;
/** Lines the engine never edits: headings, figure and equation markers, table rows, captions. */
const PROTECTED_LINE = /^\s*(?:\[(?:H\d|IMAGE|FIG|EQ|TABLE|\/FIG|\/TABLE)|#{1,6}\s|\||(?:Table|Figure|Fig\.)\s+\d+[.:]|Source:)/;

const tokens = (text: string, re: RegExp) => (text.match(re) ?? []).map((t) => t.replace(/\s+/g, ""));

/** Every token of `b` is in `a` (as a multiset): nothing added, nothing changed. */
function subMultiset(a: string[], b: string[]): boolean {
  const left = new Map<string, number>();
  for (const t of a) left.set(t, (left.get(t) ?? 0) + 1);
  for (const t of b) {
    const n = left.get(t) ?? 0;
    if (!n) return false;
    left.set(t, n - 1);
  }
  return true;
}

/** A cross-reference to a numbered part of a document: its digits are not a finding. */
export const CROSS_REFERENCE = /\b(?:chapters?|sections?|sub-?sections?|tables?|figs?\.?|figures?|eqs?\.?|equations?|appendi(?:x|ces)|parts?)\s*\(?\d+(?:\.\d+)*\)?/gi;

/**
 * Why an edit would change locked content, or null when it is safe. A number or citation may never be
 * added or altered; it may be removed only when a failure being fixed allows it (an abstract cut to
 * length, a number the report does not state).
 */
export function lockViolation(p: Pick<RepairPatch, "find" | "replace">, mayDrop: ReadonlySet<string>): string | null {
  // Most specific first, so the reason given is the real one (a citation or a picture size holds digits too).
  const lines = p.find.split("\n");
  if (lines.some((l) => PROTECTED_LINE.test(l)) || p.replace.split("\n").some((l) => PROTECTED_LINE.test(l))) return "it touches a heading, table, figure or equation line";
  if (p.replace.split("\n").length > lines.length + 1) return "it adds paragraphs: a repair is an edit, not a rewrite";
  const citesBefore = tokens(p.find, CITATION);
  const citesAfter = tokens(p.replace, CITATION);
  if (!subMultiset(citesBefore, citesAfter)) return "it adds or changes a citation";
  if (citesAfter.length < citesBefore.length && !mayDrop.has("citations")) return "it removes a citation";
  // Numbers outside citations: a citation's year is judged by the citation lock. A cross-reference's
  // number ("Section 3.1", "Chapter 2", "Table 3.54", "Eq. (3.17)") is a pointer, not a result: removing
  // one is how a paper stops reading as a report (EC-00035, 18 Dec 2026: the fix was refused for it).
  const strip = (t: string) => t.replace(CITATION, " ").replace(CROSS_REFERENCE, " ");
  const numsBefore = tokens(strip(p.find), NUMBER);
  const numsAfter = tokens(strip(p.replace), NUMBER);
  if (!subMultiset(numsBefore, numsAfter)) return "it adds or changes a number";
  if (numsAfter.length < numsBefore.length && !mayDrop.has("numbers")) return "it removes a number";
  return null;
}

const count = (text: string, find: string) => {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

/** Applies the edits one by one, refusing any that is unsafe. Later edits see the earlier ones. */
export function applyPatches(doc: RepairDoc, patches: RepairPatch[], mayDrop: ReadonlySet<string>): { doc: RepairDoc; applied: RepairPatch[]; refused: Refused[] } {
  const out: RepairDoc = { ...doc };
  const applied: RepairPatch[] = [];
  const refused: Refused[] = [];
  for (const p of patches.slice(0, MAX_PATCHES)) {
    const text = out[p.part];
    const refuse = (reason: string) => refused.push({ ...p, reason });
    if (text === undefined) refuse(`there is no part "${p.part}"`);
    else if (p.find.trim().length < MIN_FIND_CHARS) refuse(`the anchor is shorter than ${MIN_FIND_CHARS} characters`);
    else if (p.find === p.replace) refuse("nothing changes");
    else if (p.replace.length > MAX_GROWTH(p.find.length)) refuse("the replacement is far larger than the anchor");
    else {
      const n = count(text, p.find);
      const locked = n === 1 ? lockViolation(p, mayDrop) : null;
      if (n === 0) refuse("the anchor is not in the text character for character");
      else if (n > 1) refuse(`the anchor appears ${n} times`);
      else if (locked) refuse(locked);
      else {
        out[p.part] = text.replace(p.find, p.replace);
        applied.push(p);
      }
    }
  }
  return { doc: out, applied, refused };
}

// ─── Free code fixes ─────────────────────────────────────────────────────────

/** The failures code fixes without Claude. */
export const CODE_FIXED = new Set(["P2", "P4", "DOUBLE_SPACE"]);

const proseOnly = (text: string, fix: (line: string) => string) =>
  text
    .split("\n")
    .map((l) => (PROTECTED_LINE.test(l) || /^\s*\[/.test(l) ? l : fix(l)))
    .join("\n");

/** Mechanical fixes, for the failures that name them. Returns the new document and what changed. */
export function codeFixes(doc: RepairDoc, failures: Pick<RepairFailure, "id">[]): { doc: RepairDoc; changes: string[] } {
  const ids = new Set(failures.map((f) => f.id));
  const out: RepairDoc = { ...doc };
  const changes: string[] = [];
  for (const [part, text] of Object.entries(doc)) {
    let t = text;
    if (ids.has("P2")) {
      let n = 0;
      t = proseOnly(t, (l) => {
        const r = fixSentenceDashes(l);
        n += r.fixed;
        return r.text;
      });
      if (n) changes.push(`${part}: ${n} dash(es) made a comma or a hyphen`);
    }
    if (ids.has("P4")) {
      const before = t;
      t = proseOnly(t, (l) => l.replace(/\bet\s+al\b(?!\.)/g, "et al.").replace(/\bet\.\s*al\.?/g, "et al."));
      if (t !== before) changes.push(`${part}: "et al." written the one accepted way`);
    }
    const spaced = proseOnly(t, (l) => l.replace(/(\S) {2,}(?=\S)/g, "$1 "));
    if (spaced !== t) {
      t = spaced;
      changes.push(`${part}: double spaces removed`);
    }
    out[part] = t;
  }
  return { doc: out, changes };
}

// ─── When to stop ────────────────────────────────────────────────────────────

export const failureKey = (f: Pick<RepairFailure, "id" | "message">) => `${f.id}|${f.message}`;

/**
 * Whether another round is worth paying for: fewer failures than before the last round, and rounds left.
 * A round that fixed nothing ends the loop, so a repair can never go round in circles or spend for nothing.
 */
export function shouldContinue(history: (number | string[])[], round: number): boolean {
  if (round >= MAX_ROUNDS) return false;
  if (history.length < 2) return true;
  const [before, now] = history.slice(-2).map((h) => (typeof h === "number" ? { n: h, key: "" } : { n: h.length, key: [...h].sort().join("\n") }));
  // Fewer failures, or the same failures measurably moved (EC-00069: an abstract cut from 281 to 260 words
  // still reads as one failure, and one more round finishes it). Nothing moved: stop.
  return now.n < before.n || (now.n === before.n && now.key !== before.key);
}

// ─── What Claude is asked ────────────────────────────────────────────────────

export const REPAIR_PROMPT = {
  system: [
    "You correct a finished academic document that failed some of EduCraft's quality checks. You are an editor, not an author.",
    "Fix ONLY what the failures name, with the smallest edits that make each check pass. Do not rewrite, reorder or improve anything else.",
    "Return the edits with the record_edits tool. Each edit names the part it belongs to, a `find` copied CHARACTER FOR CHARACTER from that part (long enough to occur only once), and the `replace` that takes its place.",
    "Locked, and refused by code if you change them: every number, every citation, every heading, table, figure and equation line. Never add a number or a citation. Remove one only when the failure itself asks for it (an abstract over its word limit, a number the source does not state).",
    "Keep the document's voice: plain, third person, no promotional words, no stock phrases.",
    "When a failure cannot be fixed by a small edit (a missing section, a missing fact), leave it out: a person will handle it.",
  ].join("\n"),
  user: (a: { kind: string; title: string; parts: RepairDoc; failures: RepairFailure[]; context?: string }) =>
    [
      `THE ${a.kind.toUpperCase()}: "${a.title}"`,
      ...Object.entries(a.parts).flatMap(([name, text]) => ["", `=== PART "${name}" ===`, text]),
      "",
      "THE FAILURES TO FIX:",
      ...a.failures.map((f) => `- [${f.id}${f.part ? `, part "${f.part}"` : ""}] ${f.message}${f.details?.length ? `\n    ${f.details.slice(0, 15).join("\n    ")}` : ""}`),
      ...(a.context ? ["", a.context] : []),
      "",
      `Record up to ${MAX_PATCHES} edits that fix the failures above, and nothing else.`,
    ].join("\n"),
  toolName: "record_edits",
  toolDescription: "The exact in-place edits that fix the listed failures.",
} as const;

export const EDITS_SCHEMA = {
  type: "object",
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          part: { type: "string", description: "The name of the part the edit is in, exactly as given." },
          find: { type: "string", description: "Text copied character for character from that part, long enough to occur exactly once." },
          replace: { type: "string", description: "The corrected text that takes its place." },
        },
        required: ["part", "find", "replace"],
      },
    },
  },
  required: ["edits"],
} as const;

export function parseEdits(raw: unknown): RepairPatch[] {
  let v: unknown = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const list = Array.isArray(v) ? v : (v as { edits?: unknown } | null)?.edits;
  if (!Array.isArray(list)) return [];
  return list
    .filter((e): e is RepairPatch => Boolean(e) && typeof e.part === "string" && typeof e.find === "string" && typeof e.replace === "string")
    .slice(0, MAX_PATCHES);
}

// ─── What the screens show ───────────────────────────────────────────────────

export interface RepairRound {
  round: number;
  before: number;
  after: number;
  codeChanges: string[];
  applied: number;
  refused: string[];
  costNaira: number;
}

export interface RepairLog {
  at: string;
  status: "running" | "passed" | "stalled" | "error";
  rounds: RepairRound[];
  /** What is still failing when it stopped. */
  left: string[];
  by: string;
  error?: string;
  /** A reviewer's pass before the checks' repair (papers: Opus as a journal reviewer). */
  review?: { points: string[]; applied: number; refused: string[]; unfixable: string[]; costNaira: number };
}

export const REPAIR_TEXT = {
  button: "Fix these failures",
  running: "Fixing the failures in place, then checking again…",
  passed: (rounds: number) => `Every failure was fixed in place (${rounds} round${rounds === 1 ? "" : "s"}), and the checks pass. Nothing else was changed.`,
  stalled: (left: number) => `HQ fixed what it could in place. ${left} failure${left === 1 ? "" : "s"} still need${left === 1 ? "s" : ""} a person (listed below); writing it again stays available as a last resort.`,
  nothing: "None of these failures can be fixed in place: they need a person, or the document written again.",
  error: "The fix did not finish. Nothing was lost; try again.",
} as const;
