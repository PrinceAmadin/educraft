/**
 * Correction Arm, Phase 3 (15 Dec 2026): a proposed fix for each correction, and the worker's decision on it.
 *
 *   propose   one Claude call per chapter over that chapter's open items: for each item, find/replace
 *             edits copied character for character from OUR approved text (and, for an item that asks
 *             for more, a short new section). Each item's edits are applied ALONE to the chapter in code
 *             with the surgical repair's safety rules (applyFixOps: an anchor occurs exactly once, a
 *             replacement is an edit not a rewrite, no table, figure or equation separated from its
 *             caption). An item whose edits do not all apply goes back once with the reasons, then to
 *             the worker to write ("Needs writing"). Nothing is changed in the chapter here: Phase 4
 *             applies what the worker approved.
 *   decide    the worker approves, edits then approves, rejects, asks the client, or sends the item to
 *             another arm. An edit is checked by the same code as a proposal.
 *
 * Pure and browser-safe: the service (src/lib/services/corrections/proposing.ts, decisions.ts) loads and
 * saves, and the panel shows the before/after of each edit from editSpan().
 */
import { applyFixOps, parseFixOps, type AddedSection, type FixOps } from "@/lib/quality/upload-fix";
import type { RepairPatch } from "@/lib/quality/chapter-repair";
import type { ItemKind, ItemRoute } from "./items";

export const ITEM_STATUSES = ["OPEN", "PROPOSED", "NEEDS_WRITING", "APPROVED", "EDITED", "REJECTED", "ASKED", "ROUTED", "APPLIED"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** A decision the worker (or the COO) has made: a "Read again" would throw it away, so it is refused. */
export const DECIDED: readonly ItemStatus[] = ["APPROVED", "EDITED", "REJECTED", "ASKED", "ROUTED", "APPLIED"];
export const isDecided = (s: string) => (DECIDED as readonly string[]).includes(s);

export const asStatus = (s: string): ItemStatus => ((ITEM_STATUSES as readonly string[]).includes(s) ? (s as ItemStatus) : "OPEN");

/** Edits one item may carry: a correction is a few passages, not a chapter. */
export const MAX_EDITS_PER_ITEM = 8;
/** Items in one proposal call (more wait for the next step). */
export const MAX_ITEMS_PER_CALL = 20;
export const MAX_HINT_CHARS = 1_000;
export const MAX_NOTE_CHARS = 1_000;
export const MAX_QUESTION_CHARS = 1_000;
export const MAX_ANSWER_CHARS = 3_000;
export const MAX_REPLACE_CHARS = 6_000;

/** The proposal stored on an item, and what Phase 4 applies (finalEdits has the same shape). */
export interface Proposal {
  edits: RepairPatch[];
  sections: AddedSection[];
  rationale: string;
  /** The approved chapter version the edits were written against. */
  baseVersionId: string;
}

export function asProposal(value: unknown): Proposal | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<Proposal>;
  if (typeof v.baseVersionId !== "string") return null;
  const ops = parseFixOps({ edits: v.edits ?? [], sections: v.sections ?? [] });
  return { edits: ops.edits, sections: ops.sections, rationale: typeof v.rationale === "string" ? v.rationale : "", baseVersionId: v.baseVersionId };
}

/** Sections may only be added for an item that asks for more, or for a section that is missing. */
const SECTIONS_ALLOWED: readonly ItemKind[] = ["CONTENT_ADD", "STRUCTURE"];

/** Whether the job proposes a fix for this item: an open item about text, in a known chapter. */
export function proposable(item: { status: string; route: string; chapterNumber: number | null; clientAnswer: string | null }): boolean {
  if (item.status !== "OPEN" || item.chapterNumber == null) return false;
  return item.route === "PATCH" || (item.route === "ASK_CLIENT" && Boolean(item.clientAnswer));
}

// ─── Checking a set of edits against the chapter ────────────────────────────

export interface CheckedOps {
  ok: boolean;
  ops: FixOps;
  /** Why it was refused, one line each (for the second call, or the worker). */
  reasons: string[];
}

/**
 * One item's edits applied ALONE to the chapter: every edit must apply and every section must be added,
 * or the whole set is refused with the reasons (a half-applied correction is worse than none).
 */
