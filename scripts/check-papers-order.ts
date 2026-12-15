/**
 * Papers added to a report (15 Dec 2026): the price, who may add them and on
 * what terms, the one payment when they are ready, and what the client reads.
 * No database.
 *
 *   npm run check:papers-order
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { amountOwedAtHold } from "../src/lib/balance-hold";
import { clientProgress } from "../src/lib/client-progress";
import { deliverableGate } from "../src/lib/files/policy";
import { MAX_PAPERS } from "../src/lib/publication-pricing";
import { PAPERS_ORDER_TEXT, papersOrderPrice, papersOrderProblems, payOnceUnsettled, paysOnce, reportReadyForPapers } from "../src/lib/publication/papers-order-rules";
import { createProjectSchema } from "../src/lib/validations/projects";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

// ── Price: the ladder, never the outside-report premium ──
const prices = [1, 2, 3, 4, 5, 6].map((n) => papersOrderPrice(n, 20_000));
check("1 to 6 papers", prices.join() === "20000,37000,52000,65000,78000,91000", prices);
check("the ladder follows the first paper's price", papersOrderPrice(3, 40_000) === 104_000);

// ── Who, and on what terms ──
const ask = (o: Partial<Parameters<typeof papersOrderProblems>[0]>) => papersOrderProblems({ papers: 3, payment: "standard", role: "COO", ...o });
check("the COO adds papers on normal terms", ask({}).length === 0);
check("the COO cannot let a client pay later", ask({ payment: "when_ready", reason: "A good reason" })[0] === PAPERS_ORDER_TEXT.ceoOnly);
check("the CEO can", ask({ payment: "when_ready", reason: "A good reason", role: "SUPER_ADMIN" }).length === 0);
check("the CEO says why", ask({ payment: "when_ready", reason: "  ", role: "SUPER_ADMIN" })[0] === PAPERS_ORDER_TEXT.reasonNeeded);
for (const papers of [0, -1, 1.5, MAX_PAPERS + 1]) check(`${papers} papers is refused`, ask({ papers }).length === 1);

// ── The report must be final before a paper is written from it ──
for (const s of ["APPROVED", "BALANCE_VERIFIED", "DELIVERED", "COMPLETED"]) check(`papers may be written once the report is ${s}`, reportReadyForPapers(s));
for (const s of ["IN_PROGRESS", "SUBMITTED", "IN_QA_REVIEW", "REVISION_NEEDED", "CANCELLED"]) check(`not while it is ${s}`, !reportReadyForPapers(s));

// ── Paid once ──
const once = { isProBono: false, trustOpen: true, startedOnTrustAt: new Date(), downpaymentAmount: 52_000, balanceAmount: 0 };
const state = (o: object = {}) => ({ ...once, downpaymentStatus: "Unpaid", balanceStatus: "Unpaid", status: "APPROVED", ...o });
check("one payment, no balance, started on trust", paysOnce(once));
check("a trusted link with a balance is not paid once", !paysOnce({ ...once, balanceAmount: 28_600 }));
check("an ordinary order with no balance is not", !paysOnce({ ...once, startedOnTrustAt: null }) && !paysOnce({ ...once, trustOpen: false }));
check("nor is pro bono", !paysOnce({ ...once, isProBono: true }));
check("unpaid: nothing to settle", !payOnceUnsettled(state()));
check("marked paid, not verified: nothing to settle", !payOnceUnsettled(state({ downpaymentStatus: "Paid" })));
check("verified at the hold: settle and deliver", payOnceUnsettled(state({ downpaymentStatus: "Verified" })));
check("verified early: settle the empty balance", payOnceUnsettled(state({ downpaymentStatus: "Verified", status: "IN_PROGRESS" })));
check("settled early: a second run does nothing", !payOnceUnsettled(state({ downpaymentStatus: "Verified", balanceStatus: "Verified", status: "IN_PROGRESS" })));
check("settled and delivered: a second run does nothing", !payOnceUnsettled(state({ downpaymentStatus: "Verified", balanceStatus: "Verified", status: "DELIVERED" })));
check("settled but left at the hold: picked up again", payOnceUnsettled(state({ downpaymentStatus: "Verified", balanceStatus: "Verified" })));

// ── What is owed, and the lock ──
check("the reminder asks for the full amount, never nothing", amountOwedAtHold(state()) === 52_000);
check("an ordinary hold still asks for its balance", amountOwedAtHold({ downpaymentStatus: "Verified", downpaymentAmount: 23_400, balanceStatus: "Unpaid", balanceAmount: 28_600 }) === 28_600);
check("nothing owed once paid", amountOwedAtHold(state({ downpaymentStatus: "Verified", balanceStatus: "Verified" })) === 0);
check("the papers are locked until paid", deliverableGate(true, "BALANCE", state()).state === "locked");
check("and open once settled", deliverableGate(true, "BALANCE", state({ downpaymentStatus: "Verified", balanceStatus: "Verified" })).state === "open");

// ── What the client reads ──
const progress = (status: "DOWNPAYMENT_VERIFIED" | "IN_PROGRESS" | "APPROVED") =>
  clientProgress({ payOnce: true, status, isProBono: false, downpaymentStatus: "Unpaid", balanceStatus: "Unpaid", research: "none" });
check("no payment is claimed before one is made", !/payment received/i.test(progress("DOWNPAYMENT_VERIFIED").headline), progress("DOWNPAYMENT_VERIFIED").headline);
check("no downpayment step", !progress("IN_PROGRESS").steps.some((s) => s.key === "payment"));
const due = progress("APPROVED");
check("asked to pay when ready", due.headline === PAPERS_ORDER_TEXT.client.ready && due.steps.some((s) => s.state === "current" && s.label === PAPERS_ORDER_TEXT.client.stepDue), due);
const c = PAPERS_ORDER_TEXT.client;
const read: string[] = [...(Object.values(c) as unknown[]).filter((v): v is string => typeof v === "string"), c.whenReady(3, "EC-1", "₦52,000"), c.standardNow(3, "EC-1", "₦1"), c.standardLater(3, "EC-1"), ...c.reminderLines("₦1"), c.reminderMessage("EC-1", "₦1")];
check("no internal words reach the client", !read.some((t) => /\b(AI|Claude|automat|balance|downpayment|trust)/i.test(t)), read.filter((t) => /\b(AI|Claude|automat|balance|downpayment|trust)/i.test(t)));

// ── New project form ──
const form = { clientMode: "existing", clientId: "c", serviceId: "s", projectTitle: "Three papers" };
check("the form takes a number of papers", createProjectSchema.safeParse({ ...form, papers: 3 }).success && createProjectSchema.safeParse(form).success);
check("and refuses too many", !createProjectSchema.safeParse({ ...form, papers: MAX_PAPERS + 1 }).success);

// ── Wiring ──
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
check("finance's Verify settles it", /leg === "downpayment"\) await settlePayOnce/.test(src("src/lib/services/projects.ts")));
check("so does the online payment", /leg === "downpayment"\) await settlePayOnce/.test(src("src/lib/services/paystack-payments.ts")));
check("and the tick catches a lost call", src("src/app/api/internal/orchestrator/tick/route.ts").includes("settleMissedPayOnce()"));
check("the route admits the COO", src("src/app/api/admin/projects/[id]/papers-order/route.ts").includes('requireAdminRoles(["COO"])'));
check("a paper is refused until its report is approved", src("src/lib/publication/paper-run.ts").includes("REPORT_NOT_APPROVED"));

console.log(`${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
