/**
 * Proves the express delivery rules with no database (8 Dec 2026):
 *
 *   npm run check:express
 *
 * The per-day schedule (every day priced, each later day cheaper), the quote,
 * the days a client may pick, the generator, the on-time outcome with paused
 * days, the split of the fee, and the money: commissions on the price WITHOUT
 * the fee, the worker's bonus only when on time, EduCraft's part in the
 * Operations Reserve, and an old project (no express split) unchanged.
 */
import {
  HANDED_IN,
  expressColumns,
  expressDueFrom,
  expressOutcome,
  expressPriceFields,
  expressQuote,
  expressRange,
  expressSplit,
  generateSchedule,
  parseSchedule,
  roundTo100,
  validateSchedule,
  type ExpressSchedule,
} from "../src/lib/express";
import { computePrice, computeSplit } from "../src/lib/pricing";
import {
  commissionBaseOf,
  executiveLegs,
  expectedBucketAllocation,
  expressEduCraftPart,
  expressWorkerLeg,
  retainedForProject,
  workerLeg,
  type ProjectLegs,
} from "../src/lib/finance/commission-config";
import { DEFAULT_CASHFLOW } from "../src/lib/finance/cashflow-default";
import { expressWorkerSharePercent, type CashflowStructure } from "../src/lib/finance/cashflow-types";
import { validateStructure, diffStructures } from "../src/lib/finance/cashflow-rules";
import { shiftedDeadlines } from "../src/lib/pause-clock";
import { orderQueue } from "../src/lib/generation/generation-queue";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}
function throws(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

const DAY = 86_400_000;

// ── A full FYP schedule: standard 30 days, minimum 7, a percent for EVERY day ──
const fyp: ExpressSchedule = generateSchedule({ minDays: 7, standardDays: 30, percentAtMin: 75, percentAtLast: 5, shape: "linear" });
check("generator: every day 7..29 present", Object.keys(fyp.percents).length === 23, Object.keys(fyp.percents).length);
check("generator: day 7 is the dearest (75%)", fyp.percents["7"] === 75, fyp.percents["7"]);
check("generator: day 29 is the cheapest (5%)", fyp.percents["29"] === 5, fyp.percents["29"]);
check("generator: the result validates", validateSchedule(fyp, 30).length === 0, validateSchedule(fyp, 30));
let falls = true;
for (let d = 8; d <= 29; d += 1) if (!(fyp.percents[String(d)] < fyp.percents[String(d - 1)])) falls = false;
check("generator: every later day costs strictly less (not bands)", falls);
const steep = generateSchedule({ minDays: 7, standardDays: 30, percentAtMin: 80, percentAtLast: 5, shape: "steep" });
check("steep: validates", validateSchedule(steep, 30).length === 0, validateSchedule(steep, 30));
check(
  "steep: a day saved near the minimum costs more than one saved near the standard",
  steep.percents["7"] - steep.percents["8"] > steep.percents["28"] - steep.percents["29"],
  [steep.percents["7"], steep.percents["8"], steep.percents["28"], steep.percents["29"]],
);
const tight = generateSchedule({ minDays: 3, standardDays: 6, percentAtMin: 2, percentAtLast: 1.5, shape: "linear" });
check("generator: nudges a flat run so it still strictly falls", validateSchedule(tight, 6).length === 0, tight);

// ── The validator ──
check("valid: the FYP schedule", validateSchedule(fyp, 30).length === 0);
const gap: ExpressSchedule = { minDays: 7, percents: { ...fyp.percents } };
delete gap.percents["15"];
check("invalid: a missing day", validateSchedule(gap, 30).some((p) => p.includes("Day 15 has no percentage")), validateSchedule(gap, 30));
const flat: ExpressSchedule = { minDays: 7, percents: { ...fyp.percents, "21": fyp.percents["20"] } };
check("invalid: a day that costs the same as the day before", validateSchedule(flat, 30).some((p) => p.includes("Day 21")), validateSchedule(flat, 30));
const rising: ExpressSchedule = { minDays: 7, percents: { ...fyp.percents, "29": 90 } };
check("invalid: a later day that costs more", validateSchedule(rising, 30).some((p) => p.includes("Day 29")));
check("invalid: minimum not shorter than standard", validateSchedule({ minDays: 30, percents: {} }, 30).length > 0);
check("invalid: minimum 0", validateSchedule({ minDays: 0, percents: {} }, 30).length > 0);
check("invalid: standard turnaround of 1 day cannot offer express", validateSchedule({ minDays: 1, percents: {} }, 1).length > 0);
check("invalid: a day outside the range", validateSchedule({ minDays: 7, percents: { ...fyp.percents, "30": 1 } }, 30).some((p) => p.includes("outside")));
check("invalid: 0%", validateSchedule({ minDays: 7, percents: { ...fyp.percents, "29": 0 } }, 30).some((p) => p.includes("above 0")));
check("invalid: above 300%", validateSchedule({ minDays: 7, percents: { ...fyp.percents, "7": 301 } }, 30).some((p) => p.includes("300")));
check("invalid: the table no longer fits after the standard turnaround shrank", validateSchedule(fyp, 20).length > 0);

// ── Reading what was stored ──
check("parse: a stored schedule round-trips", JSON.stringify(parseSchedule(JSON.parse(JSON.stringify(fyp)))) === JSON.stringify(fyp));
check("parse: null is no express", parseSchedule(null) === null);
check("parse: junk is no express", parseSchedule({ minDays: "7", percents: {} }) === null && parseSchedule({ minDays: 7, percents: { 8: "x" } }) === null);

// ── The range and the quote ──
check("range: 7 to 29", JSON.stringify(expressRange(fyp, 30)) === JSON.stringify({ min: 7, max: 29 }));
check("range: an invalid schedule offers no express", expressRange(gap, 30) === null);
const q15 = expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 15 });
check("quote: 15 days uses day 15's percent", q15.ok && q15.percent === fyp.percents["15"], q15);
check("quote: the fee is rounded to the nearest ₦100", q15.ok && q15.surcharge % 100 === 0, q15);
check("quote: 6 days is refused (below the minimum)", !expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 6 }).ok);
check("quote: 30 days is refused (that is standard delivery)", !expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 30 }).ok);
check("quote: 10.5 days is refused", !expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 10.5 }).ok);
check("quote: no schedule means no express", !expressQuote({ schedule: null, standardDays: 30, base: 75_000, days: 15 }).ok);
const q7 = expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 7 });
const q8 = expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 8 });
check("quote: 7 days costs more than 8 days", q7.ok && q8.ok && q7.surcharge > q8.surcharge, [q7, q8]);
check("quote: 21 days and 29 days are different prices", (() => {
  const a = expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 21 });
  const b = expressQuote({ schedule: fyp, standardDays: 30, base: 75_000, days: 29 });
  return a.ok && b.ok && a.surcharge > b.surcharge;
})());
check("roundTo100", roundTo100(22_449) === 22_400 && roundTo100(22_450) === 22_500);