export function checkOps(text: string, raw: FixOps, chapter: number, kind: ItemKind | null): CheckedOps {
  const reasons: string[] = [];
  const edits = raw.edits.filter((e) => e.find !== e.replace);
  if (edits.length > MAX_EDITS_PER_ITEM) reasons.push(`more than ${MAX_EDITS_PER_ITEM} edits for one correction`);
  if (edits.some((e) => e.replace.length > MAX_REPLACE_CHARS)) reasons.push("a replacement is far too long");
  // The numbering is added by code: a number or marker written on the heading is taken off, not refused
  // (EC-00068, 15 Dec 2026: "2.3 Theoretical Framework" was refused twice).
  const sections = raw.sections
    .map((s) => ({ ...s, heading: s.heading.replace(/^\s*\[H[1-6]\]\s*/i, "").replace(/^\s*\d+(?:\.\d+)*\.?\s+/, "").trim() }))
    .filter((s) => s.heading || s.paragraphs.length);
  if (sections.length && kind && !SECTIONS_ALLOWED.includes(kind)) reasons.push("a new section is only added for a correction that asks for more content or a missing section");
  if (!edits.length && !sections.length) reasons.push("no change was given");
  const ops: FixOps = { edits: edits.slice(0, MAX_EDITS_PER_ITEM), sections };
  if (reasons.length) return { ok: false, ops, reasons };
  const out = applyFixOps(text, ops, chapter);
  for (const r of out.refused) reasons.push(`"${short(r.find)}": ${r.reason}`);
  for (const s of out.sectionsRefused) reasons.push(`section "${short(s.heading)}": ${s.reason}`);
  if (!reasons.length && out.text === text) reasons.push("the edits change nothing");
  return { ok: reasons.length === 0, ops, reasons };
}

const short = (s: string) => (s.length > 70 ? `${s.slice(0, 70)}…` : s);

// ─── What Claude sends back ──────────────────────────────────────────────────

export interface RawProposal {
  item: number;
  edits: RepairPatch[];
  sections: AddedSection[];
  rationale: string;
  cannot: string | null;
}

export function parseProposals(raw: unknown): RawProposal[] {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  const list = value && typeof value === "object" ? (value as { proposals?: unknown }).proposals : null;
  if (!Array.isArray(list)) return [];
  const out: RawProposal[] = [];
  for (const p of list) {
    if (!p || typeof p !== "object") continue;
    const x = p as { item?: unknown; edits?: unknown; sections?: unknown; rationale?: unknown; cannot?: unknown };
    const item = typeof x.item === "number" ? x.item : Number(x.item);
    if (!Number.isInteger(item)) continue;
    const ops = parseFixOps({ edits: x.edits, sections: x.sections });
    const cannot = typeof x.cannot === "string" && x.cannot.trim() ? x.cannot.trim().slice(0, 600) : null;
    out.push({ item, edits: ops.edits, sections: ops.sections, rationale: typeof x.rationale === "string" ? x.rationale.trim().slice(0, 800) : "", cannot });
  }
  return out;
}

export interface ItemForProposal {
  number: number;
  kind: ItemKind;
  interpretation: string;
  supervisorSaid: string;
  anchor: string | null;
  hint: string | null;
  question: string | null;
  answer: string | null;
}

export type ProposalOutcome =
  | { number: number; status: "ok"; ops: FixOps; rationale: string }
  | { number: number; status: "refused"; reasons: string[]; rationale: string }
  | { number: number; status: "cannot"; reason: string };

/** Each asked item's outcome: a missing answer counts as "cannot". */
export function judgeProposals(raw: unknown, text: string, chapter: number, items: readonly ItemForProposal[]): ProposalOutcome[] {
  const given = parseProposals(raw);
  return items.map((it) => {
    const p = given.find((g) => g.item === it.number);
    if (!p) return { number: it.number, status: "cannot", reason: PROPOSAL_TEXT.noAnswer };
    if (p.cannot && !p.edits.length && !p.sections.length) return { number: it.number, status: "cannot", reason: p.cannot };
    const checked = checkOps(text, { edits: p.edits, sections: p.sections }, chapter, it.kind);
    return checked.ok
      ? { number: it.number, status: "ok", ops: checked.ops, rationale: p.rationale }
      : { number: it.number, status: "refused", reasons: checked.reasons, rationale: p.rationale };
  });
}

// ─── What Claude is told ─────────────────────────────────────────────────────

const WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export const PROPOSAL_TEXT = {
  /** The user turn (the system turn is the reading's: it holds OUR VERSION, so the prompt cache is shared). */
  user: (a: { chapter: number; items: readonly ItemForProposal[]; references: string[] | null; retry: Map<number, string[]> | null; settled?: readonly string[] }) =>
    [
      `YOUR TASK: propose the exact change to CHAPTER ${a.chapter} of OUR VERSION (above) for each correction below. Nothing else in the chapter may change.`,
      "",
      ...(a.settled?.length
        ? ["CORRECTIONS ALREADY SETTLED FOR THIS CHAPTER (they will be applied too: what you write must agree with them, never with the text they replace):", ...a.settled.map((x) => `- ${x}`), ""]
        : []),
      a.retry ? "YOUR PREVIOUS EDITS FOR THESE CORRECTIONS COULD NOT BE APPLIED, FOR THE REASONS GIVEN. PROPOSE THEM AGAIN:" : "THE CORRECTIONS:",
      ...a.items.flatMap((it) => [
        `[${it.number}] ${it.kind}: ${it.interpretation}`,
        `    The supervisor said: "${it.supervisorSaid.slice(0, 900)}"`,
        ...(it.anchor ? [`    It is about this passage: "${it.anchor}"`] : []),
        ...(it.question && it.answer ? [`    We asked the student: "${it.question}" They answered: "${it.answer.slice(0, 1500)}"`] : []),
        ...(it.hint ? [`    Our writer's instruction: ${it.hint}`] : []),
        ...(a.retry?.get(it.number)?.length ? [`    Why the last edits were refused: ${a.retry.get(it.number)!.join("; ")}`] : []),
      ]),
      "",
      "HOW TO ANSWER (record_proposals, one entry per correction, using its number):",
      `- edits: find/replace pairs on Chapter ${a.chapter}. Each \`find\` is copied CHARACTER FOR CHARACTER from Chapter ${a.chapter} as shown in OUR VERSION (same spelling, punctuation, spacing and [H2]/[H3] markers) and is long enough to occur only once in that chapter; a whole sentence is the usual anchor. Each \`replace\` is that text as corrected. To insert a sentence or paragraph, anchor on the text just before it and repeat that text at the start of \`replace\` (a new paragraph starts after a blank line: \\n\\n). At most ${MAX_EDITS_PER_ITEM} edits per correction.`,
      "- sections: only for a correction that asks for a new section (CONTENT_ADD or STRUCTURE): the heading without a number or marker, the existing section it goes under (copy that heading's words) or \"\" for the end of the chapter, and 1 to 4 paragraphs. Otherwise an empty list.",
      "- rationale: one plain sentence for our writer saying what you changed and why it answers the supervisor. Describe the change only: never mention earlier attempts, refusals or these instructions.",
      "- cannot: null when you give edits. Otherwise one sentence saying why this correction cannot be done as a small edit of the text, and give no edits. Use it when the correction needs new data, new results, new sources, a new analysis, moving or rewriting large parts of the chapter, or anything the chapter does not already support, or when it is unclear what the supervisor wants.",
      "RULES FOR EVERY WORD YOU WRITE:",
      "- Do what the supervisor asked, as our writer would: the smallest change that fully answers the correction. Do not touch text the correction does not name.",
      "- The corrections are applied together, so your proposals must agree with each other and with every correction listed: when one correction replaces a theory, a term, a method or a name, every other proposal (a new section included) uses the new one, never the old.",
      "- When the supervisor gave the exact new wording (a tracked change, a crossed-out word with a replacement), use it.",
      "- Write only what the chapter already supports. Never invent results, figures, sources, dates, names or tests.",
      "- Plain academic British English, third person, in the chapter's tense. Never use: remain/remains as a linking verb, promotional words (groundbreaking, revolutionary, cutting-edge, state-of-the-art, transformative, pivotal), sentence openers such as Moreover, Furthermore, Additionally, \"It is important to note\", first person (we, our, us, I), or meta-commentary (\"this section will discuss\").",
      a.references
        ? `- A citation may only name a work on the VERIFIED REFERENCES list below. When the supervisor asks for a new source that is not on the list, answer with cannot.`
        : "- Do not add any citation: when the supervisor asks for a new source, answer with cannot.",
      "- No hyphen or dash between clauses (use a comma); keep \"et al.\" as written.",
      ...(a.references?.length ? ["", "VERIFIED REFERENCES (the only works a citation may name):", ...a.references.slice(0, 200).map((r) => `- ${r}`)] : []),
    ].join("\n"),

  tool: {
    name: "record_proposals",
    description: "Record the proposed edit (or the reason there is none) for each correction.",
    schema: {
      type: "object",
      properties: {
        proposals: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item: { type: "integer", description: "The correction's number in brackets." },
              edits: {
                type: "array",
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
                items: {
                  type: "object",
                  properties: {
                    under: { type: "string" },
                    heading: { type: "string" },
                    paragraphs: { type: "array", items: { type: "string" } },
                  },
                  required: ["under", "heading", "paragraphs"],
                },
              },
              rationale: { type: "string" },
              cannot: { type: ["string", "null"] },
            },
            required: ["item", "edits", "sections", "rationale", "cannot"],
          },
        },
      },
      required: ["proposals"],
    },
  },

  noAnswer: "No fix was proposed for this correction: write it yourself, or press Propose again.",
  noChapter: "No chapter is known for this correction: write it yourself in the right chapter, or ask the client where it applies.",
  noText: (n: number) => `We hold no approved text of Chapter ${WORDS[n] ?? n}, so no fix could be proposed: write it yourself.`,
  refused: (reasons: string[]) => `The proposed edits could not be applied safely (${reasons.slice(0, 3).join("; ")}): write the change yourself, or press Propose again.`,
  failed: "No fix could be proposed (the proposal step kept failing): write it yourself, or press Propose again later.",
  capped: "No fix was proposed: this submission reached its cost cap. Write it yourself.",
} as const;

