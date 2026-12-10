/**
 * Proves the topic and scope change rules with no database (10 Dec 2026):
 *
 *   npm run check:topic-change
 *
 * The fee table (defaults, parsing, validation), the four kinds' quotes (the
 * free refinement, a second one charged as a small expansion, an expansion that
 * cannot be quoted until the CEO sets it, a reduction never refunded, a new
 * topic's restart fee by chapters written, lowered by reuse, its downpayment
 * share of the new total), the express fee never charged on, pro bono, the kind
 * suggestion, the chapter scan, the default chapters, the order of steps, and
 * the specialist's note.
 */
import {
  DEFAULT_TOPIC_CHANGE_FEES,
  TOPIC_CHANGE_TEXT,
  acceptRefusal,
  aimCore,
  applyRefusal,
  cancelRefusal,
  chapterNote,
  defaultChapters,
  objectiveCore,
  parseTopicChangeFees,
  quoteTopicChange,
  restartPercent,
  scanChapters,
  shiftDate,
  suggestKind,
  validateTopicChangeFees,
  type QuoteInput,
  type TopicChangeFees,
} from "../src/lib/topic-change/rules";

const failures: string[] = [];
let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ── The fee table ───────────────────────────────────────────────────────────
const d = DEFAULT_TOPIC_CHANGE_FEES;
check("default: one free refinement", d.freeRefinements === 1);
check("default: expansion fees are not set (the CEO sets them)", d.expandSmallPercent === null && d.expandLargePercent === null);
check("default: restart 10/25/40 after 1/3/5 chapters", JSON.stringify(d.restart) === JSON.stringify([{ afterChapters: 1, percent: 10 }, { afterChapters: 3, percent: 25 }, { afterChapters: 5, percent: 40 }]));
check("parse: nothing stored = the default", parseTopicChangeFees(null) === d);
check("parse: broken JSON = the default", parseTopicChangeFees("{oops") === d);
const set: TopicChangeFees = { ...d, expandSmallPercent: 10, expandLargePercent: 25 };
check("parse: round trip", JSON.stringify(parseTopicChangeFees(JSON.stringify(set))) === JSON.stringify(set));
check("parse: an impossible percent is dropped", parseTopicChangeFees(JSON.stringify({ ...set, expandSmallPercent: -5 })).expandSmallPercent === null);
check("parse: steps sorted", parseTopicChangeFees(JSON.stringify({ ...set, restart: [{ afterChapters: 5, percent: 40 }, { afterChapters: 1, percent: 10 }] })).restart[0].afterChapters === 1);
check("validate: the default is valid", validateTopicChangeFees(d).length === 0, validateTopicChangeFees(d));
check("validate: large must cost more than small", validateTopicChangeFees({ ...d, expandSmallPercent: 20, expandLargePercent: 10 }).length === 1);
check("validate: each restart step costs more", validateTopicChangeFees({ ...d, restart: [{ afterChapters: 1, percent: 30 }, { afterChapters: 3, percent: 20 }] }).length === 1);
check("validate: at least one step", validateTopicChangeFees({ ...d, restart: [] }).length >= 1);
check("validate: free refinements 0-5", validateTopicChangeFees({ ...d, freeRefinements: 9 }).length === 1);

check("restart: 0 chapters = 0%", restartPercent(0, d.restart) === 0);
check("restart: 1 chapter = 10%", restartPercent(1, d.restart) === 10);
check("restart: 2 chapters = 10%", restartPercent(2, d.restart) === 10);
check("restart: 3 chapters = 25%", restartPercent(3, d.restart) === 25);
check("restart: 4 chapters = 25%", restartPercent(4, d.restart) === 25);
check("restart: 5 chapters = 40%", restartPercent(5, d.restart) === 40);

// ── Quotes ──────────────────────────────────────────────────────────────────
const base: QuoteInput = {
  kind: "REFINE",
  price: 70_000,
  expressSurcharge: null,
  discountAmount: 0,
  moneyIn: 31_500,
  downpaymentPercentage: 45,
  freeRefinementsUsed: 0,
  chaptersDone: 3,
  reusePercent: 0,
  fees: set,
  isProBono: false,
};
const q = (over: Partial<QuoteInput>) => quoteTopicChange({ ...base, ...over });

const refine = q({});
check("refine: the first is free", refine.ok && refine.free && refine.fee === 0 && refine.priceAfter === 70_000, refine);
const refine2 = q({ freeRefinementsUsed: 1 });
check("refine: the second is charged as a small expansion (10% = ₦7,000)", refine2.ok && !refine2.free && refine2.chargedAsExpansion && refine2.fee === 7_000, refine2);
const refine2Unset = q({ freeRefinementsUsed: 1, fees: d });
check("refine: a second one cannot be quoted before the CEO sets the fees", !refine2Unset.ok && refine2Unset.error.includes(TOPIC_CHANGE_TEXT.expandNotSet));
check("refine: no free ones in the table = charged at once", (() => { const r = q({ fees: { ...set, freeRefinements: 0 } }); return r.ok && r.fee === 7_000; })());

