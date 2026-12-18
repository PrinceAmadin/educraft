import { REGISTRATION_TEXT } from "@/lib/registration/rules";
import { waitingLineHold } from "@/lib/cart";
import { PUBLICATION_SERVICE_CODE, isPublicationService } from "@/lib/publication-pricing";
import { PAPERS_ORDER_TEXT, paysOnce } from "@/lib/publication/papers-order-rules";
import type { Prisma, ProjectStatus, TopicStage, RegistrationStage } from "@prisma/client";
import { awaitingTrustPayment, clientFacingStatus, hiddenUpdatesFrom } from "@/lib/trust";
import { INSTALMENT_TEXT, isDue, planOf } from "@/lib/finance/instalment-rules";
import { instalmentNumbersFor, progressFor, receiptPartLabel } from "@/lib/services/finance/instalments";
import { isFinishedWork } from "@/lib/deliverables";
import { db } from "@/lib/db";
import type { ClientScope } from "@/lib/api";
import {
  CLIENT_PAUSE_SELECT,
  clientPauseState,
  clientProgress,
  deliveryCountdown,
  type ClientProgress,
  type DataPauseState,
  type DeliveryCountdown,
} from "@/lib/client-progress";
import { formattingWorkLabel } from "@/lib/formatting/tier-copy";
import { balancePayable, downpaymentDue } from "@/lib/payment-rules";
import { resyncPaystackReference } from "@/lib/services/paystack-payments";
import { ensureDeliverables } from "@/lib/services/deliverables";
import { deliverableGate, type LockReason } from "@/lib/files/policy";
import { notReadyHint } from "@/lib/client-document-text";
import { isWordFile } from "@/lib/chapter-review";
import { NOT_SUB_ORDER } from "@/lib/presentation/sub-order";
import { unreadByProject } from "@/lib/services/chat";

/**
 * Everything a client page reads comes through here. Two rules:
 *  1. Every query is scoped to the caller's own Client rows (`scope.clientIds`);
 *     a project that is not theirs is simply "not found".
 *  2. Only whitelisted fields leave this file: never internal notes, QA notes,
 *     the status log, the worker's identity, commissions or internalDeadline.
 */

function readCode(code: string): string {
  try {
    return decodeURIComponent(code).trim().toUpperCase();
  } catch {
    return code.trim().toUpperCase();
  }
}

/** One of this client's projects by its code (EC-00008), or null. */
export async function findClientProject(
  scope: ClientScope,
  code: string
): Promise<{ id: string; projectId: string } | null> {
  return db.project.findFirst({
    where: { projectId: readCode(code), clientId: { in: scope.clientIds } },
    select: { id: true, projectId: true },
  });
}

type ResearchState = "none" | "running" | "done";

function researchState(job: { status: string } | null): ResearchState {
  if (!job) return "none";
  return job.status === "PASSED" ? "done" : "running";
}

const viewSelect = {
  id: true,
  projectId: true,
  projectTitle: true,
  status: true,
  isProBono: true,
  price: true,
  downpaymentAmount: true,
  downpaymentStatus: true,
  balanceAmount: true,
  balanceStatus: true,
  paymentPlan: true,
  expectedDeliveryAt: true,
  deadlinePausedAt: true,
  createdAt: true,
  service: { select: { serviceName: true, serviceCode: true } },
  billedWords: true,
  billedPages: true,
  researchJob: { select: { status: true } },
  deliverables: {
    where: { archivedAt: null, kind: "CHAPTER" },
    select: { title: true, versions: { where: { releaseNo: { not: null } }, select: { id: true }, take: 1 } },
  },
  // D4: the report waiting for the client's data files (a ready request only).
  pauses: CLIENT_PAUSE_SELECT,
  topicStage: true,
  registrationStage: true,
  startedOnTrustAt: true,
  trustOpen: true,
  // The cart: a line waiting for its report (papers from a dissertation in the same order).
  waitsForParent: true,
  parentProject: { select: { projectId: true, status: true } },
} as const;

