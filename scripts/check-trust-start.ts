/**
 * Started on trust (7 Dec 2026): the rules in src/lib/trust.ts and the one
 * pipeline guard they open. No database.
 *
 *   npm run check:trust-start
 */
import {
  TRUST_REASON_MIN,
  TRUST_TEXT,
  awaitingTrustPayment,
  clientFacingStatus,
  hiddenUpdatesFrom,
  quietTrust,
  trustRefusals,
  trustedLinkProblems,
  type TrustFacts,
} from "../src/lib/trust";
import { allowedTransitions, type TransitionCandidate } from "../src/lib/pipeline";
import { downpaymentDue } from "../src/lib/payment-rules";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const at = new Date("2026-12-07T10:00:00Z");
const unpaid: TrustFacts = { status: "NEW", isProBono: false, downpaymentStatus: "Unpaid", topicDeposit: false, startedOnTrustAt: null };
const reason = "A member of my church";

// ── Who may start ──
check("an unpaid new order can start on trust", trustRefusals(unpaid, reason).length === 0, trustRefusals(unpaid, reason));
check("a reason is required", trustRefusals(unpaid, "   ").length === 1);
check(`a reason of ${TRUST_REASON_MIN} characters is enough`, trustRefusals(unpaid, "x".repeat(TRUST_REASON_MIN)).length === 0);
check("not twice", trustRefusals({ ...unpaid, startedOnTrustAt: at }, reason).length > 0);
check("not a paid order", trustRefusals({ ...unpaid, downpaymentStatus: "Verified", status: "DOWNPAYMENT_VERIFIED" }, reason).length > 0);
check("not pro bono", trustRefusals({ ...unpaid, isProBono: true }, reason).length > 0);
check("not a topic package still at its topic stage", trustRefusals({ ...unpaid, topicDeposit: true }, reason).length > 0);
check("not an order already past NEW", trustRefusals({ ...unpaid, status: "ON_HOLD" }, reason).length > 0);

// ── While unpaid ──
const trusted = { ...unpaid, status: "IN_PROGRESS" as const, startedOnTrustAt: at };
check("awaiting payment while on trust and unpaid", awaitingTrustPayment(trusted));
check("the client sees an unpaid order", clientFacingStatus(trusted) === "NEW");
check("the client is asked to pay, as on any new order", downpaymentDue({ ...trusted, status: clientFacingStatus(trusted), downpaymentAmount: 31_500, balanceStatus: "Unpaid", balanceAmount: 38_500 }));
check("updates from the trust date are hidden", hiddenUpdatesFrom(trusted)?.getTime() === at.getTime());

// ── Once paid ──
const paid = { ...trusted, downpaymentStatus: "Verified" };
check("no longer awaiting once paid", !awaitingTrustPayment(paid));
check("the client then sees the real status", clientFacingStatus(paid) === "IN_PROGRESS");
check("…and every update", hiddenUpdatesFrom(paid) === null);
check("an ordinary order is never masked", clientFacingStatus({ ...unpaid, status: "ASSIGNED" }) === "ASSIGNED");
check("pro bono is never masked", !awaitingTrustPayment({ ...trusted, isProBono: true }));

// ── The pipeline guard ──
const candidate: TransitionCandidate = {
  status: "NEW",
  workerId: null,
  workerAccepted: false,
  downpaymentStatus: "Unpaid",
  balanceStatus: "Unpaid",
  qaStatus: null,
  projectTitle: "A title",
  serviceId: "svc",
  hasRequirementDetail: true,
  workerFileCount: 0,
};
const guardOf = (c: TransitionCandidate) => allowedTransitions(c).find((r) => r.to === "DOWNPAYMENT_VERIFIED")?.guard?.(c) ?? null;
check("an unpaid order is still blocked at the first step", guardOf(candidate) !== null);
check("a trusted one passes it", guardOf({ ...candidate, startedOnTrust: true }) === null);
check("a paid one passes it as before", guardOf({ ...candidate, downpaymentStatus: "Verified" }) === null);

// ── Trusted payment links (8 Dec 2026) ──
const open = { ...trusted, trustOpen: true };
check("a trusted-link order still awaits payment", awaitingTrustPayment(open));
check("…but the client sees the real status", clientFacingStatus(open) === "IN_PROGRESS");
check("…and every update", hiddenUpdatesFrom(open) === null);
check("…and is not a quiet trust (bells and emails go out)", !quietTrust(open));
check("the CEO's Start on trust stays quiet", quietTrust(trusted));
const link = { trusted: true, shares: [35, 35, 30], clientEmail: "client@example.com", note: "my church member", role: "SUPER_ADMIN" };
check("the CEO makes a trusted link", trustedLinkProblems(link).length === 0);
check("the COO cannot", trustedLinkProblems({ ...link, role: "COO" }).includes(TRUST_TEXT.linkCeoOnly));
check("a trusted link needs the client's email", trustedLinkProblems({ ...link, clientEmail: "" }).includes(TRUST_TEXT.linkEmailNeeded));
check("…a real one", trustedLinkProblems({ ...link, clientEmail: "not-an-email" }).includes(TRUST_TEXT.linkEmailNeeded));
check("a trusted link needs a reason", trustedLinkProblems({ ...link, note: "ok" }).includes(TRUST_TEXT.reasonNeeded));
check("standard terms on a trusted link", trustedLinkProblems({ ...link, shares: [] }).length === 0);
check("standard terms without trust are refused", trustedLinkProblems({ ...link, trusted: false, shares: [] }).includes(TRUST_TEXT.linkStandardNeedsTrust));
check("an ordinary plan link needs none of it", trustedLinkProblems({ trusted: false, shares: [35, 35, 30], role: "COO" }).length === 0);

if (failures.length) {
  console.log(`${failures.length} check(s) failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`Started-on-trust rules: ${passed} checks passed.`);