// ── What the server prices (expressPriceFields) ──
const svc = { expressSchedule: fyp as unknown, estimatedDays: 30 };
const fail = (m: string) => new Error(m);
check("server: no days = standard delivery, no fee", expressPriceFields(svc, 75_000, { expressDays: null }, fail).expressSurcharge === 0);
check("server: 'express yes' with no days is refused", (throws(() => expressPriceFields(svc, 75_000, { isExpressDelivery: true }, fail)) ?? "").includes("how many days"));
check("server: days out of range are refused in plain words", (throws(() => expressPriceFields(svc, 75_000, { expressDays: 3 }, fail)) ?? "").includes("7 to 29 days"));
check("server: a service with no schedule refuses express", throws(() => expressPriceFields({ expressSchedule: null, estimatedDays: 30 }, 75_000, { expressDays: 10 }, fail)) != null);

// ── The founder's worked example: ₦75,000 FYP at 15 days, day 15 set to 30% ──
const example: ExpressSchedule = { minDays: 7, percents: {} };
// 5% more for each day before 15, 2% less for each day after: 7 days = 70%, 29 days = 2%.
for (let d = 7; d <= 29; d += 1) example.percents[String(d)] = d <= 15 ? 30 + (15 - d) * 5 : 30 - (d - 15) * 2;
check("example schedule is valid", validateSchedule(example, 30).length === 0, validateSchedule(example, 30));
const pick = expressPriceFields({ expressSchedule: example, estimatedDays: 30 }, 75_000, { expressDays: 15 }, fail);
check("example: the express fee is ₦22,500", pick.expressSurcharge === 22_500, pick);
const price = computePrice({ basePrice: 75_000, expressSurcharge: pick.expressSurcharge, isExpressDelivery: pick.isExpressDelivery, downpaymentPercentage: 45 });
check("example: the client pays ₦97,500 in total", price.total === 97_500, price);
check("example: commissions are worked out on ₦75,000", price.commissionBase === 75_000, price);
check("example: the 45% downpayment covers the fee too", price.downpaymentAmount === 43_875, price);

