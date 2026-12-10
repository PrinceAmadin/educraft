/**
 * Topic and scope changes (founder, 10 Dec 2026). Pure: no database, no Claude.
 * Checked by `npm run check:topic-change`.
 *
 * The scenarios: the supervisor sharpens the topic once Chapters 1-3 show what
 * the work really is (EC-00032), widens the scope after Chapters 1-5, or the
 * client gets a different topic approved because the first is too hard to build.
 * One record per change, four kinds:
 *
 *   REFINE   same study, sharper wording: the first one is free, a second is
 *            charged as a small expansion
 *   EXPAND   the scope grows: SMALL or LARGE, a percent of the price from the
 *            CEO's table (no default: an expansion cannot be quoted until set)
 *   REDUCE   the scope shrinks: no fee, no refund (the work had started)
 *   REPLACE  a new topic: everything paid carries over, plus a restart fee by
 *            chapters written (10% after Ch 1, 25% after Ch 1-3, 40% after
 *            Ch 1-5), lowered by the share of the old work that still fits.
 *            The downpayment share of the new total is paid before it starts.
 *
 * Every fee is a percent of the price without the express fee, rounded to ₦100,
 * and goes through repriceProject, so the worker (35%) and the commissions are
 * paid on the increase alone at the project's frozen rates.
 */

import { roundTo100 } from "@/lib/express";

export const TOPIC_CHANGE_KINDS = ["REFINE", "EXPAND", "REDUCE", "REPLACE"] as const;
export type TopicChangeKind = (typeof TOPIC_CHANGE_KINDS)[number];
export type TopicChangeStatus = "QUOTED" | "ACCEPTED" | "DONE" | "CANCELLED";
export type ExpandSize = "SMALL" | "LARGE";

export const TOPIC_CHANGE_FEES_KEY = "topic_change.fees";

export interface RestartStep {
  /** Applies once at least this many chapters are written. */
  afterChapters: number;
  percent: number;
}

export interface TopicChangeFees {
  freeRefinements: number;
  /** Null = not set by the CEO yet: an expansion cannot be quoted. */
  expandSmallPercent: number | null;
  expandLargePercent: number | null;
  restart: RestartStep[];
}

/** The founder's approved starting table (10 Dec 2026). The expansion fees are his to set. */
export const DEFAULT_TOPIC_CHANGE_FEES: TopicChangeFees = {
  freeRefinements: 1,
  expandSmallPercent: null,
  expandLargePercent: null,
  restart: [
    { afterChapters: 1, percent: 10 },
    { afterChapters: 3, percent: 25 },
    { afterChapters: 5, percent: 40 },
  ],
};

export const MAX_FEE_PERCENT = 200;

const pct = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_FEE_PERCENT ? Math.round(n * 100) / 100 : null;
};

/** Reads the stored Setting value; anything missing or broken falls back to the default. */
export function parseTopicChangeFees(raw: string | null | undefined): TopicChangeFees {
  if (!raw) return DEFAULT_TOPIC_CHANGE_FEES;
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return DEFAULT_TOPIC_CHANGE_FEES;
  }
  if (!v || typeof v !== "object") return DEFAULT_TOPIC_CHANGE_FEES;
  const free = Number(v.freeRefinements);
  const restart = Array.isArray(v.restart)
    ? (v.restart as unknown[])
        .map((s) => {
          const r = s as { afterChapters?: unknown; percent?: unknown };
          const after = Number(r.afterChapters);
          const p = pct(r.percent);
          return Number.isInteger(after) && after >= 1 && after <= 12 && p !== null ? { afterChapters: after, percent: p } : null;
        })
        .filter((s): s is RestartStep => s !== null)
    : DEFAULT_TOPIC_CHANGE_FEES.restart;
  return {
    freeRefinements: Number.isInteger(free) && free >= 0 && free <= 5 ? free : DEFAULT_TOPIC_CHANGE_FEES.freeRefinements,
    expandSmallPercent: pct(v.expandSmallPercent),
    expandLargePercent: pct(v.expandLargePercent),
    restart: sortSteps(restart),
  };
}

function sortSteps(steps: RestartStep[]): RestartStep[] {
  const byAfter = new Map<number, RestartStep>();
  for (const s of steps) byAfter.set(s.afterChapters, s);
  return [...byAfter.values()].sort((a, b) => a.afterChapters - b.afterChapters);
}

