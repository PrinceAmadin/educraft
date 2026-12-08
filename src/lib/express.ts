/**
 * Express delivery (founder, 8 Dec 2026): the client picks how many days they
 * want, and the price follows the day they picked.
 *
 * - Every service that offers express has a SCHEDULE: a minimum day and a
 *   percentage of the base price for EVERY day from that minimum up to one day
 *   short of the service's standard turnaround (`Service.estimatedDays`).
 *   Not bands: 29 days never costs what 21 days costs.
 * - The percentage strictly falls as the days rise, so a later date never costs
 *   the same or more. The CEO sets every figure (Settings > Services > Express);
 *   nothing here is a price.
 * - The fee is split on its own: the worker's share (cashflow
 *   `express.workerSharePercent`, 70 when written) is earned ONLY when the work
 *   is submitted by the express date; the rest stays with EduCraft.
 * - The clock starts when the downpayment is confirmed, not when the order is placed.
 *
 * Pure: no database, no dates read from the clock unless passed in.
 * Tested by `npm run check:express`.
 */

export interface ExpressSchedule {
  /** The fewest days the service can be delivered in. */
  minDays: number;
  /** Day (as a string key, JSON-safe) -> percent of the base price. */
  percents: Record<string, number>;
}

export const EXPRESS_MAX_PERCENT = 300;
export const DAY_MS = 86_400_000;

/** Read a stored schedule; anything malformed reads as "no express". */
export function parseSchedule(raw: unknown): ExpressSchedule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { minDays?: unknown; percents?: unknown };
  if (typeof r.minDays !== "number" || !Number.isInteger(r.minDays)) return null;
  if (!r.percents || typeof r.percents !== "object") return null;
  const percents: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.percents as Record<string, unknown>)) {
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    percents[String(Number(k))] = v;
  }
  return { minDays: r.minDays, percents };
}

/** Every problem with a schedule for a service whose standard turnaround is `standardDays`. Empty = valid. */
export function validateSchedule(s: ExpressSchedule, standardDays: number): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(standardDays) || standardDays < 2) {
    problems.push("The service's standard turnaround must be at least 2 days before it can offer express.");
    return problems;
  }
  if (!Number.isInteger(s.minDays) || s.minDays < 1) problems.push("The minimum must be a whole number of days, 1 or more.");
  else if (s.minDays >= standardDays)
    problems.push(`The minimum must be shorter than the standard ${standardDays} days.`);
  if (problems.length) return problems;

  let previous: number | null = null;
  for (let day = s.minDays; day < standardDays; day += 1) {
    const p = s.percents[String(day)];
    if (p == null) {
      problems.push(`Day ${day} has no percentage.`);
      continue;
    }
    if (!Number.isFinite(p) || p <= 0) problems.push(`Day ${day}: the percentage must be above 0.`);
    else if (p > EXPRESS_MAX_PERCENT) problems.push(`Day ${day}: the percentage cannot be above ${EXPRESS_MAX_PERCENT}%.`);
    else if (previous != null && p >= previous)
      problems.push(`Day ${day} (${p}%) must cost less than day ${day - 1} (${previous}%).`);
    if (Number.isFinite(p)) previous = p;
  }
  for (const key of Object.keys(s.percents)) {
    const day = Number(key);
    if (!Number.isInteger(day) || day < s.minDays || day >= standardDays)
      problems.push(`Day ${key} is outside ${s.minDays}–${standardDays - 1} days.`);
  }
  return problems;
}

/** Keep only the days in range (e.g. after the minimum or the standard turnaround changed). */
export function trimSchedule(s: ExpressSchedule, standardDays: number): ExpressSchedule {
  const percents: Record<string, number> = {};
  for (let day = s.minDays; day < standardDays; day += 1) {
    const p = s.percents[String(day)];
    if (p != null) percents[String(day)] = p;
  }
  return { minDays: s.minDays, percents };
}

