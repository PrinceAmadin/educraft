/**
 * Phase D8 Layer 2a: voice. A free phrase scan over the raw chapter text, then
 * (in the gate) one Claude call per chapter against anti_ai_rules.md and
 * voice_rules.md. The phrase tables copy prompts/shared/anti_ai_rules.md;
 * `npm run check:quality` fails if a bullet of §2.1, §2.2, §2.3 or §2.6 is
 * missing here, so the two cannot drift apart. Pure.
 */

import { stockThanks } from "@/lib/generation/acknowledgement-rules";
import { ACK_SECTION, normaliseForMatch, PRELIM_CHAPTER, splitSentences, type ProseParagraph } from "./prose";
import { result, shortQuote, type CheckResult, type QualityIssue } from "./types";

export type VoiceRule =
  | "opener"
  | "promotional"
  | "transition"
  | "meta"
  | "cross_reference"
  | "first_person"
  | "stock_thanks"
  | "vague"
  | "weak_verb"
  | "thin"
  | "unsupported_claim"
  | "hollow"
  | "uniform_rhythm"
  | "other";

/** Literal banned constructions: a MAJOR one of these fails the voice check, whoever found it. */
export const LITERAL_RULES: ReadonlySet<VoiceRule> = new Set(["opener", "promotional", "transition", "meta", "cross_reference", "first_person"]);

export interface VoiceFinding {
  chapter: number;
  paragraph: number;
  section: string | null;
  quote: string;
  rule: VoiceRule;
  severity: "MAJOR" | "MINOR";
  fix: string;
  source: "scan" | "ai";
}

/** What the specialist does about each kind of finding (shown with it). */
export const VOICE_FIX: Record<VoiceRule, string> = {
  opener: "Open with the specific fact or claim instead of the stock phrase.",
  promotional: "Replace the promotional word with the measured value or a plain description.",
  transition: "Connect the paragraph to the last one through its argument, not a transition word.",
  meta: "Delete the announcement and begin with the content itself.",
  cross_reference: "Explain the point here instead of pointing to other sections.",
  first_person: "Write in the third person (the researcher, the study).",
  stock_thanks: "Say what this person actually did for the student, in plain words, or leave them out.",
  vague: "Give the actual value, or name the studies.",
  weak_verb: "Use the plain verb (use, consists of) or say what the thing actually does.",
  thin: "Develop the paragraph to four to seven sentences, or merge it with its neighbour.",
  unsupported_claim: "Cite the source for the claim, or remove it.",
  hollow: "Replace the general statement with a specific fact about this project.",
  uniform_rhythm: "Vary the sentence and paragraph lengths.",
  other: "Rewrite the passage in the plain, specific voice the rules ask for.",
};

// ─── The phrase tables (prompts/shared/anti_ai_rules.md) ─────────────────────