type ViewRow = {
  id: string;
  projectId: string;
  projectTitle: string | null;
  status: ProjectStatus;
  isProBono: boolean;
  price: number;
  downpaymentAmount: number;
  downpaymentStatus: string;
  balanceAmount: number;
  balanceStatus: string;
  paymentPlan: Prisma.JsonValue | null;
  expectedDeliveryAt: Date | null;
  deadlinePausedAt: Date | null;
  createdAt: Date;
  service: { serviceName: string; serviceCode: string };
  billedWords: number | null;
  billedPages: number | null;
  researchJob: { status: string } | null;
  deliverables: { title: string; versions: { id: string }[] }[];
  pauses: { status: string }[];
  topicStage: TopicStage | null;
  registrationStage: RegistrationStage | null;
  startedOnTrustAt: Date | null;
  trustOpen: boolean;
  waitsForParent: boolean;
  parentProject: { projectId: string; status: string } | null;
};

/** Statuses where a data pause can hold the work (never on a closed or unpaid project). */
const PAUSABLE: ProjectStatus[] = ["ASSIGNED", "IN_PROGRESS", "REVISION_NEEDED"];

export interface ClientProjectView {
  id: string;
  code: string;
  title: string;
  serviceName: string;
  serviceCode: string;
  /** Per-page formatting: what HQ counted in the client's file (null on other services). */
  billedWords: number | null;
  billedPages: number | null;
  status: ProjectStatus;
  isProBono: boolean;
  price: number;
  downpaymentAmount: number;
  downpaymentStatus: string;
  balanceAmount: number;
  balanceStatus: string;
  createdAt: string;
  progress: ClientProgress;
  countdown: { date: string | null; label: string; tone: DeliveryCountdown["tone"] };
  canPayDownpayment: boolean;
  /** The cart: why this line cannot start yet (it waits for its report); null = it is not waiting. */
  waitingFor: string | null;
  canPayBalance: boolean;
  /** Messages from EduCraft the client has not opened yet. */
  unreadMessages: number;
  /** What paying the balance opens for download, in the order's own words ("Chapters 3 to 5 and your complete project"). */
  balanceUnlocks: string | null;
  /** How many items that is (for "it's" vs "each is"). */
  balanceUnlockCount: number;
  /** D4: the report waits for the client's data files ("waiting") or checks them ("checking"). */
  dataPause: DataPauseState;
  /** A topic package still at its topic stage (null once it is a project, or never one). */
  topicStage: TopicStage | null;
  /** A project registration not started yet (null once activated, or never one): it has the Topic tab. */
  registrationStage: RegistrationStage | null;
  /** A trusted order not yet paid: client updates written from this moment stay hidden (src/lib/trust.ts). */
  hideUpdatesFrom: string | null;
  /** An instalment plan, when the order is on one. */
  plan: ClientPlanView | null;
  /** Papers drawn from another of the client's reports: that report's code. */
  fromReport: string | null;
  /** Paid once, when it is ready (src/lib/publication/papers-order-rules.ts). */
  payOnce: boolean;
  /** Ordered through a trusted link and part 1 not in yet: the work runs, the chapters wait for it. */
  trustedOwed: boolean;
}

async function heldFromFor(projectDbId: string, status: ProjectStatus): Promise<ProjectStatus | null> {
  if (status !== "ON_HOLD" && status !== "DISPUTED") return null;
  const log = await db.projectStatusLog.findFirst({
    where: { projectId: projectDbId, toStatus: status },
    orderBy: { createdAt: "desc" },
    select: { fromStatus: true },
  });
  return log?.fromStatus ?? null;
}