/** What is wrong with a table the CEO is saving (empty = fine). */
export function validateTopicChangeFees(f: TopicChangeFees): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(f.freeRefinements) || f.freeRefinements < 0 || f.freeRefinements > 5) errors.push("Free refinements must be a whole number from 0 to 5.");
  for (const [label, v] of [["Small expansion", f.expandSmallPercent], ["Large expansion", f.expandLargePercent]] as const) {
    if (v !== null && (!Number.isFinite(v) || v <= 0 || v > MAX_FEE_PERCENT)) errors.push(`${label} must be above 0% and at most ${MAX_FEE_PERCENT}%, or left empty.`);
  }
  if (f.expandSmallPercent !== null && f.expandLargePercent !== null && f.expandLargePercent <= f.expandSmallPercent) {
    errors.push("A large expansion must cost more than a small one.");
  }
  const steps = sortSteps(f.restart);
  if (steps.length === 0) errors.push("The restart fee needs at least one step.");
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.percent <= 0 || s.percent > MAX_FEE_PERCENT) errors.push(`The restart fee after ${s.afterChapters} chapter(s) must be above 0% and at most ${MAX_FEE_PERCENT}%.`);
    if (i > 0 && s.percent <= steps[i - 1].percent) errors.push("Each restart step must cost more than the one before it (more chapters written, more work lost).");
  }
  return errors;
}

/** The restart percent for this many chapters written: the highest step reached, 0 before any. */
export function restartPercent(chaptersDone: number, steps: readonly RestartStep[]): number {
  let p = 0;
  for (const s of sortSteps([...steps])) if (chaptersDone >= s.afterChapters) p = s.percent;
  return p;
}

// ── The quote ───────────────────────────────────────────────────────────────

export interface QuoteInput {
  kind: TopicChangeKind;
  expandSize?: ExpandSize | null;
  /** The project's list price (commissions are on it). */
  price: number;
  /** The express fee inside the price, if any: never charged on again. */
  expressSurcharge: number | null;
  /** The coupon discount the client keeps (they pay price - discount). */
  discountAmount: number;
  /** Money the client has paid in, net of refunds. */
  moneyIn: number;
  downpaymentPercentage: number;
  /** Free refinements already used on this project. */
  freeRefinementsUsed: number;
  chaptersDone: number;
  reusePercent: number;
  fees: TopicChangeFees;
  isProBono: boolean;
}

export type Quote =
  | {
      ok: true;
      feePercent: number;
      fee: number;
      free: boolean;
      /** A refinement charged because the free one was used: priced as a small expansion. */
      chargedAsExpansion: boolean;
      priceBefore: number;
      priceAfter: number;
      /** REPLACE: the total that must be paid before the new topic starts; 0 otherwise. */
      requiredPaid: number;
      /** REPLACE: what is still to pay to reach it. */
      topUpDue: number;
      lines: string[];
    }
  | { ok: false; error: string };

export const TOPIC_CHANGE_TEXT = {
  expandNotSet: "The CEO has not set the expansion fees yet (Settings > Services > Topic changes). An expansion cannot be quoted until he does.",
  proBono: "This is a pro bono project: the change is free.",
} as const;

export function quoteTopicChange(q: QuoteInput): Quote {
  const base = Math.max(0, q.price - (q.expressSurcharge ?? 0));
  const reuse = Math.min(100, Math.max(0, Math.round(q.reusePercent)));
  let feePercent = 0;
  let free = false;
  let chargedAsExpansion = false;
  const lines: string[] = [];

  if (q.kind === "REDUCE") {
    lines.push("Narrowing the scope is free; the price stays as it is (the work had started).");
  } else if (q.kind === "REFINE") {
    if (q.freeRefinementsUsed < q.fees.freeRefinements) {
      free = true;
      lines.push("Free: the first refinement of the topic is part of the service.");
    } else {
      if (q.fees.expandSmallPercent === null) return { ok: false, error: `The free refinement was already used, so this one is charged as a small expansion. ${TOPIC_CHANGE_TEXT.expandNotSet}` };
      feePercent = q.fees.expandSmallPercent;
      chargedAsExpansion = true;
      lines.push(`The free refinement was already used: charged as a small expansion (${feePercent}% of the price).`);
    }
  } else if (q.kind === "EXPAND") {
    const size = q.expandSize === "LARGE" ? "LARGE" : "SMALL";
    const p = size === "LARGE" ? q.fees.expandLargePercent : q.fees.expandSmallPercent;
    if (p === null) return { ok: false, error: TOPIC_CHANGE_TEXT.expandNotSet };
    feePercent = p;
    lines.push(`${size === "LARGE" ? "Large" : "Small"} expansion: ${p}% of the price.`);
  } else {
    const r = restartPercent(q.chaptersDone, q.fees.restart);
    feePercent = Math.round(r * (100 - reuse)) / 100;
    lines.push(
      q.chaptersDone === 0
        ? "No chapter is written yet: no restart fee."
        : `Restart fee after ${q.chaptersDone} chapter(s): ${r}% of the price${reuse > 0 ? `, less ${reuse}% for the work that still fits = ${feePercent}%` : ""}.`
    );
    lines.push("Everything the client has paid carries over to the new topic.");
  }

  if (q.isProBono) {
    feePercent = 0;
    free = true;
    lines.push(TOPIC_CHANGE_TEXT.proBono);
  }

  const fee = feePercent > 0 ? roundTo100((base * feePercent) / 100) : 0;
  const priceAfter = q.price + fee;
  let requiredPaid = 0;
  let topUpDue = 0;
  if (q.kind === "REPLACE" && !q.isProBono) {
    requiredPaid = Math.round(((priceAfter - q.discountAmount) * q.downpaymentPercentage) / 100);
    topUpDue = Math.max(0, requiredPaid - q.moneyIn);
    if (topUpDue > 0) lines.push(`The new topic starts once ${q.downpaymentPercentage}% of the new total is paid: ₦${topUpDue.toLocaleString("en-NG")} more.`);
  }
  return { ok: true, feePercent, fee, free, chargedAsExpansion, priceBefore: q.price, priceAfter, requiredPaid, topUpDue, lines };
}