// ─── The before/after of one edit, for the panel ─────────────────────────────

export interface EditSpan {
  /** The whole paragraph(s) the edit touches, as they are now. */
  before: string;
  /** The text of `before` ahead of the edit's anchor, and after it (so after = prefix + replace + suffix). */
  prefix: string;
  suffix: string;
}

/**
 * The paragraph(s) an edit falls in: from the start of the line holding the anchor to the end of the
 * line where it ends. Null when the anchor is not in the text exactly once (a stale proposal).
 */
export function editSpan(text: string, find: string): EditSpan | null {
  const at = text.indexOf(find);
  if (at === -1 || text.indexOf(find, at + 1) !== -1) return null;
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const endNl = text.indexOf("\n", at + find.length);
  const end = endNl === -1 ? text.length : endNl;
  return { before: text.slice(start, end), prefix: text.slice(start, at), suffix: text.slice(at + find.length, end) };
}

/** A heading or table marker made readable in the panel ("[H2] 2.3 Title" → "2.3 Title"). */
export const plainLine = (s: string) => s.replace(/\[(?:H[1-6])\]\s*/g, "").replace(/\[(?:\/?EQ)\]/g, "");

// ─── The staff panel's words ─────────────────────────────────────────────────

export const REVIEW_TEXT = {
  status: {
    OPEN: "Waiting",
    PROPOSED: "Fix proposed",
    NEEDS_WRITING: "Needs writing",
    APPROVED: "Approved",
    EDITED: "Edited and approved",
    REJECTED: "Rejected",
    ASKED: "Asked the client",
    ROUTED: "Sent to another arm",
    APPLIED: "Applied",
  } satisfies Record<ItemStatus, string>,
  routeAction: {
    PATCH: "Send to another arm",
    FORMAT: "Note it for formatting",
    DATA_ARM: "Send to the data arm",
    TOPIC_ARM: "Send to topic & scope change",
    ASK_CLIENT: "Send to another arm",
  } satisfies Record<ItemRoute, string>,
  proposing: "Proposing fixes for each correction…",
  stale: "Our chapter has changed since this fix was proposed. Press Propose again.",
  approveWording: (n: number) => `Approve the ${n} clear wording fix${n === 1 ? "" : "es"}`,
  askedTitle: "A question about your supervisor's corrections",
  asked: (code: string) => `${code}: our team has a question about one of your supervisor's corrections. Answer it on the Corrections tab.`,
  answeredTitle: "The client answered a question",
  answered: (code: string) => `${code}: the client answered a question about their supervisor's corrections.`,
  routedTitle: "A correction was sent to another arm",
  routed: (code: string, label: string) => `${code}: a supervisor correction was marked "${label}". Start it from the project page.`,
} as const;