/** The days a client may pick, or null when the service offers no express. */
export function expressRange(
  schedule: ExpressSchedule | null,
  standardDays: number,
): { min: number; max: number } | null {
  if (!schedule || validateSchedule(schedule, standardDays).length) return null;
  return { min: schedule.minDays, max: standardDays - 1 };
}

/** Round to the nearest ₦100: a price on a flyer, not a figure with stray naira. */
export function roundTo100(value: number): number {
  return Math.round(value / 100) * 100;
}

export type ExpressQuote =
  | { ok: true; days: number; percent: number; surcharge: number }
  | { ok: false; error: string };

/**
 * The express fee for `days`. `base` is the service base price + the option's
 * add-on, before any coupon (the coupon comes off EduCraft's share only).
 */
export function expressQuote(args: {
  schedule: ExpressSchedule | null;
  standardDays: number;
  base: number;
  days: number;
}): ExpressQuote {
  const range = expressRange(args.schedule, args.standardDays);
  if (!range) return { ok: false, error: "This service does not offer express delivery." };
  if (!Number.isInteger(args.days) || args.days < range.min || args.days > range.max)
    return {
      ok: false,
      error: `Express delivery for this service is ${range.min} to ${range.max} days.`,
    };
  const percent = args.schedule!.percents[String(args.days)];
  return { ok: true, days: args.days, percent, surcharge: roundTo100((Math.max(0, args.base) * percent) / 100) };
}

/**
 * Fill a schedule from two ends, for the editor only (it saves nothing).
 * linear: the same step every day. steep: each day saved near the minimum costs
 * more than one saved near the standard (the last days are the hardest work).
 * Percentages are rounded to 0.5 and nudged so they still strictly fall.
 */
export function generateSchedule(args: {
  minDays: number;
  standardDays: number;
  percentAtMin: number;
  percentAtLast: number;
  shape: "linear" | "steep";
}): ExpressSchedule {
  const { minDays, standardDays, percentAtMin, percentAtLast, shape } = args;
  const last = standardDays - 1;
  const span = Math.max(1, last - minDays);
  const percents: Record<string, number> = {};
  for (let day = last; day >= minDays; day -= 1) {
    // t = 0 at the last day, 1 at the minimum
    const t = last === minDays ? 1 : (last - day) / span;
    const curve = shape === "steep" ? t * t : t;
    const p = Math.round((percentAtLast + (percentAtMin - percentAtLast) * curve) * 2) / 2;
    percents[String(day)] = Math.max(0.5, p);
  }
  // From the last day down, every earlier day must cost strictly more.
  let floor = 0;
  for (let day = last; day >= minDays; day -= 1) {
    const key = String(day);
    if (percents[key] <= floor) percents[key] = floor + 0.5;
    floor = percents[key];
  }
  return { minDays, percents };
}

/** When the express work is due: `days` whole days after the clock started. */
export function expressDueFrom(start: Date, days: number): Date {
  return new Date(start.getTime() + days * DAY_MS);
}

export type ExpressOutcome = "not_express" | "pending" | "on_time" | "late";

/**
 * Was the express date kept? The work counts as delivered on time when it was
 * FIRST submitted at or before the due date (the due date already carries any
 * days paused for the client). Not yet submitted and the date gone = late.
 */
export function expressOutcome(args: {
  expressSurcharge: number | null | undefined;
  expressDueAt: Date | null | undefined;
  firstSubmittedAt: Date | null | undefined;
  now: Date;
}): ExpressOutcome {
  if (!args.expressSurcharge || args.expressSurcharge <= 0) return "not_express";
  if (!args.expressDueAt) return "pending"; // the clock has not started (unpaid)
  if (args.firstSubmittedAt) return args.firstSubmittedAt.getTime() <= args.expressDueAt.getTime() ? "on_time" : "late";
  return args.now.getTime() > args.expressDueAt.getTime() ? "late" : "pending";
}

