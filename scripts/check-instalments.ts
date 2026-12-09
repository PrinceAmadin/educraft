/**
 * Proves the instalment plan rules with no database:
 *
 *   npm run check:instalments
 *
 * The rule under test: a plan never adds a payment leg. Part 1 IS the
 * downpayment; the later parts are pieces of the balance, which closes only
 * when the pieces cover it. Figures come from DEFAULT_CASHFLOW.
 */
import { DEFAULT_CASHFLOW } from "../src/lib/finance/cashflow-default";
import {
  balanceComplete,
  dueOf,
  INSTALMENT_TEXT,
  isDue,
  legsForPlan,
  minFirstShare,
  planAmounts,
  planOf,
  planProblems,
  planProgress,
} from "../src/lib/finance/instalment-rules";
import { computePrice } from "../src/lib/pricing";

const s = DEFAULT_CASHFLOW;
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ── The floor (X-10% rule): v2 owes 18% at the downpayment, buffer 10 ──
check("min first share is 28 on v2", minFirstShare(s) === 28, minFirstShare(s));
check("35/35/30 is valid", planProblems([35, 35, 30], s).length === 0, planProblems([35, 35, 30], s));
check("50/50 is valid", planProblems([50, 50], s).length === 0);
check("25/40/35 refused (first too small)", planProblems([25, 40, 35], s).some((p) => p.includes("28%")));
check("sum 95 refused", planProblems([35, 35, 25], s).some((p) => p.includes("95%")));
check("a 5% part refused", planProblems([45, 50, 5], s).length > 0);
check("1 part refused", planProblems([100], s).length > 0);
check("4 parts refused", planProblems([40, 20, 20, 20], s).length > 0);
check("fractions refused", planProblems([35.5, 34.5, 30], s).length > 0);

// ── Amounts ──
const parts = planAmounts(70_000, [35, 35, 30]);
check("70k at 35/35/30", JSON.stringify(parts) === JSON.stringify([24_500, 24_500, 21_000]), parts);
const odd = planAmounts(70_001, [35, 35, 30]);
check("parts always sum to payable", odd.reduce((a, b) => a + b, 0) === 70_001, odd);
const legs = legsForPlan(70_000, { shares: [35, 35, 30] });
check("legs: downpayment = part 1", legs.downpaymentAmount === 24_500);
check("legs: balance = parts 2 + 3", legs.balanceAmount === 45_500);
const couponed = computePrice({ basePrice: 70_000, downpaymentPercentage: 45, discountAmount: 7_000 });
const cl = legsForPlan(couponed.payable, { shares: [35, 35, 30] });
check("a coupon: plan splits the payable", cl.downpaymentAmount + cl.balanceAmount === 63_000);

// ── Progress ──
const plan = { shares: [35, 35, 30] };
const base = { downpaymentAmount: 24_500, balanceAmount: 45_500 };
let p = planProgress(plan, { ...base, downpaymentVerified: false }, 0);
check("nothing paid: next is part 1", p.next?.number === 1 && p.next.amount === 24_500, p.next);
check("nothing paid: outstanding = 70k", p.outstanding === 70_000, p.outstanding);
p = planProgress(plan, { ...base, downpaymentVerified: true }, 0);
check("part 1 paid: next is part 2 of 24,500", p.next?.number === 2 && p.next.amount === 24_500, p.next);
check("part 1 paid: outstanding = 45,500", p.outstanding === 45_500, p.outstanding);
check("part 2 due at chapters 1-2", p.next?.due === "CHAPTERS_1_2");
p = planProgress(plan, { ...base, downpaymentVerified: true }, 24_500);
check("part 2 paid: next is part 3 of 21,000", p.next?.number === 3 && p.next.amount === 21_000, p.next);
check("part 2 paid: outstanding = 21,000", p.outstanding === 21_000);
check("part 3 due before delivery", p.next?.due === "BEFORE_DELIVERY");
check("balance not complete after part 2", !balanceComplete(45_500, 24_500));
p = planProgress(plan, { ...base, downpaymentVerified: true }, 45_500);
check("all paid: no next", p.next === null && p.outstanding === 0, p);
check("balance complete after part 3", balanceComplete(45_500, 45_500));
p = planProgress(plan, { ...base, downpaymentVerified: true }, 30_000);
check("an odd payment: next charge closes part 3", p.next?.number === 3 && p.next.amount === 15_500, p.next);
const two = planProgress({ shares: [50, 50] }, { downpaymentAmount: 35_000, balanceAmount: 35_000, downpaymentVerified: true }, 0);
check("2 parts: part 2 is the last, due before delivery", two.next?.number === 2 && two.next.due === "BEFORE_DELIVERY");