function toView(raw: ViewRow, heldFrom: ProjectStatus | null, unreadMessages: number): ClientProjectView {
  // Started on trust and still unpaid: the client sees an unpaid order, however far the work has gone.
  const hideFrom = hiddenUpdatesFrom(raw);
  const row: ViewRow = { ...raw, status: clientFacingStatus(raw) };
  // A trusted-link order: the real status shows, and part 1 can be paid at any point of the work.
  const trustedOwed = raw.trustOpen && awaitingTrustPayment(raw) && raw.downpaymentAmount > 0;
  const dataPause = PAUSABLE.includes(row.status) ? clientPauseState(row.pauses) : null;
  const payOnce = paysOnce(raw);
  const progress = clientProgress({
    payOnce,
    dataPause,
    status: row.status,
    isProBono: row.isProBono,
    downpaymentStatus: row.downpaymentStatus,
    balanceStatus: row.balanceStatus,
    research: researchState(row.researchJob),
    heldFrom,
    workLabel: formattingWorkLabel(row.service.serviceCode),
    chapters: {
      ready: row.deliverables.filter((d) => d.versions.length > 0).length,
      total: row.deliverables.length,
    },
  });
  const countdown = deliveryCountdown({
    expectedDeliveryAt: row.expectedDeliveryAt,
    deadlinePausedAt: row.deadlinePausedAt,
    status: row.status,
    dataPause,
  });
  // A registration is waiting for its topic: no steps done, no date promised.
  const closedOrder = row.status === "CANCELLED" || row.status === "REFUNDED";
  const registrationStage = row.registrationStage && row.registrationStage !== "ACTIVATED" && !closedOrder ? row.registrationStage : null;
  if (registrationStage) {
    progress.headline = REGISTRATION_TEXT.stageHeadline[registrationStage];
    progress.percent = 0;
    progress.steps = [];
    countdown.date = null;
    countdown.label = REGISTRATION_TEXT.clockLine;
  }
  return {
    id: row.id,
    code: row.projectId,
    title: row.projectTitle?.trim() || row.service.serviceName,
    serviceName: row.service.serviceName,
    serviceCode: row.service.serviceCode,
    billedWords: row.billedWords,
    billedPages: row.billedPages,
    status: row.status,
    isProBono: row.isProBono,
    price: row.price,
    downpaymentAmount: row.downpaymentAmount,
    downpaymentStatus: row.downpaymentStatus,
    balanceAmount: row.balanceAmount,
    balanceStatus: row.balanceStatus,
    createdAt: row.createdAt.toISOString(),
    progress,
    countdown: { date: countdown.date ? countdown.date.toISOString() : null, label: countdown.label, tone: countdown.tone },
    canPayDownpayment: (downpaymentDue(row) || trustedOwed) && !waitingLineHold({ waitsForParent: row.waitsForParent, parent: row.parentProject }),
    waitingFor: downpaymentDue(row) ? waitingLineHold({ waitsForParent: row.waitsForParent, parent: row.parentProject }) : null,
    canPayBalance: balancePayable(row),
    unreadMessages,
    balanceUnlocks: null,
    balanceUnlockCount: 0,
    dataPause,
    topicStage: row.topicStage && row.topicStage !== "UPGRADED" ? row.topicStage : null,
    registrationStage,
    hideUpdatesFrom: hideFrom ? hideFrom.toISOString() : null,
    plan: null,
    fromReport: isPublicationService(row.service.serviceCode) ? (row.parentProject?.projectId ?? null) : null,
    payOnce,
    trustedOwed,
  };
}

export interface ClientPlanView {
  summary: string;
  rows: { number: number; percent: number; amount: number; dueLabel: string; paid: boolean }[];
  /** The next part to pay; `isDue` once its milestone is reached. */
  next: { number: number; count: number; amount: number; dueLabel: string; isDue: boolean; label: string } | null;
}

