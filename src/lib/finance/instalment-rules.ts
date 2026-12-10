/**
 * Instalment payment plans (6 Dec 2026, founder): a client who cannot manage
 * the standard downpayment + balance pays in two or three parts, e.g.
 * 35% / 35% / 30%.
 *
 * The plan does NOT add a third payment leg. The project keeps its two legs:
 *   - the first part IS the downpayment leg (`downpaymentAmount`),
 *   - every later part is a piece of the balance leg (`balanceAmount` = their sum).
 * `balanceStatus` turns "Verified" only when the last piece is confirmed, so the
 * status machine, the payout triggers, the conversion, the download gate, the
 * refunds and the buckets keep working exactly as before. Only the code that
 * asks "how much do we charge next?" or "how much is still owed?" reads the plan.
 *
 * Pure: no DB, no imports from services/. Proved by `npm run check:instalments`.
 */

import type { CashflowStructure } from "@/lib/finance/cashflow-types";
import { downpaymentExposure } from "@/lib/finance/cashflow-rules";

// ── The plan ─────────────────────────────────────────────────────────────

export interface PaymentPlan {
  /** Whole percentages of what the client pays, in order. Sum 100. */
  shares: number[];
}

export const MIN_PARTS = 2;
export const MAX_PARTS = 3;
/** No part may be smaller than this: a 5% instalment is a reminder, not a payment. */
export const MIN_SHARE = 10;
export const DEFAULT_SHARES: readonly number[] = [35, 35, 30];

/** When a part falls due. The first is paid to start; the last before delivery. */
export type InstalmentDue = "START" | "CHAPTERS_1_2" | "BEFORE_DELIVERY";

export function dueOf(number: number, count: number): InstalmentDue {
  if (number <= 1) return "START";
  if (number >= count) return "BEFORE_DELIVERY";
  return "CHAPTERS_1_2";
}