const small = q({ kind: "EXPAND", expandSize: "SMALL" });
const large = q({ kind: "EXPAND", expandSize: "LARGE" });
check("expand small: 10% = ₦7,000, price ₦77,000", small.ok && small.fee === 7_000 && small.priceAfter === 77_000, small);
check("expand large: 25% = ₦17,500", large.ok && large.fee === 17_500 && large.priceAfter === 87_500, large);
check("expand: no top-up demanded (the fee joins the balance)", small.ok && small.requiredPaid === 0 && small.topUpDue === 0);
check("expand: not quoted before the CEO sets the fees", (() => { const r = q({ kind: "EXPAND", expandSize: "SMALL", fees: d }); return !r.ok && r.error === TOPIC_CHANGE_TEXT.expandNotSet; })());
check("expand: express fee never charged on (base ₦60,000 of ₦70,000)", (() => { const r = q({ kind: "EXPAND", expandSize: "SMALL", expressSurcharge: 10_000 }); return r.ok && r.fee === 6_000; })());
check("expand: rounded to ₦100", (() => { const r = q({ kind: "EXPAND", expandSize: "SMALL", price: 65_550 }); return r.ok && r.fee % 100 === 0 && r.fee === 6_600; })());

const reduce = q({ kind: "REDUCE" });
check("reduce: no fee, no refund (price unchanged)", reduce.ok && reduce.fee === 0 && reduce.priceAfter === 70_000 && !reduce.free);

const replace = q({ kind: "REPLACE" });
check("replace after Ch 1-3: 25% = ₦17,500, total ₦87,500", replace.ok && replace.fee === 17_500 && replace.priceAfter === 87_500, replace);
check("replace: 45% of the new total before it starts (₦39,375), ₦7,875 to go", replace.ok && replace.requiredPaid === 39_375 && replace.topUpDue === 7_875, replace);
check("replace: the client owes ₦56,000 from now (the worked example)", replace.ok && replace.priceAfter - base.moneyIn === 56_000);
const reuse = q({ kind: "REPLACE", reusePercent: 40 });
check("replace: 40% reusable lowers 25% to 15% = ₦10,500", reuse.ok && reuse.feePercent === 15 && reuse.fee === 10_500, reuse);
check("replace: 100% reusable = no fee", (() => { const r = q({ kind: "REPLACE", reusePercent: 100 }); return r.ok && r.fee === 0; })());
check("replace: before any chapter = no restart fee", (() => { const r = q({ kind: "REPLACE", chaptersDone: 0 }); return r.ok && r.fee === 0; })());
check("replace after Ch 1-5: 40%", (() => { const r = q({ kind: "REPLACE", chaptersDone: 5 }); return r.ok && r.fee === 28_000; })());
check("replace: already paid enough = nothing to top up", (() => { const r = q({ kind: "REPLACE", moneyIn: 70_000 }); return r.ok && r.topUpDue === 0; })());
check("replace: the coupon discount stays the client's (45% of price - discount)", (() => { const r = q({ kind: "REPLACE", discountAmount: 7_500 }); return r.ok && r.requiredPaid === Math.round((87_500 - 7_500) * 0.45); })());
check("pro bono: every change is free", (() => { const r = q({ kind: "REPLACE", isProBono: true }); return r.ok && r.fee === 0 && r.free && r.requiredPaid === 0; })());

// ── The suggestion ──────────────────────────────────────────────────────────
const s1 = suggestKind(
  "Effect of social media on students' academic performance",
  "Effect of TikTok use on the academic performance of undergraduate students in University of Benin"
);
check("suggest: a sharper wording of the same study = REFINE", s1.kind === "REFINE", s1);
const s2 = suggestKind("Design and construction of a solar powered water pump", "Assessment of customer satisfaction in Nigerian deposit money banks");
check("suggest: a different study = REPLACE", s2.kind === "REPLACE", s2);