/** Chapters 1 and 2 are both in the client's hands (the middle instalment's milestone). */
function chapters12Released(row: ViewRow): boolean {
  const released = new Set(row.deliverables.filter((d) => d.versions.length > 0).map((d) => d.title));
  return released.has("Chapter 1") && released.has("Chapter 2");
}

async function planViewFor(row: ViewRow): Promise<ClientPlanView | null> {
  const plan = planOf(row.paymentPlan);
  if (!plan || row.isProBono) return null;
  const progress = await progressFor(db, row);
  if (!progress) return null;
  const ctx = { chapters12Released: chapters12Released(row), approved: row.status === "APPROVED" };
  const next = progress.next;
  const nextRow = next ? progress.rows.find((r) => r.number === next.number) : undefined;
  // A trusted-link order: part 1 is owed before Chapters 1 and 2 open, not "to start".
  const trusted = row.trustOpen && row.startedOnTrustAt != null;
  const dueLabelOf = (n: number, due: keyof typeof INSTALMENT_TEXT.dueLabel) =>
    trusted && n === 1 ? "before Chapters 1 and 2 are opened to you" : INSTALMENT_TEXT.dueLabel[due];
  return {
    summary: trusted ? INSTALMENT_TEXT.trustedSummary(plan.shares) : INSTALMENT_TEXT.summary(plan.shares),
    rows: progress.rows.map((r) => ({ number: r.number, percent: r.percent, amount: r.amount, dueLabel: dueLabelOf(r.number, r.due), paid: r.paid })),
    next: next && nextRow
      ? {
          number: next.number,
          count: next.count,
          amount: next.amount,
          dueLabel: dueLabelOf(next.number, next.due),
          isDue: isDue(nextRow, ctx),
          label: INSTALMENT_TEXT.partLabel(next.number, next.count),
        }
      : null,
  };
}