/** Reads `Project.paymentPlan` (Json). Anything malformed is "no plan", never a crash. */
export function planOf(value: unknown): PaymentPlan | null {
  if (!value || typeof value !== "object") return null;
  const shares = (value as { shares?: unknown }).shares;
  if (!Array.isArray(shares)) return null;
  if (!shares.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  if (shares.length < MIN_PARTS || shares.length > MAX_PARTS) return null;
  return { shares: shares as number[] };
}

/**
 * The smallest first part the published structure can fund: the people owed
 * at the downpayment (the ambassador's total and the HOG's, 18% on cashflow
 * v2) plus the safety buffer (10%) — the same X-10% rule a service's
 * downpayment is held to. 28% on v2, so 35% passes and 25% is refused.
 */
export function minFirstShare(s: CashflowStructure): number {
  return Math.ceil(downpaymentExposure(s) + s.triggers.bufferPercent);
}

export class PlanRuleError extends Error {}

/** Every reason a plan is refused, in one list (empty = valid). */
export function planProblems(shares: readonly number[], s: CashflowStructure): string[] {
  const problems: string[] = [];
  if (shares.length < MIN_PARTS || shares.length > MAX_PARTS) {
    problems.push(INSTALMENT_TEXT.rules.parts);
    return problems;
  }
  if (!shares.every((n) => Number.isInteger(n))) problems.push(INSTALMENT_TEXT.rules.whole);
  if (shares.some((n) => n < MIN_SHARE)) problems.push(INSTALMENT_TEXT.rules.tooSmall(MIN_SHARE));
  const sum = shares.reduce((a, b) => a + b, 0);
  if (sum !== 100) problems.push(INSTALMENT_TEXT.rules.sum(sum));
  const floor = minFirstShare(s);
  if ((shares[0] ?? 0) < floor) problems.push(INSTALMENT_TEXT.rules.firstTooSmall(floor));
  return problems;
}

export function validatePlan(shares: readonly number[], s: CashflowStructure): PaymentPlan {
  const problems = planProblems(shares, s);
  if (problems.length) throw new PlanRuleError(problems[0]);
  return { shares: [...shares] };
}

// ── Amounts ──────────────────────────────────────────────────────────────

/** Each part in whole naira; the last takes the rounding, so they add up to `payable` exactly. */
export function planAmounts(payable: number, shares: readonly number[]): number[] {
  const total = Math.max(0, Math.round(payable));
  const parts = shares.map((sh) => Math.round((total * sh) / 100));
  const allButLast = parts.slice(0, -1).reduce((a, b) => a + b, 0);
  parts[parts.length - 1] = total - allButLast;
  return parts;
}

/** The project's two legs under a plan. */
export function legsForPlan(payable: number, plan: PaymentPlan): { downpaymentAmount: number; balanceAmount: number } {
  const parts = planAmounts(payable, plan.shares);
  const downpaymentAmount = parts[0];
  return { downpaymentAmount, balanceAmount: parts.slice(1).reduce((a, b) => a + b, 0) };
}

export interface InstalmentRow {
  number: number;
  percent: number;
  amount: number;
  due: InstalmentDue;
  paid: boolean;
}

export interface PlanProgress {
  rows: InstalmentRow[];
  /** The next part to charge, or null when everything is paid. */
  next: { number: number; count: number; amount: number; due: InstalmentDue } | null;
  /** Money still owed on the whole order. */
  outstanding: number;
}

/**
 * Where a plan project stands. The parts come from the project's own two legs
 * (so a coupon, a reprice before the first piece, or a rounding all agree):
 * part 1 = `downpaymentAmount`, the rest split `balanceAmount` by their shares.
 * `balancePaid` = Σ confirmed balance inflows so far.
 */
export function planProgress(
  plan: PaymentPlan,
  legs: { downpaymentAmount: number; balanceAmount: number; downpaymentVerified: boolean },
  balancePaid: number
): PlanProgress {
  const count = plan.shares.length;
  const balanceShares = plan.shares.slice(1);
  const balanceParts = planAmounts(legs.balanceAmount, scaleTo100(balanceShares));
  const amounts = [Math.round(legs.downpaymentAmount), ...balanceParts];

  const rows: InstalmentRow[] = [];
  let cumulative = 0;
  let next: PlanProgress["next"] = null;
  for (let i = 0; i < count; i++) {
    const number = i + 1;
    const amount = amounts[i];
    let paid: boolean;
    if (i === 0) {
      paid = legs.downpaymentVerified;
    } else {
      cumulative += amount;
      paid = balancePaid + 0.5 >= cumulative;
    }
    rows.push({ number, percent: plan.shares[i], amount, due: dueOf(number, count), paid });
    if (!paid && !next) {
      // The charge is what closes this part, so an odd earlier payment never
      // leaves the client paying twice for the same naira.
      const charge = i === 0 ? amount : Math.max(0, Math.round(cumulative - balancePaid));
      next = { number, count, amount: charge, due: dueOf(number, count) };
    }
  }
  const paidTotal = (legs.downpaymentVerified ? amounts[0] : 0) + Math.min(balancePaid, legs.balanceAmount);
  return { rows, next, outstanding: Math.max(0, Math.round(amounts.reduce((a, b) => a + b, 0) - paidTotal)) };
}

/** True once the balance pieces confirmed so far cover the whole balance leg. */
export function balanceComplete(balanceAmount: number, balancePaid: number): boolean {
  return balancePaid + 0.5 >= Math.round(balanceAmount);
}

/** Shares rescaled so they add to 100 (the balance parts of [35,35,30] are [35,30] → [53.85, 46.15]). */
function scaleTo100(shares: readonly number[]): number[] {
  const sum = shares.reduce((a, b) => a + b, 0);
  return sum > 0 ? shares.map((s) => (s / sum) * 100) : shares.map(() => 100 / shares.length);
}

/** A part that has fallen due and is unpaid. The middle part falls due once Chapters 1-2 are released. */
export function isDue(row: InstalmentRow, ctx: { chapters12Released: boolean; approved: boolean }): boolean {
  if (row.paid) return false;
  if (row.due === "START") return true;
  if (row.due === "CHAPTERS_1_2") return ctx.chapters12Released;
  return ctx.approved;
}

// ── Wording ──────────────────────────────────────────────────────────────

const pct = (n: number) => `${n}%`;

export const INSTALMENT_TEXT = {
  rules: {
    parts: `A plan has ${MIN_PARTS} or ${MAX_PARTS} parts.`,
    whole: "Use whole percentages.",
    tooSmall: (min: number) => `No part can be smaller than ${min}%.`,
    sum: (sum: number) => `The parts add up to ${sum}%. They must add up to 100%.`,
    firstTooSmall: (floor: number) =>
      `The first part must be at least ${floor}%: that is what the order owes out the moment work starts, plus the safety buffer.`,
  },
  dueLabel: {
    START: "to start",
    CHAPTERS_1_2: "when Chapters 1 and 2 are ready",
    BEFORE_DELIVERY: "before your complete project is released",
  } satisfies Record<InstalmentDue, string>,
  /** "35% to start, 35% when Chapters 1 and 2 are ready, 30% before your complete project is released" */
  summary(shares: readonly number[]): string {
    return shares.map((sh, i) => `${pct(sh)} ${INSTALMENT_TEXT.dueLabel[dueOf(i + 1, shares.length)]}`).join(", ");
  },
  partLabel: (n: number, count: number) => `Instalment ${n} of ${count}`,
  partShort: (n: number) => `Instalment ${n}`,
  intakeHeading: "Your payment plan",
  intakeBody: "You pay in parts. Today you pay only the first part.",
  linkInvalid: "That payment plan link has expired or has been used. You can still order at the standard terms below.",
  linkWrongService: "That payment plan link is for a different service, so the standard terms apply here.",
  dueNotice: (n: number, count: number, amount: string) =>
    `Instalment ${n} of ${count} (${amount}) is now due. Your work continues while you pay.`,
  reminderTitle: "Your next instalment is due",
  reminderLines: (n: number, count: number, amount: string, project: string) => [
    `Chapters 1 and 2 of ${project} are ready in your dashboard.`,
    `Instalment ${n} of ${count} (${amount}) is now due. Your work carries on while you pay it.`,
    "You can pay from the Payments tab of your dashboard.",
  ],
  paidPart: (n: number, count: number, amount: string) =>
    `Instalment ${n} of ${count} (${amount}) is confirmed. Thank you.`,
  // ── Trusted links (8 Dec 2026): nothing to pay before work starts ──
  /** Part 1 of a trusted order is due before Chapters 1 and 2 are opened, not "to start". */
  trustedSummary(shares: readonly number[]): string {
    return shares
      .map((sh, i) => `${pct(sh)} ${i === 0 ? "before Chapters 1 and 2 are opened to you" : INSTALMENT_TEXT.dueLabel[dueOf(i + 1, shares.length)]}`)
      .join(", ");
  },
  /** A trusted link on the standard terms: the usual two parts, the first no longer up front. */
  trustedStandardSummary: (firstPct: number) =>
    `${pct(firstPct)} before Chapters 1 and 2 are opened to you, ${pct(100 - firstPct)} before your complete project is released`,
  trustedHeading: "Start now, pay as the work arrives",
  trustedBody: "Nothing is charged today: your project starts as soon as you send this form.",
  trustedLine: (amount: string) =>
    `Work on your project has started. Pay part 1 (${amount}) when you can: Chapters 1 and 2 open once it is in.`,
  trustedReviewNote: "Nothing is charged today. Your project starts as soon as you send this form.",
  trustedReminderTitle: "Your first chapters are ready",
  trustedDueNotice: (amount: string) => `Chapters 1 and 2 are ready. Pay part 1 (${amount}) to open them.`,
  trustedReminderLines: (amount: string, project: string) => [
    `Chapters 1 and 2 of ${project} are ready in your dashboard.`,
    `They open as soon as part 1 (${amount}) is in. Your work carries on meanwhile.`,
    "You can pay from the Payments tab of your dashboard.",
  ],
  trustedNextAction: "Pay part 1 to open Chapters 1 and 2",
  trustedLinkNeedsNoPayment: "This link needs no payment: send the form and your project starts.",
  /** A payment was started on a plain address by a client who has an open trusted link (10 Dec 2026). */
  trustedLinkOpenForEmail: (email: string) =>
    `You don't need to pay to start: EduCraft has set this order up for you. We've just emailed your link to ${email}. Open it and send the form, and your project starts. Your answers are kept.`,
  trustedLinkEmailHeading: "Start your project without paying",
  trustedLinkEmailLines: [
    "EduCraft has set your order up so it starts with no payment.",
    "Open the link below and send the form. Everything you typed is kept on the same phone or computer.",
  ],
  trustedLinkEmailCta: "Open my order",
  trustedEmailMismatch: "This link was made for a different email address. Use the email EduCraft has for you, or ask us for a new link.",
  trustedNotForTopic: "A trusted link cannot be used for a topic package.",
  trustedLinkClosedHeading: "This link is no longer active",
  trustedLinkClosed:
    "EduCraft gave you a link to start without paying, but this one has been replaced or has expired. Message us for your current link: you won't need to pay to start.",
  trustedLinkUsedHeading: "This link has already been used",
  trustedLinkUsed: "An order has already been placed with this link. You can follow it from your dashboard.",
  trustedLinkPayInstead: "Order and pay at the standard terms instead",
  staffDueLine: (n: number, days: number) =>
    days <= 0 ? `INSTALMENT ${n} DUE TODAY` : `INSTALMENT ${n} DUE ${days} DAY${days === 1 ? "" : "S"}`,
};