/** The express fee split: the worker's share and EduCraft's. Whole naira; EduCraft takes the rounding. */
export function expressSplit(surcharge: number, workerSharePercent: number): { worker: number; educraft: number } {
  const fee = Math.max(0, Math.round(surcharge));
  const share = Math.min(100, Math.max(0, workerSharePercent));
  const worker = Math.round((fee * share) / 100);
  return { worker, educraft: fee - worker };
}

/** "₦22,500 · 15 days" style label pieces for the client. */
export function expressDaysLabel(days: number): string {
  return `${days} day${days === 1 ? "" : "s"}`;
}

/**
 * Statuses that mean the work has been handed in. The first move into any of
 * them decides the express outcome (SUBMITTED normally; the others cover a job
 * an admin moved straight past it).
 */
export const HANDED_IN: ReadonlySet<string> = new Set([
  "SUBMITTED",
  "IN_QA_REVIEW",
  "REVISION_NEEDED",
  "APPROVED",
  "BALANCE_VERIFIED",
  "DELIVERED",
  "SUPERVISOR_CORRECTIONS",
  "COMPLETED",
]);

export class ExpressPickError extends Error {}

/**
 * The server's one reading of a client's express pick. Null days = standard
 * delivery. Throws ExpressPickError (plain words for the client) when the
 * service offers no express or the days are out of range; never prices from a
 * figure the client sent.
 */
export function resolveExpressPick(args: {
  schedule: unknown;
  standardDays: number;
  base: number;
  days: number | null | undefined;
}): { days: number; percent: number; surcharge: number } | null {
  if (args.days == null) return null;
  const q = expressQuote({ schedule: parseSchedule(args.schedule), standardDays: args.standardDays, base: args.base, days: args.days });
  if (!q.ok) throw new ExpressPickError(q.error);
  return { days: q.days, percent: q.percent, surcharge: q.surcharge };
}

/** The project columns an express pick freezes (all null for standard delivery). */
export function expressColumns(
  pick: { days: number; percent: number; surcharge: number } | null,
  workerSharePercent: number,
): {
  isExpressDelivery: boolean;
  expressDays: number | null;
  expressPercent: number | null;
  expressSurcharge: number | null;
  expressWorkerShare: number | null;
} {
  if (!pick || pick.surcharge <= 0)
    return { isExpressDelivery: false, expressDays: null, expressPercent: null, expressSurcharge: null, expressWorkerShare: null };
  return {
    isExpressDelivery: true,
    expressDays: pick.days,
    expressPercent: pick.percent,
    expressSurcharge: pick.surcharge,
    expressWorkerShare: expressSplit(pick.surcharge, workerSharePercent).worker,
  };
}

export type ExpressPick = { days: number; percent: number; surcharge: number };

/**
 * What every server pricing path feeds `computePrice` for express. Express is
 * on exactly when the client picked a number of days; a bare "express: yes"
 * with no days is refused, never priced. `fail` builds the caller's own error.
 */
export function expressPriceFields(
  service: { expressSchedule: unknown; estimatedDays: number },
  base: number,
  input: { isExpressDelivery?: boolean | null; expressDays?: number | null },
  fail: (message: string) => Error,
): { pick: ExpressPick | null; expressSurcharge: number; isExpressDelivery: boolean } {
  const days = input.expressDays ?? null;
  if (days == null) {
    if (input.isExpressDelivery) throw fail("Pick how many days you want it delivered in.");
    return { pick: null, expressSurcharge: 0, isExpressDelivery: false };
  }
  try {
    const pick = resolveExpressPick({ schedule: service.expressSchedule, standardDays: service.estimatedDays, base, days });
    return { pick, expressSurcharge: pick?.surcharge ?? 0, isExpressDelivery: Boolean(pick) };
  } catch (error) {
    if (error instanceof ExpressPickError) throw fail(error.message);
    throw error;
  }
}