/** "Chapter 3", "Chapter 4", "Complete project" -> "Chapters 3 to 4 and your complete project". */
export function describeUnlocks(titles: string[]): string | null {
  if (titles.length === 0) return null;
  const chapters = titles
    .map((t) => /^Chapter (\d+)$/.exec(t))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
  const others = titles.filter((t) => !/^Chapter \d+$/.test(t)).map((t) => `your ${t.toLowerCase()}`);
  const and = (items: string[]) => (items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
  const parts: string[] = [];
  if (chapters.length === 1) parts.push(`Chapter ${chapters[0]}`);
  else if (chapters.length > 1) {
    const consecutive = chapters.every((c, i) => i === 0 || c === chapters[i - 1] + 1);
    parts.push(
      consecutive
        ? `Chapters ${chapters[0]} to ${chapters[chapters.length - 1]}`
        : `Chapters ${others.length ? chapters.join(", ") : and(chapters.map(String))}`
    );
  }
  parts.push(...others);
  return and(parts);
}

async function unreadFromEduCraft(projectDbIds: string[]): Promise<Map<string, number>> {
  if (projectDbIds.length === 0) return new Map();
  return unreadByProject(projectDbIds, "PROJECT_CLIENT", "CLIENT");
}

export async function getClientProjectView(scope: ClientScope, code: string): Promise<ClientProjectView | null> {
  const row = await db.project.findFirst({
    where: { projectId: readCode(code), clientId: { in: scope.clientIds } },
    select: viewSelect,
  });
  if (!row) return null;
  await ensureDeliverables(row.id);
  const [heldFrom, unread, balanceItems] = await Promise.all([
    heldFromFor(row.id, row.status),
    unreadFromEduCraft([row.id]),
    db.projectDeliverable.findMany({
      where: { projectId: row.id, archivedAt: null, access: "BALANCE" },
      orderBy: { sortOrder: "asc" },
      select: { title: true },
    }),
  ]);
  return {
    ...toView(row, heldFrom, unread.get(row.id) ?? 0),
    plan: await planViewFor(row),
    balanceUnlocks: describeUnlocks(balanceItems.map((d) => d.title)),
    balanceUnlockCount: balanceItems.length,
  };
}

/** The papers ordered from one of the client's reports, for the link on that report's page. */
export async function papersFromReport(reportDbId: string): Promise<{ code: string; title: string }[]> {
  const rows = await db.project.findMany({
    where: { parentProjectId: reportDbId, service: { serviceCode: PUBLICATION_SERVICE_CODE }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
    orderBy: { createdAt: "asc" },
    select: { projectId: true, projectTitle: true, service: { select: { serviceName: true } } },
  });
  return rows.map((r) => ({ code: r.projectId, title: r.projectTitle?.trim() || r.service.serviceName }));
}

export type ClientCardGroup = "active" | "awaiting_payment" | "finished" | "closed";

export interface ClientProjectCard extends ClientProjectView {
  /** What the client should do next, if anything ("Pay your balance"). */
  nextAction: string | null;
  /** Which section of the dashboard it sits in. */
  group: ClientCardGroup;
}

function cardGroup(view: ClientProjectView): ClientCardGroup {
  if (view.status === "CANCELLED" || view.status === "REFUNDED") return "closed";
  if (view.status === "DELIVERED" || view.status === "COMPLETED") return "finished";
  // Paid once, when it is ready: the work is under way, nothing is waiting for a first payment.
  if (view.canPayDownpayment && !view.payOnce) return "awaiting_payment";
  return "active";
}

/**
 * The client's projects: work under way first (those waiting on the client at
 * the top), then orders not paid for yet, then delivered, then closed. Newest
 * first within each.
 */
export async function listClientProjectCards(scope: ClientScope): Promise<ClientProjectCard[]> {
  const rows = await db.project.findMany({
    // Slides added to a report later are shown and paid inside that report, never as a card of their own.
    where: { clientId: { in: scope.clientIds }, ...NOT_SUB_ORDER },
    orderBy: { createdAt: "desc" },
    select: viewSelect,
  });
  const unread = await unreadFromEduCraft(rows.map((r) => r.id));
  const cards = await Promise.all(
    rows.map(async (row) => {
      const view = toView(row, await heldFromFor(row.id, row.status), unread.get(row.id) ?? 0);
      view.plan = await planViewFor(row);
      let nextAction: string | null = null;
      if (view.waitingFor) nextAction = `Starts after ${view.waitingFor.match(/EC-\d+/)?.[0] ?? "your report"} is approved`;
      else if (view.payOnce && view.canPayDownpayment && view.status === "APPROVED") nextAction = PAPERS_ORDER_TEXT.client.nextAction;
      else if (view.canPayDownpayment && !view.payOnce) nextAction = view.trustedOwed ? INSTALMENT_TEXT.trustedNextAction : "Pay your downpayment";
      else if (view.dataPause === "waiting") nextAction = "Upload your data files";
      else if (view.status === "AWAITING_CLIENT_INPUT") nextAction = "We need something from you";
      else if (view.unreadMessages > 0) nextAction = view.unreadMessages === 1 ? "1 new message" : `${view.unreadMessages} new messages`;
      else if (view.plan?.next?.isDue && view.canPayBalance && view.plan.next.number > 1)
        nextAction = `Pay ${view.plan.next.label.toLowerCase()}`;
      else if (view.status === "APPROVED" && view.canPayBalance) nextAction = "Pay your balance to unlock delivery";
      return { ...view, nextAction, group: cardGroup(view) };
    })
  );
  const rank: Record<ClientCardGroup, number> = { active: 0, awaiting_payment: 1, finished: 2, closed: 3 };
  return cards.sort(
    (a, b) =>
      rank[a.group] - rank[b.group] ||
      Number(Boolean(b.nextAction)) - Number(Boolean(a.nextAction)) ||
      b.createdAt.localeCompare(a.createdAt)
  );
}

// ── Payments ─────────────────────────────────────────────────

export interface ClientPaymentRow {
  id: string;
  receiptNo: string;
  leg: "downpayment" | "balance";
  /** On an instalment plan: "Instalment 2 of 3". */
  partLabel?: string | null;
  amount: number;
  /** Duplicate = paid twice (a refund is due); Refunded = sent back. Only Confirmed counts as paid. */
  status: "Confirmed" | "Pending" | "Duplicate" | "Refunded";
  method: string | null;
  date: string;
}

/**
 * Confirmed payments (with receipts) and checkouts still being confirmed. A
 * checkout left pending for more than two days was never paid (Paystack
 * checkouts don't last that long), so it is left out rather than shown as
 * "being confirmed" forever.
 */
export async function getClientPayments(projectDbId: string): Promise<ClientPaymentRow[]> {
  const planRow = await db.project.findUnique({ where: { id: projectDbId }, select: { paymentPlan: true, isProBono: true, trustOpen: true, startedOnTrustAt: true, downpaymentAmount: true, balanceAmount: true } });
  const plan = planOf(planRow?.paymentPlan);
  const once = planRow != null && paysOnce(planRow);
  const rows = await db.payment.findMany({
    where: {
      projectId: projectDbId,
      direction: "INFLOW",
      type: { in: ["CLIENT_DOWNPAYMENT", "CLIENT_BALANCE"] },
      OR: [
        { status: { in: ["Confirmed", "Duplicate", "Reversed"] } },
        // A Paystack checkout still open, or a bank transfer the team is confirming.
        { status: "Pending", source: "PAYSTACK", date: { gte: new Date(Date.now() - 48 * 3_600_000) } },
        { status: "Pending", source: "MANUAL" },
      ],
    },
    orderBy: { date: "desc" },
    select: { id: true, paymentId: true, type: true, amount: true, status: true, paymentMethod: true, date: true },
  });
  const pieceNo = plan ? instalmentNumbersFor(rows) : new Map<string, number>();
  return rows.map((r) => ({
    id: r.id,
    receiptNo: r.paymentId,
    leg: r.type === "CLIENT_BALANCE" ? "balance" : "downpayment",
    partLabel: plan
      ? r.type === "CLIENT_DOWNPAYMENT"
        ? INSTALMENT_TEXT.partLabel(1, plan.shares.length)
        : pieceNo.has(r.id)
          ? INSTALMENT_TEXT.partLabel(pieceNo.get(r.id) as number, plan.shares.length)
          : null
      : once
        ? PAPERS_ORDER_TEXT.client.leg
        : null,
    amount: r.amount,
    status: r.status === "Confirmed" ? "Confirmed" : r.status === "Duplicate" ? "Duplicate" : r.status === "Reversed" ? "Refunded" : "Pending",
    method: r.paymentMethod,
    date: r.date.toISOString(),
  }));
}

/**
 * Back from Paystack: ask Paystack directly about this project's recent
 * checkouts instead of waiting for the webhook (which can lag, or never come
 * in test mode). Checks the returned reference when it belongs to this
 * project, else at most two recent pending checkouts. Never throws.
 */
export async function reconcileClientPayments(projectDbId: string, reference?: string | null): Promise<void> {
  try {
    const pending = await db.payment.findMany({
      where: {
        projectId: projectDbId,
        status: "Pending",
        source: "PAYSTACK",
        reference: reference ? reference : { not: null },
        date: { gte: new Date(Date.now() - 48 * 3_600_000) },
      },
      orderBy: { date: "desc" },
      take: 2,
      select: { reference: true },
    });
    for (const p of pending) {
      if (!p.reference) continue;
      await resyncPaystackReference(p.reference).catch((error) =>
        console.warn("[client-portal] could not confirm", p.reference, error instanceof Error ? error.message : error)
      );
    }
  } catch (error) {
    console.error("[client-portal] reconcile", error);
  }
}

// ── Receipts ─────────────────────────────────────────────────


export interface ReceiptData {
  receiptNo: string;
  date: Date;
  amount: number;
  leg: "downpayment" | "balance";
  /** On an instalment plan: "Instalment 2 of 3" (printed instead of the leg). */
  partLabel?: string | null;
  method: string | null;
  reference: string | null;
  clientName: string;
  clientId: string;
  projectCode: string;
  projectTitle: string;
  serviceName: string;
  price: number;
  paidToDate: number;
  remaining: number;
}

/**
 * D10: the same shape as ReceiptData but for a pending payment (an invoice).
 * The client Payments tab shows a "Download invoice" link on Pending rows and
 * this feeds it. Uses the payment's own paymentId (EC-PAY-XXXXX) as the invoice
 * number: one row per pending leg, so no separate Invoice model is needed.
 */
export async function getInvoiceData(scope: ClientScope, code: string, paymentDbId: string): Promise<ReceiptData | null> {
  const project = await db.project.findFirst({
    where: { projectId: readCode(code), clientId: { in: scope.clientIds } },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      price: true,
      service: { select: { serviceName: true } },
      client: { select: { fullName: true, clientId: true } },
      payments: {
        where: { direction: "INFLOW", type: { in: ["CLIENT_DOWNPAYMENT", "CLIENT_BALANCE"] } },
        orderBy: { date: "asc" },
        select: { id: true, paymentId: true, type: true, amount: true, paymentMethod: true, reference: true, date: true, status: true },
      },
    },
  });
  if (!project) return null;
  const payment = project.payments.find((p) => p.id === paymentDbId);
  if (!payment || (payment.status !== "Pending" && payment.status !== "Failed" && payment.status !== "Rejected")) return null;
  const paidToDate = project.payments.filter((p) => p.status === "Confirmed").reduce((sum, p) => sum + p.amount, 0);
  return {
    receiptNo: payment.paymentId,
    date: payment.date,
    amount: payment.amount,
    leg: payment.type === "CLIENT_BALANCE" ? "balance" : "downpayment",
    method: payment.paymentMethod,
    reference: payment.reference,
    clientName: project.client.fullName,
    clientId: project.client.clientId,
    projectCode: project.projectId,
    projectTitle: project.projectTitle?.trim() || project.service.serviceName,
    serviceName: project.service.serviceName,
    price: project.price,
    paidToDate,
    remaining: Math.max(0, project.price - paidToDate),
  };
}

/** A confirmed payment on one of this client's projects, ready to print. */
export async function getReceiptData(scope: ClientScope, code: string, paymentDbId: string): Promise<ReceiptData | null> {
  const project = await db.project.findFirst({
    where: { projectId: readCode(code), clientId: { in: scope.clientIds } },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      price: true,
      paymentPlan: true,
      service: { select: { serviceName: true } },
      client: { select: { fullName: true, clientId: true } },
      payments: {
        where: { direction: "INFLOW", status: "Confirmed", type: { in: ["CLIENT_DOWNPAYMENT", "CLIENT_BALANCE"] } },
        orderBy: { date: "asc" },
        select: { id: true, paymentId: true, type: true, amount: true, paymentMethod: true, reference: true, date: true },
      },
    },
  });
  if (!project) return null;
  const index = project.payments.findIndex((p) => p.id === paymentDbId);
  if (index < 0) return null;
  const payment = project.payments[index];
  const paidToDate = project.payments.slice(0, index + 1).reduce((sum, p) => sum + p.amount, 0);
  return {
    receiptNo: payment.paymentId,
    date: payment.date,
    amount: payment.amount,
    leg: payment.type === "CLIENT_BALANCE" ? "balance" : "downpayment",
    partLabel: receiptPartLabel(project.paymentPlan, project.payments, payment),
    method: payment.paymentMethod,
    reference: payment.reference,
    clientName: project.client.fullName,
    clientId: project.client.clientId,
    projectCode: project.projectId,
    projectTitle: project.projectTitle?.trim() || project.service.serviceName,
    serviceName: project.service.serviceName,
    price: project.price,
    paidToDate,
    remaining: Math.max(0, project.price - paidToDate),
  };
}