const s: CashflowStructure = DEFAULT_CASHFLOW;
check("default structure: worker keeps 70% of the express fee", expressWorkerSharePercent(s) === 70);
check("default structure validates", validateStructure(s).filter((v) => v.severity === "error").length === 0, validateStructure(s).filter((v) => v.severity === "error"));
const cols = expressColumns(pick.pick, expressWorkerSharePercent(s));
check("example: express bonus frozen at ₦15,750", cols.expressWorkerShare === 15_750, cols);
check("example: express columns freeze days, percent and fee", cols.expressDays === 15 && cols.expressPercent === 30 && cols.expressSurcharge === 22_500 && cols.isExpressDelivery);
check("split: worker 15,750 / EduCraft 6,750", JSON.stringify(expressSplit(22_500, 70)) === JSON.stringify({ worker: 15_750, educraft: 6_750 }));
check("split: EduCraft takes the rounding", expressSplit(333, 70).worker + expressSplit(333, 70).educraft === 333);

const split = computeSplit(price.commissionBase, 15, 35);
const legs = (over: Partial<ProjectLegs> = {}): ProjectLegs => ({
  price: price.total,
  workerPayout: split.workerPayout,
  workerPayoutRate: 35,
  ambassadorCommission: split.ambassadorCommission,
  parentCommission: null,
  ambassadorId: "amb",
  expressSurcharge: 22_500,
  expressWorkerShare: 15_750,
  expressOnTime: null,
  ...over,
});
check("money: worker base pay is 35% of ₦75,000 = ₦26,250", workerLeg(legs(), s) === 26_250, workerLeg(legs(), s));
check("money: worker pay from the rate (nothing frozen) ignores the fee too", workerLeg(legs({ workerPayout: null }), s) === 26_250);
check("money: commission base is ₦75,000", commissionBaseOf(legs()) === 75_000);
const ex = executiveLegs(legs(), s);
check("money: HOG and COO get 3% of ₦75,000, not of ₦97,500", ex.hog === 2_250 && ex.coo === 2_250, ex);
check("money: the ambassador's 15% is of ₦75,000", split.ambassadorCommission === 11_250, split);
check("money: undecided = the bonus is held for the worker", expressWorkerLeg(legs()) === 15_750);
check("money: on time = the bonus is owed", expressWorkerLeg(legs({ expressOnTime: true })) === 15_750);
check("money: late = no bonus", expressWorkerLeg(legs({ expressOnTime: false })) === 0);
check("money: late = EduCraft keeps the whole fee", expressEduCraftPart(legs({ expressOnTime: false })) === 22_500);
// 97,500 - 26,250 - 15,750 - 11,250 - 2,250 - 2,250 = 39,750 (= 33,000 normal retained + 6,750 express)
check("money: retained on time = ₦39,750", retainedForProject(legs({ expressOnTime: true }), s) === 39_750, retainedForProject(legs({ expressOnTime: true }), s));
check("money: retained when late = ₦55,500", retainedForProject(legs({ expressOnTime: false }), s) === 55_500, retainedForProject(legs({ expressOnTime: false }), s));
const buckets = expectedBucketAllocation(legs({ expressOnTime: true }), 97_500, s);
const normal = expectedBucketAllocation(
  { ...legs({ expressSurcharge: null, expressWorkerShare: null }), price: 75_000 },
  75_000,
  s,
);
check("buckets: they add up to the retained share", buckets.operationsReserve + buckets.growthFund + buckets.reinvestmentFund + buckets.founderDistribution === 39_750, buckets);
check("buckets: EduCraft's ₦6,750 express part sits in the Operations Reserve", buckets.operationsReserve === normal.operationsReserve + 6_750, [buckets, normal]);
check("buckets: the other buckets are as on a ₦75,000 job", buckets.growthFund === normal.growthFund && buckets.founderDistribution === normal.founderDistribution, [buckets, normal]);
const half = expectedBucketAllocation(legs({ expressOnTime: true }), 43_875, s);
const halfTotal = half.operationsReserve + half.growthFund + half.reinvestmentFund + half.founderDistribution;
check("buckets: after the downpayment only the paid share is allocated", halfTotal === Math.round((39_750 * 43_875) / 97_500), [halfTotal, half]);

// ── An old project (before express had its own split) is unchanged ──
const old: ProjectLegs = { price: 85_000, workerPayout: 29_750, workerPayoutRate: 35, ambassadorCommission: 12_750, parentCommission: null, ambassadorId: "amb" };
check("old project: commission base is the whole price", commissionBaseOf(old) === 85_000);
check("old project: no express bonus", expressWorkerLeg(old) === 0 && expressEduCraftPart(old) === 0);
check("old project: retained as before (85,000 - 29,750 - 12,750 - 2,550 - 2,550)", retainedForProject(old, s) === 37_400, retainedForProject(old, s));
const noExpressVersion: CashflowStructure = { ...s, express: undefined };
check("a version published before express: worker share 0", expressWorkerSharePercent(noExpressVersion) === 0);
check("worker share 0: express columns hold no bonus", expressColumns({ days: 15, percent: 30, surcharge: 22_500 }, 0).expressWorkerShare === 0);
check("pro bono: no express money at all", expressWorkerLeg({ ...legs(), isProBono: true }) === 0 && expressEduCraftPart({ ...legs(), isProBono: true }) === 0);

