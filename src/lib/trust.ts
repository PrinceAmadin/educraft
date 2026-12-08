/**
 * Started on trust (7 Dec 2026, the CEO's call): for someone he knows will pay
 * (church members, trusted friends), the CEO lets the whole pipeline start
 * before the downpayment. Nothing about the money changes: no commission is
 * owed and nobody is paid until the client actually pays, exactly as on any
 * order. The client keeps seeing an unpaid order (pay to start, no progress, no
 * updates) until they pay, or until the CEO chooses to show them something
 * (sharing the research, releasing a chapter) as usual.
 *
 * Pure: no DB. Proved by `npm run check:trust-start`.
 */

import type { ProjectStatus } from "@prisma/client";

export interface TrustFacts {
  status: ProjectStatus;
  isProBono: boolean;
  downpaymentStatus: string;
  topicDeposit?: boolean;
  startedOnTrustAt: Date | null;
  /** Started through a trusted link: the client knows, so nothing is hidden from them. */
  trustOpen?: boolean;
}

type ViewFacts = Pick<TrustFacts, "startedOnTrustAt" | "downpaymentStatus" | "isProBono" | "trustOpen">;

/** On trust and still unpaid: the work runs, the client sees an unpaid order. */
export function awaitingTrustPayment(p: Pick<TrustFacts, "startedOnTrustAt" | "downpaymentStatus" | "isProBono">): boolean {
  return !!p.startedOnTrustAt && !p.isProBono && p.downpaymentStatus !== "Verified";
}

export const TRUST_REASON_MIN = 5;

/** Why the CEO cannot start this order on trust (empty = he can). */
export function trustRefusals(p: TrustFacts, reason: string): string[] {
  const out: string[] = [];
  if (p.startedOnTrustAt) out.push(TRUST_TEXT.already);
  if (p.isProBono) out.push(TRUST_TEXT.proBono);
  if (p.topicDeposit) out.push(TRUST_TEXT.topicFirst);
  if (p.downpaymentStatus === "Verified") out.push(TRUST_TEXT.paid);
  else if (p.status !== "NEW") out.push(TRUST_TEXT.notNew);
  if (reason.trim().length < TRUST_REASON_MIN) out.push(TRUST_TEXT.reasonNeeded);
  return out;
}

/** The status the CLIENT is shown: an unpaid order until they pay, however far the work has gone. */
export function clientFacingStatus<S extends ProjectStatus>(p: ViewFacts & { status: S }): ProjectStatus {
  return awaitingTrustPayment(p) && !p.trustOpen ? "NEW" : p.status;
}

/** On trust, unpaid, and the client was NOT told (the CEO's quiet Start on trust): keep them in the dark. */
export function quietTrust(p: ViewFacts): boolean {
  return awaitingTrustPayment(p) && !p.trustOpen;
}

/** Client updates written after this moment stay hidden while the order is unpaid. */
export function hiddenUpdatesFrom(p: ViewFacts): Date | null {
  return quietTrust(p) ? p.startedOnTrustAt : null;
}

// ── Trusted payment links (8 Dec 2026) ──────────────────────────────────

export interface TrustedLinkInput {
  trusted: boolean;
  /** [] = the standard terms. */
  shares: readonly number[];
  clientEmail?: string | null;
  note?: string | null;
  role: string;
}

/** Why this link cannot be made as asked (empty = it can). Plan-share rules are checked separately. */
export function trustedLinkProblems(input: TrustedLinkInput): string[] {
  const out: string[] = [];
  if (!input.trusted) {
    if (input.shares.length === 0) out.push(TRUST_TEXT.linkStandardNeedsTrust);
    return out;
  }
  if (input.role !== "SUPER_ADMIN") out.push(TRUST_TEXT.linkCeoOnly);
  if (!input.clientEmail?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.clientEmail.trim())) out.push(TRUST_TEXT.linkEmailNeeded);
  if ((input.note ?? "").trim().length < TRUST_REASON_MIN) out.push(TRUST_TEXT.reasonNeeded);
  return out;
}

/** Every sentence staff read about it. The client never reads any of these. */
export const TRUST_TEXT = {
  button: "Start on trust",
  heading: "Start this order before payment?",
  explain:
    "Work starts now, before the downpayment: requirements, a specialist, research and every chapter, as if they had paid. The client keeps seeing an unpaid order until they pay, unless you share something with them. Nobody is owed or paid anything until they do.",
  risk: "If they never pay, the specialist's time and the AI spend on this report are lost. The specialist is only paid when the project completes, which needs the client's full payment.",
  reasonLabel: "Why this client (only you see this)",
  reasonPlaceholder: "e.g. a member of my church",
  confirm: "Start on trust",
  chip: "On trust · unpaid",
  chipPaid: "Was on trust",
  note: (name: string, reason: string) => `Started on trust by ${name} before any payment: ${reason}`,
  already: "This order is already started on trust.",
  proBono: "A pro bono order has nothing to pay.",
  topicFirst: "A topic package is started with Start the project for them first; it can then be started on trust.",
  paid: "The downpayment is already in.",
  notNew: "Only an order still waiting for its downpayment can be started on trust.",
  reasonNeeded: `Say why, in a few words (at least ${TRUST_REASON_MIN} characters).`,
  linkSwitch: "Trust this client",
  linkSwitchHelp:
    "No payment to start: the order is created and work begins as soon as they submit. Nobody is owed anything until they pay. Their chapters stay locked until the first part is in; research you share stays open to them.",
  linkCeoOnly: "Only the CEO can trust a client.",
  linkEmailNeeded: "A trusted link needs the client's email, so nobody else can use it.",
  linkStandardNeedsTrust: "Standard terms need no link. Choose 2 or 3 parts, or trust the client.",
  linkChip: "Trusted",
  chipOpen: "Trusted link · part 1 owed",
  linkNote: (name: string, reason: string) => `Ordered through a trusted link from ${name}, before any payment: ${reason}`,
  linkOpsMessage: (code: string, client: string) =>
    `${code}: ${client} ordered through a trusted link, so work starts before payment. Confirm the requirements and assign it as usual. Nothing is owed to anyone until they pay.`,
  opsTitle: "Order started on trust",
  opsMessage: (code: string) => `${code}: the CEO started this order before payment. Confirm the requirements and assign it as usual. The client has not paid and sees an unpaid order.`,
} as const;
