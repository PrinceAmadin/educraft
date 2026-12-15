/**
 * Papers added to a report HQ is already writing (15 Dec 2026, founder, from
 * EC-00032): one linked publication order, priced on the report's own ladder
 * (never the outside-report premium), paid either the normal way or once, when
 * the papers are ready.
 *
 * "Pay once" is a trusted start (src/lib/trust.ts) with no second leg: the whole
 * price sits on the first payment and the balance is zero. So everything that
 * asks "is this paid?" has to ask about the first payment, and once it is in
 * the empty balance is settled for the order to be delivered
 * (services/publication/settle-pay-once.ts).
 *
 * Pure: no DB. Proved by `npm run check:papers-order`.
 */

import { PARENT_READY_STATUSES } from "@/lib/cart";
import { intakeBasePrice } from "@/lib/chapter-pricing";
import { MAX_PAPERS, PUBLICATION_SERVICE_CODE, paperCountLabel } from "@/lib/publication-pricing";
import { TRUST_REASON_MIN } from "@/lib/trust";

export type PapersPayment = "standard" | "when_ready";

/** What these papers cost: the publication ladder, with no outside-report premium (the report is ours). */
export function papersOrderPrice(papers: number, firstPaperPrice: number): number {
  return intakeBasePrice({ serviceCode: PUBLICATION_SERVICE_CODE, basePrice: firstPaperPrice, variantAddon: 0, papers });
}

/** The report's chapters are final enough to draw a paper from. */
export function reportReadyForPapers(status: string): boolean {
  return (PARENT_READY_STATUSES as readonly string[]).includes(status);
}

/** Why these papers cannot be added as asked (empty = they can). */
export function papersOrderProblems(input: { papers: number; payment: PapersPayment; reason?: string | null; role: string }): string[] {
  const out: string[] = [];
  if (!Number.isInteger(input.papers) || input.papers < 1 || input.papers > MAX_PAPERS) out.push(PAPERS_ORDER_TEXT.badCount);
  if (input.payment === "when_ready") {
    if (input.role !== "SUPER_ADMIN") out.push(PAPERS_ORDER_TEXT.ceoOnly);
    if ((input.reason ?? "").trim().length < TRUST_REASON_MIN) out.push(PAPERS_ORDER_TEXT.reasonNeeded);
  }
  return out;
}

export interface PayOnceFacts {
  isProBono: boolean;
  trustOpen: boolean;
  startedOnTrustAt: Date | string | null;
  downpaymentAmount: number;
  balanceAmount: number;
}

/** An order paid in one payment, when it is ready: started on trust with nothing on the balance. */
export function paysOnce(p: PayOnceFacts): boolean {
  return !p.isProBono && p.trustOpen && p.startedOnTrustAt != null && p.downpaymentAmount > 0 && p.balanceAmount === 0;
}

/** The one payment is in and its empty balance still has to be settled. */
export function payOnceUnsettled(p: PayOnceFacts & { downpaymentStatus: string; balanceStatus: string; status: string }): boolean {
  return paysOnce(p) && p.downpaymentStatus === "Verified" && (p.balanceStatus !== "Verified" || p.status === "APPROVED");
}

export const PAPERS_ORDER_TEXT = {
  button: "Add papers",
  heading: "Add papers from this report",
  explain: "This makes a publication order of its own, linked to this report. The client sees it on their dashboard and pays for it separately.",
  countLabel: "How many papers",
  paymentLabel: "When the client pays",
  standard: (percent: number) => `${percent}% to start, the rest when the papers are approved`,
  standardHelp: "If this report is not approved yet, the client is asked for the first payment once it is.",
  whenReady: "Pay once, when the papers are ready",
  whenReadyHelp: "Nothing is paid now. The papers stay locked until the full amount is in, and nobody is owed anything until then.",
  reasonLabel: "Why this client can pay later (only staff see this)",
  confirm: (papers: number) => `Add ${paperCountLabel(papers)}`,
  writingWaits: "The papers can be written once this report is approved, so they use its final chapters.",
  badCount: `Choose between 1 and ${MAX_PAPERS} papers.`,
  ceoOnly: "Only the CEO can let a client pay once, when the papers are ready.",
  reasonNeeded: `Say why, in a few words (at least ${TRUST_REASON_MIN} characters).`,
  notReport: "Papers are added to a report. This project is not one.",
  closed: "This report is closed, so nothing can be added to it.",
  serviceMissing: "The publication service is not in the catalogue yet. Add it on Settings > Services first.",
  serviceOff: "The publication service is switched off. Switch it on in Settings > Services first.",
  waiting: (code: string) => `This report already has a papers order that is not paid for (${code}). Wait for its payment, or cancel it first.`,
  reportNotApproved: (code: string) => `${code} is not approved yet. Papers are written from its final chapters, so approve the report first.`,
  orderTitle: (papers: number, title: string) => `${paperCountLabel(papers)} from: ${title}`.slice(0, 300),
  instructions: (papers: number, code: string) => `${paperCountLabel(papers)} drawn from ${code}.`,
  trustNote: (name: string, reason: string) => `Papers started by ${name} before payment; the client pays once, when they are ready: ${reason}`,
  opsTitle: "Papers added to a report",
  opsMessage: (code: string, report: string, papers: number) => `${code}: ${paperCountLabel(papers)} from ${report}. Confirm the requirements and assign it. It can be written once ${report} is approved.`,
  deliverRefused: "This client pays once, when the papers are ready, and has paid nothing yet. It is delivered as soon as the payment is in.",
  settledNote: "Paid in full in one payment: no balance to collect",
  chip: "Pays once, when ready · unpaid",
  holdOwed: "Amount owed",
  holdTitle: "Waiting for the client's payment",
  // What the client reads.
  fromReport: (code: string) => `From your report ${code}`,
  listHeading: "Papers from this report",
  client: {
    title: "Papers added to your account",
    standardNow: (papers: number, report: string, amount: string) => `We've added ${paperCountLabel(papers)} from your report ${report}. Pay ${amount} to start.`,
    standardLater: (papers: number, report: string) => `We've added ${paperCountLabel(papers)} from your report ${report}. You can pay to start once that report is approved.`,
    whenReady: (papers: number, report: string, amount: string) => `We've added ${paperCountLabel(papers)} from your report ${report}. You pay ${amount} once, when they are ready.`,
    cta: "Open my dashboard",
    reviewing: "We're reviewing what your papers need.",
    ready: "Your papers are ready. Pay to unlock them.",
    step: "Payment",
    stepDue: "Payment due",
    stepDetail: "Pay to unlock your papers",
    payHeading: "Pay for your papers",
    payReady: "Your papers passed our quality check. Your payment unlocks them.",
    payEarly: "You pay once, when your papers are ready. You can pay earlier if you like.",
    payButton: (amount: string) => `Pay ${amount} to unlock your papers`,
    nextAction: "Pay to unlock your papers",
    locked: "Pay for your papers to download",
    notReady: "Not ready yet · downloads once it is ready and paid for",
    payLink: "Pay now",
    leg: "Full payment",
    reminderTitle: "Your papers are ready",
    reminderMessage: (code: string, amount: string) => `${code} is finished. Pay ${amount} to receive your papers.`,
    reminderLines: (amount: string) => [
      `Your papers are finished and have passed our quality check. Pay ${amount} and they are delivered to you straight away.`,
      "You can pay from the Payments tab of your dashboard.",
    ],
  },
} as const;