// ── The scan ────────────────────────────────────────────────────────────────
const oldTitle = "Effect of social media on students' academic performance";
const aim = "The aim of this study is to examine the effect of social media on the academic performance of students.";
const objectives = ["To determine how often students use social media.", "To assess the relationship between social media use and grades."];
check("aim core strips the opening", aimCore(aim) === "examine the effect of social media on the academic performance of students", aimCore(aim));
check("objective core strips 'to'", objectiveCore(objectives[0]) === "determine how often students use social media");
const scan = scanChapters(
  [
    { chapter: 1, text: `This study on the “Effect of Social Media on Students’ Academic Performance” ... ${aim} The objectives are: i. ${objectives[0]} ii. ${objectives[1]}` },
    { chapter: 2, text: "Theoretical framework: uses and gratifications theory. Effect of social media on students' academic performance has been studied." },
    { chapter: 3, text: "Research design: descriptive survey." },
  ],
  { title: oldTitle, aim, objectives }
);
check("scan: Chapter One holds the title, aim and both objectives (curly quotes ignored)", scan[0].title === 1 && scan[0].aim === 1 && scan[0].objectives === 2, scan[0]);
check("scan: Chapter Two holds the title once", scan[1].title === 1 && scan[1].aim === 0, scan[1]);
check("scan: Chapter Three holds nothing", scan[2].title + scan[2].aim + scan[2].objectives === 0, scan[2]);
check("default chapters: a refinement goes where the old wording is (1, 2)", JSON.stringify(defaultChapters("REFINE", [1, 2, 3], scan)) === "[1,2]");
check("default chapters: a refinement always includes Chapter One", JSON.stringify(defaultChapters("REFINE", [1, 2, 3], [])) === "[1]");
check("default chapters: an expansion takes every written chapter", JSON.stringify(defaultChapters("EXPAND", [3, 1, 2], scan)) === "[1,2,3]");
check("default chapters: a new topic takes every written chapter", JSON.stringify(defaultChapters("REPLACE", [1, 2, 3], scan)) === "[1,2,3]");

// ── The order of steps ──────────────────────────────────────────────────────
const st = (over: Partial<Parameters<typeof applyRefusal>[0]>) => ({ status: "QUOTED" as const, kind: "REFINE" as const, fee: 0, requiredPaid: 0, onTrust: false, ...over });
check("accept: a quote can be accepted", acceptRefusal(st({})) === null);
check("accept: not twice", acceptRefusal(st({ status: "ACCEPTED" })) !== null);
check("accept: not once cancelled", acceptRefusal(st({ status: "CANCELLED" })) !== null);
check("apply: a free change applies straight from its quote", applyRefusal(st({}), 0) === null);
check("apply: a charged change waits for acceptance", applyRefusal(st({ fee: 7_000 }), 0) !== null);
check("apply: an accepted expansion applies", applyRefusal(st({ status: "ACCEPTED", kind: "EXPAND", fee: 7_000 }), 31_500) === null);
check("apply: a new topic waits for its top-up", applyRefusal(st({ status: "ACCEPTED", kind: "REPLACE", fee: 17_500, requiredPaid: 39_375 }), 31_500)?.includes("₦7,875") === true);
check("apply: a new topic paid up applies", applyRefusal(st({ status: "ACCEPTED", kind: "REPLACE", fee: 17_500, requiredPaid: 39_375 }), 39_375) === null);
check("apply: a new topic on trust applies unpaid", applyRefusal(st({ status: "ACCEPTED", kind: "REPLACE", fee: 17_500, requiredPaid: 39_375, onTrust: true }), 31_500) === null);
check("apply: not twice", applyRefusal(st({ status: "DONE" }), 0) !== null);
check("cancel: an open change can be cancelled", cancelRefusal({ status: "QUOTED" }) === null && cancelRefusal({ status: "ACCEPTED" }) === null);
check("cancel: an applied change cannot", cancelRefusal({ status: "DONE" }) !== null);
const t0 = new Date("2026-12-10T10:00:00Z");
check("dates move by the extra days", shiftDate(t0, 5)?.toISOString() === "2026-12-15T10:00:00.000Z");
check("dates: none stays none", shiftDate(null, 5) === null && shiftDate(t0, 0) === t0);

// ── The specialist's note ───────────────────────────────────────────────────
const note = chapterNote({
  kind: "REFINE",
  number: 1,
  oldTitle,
  newTitle: "Effect of TikTok use on the academic performance of undergraduate students",
  aimChanged: true,
  objectivesChanged: false,
  supervisorNote: "Make the topic specific to TikTok, approved on WhatsApp.",
  instructions: "Keep the literature.",
  impact: scan[0],
});
check("note: names the new and old title", note.includes("New title:") && note.includes("(was "));
check("note: counts the title in the chapter", note.includes("appears 1 time(s)"));
check("note: says the aim changed", note.includes("The aim changed"));
check("note: carries the supervisor's words and the COO's", note.includes("Supervisor: Make the topic") && note.includes("COO: Keep the literature."));
check("note: a new topic asks for a rewrite", chapterNote({ kind: "REPLACE", number: 2, oldTitle, newTitle: "x".repeat(20), aimChanged: false, objectivesChanged: false, supervisorNote: "New topic approved.", instructions: null, impact: null }).includes("Rewrite this chapter"));

if (failures.length) {
  console.error(`check:topic-change — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check:topic-change — all ${passed} checks passed`);