// ── A suggestion for the kind (the COO decides) ─────────────────────────────

const STOP = new Set(
  "a an the of in on at to for and or by with from into its their using use based case study studies analysis assessment evaluation effect effects impact role among within selected some towards toward between".split(" ")
);

export function contentWords(title: string): string[] {
  return [...new Set(title.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))];
}

/** REFINE when most of the old title's words survive, REPLACE when few do. EXPAND and REDUCE are the COO's call. */
export function suggestKind(oldTitle: string, newTitle: string): { kind: "REFINE" | "REPLACE"; overlap: number } {
  const old = contentWords(oldTitle);
  const next = new Set(contentWords(newTitle));
  if (old.length === 0) return { kind: "REFINE", overlap: 1 };
  const kept = old.filter((w) => next.has(w)).length;
  const overlap = Math.round((kept / old.length) * 100) / 100;
  return { kind: overlap < 0.4 ? "REPLACE" : "REFINE", overlap };
}

// ── The chapter scan ────────────────────────────────────────────────────────

export interface ChapterImpact {
  chapter: number;
  title: number;
  aim: number;
  objectives: number;
}

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[–—-]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function count(hay: string, needle: string): number {
  if (needle.length < 12) return 0;
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    n++;
    i = hay.indexOf(needle, i + needle.length);
  }
  return n;
}

/** "The aim of this study is to examine X" → "examine x": the part a chapter repeats. */
export function aimCore(aim: string): string {
  return normalizeText(aim).replace(/^(the )?(main |overall |broad )?aim of (this|the) (study|research|project|work) is to /, "");
}

export function objectiveCore(o: string): string {
  return normalizeText(o).replace(/^(i|ii|iii|iv|v|vi|vii|viii|[0-9]+)\s+/, "").replace(/^to /, "");
}

/** Where the old wording appears in each written chapter. */
export function scanChapters(chapters: readonly { chapter: number; text: string }[], old: { title: string; aim: string | null; objectives: readonly string[] }): ChapterImpact[] {
  const title = normalizeText(old.title);
  const aim = old.aim ? aimCore(old.aim) : "";
  const objectives = old.objectives.map(objectiveCore).filter((o) => o.length >= 12);
  return chapters
    .map((c) => {
      const hay = normalizeText(c.text);
      return {
        chapter: c.chapter,
        title: count(hay, title),
        aim: aim ? count(hay, aim) : 0,
        objectives: objectives.reduce((n, o) => n + count(hay, o), 0),
      };
    })
    .sort((a, b) => a.chapter - b.chapter);
}

/** The chapters to send back by default: a refinement only where the old wording appears (and Chapter One); anything else, every written chapter. */
export function defaultChapters(kind: TopicChangeKind, written: readonly number[], impact: readonly ChapterImpact[]): number[] {
  const sorted = [...new Set(written)].sort((a, b) => a - b);
  if (kind !== "REFINE") return sorted;
  const hit = new Set(impact.filter((i) => i.title + i.aim + i.objectives > 0).map((i) => i.chapter));
  if (sorted.includes(1)) hit.add(1);
  return sorted.filter((c) => hit.has(c));
}

// ── The order things happen in ──────────────────────────────────────────────

export interface ChangeState {
  status: TopicChangeStatus;
  kind: TopicChangeKind;
  fee: number;
  requiredPaid: number;
  onTrust: boolean;
}