// ── The cashflow setting ──
check("cashflow: a share above 100 is refused", validateStructure({ ...s, express: { workerSharePercent: 120 } }).some((v) => v.level === "express" && v.severity === "error"));
check("cashflow: a share under 50 is a warning, not an error", (() => {
  const v = validateStructure({ ...s, express: { workerSharePercent: 40 } }).filter((x) => x.level === "express");
  return v.length === 1 && v[0].severity === "warn";
})());
check("cashflow: removing the split once published is refused", validateStructure(noExpressVersion, { previous: s }).some((v) => v.code === "EXPRESS_MISSING"));
check("cashflow: the change shows in the publish diff", diffStructures(s, { ...s, express: { workerSharePercent: 80 } }).some((l) => l.section === "express" && l.to === "80%"));
check("cashflow: the express split is not part of the Level 1 100%", validateStructure(s).every((v) => v.code !== "SUM_100"));

// ── The clock and the outcome ──
const paid = new Date("2026-12-10T09:00:00Z");
const due = expressDueFrom(paid, 15);
check("clock: due 15 days after the downpayment", due.getTime() === paid.getTime() + 15 * DAY);
check("outcome: not express", expressOutcome({ expressSurcharge: null, expressDueAt: due, firstSubmittedAt: due, now: due }) === "not_express");
check("outcome: unpaid = pending (no clock yet)", expressOutcome({ expressSurcharge: 22_500, expressDueAt: null, firstSubmittedAt: null, now: due }) === "pending");
check("outcome: handed in on the due minute = on time", expressOutcome({ expressSurcharge: 22_500, expressDueAt: due, firstSubmittedAt: due, now: due }) === "on_time");
check("outcome: handed in a minute late = late", expressOutcome({ expressSurcharge: 22_500, expressDueAt: due, firstSubmittedAt: new Date(due.getTime() + 60_000), now: due }) === "late");
check("outcome: not handed in and the date gone = late", expressOutcome({ expressSurcharge: 22_500, expressDueAt: due, firstSubmittedAt: null, now: new Date(due.getTime() + DAY) }) === "late");
check("outcome: not handed in, date still ahead = pending", expressOutcome({ expressSurcharge: 22_500, expressDueAt: due, firstSubmittedAt: null, now: paid }) === "pending");
const shifted = shiftedDeadlines({ internalDeadline: due, expectedDeliveryAt: due, expressDueAt: due }, 4);
check("pause: 4 days waiting for the client move the express date by 4 days", shifted.expressDueAt?.getTime() === due.getTime() + 4 * DAY, shifted);
check(
  "pause: so a job handed in 3 days after the original date is on time",
  expressOutcome({ expressSurcharge: 22_500, expressDueAt: shifted.expressDueAt, firstSubmittedAt: new Date(due.getTime() + 3 * DAY), now: due }) === "on_time",
);
check("pause: a project with no express date gets none", shiftedDeadlines({ internalDeadline: due, expectedDeliveryAt: due }, 4).expressDueAt === undefined);
check("handed in: SUBMITTED and the later statuses", ["SUBMITTED", "IN_QA_REVIEW", "APPROVED", "DELIVERED", "COMPLETED"].every((x) => HANDED_IN.has(x)));
check("handed in: not the working statuses", ["NEW", "DOWNPAYMENT_VERIFIED", "ASSIGNED", "IN_PROGRESS", "AWAITING_CLIENT_INPUT", "ON_HOLD"].every((x) => !HANDED_IN.has(x)));

// ── The generation queue: express first, the soonest express date first among them ──
const t = (h: number) => new Date(paid.getTime() + h * 3_600_000);
const order = orderQueue([
  { projectId: "STD-EARLY", isExpress: false, approvedAt: t(0) },
  { projectId: "EXP-LATE", isExpress: true, expressDueAt: t(200), approvedAt: t(1) },
  { projectId: "EXP-SOON", isExpress: true, expressDueAt: t(50), approvedAt: t(5) },
  { projectId: "EXP-UNPAID", isExpress: true, expressDueAt: null, approvedAt: t(2) },
]).map((m) => m.projectId);
check("queue: express before standard, soonest express date first, no date last", JSON.stringify(order) === JSON.stringify(["EXP-SOON", "EXP-LATE", "EXP-UNPAID", "STD-EARLY"]), order);
const legacy = orderQueue([
  { projectId: "B", isExpress: true, approvedAt: t(2) },
  { projectId: "A", isExpress: true, approvedAt: t(1) },
]).map((m) => m.projectId);
check("queue: express orders with no date keep approval order", JSON.stringify(legacy) === JSON.stringify(["A", "B"]), legacy);

if (failures.length) {
  console.error(`check:express — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:express — all ${passed} checks passed`);