// ── Documents ────────────────────────────────────────────────

export interface ClientDocumentVersion {
  fileId: string;
  /** The file's name (decides the download formats offered: .docx / .pptx and .pdf). */
  fileName: string;
  releaseNo: number;
  releasedAt: string;
}

export interface ClientDocument {
  id: string;
  title: string;
  isFinal: boolean;
  state: "not-ready" | "open" | "locked";
  lockReason: LockReason | null;
  /** The newest released version (null until one is released). */
  current: ClientDocumentVersion | null;
  /** Older releases, newest first: shown by release number only. */
  earlier: ClientDocumentVersion[];
  /** For an item not released yet: when it will open, in client words. */
  notReadyHint: string;
  /** The chapter this item is (null for the complete project, slides, papers…). */
  chapter: number | null;
  /** Its current release can be joined into a merged download (chapter-merge.ts). */
  mergeReady: boolean;
}

/**
 * The project's chapters and documents as the client sees them: only
 * released versions, numbered by release (never internal upload counts),
 * with the payment lock applied by the same rule the download route uses.
 */
export async function getClientDocuments(projectDbId: string): Promise<ClientDocument[]> {
  await ensureDeliverables(projectDbId);
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      status: true,
      downpaymentStatus: true,
      balanceStatus: true,
      deliveredOnTrustAt: true,
      deliverables: {
        where: { archivedAt: null, clientHidden: false },
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          key: true,
          title: true,
          kind: true,
          chapter: true,
          access: true,
          versions: {
            where: { releaseNo: { not: null }, file: { deletedAt: null } },
            orderBy: { releaseNo: "desc" },
            select: {
              releaseNo: true,
              releasedAt: true,
              fileId: true,
              submittedByRole: true,
              readbackText: true,
              readback: true,
              file: { select: { fileName: true } },
              formattedFile: { select: { id: true, deletedAt: true } },
            },
          },
        },
      },
    },
  });
  if (!project) return [];
  return project.deliverables.map((d) => {
    const versions = d.versions.map((v) => ({
      // A reviewed chapter is downloaded as its formatted copy (the file its quality check read).
      fileId: v.formattedFile && !v.formattedFile.deletedAt ? v.formattedFile.id : v.fileId,
      // The formatted copy is always a Word file.
      fileName: v.formattedFile && !v.formattedFile.deletedAt ? `${d.title}.docx` : v.file.fileName,
      releaseNo: v.releaseNo ?? 0,
      releasedAt: (v.releasedAt ?? new Date(0)).toISOString(),
    }));
    const gate = deliverableGate(versions.length > 0, d.access, project);
    // Mergeable: the release the client sees is a Word file (an approved AI draft or a person's
    // upload) that HQ read back cleanly, i.e. exactly the approved version the merged file is rebuilt from.
    const top = d.versions[0];
    const blocking = (top?.readback as { blocking?: unknown[] } | null)?.blocking;
    const mergeReady =
      d.kind === "CHAPTER" &&
      d.chapter != null &&
      !!top &&
      isWordFile(top.file.fileName) &&
      !!top.readbackText &&
      Array.isArray(blocking) &&
      blocking.length === 0;
    return {
      id: d.id,
      title: d.title,
      isFinal: isFinishedWork(d),
      state: gate.state === "hidden" ? "not-ready" : gate.state,
      lockReason: gate.state === "locked" ? gate.reason : null,
      current: versions[0] ?? null,
      earlier: versions.slice(1),
      notReadyHint: notReadyHint(d.access, project),
      chapter: d.kind === "CHAPTER" ? d.chapter : null,
      mergeReady,
    };
  });
}