/** §2.1 banned opening phrases: `phrase` is the bullet as written, `pattern` matches it at a sentence's start. */
export const BANNED_OPENERS: readonly { phrase: string; pattern: RegExp; severity: "MAJOR" | "MINOR" }[] = [
  { phrase: "In today's rapidly evolving technological landscape", pattern: /^in today['’]s (?:rapidly )?(?:evolving|changing|advancing|dynamic|digital|modern|globali[sz]ed|technological)\b/i, severity: "MAJOR" },
  { phrase: "In today's fast-paced world", pattern: /^in today['’]s (?:fast[- ]paced|modern|contemporary|ever[- ]changing) (?:world|society|era|age)\b/i, severity: "MAJOR" },
  { phrase: "It is important to note that", pattern: /^it is (?:important|crucial|essential) to (?:note|mention|stress|emphasi[sz]e)\b/i, severity: "MAJOR" },
  { phrase: "It should be noted that", pattern: /^it should be (?:noted|mentioned|emphasi[sz]ed)\b/i, severity: "MAJOR" },
  { phrase: "It can clearly be seen that", pattern: /^it can (?:clearly |be clearly )?(?:be )?seen\b/i, severity: "MAJOR" },
  { phrase: "It is worth mentioning that", pattern: /^it is worth (?:mentioning|noting|stating)\b/i, severity: "MAJOR" },
  { phrase: "In light of the foregoing", pattern: /^in (?:the )?light of the foregoing\b/i, severity: "MAJOR" },
  { phrase: "Needless to say", pattern: /^needless to say\b/i, severity: "MAJOR" },
  { phrase: "As we all know", pattern: /^as we all know\b/i, severity: "MAJOR" },
  { phrase: "In this modern era", pattern: /^in this (?:modern|contemporary|digital) (?:era|age|world|time)\b/i, severity: "MAJOR" },
  // "when used as a filler opener with no specific time reference": the AI judges; the scan only notes it.
  { phrase: "In recent times", pattern: /^in recent times\b/i, severity: "MINOR" },
  { phrase: "With the advent of", pattern: /^with the advent of\b/i, severity: "MAJOR" },
];

/** §2.2 promotional words. `allowCited`: allowed when the sentence carries a citation (technically precise use). */
export const PROMOTIONAL: readonly { phrase: string; pattern: RegExp; allowCited?: boolean; except?: RegExp }[] = [
  { phrase: "Groundbreaking", pattern: /\bground[- ]?breaking\b/i },
  // Historical and political terms keep the word: "the Revolutionary United Front", "revolutionary war".
  { phrase: "Revolutionary", pattern: /\brevolutionary\b/i, except: /\brevolutionary (?:war|wars|united|guard|council|movement|movements|government|party|army|forces|period|era|committee|struggle|ideology|ideologies)\b|\b(?:french|american|russian|industrial|green) revolution/i },
  { phrase: "Innovative and revolutionary", pattern: /\binnovative and revolutionary\b/i },
  { phrase: "Cutting-edge", pattern: /\bcutting[- ]edge\b/i, allowCited: true },
  { phrase: "Game-changing", pattern: /\bgame[- ]chang(?:ing|er|ers)\b/i },
  { phrase: "Pivotal role", pattern: /\bpivotal role\b/i },
  { phrase: "Remarkable advancement", pattern: /\bremarkable advance(?:ment|ments|s)?\b/i },
  // Named theories keep the word (Mezirow's transformative learning).
  { phrase: "Transformative", pattern: /\btransformative\b/i, except: /\btransformative (?:learning|leadership|justice|constitutionalism)\b/i },
  { phrase: "State-of-the-art", pattern: /\bstate[- ]of[- ]the[- ]art\b/i, allowCited: true },
];

/**
 * §2.2a the "remains" claim (2 Dec 2026, founder: "remains one of the leading…", "remains a major…"
 * is what supervisors read as AI on sight). Matched anywhere in a sentence; "remains unclear" and
 * "the question remains" are ordinary English and are left alone.
 */
const REMAINS_TAIL =
  "(?:one of the|among the|an? (?:major|key|significant|critical|serious|pressing|persistent|global|leading|central|crucial|fundamental|growing|considerable|notable|important|enduring|ongoing|essential|integral|primary|prominent|dominant|formidable|perennial|recurring|daunting|veritable|substantial|vital)|the (?:most|leading|single|main|primary|biggest|greatest|largest|dominant|principal))\\b";
export const REMAINS_CLAIM = new RegExp(`\\b(?:remains?|remained|remaining|continues? to (?:be|remain)|continued to (?:be|remain)) ${REMAINS_TAIL}`, "i");
/**
 * 3 Dec 2026, founder: "remains" as a linking verb is banned outright, not only the "remains one of
 * the" claim. "Antidepressant response remains difficult to predict" read as machine-written in the
 * first HQ journal paper. Present tense only (the past tense narrates events); the noun ("the remains
 * of the city"), "what / nothing / little remains" and "remains to be seen / done" (an idiom with
 * nothing to swap) are not linking uses.
 */
const NOT_LINKING_BEFORE = "(?<!\\b(?:the|its|their|his|her|human|mortal|skeletal|fossil|fossilised|archaeological|these|those|what|nothing|little|much|all that|that which)\\s)";
export const REMAINS_LINK = new RegExp(`${NOT_LINKING_BEFORE}\\b(?:remains|remain)\\b(?!\\s+(?:to be|of)\\b)(?=\\s+\\S)`, "i");
export const REMAINS_PHRASES: readonly { phrase: string; pattern: RegExp }[] = [
  { phrase: "remains one of the / remains a major", pattern: REMAINS_CLAIM },
  { phrase: "remains (as a linking verb)", pattern: REMAINS_LINK },
];

/** §2.3 transition words; the scan applies the section's rules to them. */
export const TRANSITION_WORDS: readonly string[] = ["Firstly", "Secondly", "Thirdly", "Moreover", "Furthermore", "Additionally", "In addition", "Besides", "What is more"];

/** §2.6 banned meta-commentary. */
export const META_PHRASES: readonly { phrase: string; pattern: RegExp }[] = [
  { phrase: "This section will discuss", pattern: /\bthis (?:section|sub-?section) will (?:discuss|examine|present|look at|explore|consider|focus on|describe|review)\b/i },
  { phrase: "In this paragraph, we will examine", pattern: /\bin this (?:paragraph|section),? (?:we|the researcher|the writer) will\b/i },
  { phrase: "The following section is going to", pattern: /\bthe following (?:section|sub-?section|paragraphs?) (?:is going to|are going to|will)\b/i },
  { phrase: "This chapter aims to", pattern: /\bthis chapter aims to\b/i },
  { phrase: "This study will now look at", pattern: /\bthis study will now (?:look|turn)\b/i },
];

/** §2.4 vague qualifiers, plus the report production spec's (v2 §10.1, Appendix A). */
export const VAGUE_QUALIFIERS: readonly string[] = [
  "high gain",
  "wide bandwidth",
  "good efficiency",
  "high performance",
  "significant improvement",
  "many researchers",
  "increasingly important",
  "highly efficient",
  "high efficiency",
  "good performance",
  "rapidly growing",
  "significant impact",
  "plays a crucial role",
  "cannot be overstated",
];

/** voice_rules.md: weak verbs. */
export const WEAK_VERBS: readonly { phrase: string; pattern: RegExp }[] = [
  { phrase: "utilize", pattern: /\butili[sz](?:e|es|ed|ing|ation)\b/i },
  { phrase: "is comprised of", pattern: /\b(?:is|are|was|were) comprised of\b/i },
  { phrase: "plays a role in", pattern: /\bplays? a role in\b/i },
  { phrase: "is associated with", pattern: /\b(?:is|are|was|were) associated with\b/i },
];

// ─── The scan ────────────────────────────────────────────────────────────────

const CITED = /\((?:[^()]*?\b(?:19|20)\d{2}[a-z]?)[^()]*\)|\b\p{Lu}[\p{L}'’-]+(?:\s+et al\.?)?\s+\((?:19|20)\d{2}/u;
// A section whose whole purpose is to say what each chapter does. NALT calls it the "Synopsis of
// the Chapters" (its own guide also "Chapters Analysis") and makes it a mandatory section of every
// law Chapter One, so pointing at the chapters there is the section working, not a cross-reference.
const OUTLINE_SECTION = /outline|synopsis|chapters?\s+analysis|organi[sz]ation of the|structure of the (?:study|report|project|thesis)|chapter (?:summary|overview)|summary/i;
// A chapter's own opening and closing sections orient the reader: saying where a point was or will be
// argued is their job (2 Dec 2026, founder: EC-00033 failed Chapters 2-4 on this alone).
const OPEN_CLOSE_SECTION = /introduction|conclusions?|concluding|summary|synthesis|linkage to the study/i;
/**
 * Sections where pointing at other chapters is the section's job, so neither check (the free scan nor
 * the AI review) reports a cross-reference or meta-commentary there: the synopsis/outline of the
 * chapters, and a chapter's introduction and conclusion. One rule for both checks.
 */
export function orientingSection(section: string | null | undefined): boolean {
  const s = section ?? "";
  return OUTLINE_SECTION.test(s) || OPEN_CLOSE_SECTION.test(s);
}
export const CROSS_REF = /\b(?:(?:sub-?)?section\s+\d+(?:\.\d+)+|chapter\s+(?:one|two|three|four|five|six|[1-6])\b)/gi;
/** First person, outside quotation marks: we, our, us, my, and "I" before a verb. */
export const FIRST_PERSON = /\b(?:[Ww]e|[Oo]urs?|us|[Mm]y)\b|\bI (?:am|was|have|had|found|find|believe|think|will|would|shall|feel|observed|conducted|used|designed|chose|noticed|argue|propose|recommend|conclude|developed|collected|interviewed|wish|thank|acknowledge|appreciate|owe|dedicate)\b/;
const stripQuotes = (s: string) => s.replace(/“[^”]*”|"[^"]*"/g, " ");

/**
 * Where a paragraph's quotation marks open and close. A span runs from just
 * after the opening mark to just before the closing one; an unclosed quotation
 * runs to the end of the paragraph, because that is still the person being
 * quoted and not the report.
 */
function quotedSpans(text: string): [number, number][] {
  const spans: [number, number][] = [];
  let open: number | null = null;
  let closer = '"';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (open === null) {
      if (c === '"') {
        open = i;
        closer = '"';
      } else if (c === "“") {
        open = i;
        closer = "”";
      }
    } else if (c === closer) {
      spans.push([open + 1, i]);
      open = null;
    }
  }
  if (open !== null) spans.push([open + 1, text.length]);
  return spans;
}

/**
 * The paragraph with everything inside quotation marks replaced by spaces, so
 * the voice rules read only EduCraft's own words. The replacement keeps the
 * same length, so an offset into this string is the same offset into the
 * original.
 *
 * Why this is not `stripQuotes`: that works on one sentence and needs the
 * opening and closing mark in the same one. A verbatim quotation almost always
 * contains a full stop, so `splitSentences` cuts it in two and neither half
 * carries a matched pair — the quoted words then read as the report's own
 * voice. The Mode 6 pilot (26 Nov 2026) hit this on the very chapter Mode 6
 * exists to produce: a Chapter Four quoting nine nurses, every quotation
 * traced word for word to the transcripts, failed the first-person rule nine
 * times on the nurses' own words — and a failed chapter check is then handed
 * to a repair or a rewrite, which would have stripped out the quotations that
 * are the chapter's whole evidential basis. A quotation is evidence, not
 * EduCraft's prose, and every rule here exists to police EduCraft's prose.
 */
function withoutQuotations(text: string): string {
  let out = text;
  for (const [a, b] of quotedSpans(text)) out = out.slice(0, a) + " ".repeat(b - a) + out.slice(b);
  return out;
}

function finding(p: ProseParagraph, quote: string, rule: VoiceRule, severity: "MAJOR" | "MINOR"): VoiceFinding {
  return { chapter: p.chapter, paragraph: p.index, section: p.section, quote: shortQuote(quote, 200), rule, severity, fix: VOICE_FIX[rule], source: "scan" };
}

/** A numbered, lettered or bulleted line: "1. To assess", "(ii) The", "a) ", "• ", "H01:". */
const LIST_ITEM = /^\s*(?:\(?(?:\d{1,2}|[ivxlc]{1,6}|[a-h])[.)]|[•▪◦\-–*]|H[oO]?\d{1,2}[a-z]?\s*:|(?:RQ|Q)\d{1,2}\s*:|Objective\s+\d{1,2}\s*:)\s+/i;
/** "Cybersecurity: the practice of …" in a Definition of Terms section. */
const TERM_DEFINITION = /^\s*\*{0,2}\p{Lu}[\p{L}\p{N}'’()\-]*(?:\s+[\p{L}\p{N}'’()\-]+){0,5}\*{0,2}\s*:\s+\S/u;

export function scanVoice(paragraphs: ProseParagraph[]): VoiceFinding[] {
  const out: VoiceFinding[] = [];
  const byChapter = new Map<number, ProseParagraph[]>();
  for (const p of paragraphs) byChapter.set(p.chapter, [...(byChapter.get(p.chapter) ?? []), p]);

  for (const [, paras] of byChapter) {
    const ordinals: { p: ProseParagraph; s: string }[] = [];
    const additives: { p: ProseParagraph; s: string }[] = [];
    const thin: ProseParagraph[] = [];
    paras.forEach((p, i) => {
      const sentences = splitSentences(p.text);
      // Every rule below judges EduCraft's own words, so each sentence is read
      // with its quotations blanked out. `bare` has the same length and the same
      // offsets as `s`, and the finding still carries the real sentence, so the
      // COO sees what was written and the AI review can still match it verbatim.
      const unquoted = withoutQuotations(p.text);
      let cursor = 0;
      for (const s of sentences) {
        const at = p.text.indexOf(s, cursor);
        const bare = at >= 0 ? unquoted.slice(at, at + s.length) : stripQuotes(s);
        if (at >= 0) cursor = at + s.length;
        const opener = BANNED_OPENERS.find((o) => o.pattern.test(bare));
        if (opener) out.push(finding(p, s, "opener", opener.severity));
        if (/^(?:Firstly|Secondly|Thirdly)\b/.test(bare)) ordinals.push({ p, s });
        for (const w of PROMOTIONAL) {
          if (!w.pattern.test(bare) || (w.except && w.except.test(bare)) || (w.allowCited && CITED.test(s))) continue;
          out.push(finding(p, s, "promotional", "MAJOR"));
          break;
        }
        if (REMAINS_CLAIM.test(bare) || REMAINS_LINK.test(bare)) out.push(finding(p, s, "promotional", "MAJOR"));
        const meta = META_PHRASES.find((m) => m.pattern.test(bare));
        if (meta && !OUTLINE_SECTION.test(p.section ?? "")) out.push(finding(p, s, "meta", "MAJOR"));
        // The acknowledgement is the student speaking: first person is right there, and stock thanks are not.
        if (p.section === ACK_SECTION) {
          const stock = stockThanks(bare);
          if (stock.length) out.push({ ...finding(p, s, "stock_thanks", "MAJOR"), fix: `Banned here: ${stock.join(", ")}. ${VOICE_FIX.stock_thanks}` });
        } else if (FIRST_PERSON.test(bare)) out.push(finding(p, s, "first_person", "MAJOR"));
        const lower = bare.toLowerCase();
        const vague = VAGUE_QUALIFIERS.find((v) => lower.includes(v));
        if (vague) out.push(finding(p, s, "vague", "MINOR"));
        const weak = WEAK_VERBS.find((v) => v.pattern.test(bare));
        if (weak) out.push(finding(p, s, "weak_verb", "MINOR"));
      }
      const first = sentences[0] ?? p.text;
      if (/^(?:Moreover|Furthermore|Additionally)\b/.test(first)) out.push(finding(p, first, "transition", "MAJOR"));
      if (/^What is more\b/i.test(first)) out.push(finding(p, first, "transition", "MAJOR"));
      if (/^(?:In addition|Besides)\b/.test(first)) additives.push({ p, s: first });
      // More than one section cross-reference in a paragraph (a chapter's opening and outline paragraphs may point ahead).
      const refs = p.text.match(CROSS_REF) ?? [];
      if (refs.length > 1 && i > 0 && !orientingSection(p.section)) out.push(finding(p, `${refs.join("; ")} (${refs.length} references in one paragraph)`, "cross_reference", "MAJOR"));
      // Thin: one or two sentences of prose. Not paragraphs: list lead-ins ending in a colon, a numbered or
      // bulleted line ("1. To assess …", "(ii) …", "• …") and a "Term: definition" line (30 Sept 2026).
      const listLike = LIST_ITEM.test(p.text) || TERM_DEFINITION.test(p.text);
      if (sentences.length <= 2 && !/:\s*$/.test(p.text) && !listLike && p.text.split(/\s+/).length >= 6 && !/^\[[^\]]*\]$/.test(p.text)) thin.push(p);
    });
    const distinct = new Set(ordinals.map((o) => o.s.split(/\s/)[0]));
    if (distinct.size >= 2) out.push(finding(ordinals[1].p, ordinals.map((o) => o.s.split(/[,\s]/)[0]).join("… "), "transition", "MAJOR"));
    if (additives.length >= 2) for (const a of additives) out.push(finding(a.p, a.s, "transition", "MAJOR"));
    if (thin.length) {
      const f = finding(thin[0], `${thin.length} paragraph${thin.length === 1 ? " is" : "s are"} one or two sentences long (¶${thin.slice(0, 6).map((t) => t.index).join(", ¶")}${thin.length > 6 ? "…" : ""})`, "thin", "MINOR");
      out.push(f);
    }
  }
  return out;
}

/**
 * The banned constructions that can be fixed without judgement, run on each written part before it is
 * saved (2 Dec 2026), so the check never has to catch them. Headings and markup lines are left alone. Pure.
 *  - a paragraph opening with "Moreover," / "Furthermore," / "Additionally," / "What is more,": the word
 *    is dropped and the next word capitalised;
 *  - the "remains" claim (§2.2a): "remains one of the" becomes "is one of the", "remain a major" "are a
 *    major", "will remain a" / "to remain a" "be a", "continues to be a major" "is a major". The past
 *    tense ("remained") is left for the scan: its subject decides was or were.
 */
const NEWLINE = String.fromCharCode(10);
// After "not", "never", "does" and the like the verb cannot be swapped ("does not remain a major …"): the scan keeps those.
const REMAINS_FIX = new RegExp(`\\b(will|would|may|might|could|should|must|can|to)?(\\s*)(?<!\\b(?:not|never|does|do|did|cannot)\\s)\\b(remains|remain|continues to (?:be|remain)|continue to (?:be|remain)) (?=${REMAINS_TAIL})`, "gi");
// Every other present-tense linking use (3 Dec 2026): "remains difficult" -> "is difficult", "remain limited" -> "are limited".
const REMAINS_LINK_FIX = new RegExp(`\\b(will|would|may|might|could|should|must|can|to)?(\\s*)(?<!\\b(?:not|never|does|do|did|cannot)\\s)${NOT_LINKING_BEFORE}\\b(remains|remain)\\b(?!\\s+(?:to be|of)\\b)(?= \\S)`, "gi");
function fixRemains(line: string): { line: string; fixed: number } {
  let fixed = 0;
  const out = line.replace(REMAINS_FIX, (whole, modal: string | undefined, gap: string, verb: string) => {
    const v = verb.toLowerCase();
    let to: string;
    if (modal) to = v.startsWith("continue") ? (v.startsWith("continues") ? "continues to be" : "continue to be") : "be";
    else to = v === "remains" || v.startsWith("continues") ? "is" : "are";
    if (modal && v.startsWith("continue")) return whole; // "will continue to be a major": leave it to the scan
    fixed++;
    const cased = verb[0] === verb[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
    return `${modal ?? ""}${gap}${cased} `;
  });
  const out2 = out.replace(REMAINS_LINK_FIX, (whole, modal: string | undefined, gap: string, verb: string) => {
    const v = verb.toLowerCase();
    const to = modal ? "be" : v === "remains" ? "is" : "are";
    fixed++;
    const cased = verb[0] === verb[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
    return `${modal ?? ""}${gap}${cased}`;
  });
  return { line: out2, fixed };
}
export function fixMechanicalVoice(text: string): { text: string; fixed: number } {
  let fixed = 0;
  const out = text
    .split(/\n/)
    .map((line) => {
      if (/^\s*\[/.test(line)) return line;
      const opened = line.replace(/^(\s*)(?:Moreover|Furthermore|Additionally|What is more),\s+(\p{L})/u, (_m, lead: string, ch: string) => {
        fixed++;
        return lead + ch.toUpperCase();
      });
      const r = fixRemains(opened);
      fixed += r.fixed;
      return r.line;
    })
    .join(NEWLINE);
  return { text: out, fixed };
}

// ─── The AI pass: tool and checks on what comes back ─────────────────────────

export const VOICE_TOOL_NAME = "record_voice_findings";

export const VOICE_TOOL = {
  name: VOICE_TOOL_NAME,
  description: "Record every passage of the chapter that breaks the voice rules, quoted exactly.",
  input_schema: {
    type: "object",
    properties: {
      findings: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          properties: {
            paragraph: { type: "integer", description: "The ¶ number of the paragraph." },
            quote: { type: "string", description: "The offending words, copied exactly from that paragraph (at most 25 words)." },
            rule: { type: "string", enum: ["opener", "promotional", "transition", "meta", "cross_reference", "first_person", "unsupported_claim", "hollow", "vague", "uniform_rhythm", "other"] },
            severity: { type: "string", enum: ["MAJOR", "MINOR"] },
            fix: { type: "string", description: "One sentence: what to change." },
          },
          required: ["paragraph", "quote", "rule", "severity", "fix"],
        },
      },
      readsHuman: { type: "boolean", description: "Would a supervisor believe a student wrote this chapter?" },
      note: { type: "string", description: "One or two sentences on the chapter's voice overall." },
    },
    required: ["findings", "readsHuman", "note"],
  },
} as const;

/** The AI's findings, kept only when the quote really is in the paragraph named; the rest are counted as dropped. */
export function validateAiVoiceFindings(
  raw: unknown,
  chapter: number,
  paragraphs: ProseParagraph[],
): { findings: VoiceFinding[]; dropped: number; readsHuman: boolean | null; note: string | null } {
  const input = (raw ?? {}) as { findings?: unknown; readsHuman?: unknown; note?: unknown };
  let list: unknown = input.findings;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = [];
    }
  }
  const items = Array.isArray(list) ? list : [];
  const rules = new Set<string>(VOICE_TOOL.input_schema.properties.findings.items.properties.rule.enum);
  const findings: VoiceFinding[] = [];
  let dropped = 0;
  for (const it of items as Record<string, unknown>[]) {
    const index = Number(it?.paragraph);
    const p = paragraphs.find((x) => x.chapter === chapter && x.index === index);
    const quote = typeof it?.quote === "string" ? it.quote : "";
    const rule = typeof it?.rule === "string" && rules.has(it.rule) ? (it.rule as VoiceRule) : "other";
    const q = normaliseForMatch(quote);
    if (!p || q.length < 3 || !normaliseForMatch(p.text).includes(q)) {
      dropped++;
      continue;
    }
    // The scan's own exemptions apply to the review too: a synopsis, introduction or conclusion may point at other chapters.
    if ((rule === "cross_reference" || rule === "meta") && orientingSection(p.section)) {
      dropped++;
      continue;
    }
    findings.push({
      chapter,
      paragraph: p.index,
      section: p.section,
      quote: shortQuote(quote, 200),
      rule,
      severity: it?.severity === "MAJOR" ? "MAJOR" : "MINOR",
      fix: typeof it?.fix === "string" && it.fix.trim() ? it.fix.trim() : VOICE_FIX[rule],
      source: "ai",
    });
  }
  return {
    findings,
    dropped,
    readsHuman: typeof input.readsHuman === "boolean" ? input.readsHuman : null,
    note: typeof input.note === "string" ? input.note.trim() || null : null,
  };
}

/** An AI finding the scan already made (same paragraph, overlapping words) is not listed twice. */
export function mergeVoiceFindings(scan: VoiceFinding[], ai: VoiceFinding[]): VoiceFinding[] {
  const out = [...scan];
  for (const f of ai) {
    const q = normaliseForMatch(f.quote);
    const dup = scan.some((s) => s.chapter === f.chapter && s.paragraph === f.paragraph && (normaliseForMatch(s.quote).includes(q) || q.includes(normaliseForMatch(s.quote))));
    if (!dup) out.push(f);
  }
  return out;
}

/**
 * The one voice check: fails on any MAJOR literal banned construction the FREE SCAN finds; every other
 * finding is a WARN for the COO. The AI review's findings are always WARNs (2 Dec 2026, founder): the
 * review flags different sentences on every run, so letting it fail a chapter chased a moving target
 * through repair after repair and into full rewrites (EC-00033: 19 checks, 6 rewrites). Its findings
 * still reach the repair call and the COO as points to look at.
 */
export function voiceCheck(findings: VoiceFinding[], notes: { chapter: number; readsHuman: boolean | null; note: string | null }[] = []): CheckResult {
  const label: Record<VoiceRule, string> = {
    opener: "Banned opening phrase",
    promotional: "Promotional language",
    transition: "Banned transition",
    meta: "Meta-commentary",
    cross_reference: "Section cross-references instead of explanation",
    first_person: "First person",
    stock_thanks: "Banned stock phrase",
    vague: "Vague qualifier",
    weak_verb: "Weak verb",
    thin: "Thin paragraphs",
    unsupported_claim: "Unsupported claim",
    hollow: "Hollow statement",
    uniform_rhythm: "Uniform rhythm",
    other: "Voice",
  };
  // D7b: a finding in the preliminary pages (chapter 0) is a WARN for the COO, who corrects it by hand:
  // the page writer is not given the anti-AI rules, and re-generating a chapter cannot fix it.
  const issues: QualityIssue[] = findings.map((f): QualityIssue => {
    const prelim = f.chapter === PRELIM_CHAPTER;
    return {
      level: !prelim && f.source === "scan" && f.severity === "MAJOR" && LITERAL_RULES.has(f.rule) ? "FAIL" : "WARN",
      message: `${label[f.rule]}${f.section ? ` in ${f.section}` : ""}${f.source === "ai" ? " (voice review)" : ""}.`,
      chapter: prelim ? null : f.chapter,
      paragraph: f.paragraph,
      quote: f.quote,
      fix: prelim ? `${f.fix} Correct it by hand on the Preliminary pages card (Report tab).` : f.fix,
    };
  });
  for (const n of notes) {
    if (n.readsHuman === false) issues.push({ level: "WARN", message: `Chapter ${n.chapter} may read as machine-written${n.note ? `: ${n.note}` : "."}`, chapter: n.chapter, fix: VOICE_FIX.uniform_rhythm });
  }
  const failed = issues.filter((i) => i.level === "FAIL").length;
  return result(
    { id: "VOICE", layer: "voice", title: "Voice (anti-AI and voice rules)", severity: "MAJOR" },
    issues,
    {
      pass: issues.length ? `No banned construction; ${issues.length} note${issues.length === 1 ? "" : "s"} for the COO.` : "No banned phrase, transition, meta-commentary or first person.",
      fail: `${failed} banned construction${failed === 1 ? "" : "s"} found.`,
    },
  );
}