/** Why it cannot be accepted now (null = it can). */
export function acceptRefusal(c: ChangeState): string | null {
  if (c.status !== "QUOTED") return c.status === "CANCELLED" ? "This change was cancelled." : "This change was already accepted.";
  return null;
}

/**
 * Why it cannot be applied now (null = it can). A change with no fee may be applied
 * straight from its quote (applying it accepts it); a charged one is accepted first,
 * because accepting is what adds the fee. A new topic waits for its top-up unless the
 * CEO let it start on trust.
 */
export function applyRefusal(c: ChangeState, moneyIn: number): string | null {
  if (c.status === "DONE") return "This change is already applied.";
  if (c.status === "CANCELLED") return "This change was cancelled.";
  if (c.status === "QUOTED" && c.fee > 0) return "The client has not accepted the fee yet. Accept it for them once they agree, or wait for them to accept it in their portal.";
  if (c.kind === "REPLACE" && !c.onTrust && moneyIn < c.requiredPaid) {
    return `The new topic starts once ₦${c.requiredPaid.toLocaleString("en-NG")} in total is paid (₦${Math.max(0, c.requiredPaid - moneyIn).toLocaleString("en-NG")} to go). The CEO may let it start on trust.`;
  }
  return null;
}

export function cancelRefusal(c: { status: TopicChangeStatus }): string | null {
  if (c.status === "DONE") return "An applied change cannot be cancelled: log a new change instead.";
  if (c.status === "CANCELLED") return "This change is already cancelled.";
  return null;
}

/** Moves a date by the extra days, keeping null as null. */
export function shiftDate(d: Date | null, days: number): Date | null {
  if (!d || days <= 0) return d;
  return new Date(d.getTime() + days * 86_400_000);
}

// ── Wording ─────────────────────────────────────────────────────────────────

export const KIND_LABEL: Record<TopicChangeKind, string> = {
  REFINE: "Refine the topic",
  EXPAND: "Expand the scope",
  REDUCE: "Narrow the scope",
  REPLACE: "New topic",
};

export const KIND_HINT: Record<TopicChangeKind, string> = {
  REFINE: "Same study, sharper wording: same variables, population and method.",
  EXPAND: "More to do: a new variable, objective, population, data or method.",
  REDUCE: "Less to do: the supervisor cut part of the study.",
  REPLACE: "A different study: the client got a new topic approved.",
};

/** What the client sees (no internal wording, no AI). */
export const CLIENT_KIND_LABEL: Record<TopicChangeKind, string> = {
  REFINE: "Your topic is being refined",
  EXPAND: "Your project's scope is being expanded",
  REDUCE: "Your project's scope is being narrowed",
  REPLACE: "Your project is moving to a new topic",
};

/** The note each returned chapter carries to the specialist. */
export function chapterNote(c: {
  kind: TopicChangeKind;
  number: number;
  oldTitle: string;
  newTitle: string;
  aimChanged: boolean;
  objectivesChanged: boolean;
  supervisorNote: string;
  instructions: string | null;
  impact: ChapterImpact | null;
}): string {
  const parts: string[] = [];
  parts.push(`Topic change ${c.number} (${KIND_LABEL[c.kind].toLowerCase()}), approved by the supervisor.`);
  if (normalizeText(c.oldTitle) !== normalizeText(c.newTitle)) parts.push(`New title: "${c.newTitle}" (was "${c.oldTitle}").`);
  if (c.impact && c.impact.title > 0) parts.push(`The old title appears ${c.impact.title} time(s) in this chapter: replace each one.`);
  if (c.aimChanged || c.objectivesChanged) {
    parts.push(`The ${[c.aimChanged ? "aim" : null, c.objectivesChanged ? "objectives" : null].filter(Boolean).join(" and ")} changed: state the new wording exactly as on the Report tab.`);
  }
  if (c.impact && c.impact.aim + c.impact.objectives > 0) parts.push(`The old aim or objectives appear ${c.impact.aim + c.impact.objectives} time(s) here.`);
  if (c.kind === "EXPAND") parts.push("Add what the wider scope needs (literature, method, results) without losing what the supervisor approved.");
  if (c.kind === "REDUCE") parts.push("Remove what the narrower scope drops and keep the rest consistent.");
  if (c.kind === "REPLACE") parts.push("Rewrite this chapter for the new topic. Keep any part that still fits (literature in the same field, method sections).");
  if (c.kind === "REFINE") parts.push("Keep the substance the supervisor approved: align the wording, the background's last paragraphs, the problem statement and the scope with the sharper topic.");
  parts.push(`Supervisor: ${c.supervisorNote.trim()}`);
  if (c.instructions?.trim()) parts.push(`COO: ${c.instructions.trim()}`);
  return parts.join(" ");
}
