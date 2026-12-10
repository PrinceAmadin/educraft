/**
 * The balance hold (10 Dec 2026, founder, from EC-00010): approved work that
 * waits only for the client's balance. The rules in src/lib/balance-hold.ts,
 * the stopped clock, the state machine's hand delivery, the download gate, the
 * board, and the wiring that keeps a held project out of active work. No
 * database, no network.
 *
 *   npm run check:balance-hold
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_COMPLETE_AFTER_DAYS,
  BALANCE_HOLD_STATUS,
  BALANCE_HOLD_TEXT,
  NOT_ACTIVE_WORK_STATUSES,
  autoCompleteDue,
  balanceHoldView,
  canDeliverWithoutBalance,
  holdDays,
  isBalanceHold,
  reminderDay,
  reminderDue,
  remindsClient,
} from "../src/lib/balance-hold";
import { PAUSE_TEXT, clockPause } from "../src/lib/pause-clock";
import { deadlineView, isFinishedStatus, rowAccent } from "../src/lib/project-display";
import { DELIVER_WITHOUT_BALANCE_REFUSAL, allowedTransitions, transitionRule, type TransitionCandidate } from "../src/lib/pipeline";
import { STATUS_META } from "../src/lib/status";
import { DEFAULT_EXPECTED_HOURS, EDITABLE_EXPECTATIONS, expectationSettingKey, resolveExpectedHours, stageFor, statusAge } from "../src/lib/operations/pipeline-stages";
import { WORKER_ACTIVE_STATUSES as OPS_WORKER_ACTIVE } from "../src/lib/operations/worker-performance";
import { WORKER_ACTIVE_STATUSES } from "../src/lib/worker-metrics";
import { deliverableGate } from "../src/lib/files/policy";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const DAY = 86_400_000;
const start = new Date("2026-12-10T12:00:00Z");
const day = (n: number) => new Date(start.getTime() + n * DAY);

// ── The hold is APPROVED ──
check("the hold is APPROVED", BALANCE_HOLD_STATUS === "APPROVED" && isBalanceHold("APPROVED"));
check("nothing else is the hold", !isBalanceHold("BALANCE_VERIFIED") && !isBalanceHold("SUBMITTED") && !isBalanceHold("DELIVERED"));
check("the hold is not active work", NOT_ACTIVE_WORK_STATUSES.includes("APPROVED"));
check("the hold is not finished either (its own tab)", !isFinishedStatus("APPROVED"));
check("staff read it as waiting for balance", STATUS_META.APPROVED.label === "Waiting for balance", STATUS_META.APPROVED.label);

// ── Reminder schedule: day 3, 7, 14, then every 14 days ──
check("reminder days", [1, 2, 3, 4, 5, 6].map(reminderDay).join(",") === "3,7,14,28,42,56", [1, 2, 3, 4, 5, 6].map(reminderDay));
check("no reminder on day 2", reminderDue(start, 0, day(2)) === null);
check("first reminder on day 3", reminderDue(start, 0, day(3)) === 1);
check("second waits for day 7", reminderDue(start, 1, day(6)) === null && reminderDue(start, 1, day(7)) === 2);
check("third on day 14", reminderDue(start, 2, day(14)) === 3);
check("fourth on day 28", reminderDue(start, 3, day(27)) === null && reminderDue(start, 3, day(28)) === 4);
check("a missed stretch sends one reminder, not a burst", reminderDue(start, 0, day(40)) === 1);
check("no reminder without a start", reminderDue(null, 0, day(30)) === null);
check("a part-day is not a day", holdDays(start, new Date(start.getTime() + 2.9 * DAY)) === 2);

const owing = { status: "APPROVED", balanceStatus: "Unpaid", isProBono: false, onPaymentPlan: false };
check("an unpaid balance is reminded", remindsClient(owing));
check("not once the client marked it paid (finance verifies)", !remindsClient({ ...owing, balanceStatus: "Paid" }));
check("not pro bono", !remindsClient({ ...owing, isProBono: true }));
check("not on an instalment plan (its own reminders)", !remindsClient({ ...owing, onPaymentPlan: true }));
check("not outside the hold", !remindsClient({ ...owing, status: "DELIVERED" }));

// ── Who may deliver before the balance ──
check("the CEO may deliver without the balance", canDeliverWithoutBalance("SUPER_ADMIN"));
check("the COO may", canDeliverWithoutBalance("COO") && canDeliverWithoutBalance("OPS_MANAGER"));
for (const role of ["CO_CEO_CFO", "HOG", "WORKER", "CLIENT", "AMBASSADOR", null]) check(`${role} may not`, !canDeliverWithoutBalance(role));

// ── The stopped clock ──
const pause = clockPause({ status: "APPROVED", deadlinePausedAt: start }, day(9));
check("the hold stops the clock", pause?.reason === "BALANCE" && pause.days === 9, pause);
check("its words", pause?.detail === PAUSE_TEXT.BALANCE && PAUSE_TEXT.BALANCE === "Waiting for the client's balance");
check("held even with no stamp (an older approval)", clockPause({ status: "APPROVED", deadlinePausedAt: null }, day(9))?.reason === "BALANCE");
const dv = deadlineView({ status: "APPROVED", internalDeadline: day(2), deadlinePausedAt: start }, day(20));
check("a held project is never overdue", dv.pause != null && dv.info.urgency !== "overdue", dv.info);
check("the deadline moves with the hold", dv.deadline?.getTime() === day(22).getTime(), dv.deadline);
check("its row is a wait, never red", rowAccent({ status: "APPROVED", internalDeadline: day(-30), deadlinePausedAt: start }) === "waiting");
check("and still a wait with no stamp", rowAccent({ status: "APPROVED", internalDeadline: day(-30), deadlinePausedAt: null }) === "waiting");

// ── The specialist is free ──
check("the hold does not keep a worker busy (worker-metrics)", !WORKER_ACTIVE_STATUSES.includes("APPROVED"));
check("nor in the operations workload", !OPS_WORKER_ACTIVE.includes("APPROVED"));

// ── The board: no expected time, never late ──
check("on the board under the balance stage", stageFor("APPROVED")?.key === "approved" && stageFor("APPROVED")?.label === "Waiting for balance");
check("no expected time", DEFAULT_EXPECTED_HOURS.APPROVED === null);
check("not editable in Settings", !EDITABLE_EXPECTATIONS.some((e) => e.status === "APPROVED"));
const expected = resolveExpectedHours({ [expectationSettingKey("APPROVED")]: "24" });
check("an old saved value is ignored", expected.APPROVED === null, expected.APPROVED);
check("a month in the hold is not late", statusAge(start, "APPROVED", expected, day(30)).tone === "normal");
check("a paid project not delivered still is", statusAge(start, "BALANCE_VERIFIED", expected, day(5)).tone !== "normal");

// ── The state machine ──
const base: TransitionCandidate = {
  status: "APPROVED",
  workerId: "w",
  workerAccepted: true,
  downpaymentStatus: "Verified",
  balanceStatus: "Unpaid",
  qaStatus: "Passed",
  projectTitle: "T",
  serviceId: "s",
  hasRequirementDetail: true,
  workerFileCount: 1,
  finalAwaitingRelease: false,
};
const deliver = transitionRule("APPROVED", "DELIVERED");
check("APPROVED can go straight to DELIVERED", deliver != null && allowedTransitions(base).some((r) => r.to === "DELIVERED"));
check("only through its own control", deliver?.external === true);
check("refused without the CEO/COO's hand delivery", deliver?.guard?.(base) === DELIVER_WITHOUT_BALANCE_REFUSAL);
check("refused while the complete document is not released", deliver?.guard?.({ ...base, deliveredOnTrust: true, finalAwaitingRelease: true }) != null);
check("allowed once delivered by hand", deliver?.guard?.({ ...base, deliveredOnTrust: true }) === null);
check("the paid path is unchanged", transitionRule("APPROVED", "BALANCE_VERIFIED")?.guard?.({ ...base, balanceStatus: "Verified" }) === null);

// ── The client's download ──
const delivered = { status: "DELIVERED", downpaymentStatus: "Verified", balanceStatus: "Unpaid" };
check("unpaid balance: the complete document stays locked", deliverableGate(true, "BALANCE", delivered).state === "locked");
check("delivered by hand: it opens", deliverableGate(true, "BALANCE", { ...delivered, deliveredOnTrustAt: start }).state === "open");
check("withheld stays withheld", deliverableGate(true, "WITHHELD", { ...delivered, deliveredOnTrustAt: start }).state === "locked");
check("refunded stays closed", deliverableGate(true, "BALANCE", { ...delivered, status: "REFUNDED", deliveredOnTrustAt: start }).state === "locked");
check("paid in full opens as before", deliverableGate(true, "BALANCE", { ...delivered, balanceStatus: "Verified" }).state === "open");

// ── Completed 30 quiet days after delivery ──
const after = { status: "DELIVERED", balanceHoldSince: start, deliveredAt: day(1), draftCorrections: 0 };
check(`completion waits ${AUTO_COMPLETE_AFTER_DAYS} days`, AUTO_COMPLETE_AFTER_DAYS === 30 && !autoCompleteDue({ ...after, now: day(30) }));
check("completed on day 30 after delivery", autoCompleteDue({ ...after, now: day(31) }));
check("not while corrections are open", !autoCompleteDue({ ...after, status: "SUPERVISOR_CORRECTIONS", now: day(90) }));
check("not while the client is writing corrections", !autoCompleteDue({ ...after, draftCorrections: 1, now: day(90) }));
check("only projects that went through the hold", !autoCompleteDue({ ...after, balanceHoldSince: null, now: day(90) }));
check("a re-delivery restarts the 30 days", !autoCompleteDue({ ...after, deliveredAt: day(60), now: day(80) }));

// ── What staff read ──
const view = balanceHoldView({ status: "APPROVED", balanceHoldSince: start, balanceStatus: "Unpaid", isProBono: false, onPaymentPlan: false }, 1, day(9));
check("the card's label", view?.label === `${BALANCE_HOLD_TEXT.title} · 9 days`, view?.label);
check("the next reminder day", view?.nextReminderDay === 7, view?.nextReminderDay);
check("no card outside the hold", balanceHoldView({ status: "DELIVERED", balanceHoldSince: start, balanceStatus: "Unpaid", isProBono: false, onPaymentPlan: false }, 0) === null);
check("no next reminder once marked paid", balanceHoldView({ status: "APPROVED", balanceHoldSince: start, balanceStatus: "Paid", isProBono: false, onPaymentPlan: false }, 2, day(9))?.nextReminderDay === null);
check("no emoji or dash separators in the words", !/[\u{1F300}-\u{1FAFF}]| — /u.test(JSON.stringify(BALANCE_HOLD_TEXT)));

// ── Wiring (read as source: these modules need the database) ──
const src = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const projects = src("src/lib/services/projects.ts");
check("Active excludes the hold", /view === "active"\) return \{ AND: \[\{ status: \{ notIn: \[\.\.\.FINISHED_STATUSES, \.\.\.NOT_ACTIVE_WORK_STATUSES\] \} \}/.test(projects));
check("the hold has its own list", projects.includes('if (view === "balance") return { AND: [{ status: BALANCE_HOLD_STATUS }'));
const openList = projects.slice(projects.indexOf("const OPEN_STATUSES"), projects.indexOf("];", projects.indexOf("const OPEN_STATUSES")));
check("the overdue filters skip the hold", !openList.includes('"APPROVED"') && openList.includes('"IN_PROGRESS"'));
check("entering the hold stops the clock and stamps it", projects.includes("const entersBalanceHold = to === \"APPROVED\" && !skipBalance;") && projects.includes("data.balanceHoldSince = now;"));
check("leaving it restarts the clock", projects.includes('(project.status === "AWAITING_CLIENT_INPUT" || isBalanceHold(project.status)) && project.deadlinePausedAt'));
check("a hold lifted back to it keeps the clock stopped", projects.includes('|| isBalanceHold(back)'));
check("finance's verify ends the hold", projects.includes("await afterBalanceCleared(project.id, changedById);"));
check("Paystack ends the hold", src("src/lib/services/paystack-payments.ts").includes("await afterBalanceCleared(project.id, null);"));
const tick = src("src/lib/services/finance/cashflow-tick.ts");
check("the tick reminds and completes", tick.includes("m.sendBalanceReminders(now)") && tick.includes("m.completeQuietDeliveries(now)"));
check("the specialist's Active list skips the hold", src("src/lib/services/worker-portal.ts").includes("status: { notIn: [...FINISHED_STATUSES, ...NOT_ACTIVE_WORK_STATUSES] }"));
check("the Command Center's active count skips the hold", src("src/lib/services/command-center/health.ts").includes("NOT: { status: BALANCE_HOLD_STATUS, balanceHoldSince: { lte: t } }"));
const service = src("src/lib/services/balance-hold.ts");
check("hand delivery checks the role", service.includes("canDeliverWithoutBalance(effectiveRole(actor.role))"));
check("hand delivery undoes its flag on failure", service.includes("await undo();"));
check("the route is CEO/COO only", src("src/app/api/admin/projects/[id]/deliver-without-balance/route.ts").includes('requireAdminRoles(["COO"])'));

console.log(`check:balance-hold — ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
if (failures.length) process.exit(1);