// ── Due ──
check("dueOf 1 of 3", dueOf(1, 3) === "START");
check("dueOf 2 of 3", dueOf(2, 3) === "CHAPTERS_1_2");
check("dueOf 3 of 3", dueOf(3, 3) === "BEFORE_DELIVERY");
const row2 = { number: 2, percent: 35, amount: 24_500, due: "CHAPTERS_1_2" as const, paid: false };
check("middle not due before chapters", !isDue(row2, { chapters12Released: false, approved: false }));
check("middle due once chapters 1-2 out", isDue(row2, { chapters12Released: true, approved: false }));
check("a paid part is never due", !isDue({ ...row2, paid: true }, { chapters12Released: true, approved: true }));

// ── Reading the stored plan ──
check("planOf reads a plan", planOf({ shares: [35, 35, 30] })?.shares.length === 3);
check("planOf null", planOf(null) === null);
check("planOf garbage", planOf({ shares: "35,35,30" }) === null && planOf({ shares: [100] }) === null);

// ── Wording ──
check(
  "summary",
  INSTALMENT_TEXT.summary([35, 35, 30]) ===
    "35% to start, 35% when Chapters 1 and 2 are ready, 30% before your complete project is released",
  INSTALMENT_TEXT.summary([35, 35, 30])
);
const banned = /\b(AI|automation|worker|QA|revision|internal)\b/;
const allText = [
  INSTALMENT_TEXT.summary([35, 35, 30]),
  INSTALMENT_TEXT.intakeBody,
  INSTALMENT_TEXT.linkInvalid,
  INSTALMENT_TEXT.linkWrongService,
  INSTALMENT_TEXT.dueNotice(2, 3, "N24,500"),
  ...INSTALMENT_TEXT.reminderLines(2, 3, "N24,500", "EC-00001"),
  INSTALMENT_TEXT.paidPart(2, 3, "N24,500"),
  INSTALMENT_TEXT.trustedSummary([35, 35, 30]),
  INSTALMENT_TEXT.trustedStandardSummary(45),
  INSTALMENT_TEXT.trustedHeading,
  INSTALMENT_TEXT.trustedLinkClosedHeading,
  INSTALMENT_TEXT.trustedLinkClosed,
  INSTALMENT_TEXT.trustedLinkUsedHeading,
  INSTALMENT_TEXT.trustedLinkUsed,
  INSTALMENT_TEXT.trustedLinkPayInstead,
  INSTALMENT_TEXT.trustedBody,
  INSTALMENT_TEXT.trustedLine("N24,500"),
  INSTALMENT_TEXT.trustedDueNotice("N24,500"),
  ...INSTALMENT_TEXT.trustedReminderLines("N24,500", "EC-00001"),
  INSTALMENT_TEXT.trustedEmailMismatch,
  INSTALMENT_TEXT.trustedLinkNeedsNoPayment,
].join(" ");
// Trusted links (8 Dec 2026): part 1 waits for Chapters 1 and 2, not for the start.
check(
  "trusted summary: part 1 before Chapters 1 and 2 open",
  INSTALMENT_TEXT.trustedSummary([35, 35, 30]) ===
    "35% before Chapters 1 and 2 are opened to you, 35% when Chapters 1 and 2 are ready, 30% before your complete project is released",
  INSTALMENT_TEXT.trustedSummary([35, 35, 30])
);
check(
  "trusted standard terms",
  INSTALMENT_TEXT.trustedStandardSummary(45) ===
    "45% before Chapters 1 and 2 are opened to you, 55% before your complete project is released"
);
check("client wording has no internal words", !banned.test(allText), allText.match(banned));

if (failures.length) {
  console.error(`check:instalments — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:instalments — all ${passed} checks pass`);
