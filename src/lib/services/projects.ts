import { Prisma, type ProjectStatus } from "@prisma/client";
import { balancePaidSoFar, nextBalanceCharge } from "@/lib/services/finance/instalments";
import { balanceComplete, INSTALMENT_TEXT, legsForPlan, planProblems } from "@/lib/finance/instalment-rules";
import { FINISHED_STATUSES } from "@/lib/project-display";
import { FINISHED_WORK_WHERE } from "@/lib/deliverables";
import { waitUntil } from "@/lib/background";
import { db } from "@/lib/db";
import { waitingLineHold } from "@/lib/cart";
import { intakeBasePrice } from "@/lib/chapter-pricing";
import { isPublicationService, normalizePaperCount } from "@/lib/publication-pricing";
import { PAPERS_ORDER_TEXT, paysOnce } from "@/lib/publication/papers-order-rules";
import { settlePayOnce } from "@/lib/services/publication/settle-pay-once";
import { sqlTable } from "@/lib/db-schema";
import { getActiveCashflow } from "@/lib/services/cashflow";
import { ratePercentForTier, workersPercent } from "@/lib/finance/commission-config";
import {
  CommissionError,
  emailCommission,
  emailParentCommission,
  emailPendingCommission,
  resolveAmbassadorRate,
  resolveParentCommission,
  upsertCommissionExpense,
  upsertParentCommissionExpense,
} from "@/lib/services/ambassador-commission";
import { commissionFor } from "@/lib/commission";
import { computePrice, computeSplit } from "@/lib/pricing";
import { degreeLevelForService } from "@/lib/degree-level";
import { formatNaira } from "@/lib/utils";
import { pausedDaysBetween, shiftedDeadlines } from "@/lib/pause-clock";
import { BALANCE_HOLD_STATUS, NOT_ACTIVE_WORK_STATUSES, isBalanceHold } from "@/lib/balance-hold";
import { HANDED_IN, expressColumns, expressDueFrom, expressOutcome, expressPriceFields } from "@/lib/express";
import { expressWorkerSharePercent } from "@/lib/finance/cashflow-types";
import { startExpressClock } from "@/lib/services/express";
import { proBonoFinancials } from "@/lib/pro-bono";
import {
  MAX_REVISIONS,
  TRANSITIONS,
  allowedTransitions,
  canHold,
  finalAwaitingRelease,
  finishedMissing,
  type AdminHold,
  type TransitionCandidate,
} from "@/lib/pipeline";
import { notifyFinance, notifyOperations, notifyRole, notifyUsers } from "@/lib/services/notifications";
import { stageByKey } from "@/lib/operations/pipeline-stages";
import { roundsSoFar } from "@/lib/operations/corrections";
import { recallState } from "@/lib/quality/recall";
import { completeOpenRound, openCorrectionRound } from "@/lib/services/operations/supervisor-corrections";
import { reopenQaReviewOnResubmit } from "@/lib/services/operations/qa-reviews";
import { onProjectDelivered } from "@/lib/services/operations/ambassador-hooks";
import { monthKeyOf, projectNetInflow, syncPaymentAmbassadorSnapshot, syncProjectBuckets } from "@/lib/services/finance/buckets";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";
import { ensureProjectReferral, recordConversion } from "@/lib/services/ambassador-platform/referrals";
import { ID_FORMAT, formatId, type IdKind } from "@/lib/id-format";
import { statusFeedEntry } from "@/lib/client-updates";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyClient } from "@/lib/services/client-notify";
import { loginForEmail } from "@/lib/services/account-links";
import { isOpenRegistration } from "@/lib/registration/rules";
import type { CreateProjectInput } from "@/lib/validations/projects";
import { workerProjectPath } from "@/lib/project-links";
import { NOT_SUB_ORDER } from "@/lib/presentation/sub-order";

export { TRANSITIONS, allowedTransitions } from "@/lib/pipeline";
export type { TransitionRule, TransitionCandidate } from "@/lib/pipeline";

// ─────────────────────────────────────────────────────────────
// List
// ─────────────────────────────────────────────────────────────

export const PAGE_SIZE = 20;

export type PaymentFilter = "Unpaid" | "Partial" | "Paid";
export type ProjectFlag = "at-risk" | "overdue" | "revision-escalated" | "flagged";

export interface ProjectListFilters {
  status?: ProjectStatus;
  /** A pipeline stage (a group of statuses) from the operations bar. */
  stage?: string;
  serviceId?: string;
  universityId?: string;
  /** A worker id, or the literal "unassigned". */
  workerId?: string;
  /** The client's department, matched loosely. */
  department?: string;
  payment?: PaymentFilter;
  deadline?: "overdue" | "week" | "at-risk";
  from?: string;
  to?: string;
  q?: string;
  flag?: ProjectFlag;
  page?: number;
  /**
   * Active (the default): everything still being worked on. Finished: delivered, completed, cancelled
   * or refunded, latest delivery first. All: both. A status or stage picked by hand wins over it, so
   * choosing "Delivered" in the pipeline bar never shows an empty list.
   */
  view?: ProjectListView;
}

export type ProjectListView = "active" | "finished" | "balance" | "all" | "topics" | "registration";

/**
 * A topic package that has not become a project (still at its topic stage, or
 * lapsed) lives on its own tab, so it never adds noise to the project lists.
 * Once upgraded it is an ordinary project and joins Active / Finished.
 * Written as two explicit conditions: a bare `not` on a nullable enum would
 * silently drop every row whose stage is NULL.
 */
const TOPIC_PACKAGE: Prisma.ProjectWhereInput = { AND: [{ topicStage: { not: null } }, { topicStage: { not: "UPGRADED" } }] };
const NO_TOPIC_STAGE: Prisma.ProjectWhereInput = { OR: [{ topicStage: null }, { topicStage: "UPGRADED" }] };

/** A project registration waiting for its approved topic (or closed): its own tab until it is activated. */
const REGISTRATION: Prisma.ProjectWhereInput = { AND: [{ registrationStage: { not: null } }, { registrationStage: { not: "ACTIVATED" } }] };
const NOT_REGISTRATION: Prisma.ProjectWhereInput = { OR: [{ registrationStage: null }, { registrationStage: "ACTIVATED" }] };

/** Real projects only: neither deposit (topic package, registration) belongs in the work lists. */
const NOT_TOPIC_PACKAGE: Prisma.ProjectWhereInput = { AND: [NO_TOPIC_STAGE, NOT_REGISTRATION] };

function viewWhere(view: ProjectListView): Prisma.ProjectWhereInput | null {
  if (view === "registration") return REGISTRATION;
  // Topics bought on a registration stay with the registration.
  if (view === "topics") return { AND: [TOPIC_PACKAGE, NOT_REGISTRATION] };
  if (view === "finished") return { AND: [{ status: { in: [...FINISHED_STATUSES] } }, NOT_TOPIC_PACKAGE] };
  // The balance hold is not active work (src/lib/balance-hold.ts): its own tab.
  if (view === "active") return { AND: [{ status: { notIn: [...FINISHED_STATUSES, ...NOT_ACTIVE_WORK_STATUSES] } }, NOT_TOPIC_PACKAGE] };
  if (view === "balance") return { AND: [{ status: BALANCE_HOLD_STATUS }, NOT_TOPIC_PACKAGE] };
  return NOT_TOPIC_PACKAGE;
}

/** The view the list actually uses: none when a status or a stage was picked by hand. */
export function effectiveView(filters: Pick<ProjectListFilters, "status" | "stage" | "view">): ProjectListView {
  if (filters.status || filters.stage) return "all";
  return filters.view ?? "active";
}

const OPEN_STATUSES: ProjectStatus[] = [
  "NEW",
  "DOWNPAYMENT_VERIFIED",
  "REQUIREMENTS_CONFIRMED",
  "ASSIGNED",
  "IN_PROGRESS",
  "AWAITING_CLIENT_INPUT",
  "SUBMITTED",
  "IN_QA_REVIEW",
  "REVISION_NEEDED",
  // APPROVED is left out: the balance hold's clock is stopped, it is never overdue (src/lib/balance-hold.ts).
  "BALANCE_VERIFIED",
  "DELIVERED",
  "SUPERVISOR_CORRECTIONS",
];

function paymentWhere(payment: PaymentFilter): Prisma.ProjectWhereInput {
  switch (payment) {
    case "Unpaid":
      return { downpaymentStatus: "Unpaid" };
    case "Partial":
      return {
        downpaymentStatus: { in: ["Paid", "Verified"] },
        NOT: { balanceStatus: "Verified" },
      };
    case "Paid":
      return { balanceStatus: "Verified" };
  }
}

function buildWhere(filters: ProjectListFilters, now: Date): Prisma.ProjectWhereInput {
  const and: Prisma.ProjectWhereInput[] = [];

  if (filters.status) and.push({ status: filters.status });
  if (filters.stage) {
    const stage = stageByKey(filters.stage);
    if (stage) and.push({ status: { in: [...stage.statuses] } });
  }
  if (filters.serviceId) and.push({ serviceId: filters.serviceId });
  if (filters.universityId) and.push({ client: { universityId: filters.universityId } });
  if (filters.department) and.push({ client: { department: { contains: filters.department, mode: "insensitive" } } });

  if (filters.workerId === "unassigned") and.push({ workerId: null });
  else if (filters.workerId) and.push({ workerId: filters.workerId });

  if (filters.payment) and.push(paymentWhere(filters.payment));

  if (filters.deadline === "overdue") {
    and.push({ status: { in: OPEN_STATUSES }, internalDeadline: { lt: now } });
  } else if (filters.deadline === "week") {
    and.push({ status: { in: OPEN_STATUSES }, internalDeadline: { gte: now, lt: new Date(now.getTime() + 7 * 86_400_000) } });
  } else if (filters.deadline === "at-risk") {
    and.push({ status: { in: OPEN_STATUSES }, OR: [{ atRisk: true }, { internalDeadline: { lt: new Date(now.getTime() + 3 * 86_400_000) } }] });
  }

  if (filters.from) and.push({ createdAt: { gte: new Date(filters.from) } });
  if (filters.to) {
    // treat `to` as an inclusive calendar day
    const end = new Date(filters.to);
    end.setHours(23, 59, 59, 999);
    and.push({ createdAt: { lte: end } });
  }

  if (filters.q?.trim()) {
    const q = filters.q.trim();
    and.push({
      OR: [
        { projectId: { contains: q, mode: "insensitive" } },
        { projectTitle: { contains: q, mode: "insensitive" } },
        { client: { fullName: { contains: q, mode: "insensitive" } } },
      ],
    });
  }

  const threeDays = new Date(now.getTime() + 3 * 86_400_000);
  if (filters.flag === "at-risk") {
    and.push({ status: "IN_PROGRESS", internalDeadline: { lt: threeDays } });
  } else if (filters.flag === "overdue") {
    and.push({ status: { in: OPEN_STATUSES }, internalDeadline: { lt: now } });
  } else if (filters.flag === "revision-escalated") {
    and.push({ status: { in: OPEN_STATUSES }, revisionCount: { gte: 3 } });
  } else if (filters.flag === "flagged") {
    and.push({ atRisk: true });
  }

  return and.length ? { AND: and } : {};
}

const listSelect = {
  id: true,
  projectId: true,
  status: true,
  projectTitle: true,
  price: true,
  isProBono: true,
  downpaymentStatus: true,
  balanceStatus: true,
  clientDeadline: true,
  internalDeadline: true,
  // The clock is stopped: the list shows "Paused" instead of counting on.
  deadlinePausedAt: true,
  // A finished project shows when it was delivered (and whether on time) in place of a countdown.
  deliveryDate: true,
  createdAt: true,
  atRisk: true,
  // Flagged as a test (Settings > Test data): a quiet marker on the row.
  testFlaggedAt: true,
  // Express (8 Dec 2026): a chip with the express due date.
  isExpressDelivery: true,
  expressDays: true,
  expressDueAt: true,
  expressOnTime: true,
  revisionCount: true,
  client: { select: { id: true, fullName: true, department: true, university: { select: { abbreviation: true } } } },
  service: { select: { serviceName: true } },
  worker: { select: { id: true, fullName: true } },
  ambassador: { select: { fullName: true, tier: true } },
  // When the project entered its current status, for the "days in status" column.
  statusLog: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
} satisfies Prisma.ProjectSelect;

export type ProjectListRow = Prisma.ProjectGetPayload<{ select: typeof listSelect }>;

export interface ProjectListResult {
  rows: ProjectListRow[];
  total: number;
  /** The view used, and how many projects each view holds under the same filters. */
  view: ProjectListView;
  counts: Record<"active" | "finished" | "balance" | "topics" | "registration", number>;
  page: number;
  pageCount: number;
}

export async function listProjects(
  filters: ProjectListFilters,
  now: Date = new Date()
): Promise<ProjectListResult> {
  const page = Math.max(1, filters.page ?? 1);
  // Slides added to a report later are part of that report, never a row of their own.
  const base: Prisma.ProjectWhereInput = { AND: [buildWhere(filters, now), NOT_SUB_ORDER] };
  const view = effectiveView(filters);
  const scoped = viewWhere(view);
  const where = scoped ? { AND: [base, scoped] } : base;

  const [rows, total, active, finished, balance, topics, registration] = await db.$transaction([
    db.project.findMany({
      where,
      select: listSelect,
      // Finished work reads latest delivery first; everything else newest first.
      orderBy: view === "finished" ? [{ deliveryDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }] : { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.project.count({ where }),
    db.project.count({ where: { AND: [base, viewWhere("active")!] } }),
    db.project.count({ where: { AND: [base, viewWhere("finished")!] } }),
    db.project.count({ where: { AND: [base, viewWhere("balance")!] } }),
    db.project.count({ where: { AND: [base, viewWhere("topics")!] } }),
    db.project.count({ where: { AND: [base, viewWhere("registration")!] } }),
  ]);

  return {
    rows,
    total,
    view,
    counts: { active, finished, balance, topics, registration },
    page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export interface FilterFacets {
  services: { id: string; name: string }[];
  universities: { id: string; name: string; abbreviation: string }[];
  workers: { id: string; name: string }[];
}

export async function getFilterFacets(): Promise<FilterFacets> {
  const [services, universities, workers] = await db.$transaction([
    db.service.findMany({ orderBy: { serviceName: "asc" }, select: { id: true, serviceName: true } }),
    db.university.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, abbreviation: true },
    }),
    db.worker.findMany({
      where: { status: { not: "Terminated" } },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true },
    }),
  ]);

  return {
    services: services.map((s) => ({ id: s.id, name: s.serviceName })),
    universities,
    workers: workers.map((w) => ({ id: w.id, name: w.fullName })),
  };
}

// ─────────────────────────────────────────────────────────────
// Detail
// ─────────────────────────────────────────────────────────────

const detailInclude = {
  client: { include: { university: true, referredBy: { select: { fullName: true, ambassadorId: true } } } },
  service: true,
  worker: true,
  ambassador: { select: { fullName: true, ambassadorId: true, tier: true } },
  files: { orderBy: { createdAt: "desc" } },
  statusLog: {
    orderBy: { createdAt: "asc" },
    include: { changedBy: { select: { displayName: true, email: true } } },
  },
  payments: { orderBy: { date: "desc" } },
  // For the delivery guard (see toCandidate): has a complete document been uploaded, and released?
  deliverables: {
    where: { ...FINISHED_WORK_WHERE, archivedAt: null },
    orderBy: { sortOrder: "asc" },
    select: { title: true, versions: { select: { releaseNo: true, status: true } } },
  },
  // For the correction-limit guard and the data-pause guard (see toCandidate).
  _count: { select: { correctionRounds: true, pauses: { where: { status: { in: ["OPEN", "SUBMITTED"] } } } } },
  // For the recall guard (D8 quality gate).
  qaReview: { select: { autoSubmittedAt: true, recallWindowExpiresAt: true, recalledAt: true } },
} satisfies Prisma.ProjectInclude;

export type ProjectDetail = Prisma.ProjectGetPayload<{ include: typeof detailInclude }>;

/** Accepts either the cuid `id` or the human `EC-XXXXX` code. */
export async function getProjectDetail(idOrCode: string): Promise<ProjectDetail | null> {
  return db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    include: detailInclude,
  });
}

// ─────────────────────────────────────────────────────────────
// Mutations
// ─────────────────────────────────────────────────────────────

export class TransitionError extends Error {}

interface TransitionOptions {
  note?: string;
  /** Null for moves the system makes on its own (e.g. a release that delivers). */
  changedById: string | null;
}

/** What the client hears about a status change (in-app always; email for the ones that need them). */
async function notifyClientOfStatus(
  projectDbId: string,
  code: string,
  from: ProjectStatus,
  to: ProjectStatus,
  deliveryUnlocked: boolean,
  /** What an order paid once, when it is ready, owes (null on every other order). */
  payOnceOwed: number | null = null
): Promise<void> {
  if (to === "IN_PROGRESS" && from === "ASSIGNED") {
    await notifyClient(projectDbId, { title: "Work started", message: `Your specialist has started on ${code}.` });
  } else if (to === "AWAITING_CLIENT_INPUT") {
    await notifyClient(projectDbId, {
      title: "We need something from you",
      message: `Your specialist needs something from you to continue ${code}.`,
      type: "warning",
      tab: "messages",
      email: {
        kind: "awaiting-input",
        heading: "We need something from you",
        lines: [
          "Your specialist needs something from you to keep going. Open your project to see what, and reply there or on WhatsApp.",
          "Your delivery date waits while we wait for you.",
        ],
        ctaLabel: "Open your project",
      },
    });
  } else if (to === "APPROVED" && payOnceOwed != null && !deliveryUnlocked) {
    const text = PAPERS_ORDER_TEXT.client;
    await notifyClient(projectDbId, {
      title: text.reminderTitle,
      message: text.reminderMessage(code, formatNaira(payOnceOwed)),
      type: "success",
      tab: "payments",
      email: { kind: "balance-due", heading: text.reminderTitle, lines: text.reminderLines(formatNaira(payOnceOwed)), ctaLabel: text.payLink },
    });
  } else if (to === "APPROVED") {
    await notifyClient(projectDbId, {
      title: "Quality check passed",
      message: deliveryUnlocked
        ? `${code} passed our quality check. We're preparing your delivery.`
        : `${code} passed our quality check. Pay your balance to unlock delivery.`,
      type: "success",
      tab: deliveryUnlocked ? "progress" : "payments",
      email: deliveryUnlocked
        ? undefined
        : {
            kind: "balance-due",
            heading: "Your project passed our quality check",
            lines: ["Pay your balance to unlock delivery. You can pay from the Payments tab of your dashboard."],
            ctaLabel: "Pay your balance",
          },
    });
  } else if (to === "DELIVERED") {
    await notifyClient(projectDbId, {
      title: from === "SUPERVISOR_CORRECTIONS" ? "Corrections delivered" : "Your project has been delivered",
      message: `${code} has been delivered.`,
      type: "success",
      email: {
        kind: "delivered",
        heading: from === "SUPERVISOR_CORRECTIONS" ? "Your corrections are done" : "Your project has been delivered",
        lines: ["Thank you for choosing EduCraft. Your dashboard keeps everything for this project."],
        ctaLabel: "Open your project",
      },
    });
  } else if (to === "SUPERVISOR_CORRECTIONS" || to === "COMPLETED" || to === "CANCELLED" || to === "REFUNDED") {
    const feed = statusFeedEntry(from, to);
    if (feed) await notifyClient(projectDbId, { title: feed.title, message: feed.body ?? `${code}: ${feed.title.toLowerCase()}.` });
  }
}

/**
 * Move a project to `to`, enforcing {@link TRANSITIONS} and writing a
 * ProjectStatusLog in the same transaction. Side effects for specific
 * targets (delivery date, deadline resume) are applied here too, and the
 * client's feed line (client wording only) is written with it.
 */
export async function transitionProject(
  idOrCode: string,
  to: ProjectStatus,
  { note, changedById }: TransitionOptions
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      workerId: true,
      workerAccepted: true,
      downpaymentStatus: true,
      balanceStatus: true,
      qaStatus: true,
      projectTitle: true,
      serviceId: true,
      specialInstructions: true,
      departmentOutline: true,
      additionalData: true,
      revisionCount: true,
      isProBono: true,
      deadlinePausedAt: true,
      deliveredOnTrustAt: true,
      trustOpen: true,
      startedOnTrustAt: true,
      downpaymentAmount: true,
      balanceAmount: true,
      internalDeadline: true,
      expectedDeliveryAt: true,
      expressDueAt: true,
      expressSurcharge: true,
      expressOnTime: true,
      qaFirstPassDate: true,
      supervisorCorrectionCount: true,
      registrationStage: true,
      worker: { select: { userId: true } },
      files: { where: { category: "from_worker" }, select: { id: true } },
      _count: { select: { files: true, correctionRounds: true, pauses: { where: { status: { in: ["OPEN", "SUBMITTED"] } } } } },
      deliverables: {
        where: { ...FINISHED_WORK_WHERE, archivedAt: null },
        orderBy: { sortOrder: "asc" },
        select: { title: true, versions: { select: { releaseNo: true, status: true } } },
      },
      qaReview: { select: { autoSubmittedAt: true, recallWindowExpiresAt: true, recalledAt: true } },
    },
  });

  if (!project) throw new TransitionError("Project not found");
  // A registration is not work yet: it starts with Activate, or is cancelled or refunded like any order.
  if (isOpenRegistration(project.registrationStage) && to !== "CANCELLED" && to !== "REFUNDED") {
    throw new TransitionError("This is a registration. Activate it on its Registration tab first.");
  }

  const hasRequirementDetail =
    Boolean(project.specialInstructions?.trim()) ||
    Boolean(project.departmentOutline?.trim()) ||
    (project.additionalData != null &&
      typeof project.additionalData === "object" &&
      Object.keys(project.additionalData as object).length > 0);

  const candidate: TransitionCandidate = {
    status: project.status,
    workerId: project.workerId,
    workerAccepted: project.workerAccepted,
    downpaymentStatus: project.downpaymentStatus,
    balanceStatus: project.balanceStatus,
    qaStatus: project.qaStatus,
    projectTitle: project.projectTitle,
    serviceId: project.serviceId,
    hasRequirementDetail,
    workerFileCount: project.files.length,
    finishedMissing: finishedMissing(project.deliverables),
    finalAwaitingRelease: finalAwaitingRelease(project.deliverables),
    // Three supervisor-correction rounds are in the service; the guard refuses a fourth.
    correctionRounds: roundsSoFar(project._count.correctionRounds, project.supervisorCorrectionCount),
    // A data pause keeps its own clock: no second "waiting for client" pause on top.
    activeDataPause: project._count.pauses > 0,
    // D8: a report the quality gate sent to QA may be recalled for 30 minutes, until a reviewer starts.
    recallOpen: project.qaReview ? recallState({ status: project.status, ...project.qaReview }) === "OPEN" : false,
    deliveredOnTrust: !!project.deliveredOnTrustAt,
  };

  const rule = allowedTransitions(candidate).find((r) => r.to === to);
  if (!rule) {
    throw new TransitionError(`Cannot move from ${project.status} to ${to}`);
  }

  const blocked = rule.guard?.(candidate);
  if (blocked) throw new TransitionError(blocked);

  const data: Prisma.ProjectUpdateManyMutationInput = { status: to };
  const now = new Date();

  // A brief is optional: many projects have nothing beyond the client's
  // details, and the department's rules cover the rest at report time. If the
  // admin does type a note here on a project with no brief, keep it as the
  // instructions rather than only logging it.
  if (to === "REQUIREMENTS_CONFIRMED" && !hasRequirementDetail && note?.trim()) {
    data.specialInstructions = note.trim();
  }

  // The delivery date is the FIRST delivery: on-time rates and delivery times are
  // measured on it. A re-delivery after supervisor corrections is in the status
  // log and the correction rounds, and must not make an on-time project look late.
  if (to === "DELIVERED" && project.status !== "SUPERVISOR_CORRECTIONS") data.deliveryDate = now;
  if (to === "COMPLETED") data.finalCompletionDate = now;
  if (to === "APPROVED") data.qaStatus = "Passed";
  // Approved without ever being sent back: the QA first-pass stamp the COO's rates count.
  if (to === "APPROVED" && project.revisionCount === 0 && !project.qaFirstPassDate) data.qaFirstPassDate = now;

  // Nothing left to collect at approval: a pro bono job has no balance, and a
  // client may have paid the balance early (Chapters 3+ need it). Delivery
  // unlocks straight away, logged as its own step so the timeline stays honest.
  const balanceAlreadyPaid = project.balanceStatus === "Verified";
  const skipBalance = to === "APPROVED" && (project.isProBono || balanceAlreadyPaid);
  if (skipBalance) data.status = "BALANCE_VERIFIED";

  let flaggedForFounder = false;
  if (to === "REVISION_NEEDED") {
    data.revisionCount = { increment: 1 };
    if (project.revisionCount + 1 >= MAX_REVISIONS) flaggedForFounder = true;
  }

  if (project.status === "SUPERVISOR_CORRECTIONS" && to === "DELIVERED") {
    data.supervisorCorrectionCount = { increment: 1 };
    data.supervisorCorrectionStatus = "Resolved";
  }
  if (to === "SUPERVISOR_CORRECTIONS") {
    data.supervisorCorrections = true;
    data.supervisorCorrectionStatus = "Pending";
    if (note) data.supervisorCorrectionDetails = note;
  }

  // Deadline clock: pause on the way into AWAITING_CLIENT_INPUT, and on the
  // way out add the paused span back onto the internal deadline. The balance
  // hold (APPROVED with the balance unpaid, src/lib/balance-hold.ts) stops it
  // the same way: the work is done, the client is the one who is waiting.
  const entersBalanceHold = to === "APPROVED" && !skipBalance;
  if (to === "AWAITING_CLIENT_INPUT") {
    data.deadlinePausedAt = now;
  } else if (entersBalanceHold) {
    // A clock already stopped (an open data request) keeps the time it stopped at.
    if (!project.deadlinePausedAt) data.deadlinePausedAt = now;
    data.balanceHoldSince = now;
  } else if ((project.status === "AWAITING_CLIENT_INPUT" || isBalanceHold(project.status)) && project.deadlinePausedAt) {
    data.deadlinePausedAt = null;
    Object.assign(data, shiftedDeadlines(project, pausedDaysBetween(project.deadlinePausedAt, now)));
  }

  // Express (8 Dec 2026): the first time the work is handed in decides whether the
  // express date was kept, and with it the worker's express bonus. Decided once.
  if (HANDED_IN.has(to) && project.expressOnTime == null && (project.expressSurcharge ?? 0) > 0) {
    const due = (data.expressDueAt as Date | undefined) ?? project.expressDueAt;
    if (due) data.expressOnTime = expressOutcome({ expressSurcharge: project.expressSurcharge, expressDueAt: due, firstSubmittedAt: now, now }) === "on_time";
  }

  const feed = statusFeedEntry(project.status, to);
  const recalled = project.status === "SUBMITTED" && to === "IN_PROGRESS";

  await db.$transaction(
    async (tx) => {
      // Compare-and-set: only move a project still in the status we read. A
      // double click or a webhook racing an admin can then never apply a move
      // twice (or on top of a move someone else just made).
      const moved = await tx.project.updateMany({ where: { id: project.id, status: project.status }, data });
      if (moved.count !== 1) {
        throw new TransitionError("This project changed while you were working on it. Refresh and try again.");
      }
      const log = await tx.projectStatusLog.create({
        data: {
          projectId: project.id,
          fromStatus: project.status,
          toStatus: to,
          changedById,
          notes: note ?? rule.action,
        },
        select: { id: true },
      });
      // Completed: every leg owed (worker, ambassador, Core, HOG, COO) becomes a payout record for the month.
      if (to === "COMPLETED") await reconcileProjectPayouts(tx, project.id, { month: monthKeyOf(now) });
      // Supervisor corrections are counted in rounds: one opens on the way in, and closes on re-delivery.
      if (to === "SUPERVISOR_CORRECTIONS") {
        await openCorrectionRound(tx, project.id, { clientNote: note?.trim() || null, createdById: changedById, now });
      }
      if (project.status === "SUPERVISOR_CORRECTIONS" && to === "DELIVERED") await completeOpenRound(tx, project.id, now);
      // A resubmission after a revision reopens the QA review as its next round.
      if (to === "SUBMITTED" && project.status === "REVISION_NEEDED") await reopenQaReviewOnResubmit(tx, project.id);
      if (skipBalance) {
        await tx.projectStatusLog.create({
          data: {
            projectId: project.id,
            fromStatus: "APPROVED",
            toStatus: "BALANCE_VERIFIED",
            changedById,
            notes: project.isProBono ? "Pro bono: no balance to collect" : "Balance already paid",
          },
        });
      }
      if (feed) {
        await recordUpdate(tx, {
          projectId: project.id,
          kind: "STATUS",
          title: feed.title,
          body: feed.body,
          dedupeKey: `status:${log.id}`,
        });
      }
      // D8 recall: the report the quality gate submitted comes back out of the queue.
      if (recalled) {
        await tx.deliverableVersion.updateMany({
          where: { status: "SUBMITTED", deliverable: { projectId: project.id, ...FINISHED_WORK_WHERE } },
          data: { status: "RETURNED", reviewNote: note?.trim() || "Recalled from QA by the specialist.", reviewedById: changedById, reviewedAt: now },
        });
        const earlier = await tx.deliverableVersion.count({ where: { status: "RETURNED", reviewNote: { not: null }, deliverable: { projectId: project.id, ...FINISHED_WORK_WHERE }, NOT: { reviewedAt: now } } });
        await tx.projectDeliverable.updateMany({
          where: { projectId: project.id, ...FINISHED_WORK_WHERE, status: "IN_REVIEW" },
          data: { status: earlier > 0 ? "CHANGES_REQUESTED" : "NOT_STARTED" },
        });
        await tx.qaReview.update({ where: { projectId: project.id }, data: { recalledAt: now, recalledById: changedById } });
      }
      // A revision sends the uploaded complete document back to the worker with the note.
      if (to === "REVISION_NEEDED") {
        const returned = await tx.deliverableVersion.updateMany({
          where: { status: "SUBMITTED", deliverable: { projectId: project.id, ...FINISHED_WORK_WHERE } },
          data: {
            status: "RETURNED",
            reviewNote: note?.trim() || "Returned by the quality check.",
            reviewedById: changedById,
            reviewedAt: now,
          },
        });
        if (returned.count > 0) {
          await tx.projectDeliverable.updateMany({
            where: { projectId: project.id, ...FINISHED_WORK_WHERE, status: "IN_REVIEW" },
            data: { status: "CHANGES_REQUESTED" },
          });
        }
      }
    },
    { timeout: 30_000, maxWait: 10_000 }
  );

  // ── Notifications ──
  const adminLink = `/admin/projects/${project.projectId}`;
  if (flaggedForFounder) {
    await notifyOperations({
      title: "Revision cap reached",
      message: `${project.projectId} has hit ${MAX_REVISIONS} revisions and needs founder review.`,
      type: "urgent",
      link: adminLink,
    });
  }
  // Every submission needs a reviewer, including a resubmission after a revision.
  if (to === "SUBMITTED") {
    // A submission with no person behind it is a generated report that passed the quality gate (D8/D9):
    // the founder's wording, and the one bell for it (the orchestrator adds the email).
    const bySystem = changedById === null;
    await notifyOperations({
      title: bySystem ? `Report ready for your review — ${project.projectId}` : project.status === "REVISION_NEEDED" ? "Revised work submitted" : "Work submitted",
      message: bySystem
        ? `${project.projectId} passed the quality check and is in the QA queue.${note ? ` ${note}` : ""}`
        : `${project.projectId} has been submitted and needs a QA reviewer.`,
      type: bySystem ? "success" : "info",
      link: "/admin/qa",
    });
  }
  // A delivered referral: the ambassador hears, and the client's referrer is on record (Phase 3 hooks in here).
  if (to === "DELIVERED") await onProjectDelivered(project.id);
  if (to === "REVISION_NEEDED") {
    await notifyUsers([project.worker?.userId], {
      title: "Revision needed",
      message: `QA sent ${project.projectId} back${note ? `: ${note}` : "."}`,
      type: "warning",
      link: workerProjectPath(project.projectId, "documents"),
    });
  }
  if (to === "APPROVED") {
    await notifyUsers([project.worker?.userId], {
      title: "QA passed",
      message: `${project.projectId} passed QA review.`,
      type: "success",
      link: workerProjectPath(project.projectId),
    });
  }

  // Nothing left to pay: the approved work goes to the client now (founder, 15 Dec 2026). If something
  // stops it, operations are told what, and the client hears only that the check was passed.
  let delivered = false;
  if (skipBalance) {
    const { afterBalanceCleared } = await import("@/lib/services/balance-hold");
    delivered = await afterBalanceCleared(project.id, changedById);
  }
  if (!delivered) await notifyClientOfStatus(project.id, project.projectId, project.status, to, skipBalance, paysOnce(project) ? project.downpaymentAmount : null);

  // The cart: lines waiting for this report (papers drawn from it) can now be paid for.
  if (to === "APPROVED") {
    const waiting = await db.project.findMany({
      where: { parentProjectId: project.id, waitsForParent: true, downpaymentStatus: { not: "Verified" } },
      select: { id: true, projectId: true, downpaymentAmount: true, service: { select: { serviceName: true } } },
    });
    for (const w of waiting) {
      await notifyClient(w.id, {
        title: `${w.service.serviceName} can start`,
        message: `${project.projectId} is approved, so ${w.projectId} can begin. Pay ${formatNaira(w.downpaymentAmount)} to start it.`,
        type: "success",
        tab: "payments",
        email: {
          kind: "payment",
          heading: `${w.service.serviceName} can start`,
          lines: [
            `Your report ${project.projectId} is approved, so your ${w.service.serviceName.toLowerCase()} order ${w.projectId} can begin.`,
            `Pay the downpayment of ${formatNaira(w.downpaymentAmount)} from your dashboard to start it.`,
          ],
          ctaLabel: "Open your dashboard",
        },
      });
    }
  }

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

// ── Admin holds ──────────────────────────────────────────────

export async function holdProject(
  idOrCode: string,
  to: AdminHold,
  note: string,
  changedById: string
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      deadlinePausedAt: true,
      internalDeadline: true,
      expectedDeliveryAt: true,
      expressDueAt: true,
      client: { select: { fullName: true } },
    },
  });
  if (!project) throw new TransitionError("Project not found");
  if (!canHold(project.status, to)) {
    throw new TransitionError(`Cannot ${to.toLowerCase()} a project that is ${project.status}`);
  }

  // Refunding is its own flow now (Phase 6: Process refund) — not a hold.
  // Cancelling never reverses a commission by itself (decision 6): the ACCRUED
  // commissions stand, and a cancellation with money in becomes a persisting
  // "decision needed" for finance (refund or keep). Nothing to the buckets.
  const moneyIn = to === "CANCELLED" ? await projectNetInflow(db, project.id) : 0;

  const feed = statusFeedEntry(project.status, to);
  // A hold is a pause: the clock stops here and resumeFromHold adds the days
  // back, the same rule AWAITING_CLIENT_INPUT follows. A clock already stopped
  // (the project was waiting on its client) keeps the time it stopped at, so
  // the pause is never counted twice.
  const now = new Date();
  const stopsClock = (to === "ON_HOLD" || to === "DISPUTED") && !project.deadlinePausedAt;
  await db.$transaction(
    async (tx) => {
      await tx.project.update({
        where: { id: project.id },
        data: { status: to, ...(stopsClock ? { deadlinePausedAt: now } : {}) },
      });
      const log = await tx.projectStatusLog.create({
        data: { projectId: project.id, fromStatus: project.status, toStatus: to, changedById, notes: note },
        select: { id: true },
      });
      if (feed) {
        await recordUpdate(tx, { projectId: project.id, kind: "STATUS", title: feed.title, body: feed.body, dedupeKey: `status:${log.id}` });
      }
    },
    { timeout: 30_000, maxWait: 10_000 }
  );
  if (feed) await notifyClient(project.id, { title: feed.title, message: `${project.projectId}: ${feed.title.toLowerCase()}.` });
  if (to === "CANCELLED" && moneyIn > 0) {
    await notifyFinance({
      title: "Decision needed: cancelled with money in",
      message: `${project.projectId} was cancelled with ${formatNaira(moneyIn)} paid. Process a refund (reverse what's owed) or keep it — nothing was reversed.`,
      type: "urgent",
      link: `/admin/projects/${project.projectId}`,
    });
  }

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

/** Lift ON_HOLD / DISPUTED back to the status the project was in before. */
export async function resumeFromHold(
  idOrCode: string,
  changedById: string
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      status: true,
      deadlinePausedAt: true,
      internalDeadline: true,
      expectedDeliveryAt: true,
      expressDueAt: true,
      // A data request still open keeps the clock stopped after the hold lifts,
      // and releases it itself — so the hold must not release it here too.
      _count: { select: { pauses: { where: { status: { in: ["OPEN", "SUBMITTED"] }, clockPausedAt: { not: null } } } } },
    },
  });
  if (!project) throw new TransitionError("Project not found");
  if (project.status !== "ON_HOLD" && project.status !== "DISPUTED") {
    throw new TransitionError("This project is not on hold");
  }

  const lastHold = await db.projectStatusLog.findFirst({
    where: { projectId: project.id, toStatus: project.status },
    orderBy: { createdAt: "desc" },
    select: { fromStatus: true },
  });
  const back = lastHold?.fromStatus ?? "NEW";

  // The hold is over, so the clock starts again and the days it stood still
  // move both dates on. It stays stopped when something else is still waiting:
  // an open data request, or a return to AWAITING_CLIENT_INPUT.
  const stillWaiting = project._count.pauses > 0 || back === "AWAITING_CLIENT_INPUT" || isBalanceHold(back);
  const release =
    project.deadlinePausedAt && !stillWaiting
      ? { deadlinePausedAt: null, ...shiftedDeadlines(project, pausedDaysBetween(project.deadlinePausedAt, new Date())) }
      : {};

  await db.$transaction([
    db.project.update({ where: { id: project.id }, data: { status: back, ...release } }),
    db.projectStatusLog.create({
      data: {
        projectId: project.id,
        fromStatus: project.status,
        toStatus: back,
        changedById,
        notes: "Resumed from hold",
      },
    }),
  ]);

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

interface VerifyPaymentOptions {
  leg: "downpayment" | "balance";
  changedById: string;
  paymentMethod?: string;
  reference?: string;
  /** ISO date (YYYY-MM-DD) the client actually paid; defaults to now. */
  paymentDate?: string;
  notes?: string;
  /** The Revenue Tracker's row to confirm (the MANUAL Pending row mark-as-paid created). */
  pendingPaymentId?: string;
}

/**
 * Verify a client payment leg that is marked "Paid". Sets the leg to
 * "Verified", confirms the Pending row that mark-as-paid created (or records
 * a confirmed inbound Payment for a leg marked before that row existed),
 * allocates EduCraft's retained share to the buckets, and — when the project
 * is sitting at the status that leg unblocks — advances it and logs the move.
 * Verifying is a finance act: the route admits the founder and the CFO.
 */
export async function verifyPayment(
  idOrCode: string,
  { leg, changedById, paymentMethod, reference, paymentDate, notes, pendingPaymentId }: VerifyPaymentOptions
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      client: { select: { fullName: true } },
      ambassadorId: true,
      ambassador: { select: { userId: true } },
      downpaymentStatus: true,
      downpaymentAmount: true,
      balanceStatus: true,
      balanceAmount: true,
      paymentPlan: true,
      isProBono: true,
      trustOpen: true,
      startedOnTrustAt: true,
      waitsForParent: true,
      parentProject: { select: { projectId: true, status: true } },
    },
  });

  if (!project) throw new TransitionError("Project not found");

  // A cart line that waits for its report (papers from a dissertation) starts only once that report is
  // approved, so its downpayment is not verified by hand before then either (founder, 8 Dec 2026).
  const held = leg === "downpayment" ? waitingLineHold({ waitsForParent: project.waitsForParent, parent: project.parentProject }, "staff") : null;
  if (held) throw new TransitionError(held);

  const legStatus = leg === "downpayment" ? project.downpaymentStatus : project.balanceStatus;
  if (legStatus === "Verified") throw new TransitionError("That payment is already verified");
  if (legStatus !== "Paid") throw new TransitionError("That payment is not marked paid yet");

  const now = new Date();
  const paidOn = paymentDate ? new Date(paymentDate) : now;
  // On an instalment plan the balance is confirmed one part at a time; the leg
  // only closes when the confirmed parts cover all of it.
  const charge = leg === "downpayment" ? null : await nextBalanceCharge(db, project);
  const amount = leg === "downpayment" ? project.downpaymentAmount : (charge?.amount ?? project.balanceAmount);
  const closesBalance =
    leg === "downpayment" || !charge?.instalment
      ? true
      : balanceComplete(project.balanceAmount, (await balancePaidSoFar(db, project.id)) + amount);
  const paymentType = leg === "downpayment" ? ("CLIENT_DOWNPAYMENT" as const) : ("CLIENT_BALANCE" as const);

  const data: Prisma.ProjectUpdateManyMutationInput =
    leg === "downpayment"
      ? {
          downpaymentStatus: "Verified",
          downpaymentDate: paidOn,
          downpaymentReference: reference || null,
        }
      : {
          balanceStatus: closesBalance ? "Verified" : "Unpaid",
          balanceDate: paidOn,
          balanceReference: reference || null,
        };

  const advance =
    leg === "downpayment" && project.status === "NEW"
      ? ("DOWNPAYMENT_VERIFIED" as const)
      : leg === "balance" && closesBalance && project.status === "APPROVED"
        ? ("BALANCE_VERIFIED" as const)
        : null;

  if (advance) data.status = advance;

  const paymentId = await nextId("PAYMENT");
  const legLabel = leg === "downpayment"
    ? paysOnce(project) ? "payment" : "downpayment"
    : charge?.instalment
      ? INSTALMENT_TEXT.partLabel(charge.instalment.number, charge.instalment.count).toLowerCase()
      : "balance";
  // D10: captured inside the transaction, read after commit for storeReceipt.
  let confirmedRowId: string | null = null;

  await db.$transaction(
    async (tx) => {
      // Claim the leg: only one verifier can move it from "Paid", so two admins
      // (or an admin and a Paystack confirmation) can never record it twice.
      const claimed = await tx.project.updateMany({
        where: {
          id: project.id,
          ...(leg === "downpayment" ? { downpaymentStatus: "Paid" } : { balanceStatus: "Paid" }),
          ...(advance ? { status: project.status } : {}),
        },
        data,
      });
      if (claimed.count !== 1) {
        throw new TransitionError("That payment was just verified by someone else. Refresh the page.");
      }
      // Express: the days the client paid for start now, not when they ordered.
      if (leg === "downpayment") await startExpressClock(tx, project.id, now);

      // Confirm exactly the row mark-as-paid created — never a live Paystack
      // checkout (source PAYSTACK). A leg marked before that row existed gets
      // its Confirmed row created here, as before.
      const pendingRows = await tx.payment.findMany({
        where: pendingPaymentId
          ? { id: pendingPaymentId, projectId: project.id, type: paymentType, status: "Pending", source: "MANUAL" }
          : { projectId: project.id, type: paymentType, status: "Pending", source: "MANUAL" },
        orderBy: { createdAt: "desc" },
        select: { id: true, paymentMethod: true, reference: true, notes: true },
      });
      if (pendingPaymentId && pendingRows.length === 0) {
        throw new TransitionError("That payment row is no longer awaiting verification. Refresh the page.");
      }
      let payment: { id: string };
      if (pendingRows.length > 0) {
        const [row, ...stale] = pendingRows;
        const confirmed = await tx.payment.updateMany({
          where: { id: row.id, status: "Pending" },
          data: {
            status: "Confirmed",
            amount,
            paymentMethod: paymentMethod || row.paymentMethod,
            reference: reference || row.reference,
            notes: notes || row.notes,
            confirmedById: changedById,
            ambassadorId: project.ambassadorId,
            isAmbassadorDriven: project.ambassadorId != null,
            date: paidOn,
          },
        });
        if (confirmed.count !== 1) {
          throw new TransitionError("That payment was just verified by someone else. Refresh the page.");
        }
        if (stale.length > 0) {
          await tx.payment.updateMany({
            where: { id: { in: stale.map((s) => s.id) }, status: "Pending" },
            data: { status: "Rejected", notes: "Superseded: the leg was confirmed on another row" },
          });
        }
        payment = { id: row.id };
      } else {
        payment = await tx.payment.create({
          data: {
            paymentId,
            type: paymentType,
            direction: "INFLOW",
            projectId: project.id,
            personName: project.client.fullName,
            personRole: "Client",
            amount,
            paymentMethod: paymentMethod || null,
            reference: reference || null,
            notes: notes || null,
            confirmedById: changedById,
            status: "Confirmed",
            source: "MANUAL",
            ambassadorId: project.ambassadorId,
            isAmbassadorDriven: project.ambassadorId != null,
            date: paidOn,
          },
          select: { id: true },
        });
      }
      // EduCraft's retained share of this money goes into the four buckets.
      await syncProjectBuckets(tx, project.id, {
        reason: "PAYMENT",
        paymentId: payment.id,
        month: monthKeyOf(paidOn),
        recordedById: changedById,
      });
      // A confirmed downpayment on a referred job is the ambassador's conversion (Phase 3).
      if (leg === "downpayment") await recordConversion(tx, project.id, { paymentId: payment.id, paidOn });
      // Fire every leg this confirmation makes owed: the ambassador conversion above covers referred
      // downpayments; this covers a direct downpayment (a downpayment-triggered worker/custom row) and
      // the balance leg (a full_payment-triggered row). Idempotent — a second run finds the rows unchanged.
      await reconcileProjectPayouts(tx, project.id);
      if (advance) {
        await tx.projectStatusLog.create({
          data: {
            projectId: project.id,
            fromStatus: project.status,
            toStatus: advance,
            changedById,
            notes: `${leg === "downpayment" ? "Downpayment" : "Balance"} verified`,
          },
        });
      }
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "PAYMENT",
        title: "Payment received",
        body: `Your ${legLabel} of ${formatNaira(amount)} is confirmed.`,
        dedupeKey: `payment:${payment.id}`,
      });
      confirmedRowId = payment.id;
    },
    { timeout: 60_000, maxWait: 10_000 }
  );

  // D10: after the confirm transaction commits, render and store the receipt PDF
  // so the client's Payments tab can serve a stable audit-trail artefact instead
  // of re-rendering every time. Never blocks the response, never throws.
  const receiptTargetId = confirmedRowId;
  if (receiptTargetId) {
    waitUntil(
      (async () => {
        try {
          const { storeReceipt } = await import("@/lib/services/billing");
          await storeReceipt(receiptTargetId);
        } catch (error) {
          console.error("[verifyPayment] receipt store threw", error);
        }
      })(),
    );
  }

  await notifyClient(project.id, {
    title: "Payment received",
    message: `Your ${legLabel} for ${project.projectId} is confirmed.`,
    type: "success",
    tab: "payments",
    email: {
      kind: "payment",
      heading: "Payment received",
      lines: [`Your ${legLabel} of ${formatNaira(amount)} is confirmed. Thank you.`, "Your receipt is in the Payments tab of your dashboard."],
      ctaLabel: "View your receipt",
    },
  });

  // A verified downpayment is what turns a referred client into a paying one.
  if (leg === "downpayment" && project.ambassador?.userId) {
    await notifyUsers([project.ambassador.userId], {
      title: "A client you referred has paid",
      message: `They paid their downpayment on ${project.projectId}. That is one more paying client toward your next level.`,
      type: "success",
      link: "/ambassador/commissions",
    });
  }
  // The job is now confirmed — email its ambassador if they haven't been yet
  // (a public-intake referral, or an allocation saved without emailing).
  if (leg === "downpayment") await emailPendingCommission(project.id);
  // Balance in: the balance hold ends, the finished work is released and the project delivered
  // (src/lib/balance-hold.ts; dynamic import, the service imports this file).
  if (advance === "BALANCE_VERIFIED") {
    const { afterBalanceCleared } = await import("@/lib/services/balance-hold");
    await afterBalanceCleared(project.id, changedById);
  }
  // An order paid once, when it is ready: that was its only payment.
  if (leg === "downpayment") await settlePayOnce(project.id, changedById).catch((e) => console.error("[papers] settle failed", e));
  // Operations marked it paid and has been waiting on this.
  await notifyRole(["COO"], {
    title: "Payment confirmed",
    message: `${project.projectId}: the ${legLabel} of ${formatNaira(amount)} is confirmed by finance${advance ? " — the project moved on" : ""}.`,
    type: "success",
    link: `/admin/projects/${project.projectId}`,
  });

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

interface RejectPaymentOptions {
  leg: "downpayment" | "balance";
  changedById: string;
  note: string;
  pendingPaymentId?: string;
}

/**
 * Finance refusing a payment that was marked paid: the leg goes back to
 * Unpaid and the awaiting-verification row is marked Rejected. Nothing was
 * allocated (buckets only ever see Confirmed rows), so there is nothing to
 * reverse.
 */
export async function rejectPayment(idOrCode: string, { leg, changedById, note, pendingPaymentId }: RejectPaymentOptions): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, projectId: true, status: true, downpaymentStatus: true, balanceStatus: true },
  });
  if (!project) throw new TransitionError("Project not found");
  const legStatus = leg === "downpayment" ? project.downpaymentStatus : project.balanceStatus;
  if (legStatus !== "Paid") throw new TransitionError("Only a payment marked paid can be refused");

  const paymentType = leg === "downpayment" ? ("CLIENT_DOWNPAYMENT" as const) : ("CLIENT_BALANCE" as const);
  const legLabel = leg === "downpayment" ? "downpayment" : "balance";

  await db.$transaction(async (tx) => {
    const claimed = await tx.project.updateMany({
      where: { id: project.id, ...(leg === "downpayment" ? { downpaymentStatus: "Paid" } : { balanceStatus: "Paid" }) },
      data:
        leg === "downpayment"
          ? { downpaymentStatus: "Unpaid", downpaymentDate: null, downpaymentReference: null }
          : { balanceStatus: "Unpaid", balanceDate: null, balanceReference: null },
    });
    if (claimed.count !== 1) throw new TransitionError("That payment was just verified by someone else. Refresh the page.");
    await tx.payment.updateMany({
      where: pendingPaymentId
        ? { id: pendingPaymentId, projectId: project.id, status: "Pending", source: "MANUAL" }
        : { projectId: project.id, type: paymentType, status: "Pending", source: "MANUAL" },
      data: { status: "Rejected", confirmedById: changedById, notes: `Refused: ${note}` },
    });
    const log = await tx.projectStatusLog.create({
      data: { projectId: project.id, fromStatus: project.status, toStatus: project.status, changedById, notes: `${legLabel[0].toUpperCase()}${legLabel.slice(1)} payment refused: ${note}` },
      select: { id: true },
    });
    await recordUpdate(tx, {
      projectId: project.id,
      kind: "PAYMENT",
      title: "Payment not confirmed",
      body: `We could not confirm your ${legLabel} payment. Please check the transfer and message us if you need help.`,
      dedupeKey: `payment-refused:${log.id}`,
    });
  }, { timeout: 30_000, maxWait: 10_000 });

  await notifyClient(project.id, {
    title: "Payment not confirmed",
    message: `Your ${legLabel} for ${project.projectId} could not be confirmed. Please check with us.`,
    type: "warning",
    tab: "payments",
  });
  await notifyRole(["COO"], {
    title: "Payment refused by finance",
    message: `${project.projectId}: the ${legLabel} marked paid could not be confirmed (${note}). The leg is back to unpaid.`,
    type: "warning",
    link: `/admin/projects/${project.projectId}`,
  });

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

/**
 * Delivers a project that is fully paid (BALANCE_VERIFIED) once its complete
 * document has been released to the client. Called after a release and after
 * a balance is verified, whichever comes second. Never throws: the caller's
 * own action already succeeded.
 */
export async function deliverIfFinalReleased(projectDbId: string): Promise<boolean> {
  try {
    const project = await db.project.findUnique({
      where: { id: projectDbId },
      select: {
        status: true,
        deliverables: {
          where: { ...FINISHED_WORK_WHERE, archivedAt: null },
          select: { versions: { where: { releaseNo: { not: null } }, select: { id: true }, take: 1 } },
        },
      },
    });
    if (!project || project.status !== "BALANCE_VERIFIED") return false;
    // Every part of the finished work released: the complete document, or every paper of a publication order.
    if (!project.deliverables.length || !project.deliverables.every((d) => d.versions.length > 0)) return false;
    await transitionProject(projectDbId, "DELIVERED", {
      changedById: null,
      note: "Delivered: balance paid and the finished work released",
    });
    return true;
  } catch (error) {
    if (!(error instanceof TransitionError)) console.error("[deliverIfFinalReleased]", error);
    return false;
  }
}

export interface MarkPaidDetails {
  paymentMethod?: string;
  reference?: string;
  /** ISO date (YYYY-MM-DD) the client says they paid; defaults to now. */
  paymentDate?: string;
  notes?: string;
}

/**
 * Record that a client says they've paid — moves the leg to "Paid"
 * (unverified) and writes the Revenue Tracker's awaiting-verification row (a
 * MANUAL Pending Payment) for finance to confirm or refuse. Does not advance
 * the status and allocates nothing: buckets only ever see Confirmed money.
 */
export async function markPaymentPaid(
  idOrCode: string,
  leg: "downpayment" | "balance",
  details: MarkPaidDetails = {}
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      downpaymentStatus: true,
      downpaymentAmount: true,
      balanceStatus: true,
      balanceAmount: true,
      paymentPlan: true,
      ambassadorId: true,
      client: { select: { fullName: true } },
      waitsForParent: true,
      parentProject: { select: { projectId: true, status: true } },
    },
  });
  if (!project) throw new TransitionError("Project not found");

  // A cart line that waits for its report (papers from a dissertation) starts only once that report is
  // approved, so its downpayment is not recorded by hand before then either (founder, 8 Dec 2026).
  const held = leg === "downpayment" ? waitingLineHold({ waitsForParent: project.waitsForParent, parent: project.parentProject }, "staff") : null;
  if (held) throw new TransitionError(held);

  const legStatus = leg === "downpayment" ? project.downpaymentStatus : project.balanceStatus;
  if (legStatus === "Verified") throw new TransitionError("That payment is already verified");
  if (legStatus === "Paid") throw new TransitionError("That payment is already marked paid");

  const now = new Date();
  const paidOn = details.paymentDate ? new Date(details.paymentDate) : now;
  const charge = leg === "downpayment" ? null : await nextBalanceCharge(db, project);
  const amount = leg === "downpayment" ? project.downpaymentAmount : (charge?.amount ?? project.balanceAmount);
  if (!(amount > 0)) throw new TransitionError("Nothing is owed on that leg");
  const legLabel = leg === "downpayment"
    ? "downpayment"
    : charge?.instalment
      ? INSTALMENT_TEXT.partLabel(charge.instalment.number, charge.instalment.count).toLowerCase()
      : "balance";
  const paymentId = await nextId("PAYMENT");

  await db.$transaction([
    db.project.update({
      where: { id: project.id },
      data:
        leg === "downpayment"
          ? { downpaymentStatus: "Paid", downpaymentDate: paidOn }
          : { balanceStatus: "Paid", balanceDate: paidOn },
    }),
    db.payment.create({
      data: {
        paymentId,
        type: leg === "downpayment" ? "CLIENT_DOWNPAYMENT" : "CLIENT_BALANCE",
        direction: "INFLOW",
        projectId: project.id,
        personName: project.client.fullName,
        personRole: "Client",
        amount,
        paymentMethod: details.paymentMethod || null,
        reference: details.reference || null,
        notes: details.notes || null,
        status: "Pending",
        source: "MANUAL",
        ambassadorId: project.ambassadorId,
        isAmbassadorDriven: project.ambassadorId != null,
        date: paidOn,
      },
    }),
  ]);

  await notifyFinance({
    title: "Payment awaiting verification",
    message: `${project.projectId}: ${legLabel} of ${formatNaira(amount)} marked paid — confirm it in the Revenue Tracker.`,
    type: "warning",
    link: "/admin/finance/revenue?status=Pending",
  });

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

interface AssignWorkerOptions {
  workerId: string;
  changedById: string;
}

/** Statuses where a worker is already active on the project — swapping here is a handoff, not a first assignment. */
export const REASSIGNABLE_IN_FLIGHT_STATUSES: ProjectStatus[] = [
  "IN_PROGRESS",
  "AWAITING_CLIENT_INPUT",
  "REVISION_NEEDED",
];

/**
 * Assigns a worker. Handles both the first assignment (REQUIREMENTS_CONFIRMED
 * → ASSIGNED, unchanged from before) and reassigning an already-assigned
 * project to someone else — pipeline status stays put for a reassignment, so
 * swapping workers mid-project doesn't rewind progress or lose revision
 * context. The previous worker (if any) is notified they've been taken off it.
 */
export async function assignWorker(
  idOrCode: string,
  { workerId, changedById }: AssignWorkerOptions
): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, projectId: true, status: true, workerId: true },
  });
  if (!project) throw new TransitionError("Project not found");

  const isFirstAssignment = project.status === "REQUIREMENTS_CONFIRMED";
  const isReassignment =
    project.status === "ASSIGNED" || REASSIGNABLE_IN_FLIGHT_STATUSES.includes(project.status);
  if (!isFirstAssignment && !isReassignment) {
    throw new TransitionError("This project can't be assigned a worker right now");
  }
  if (project.workerId === workerId) {
    throw new TransitionError("This worker is already assigned");
  }

  const worker = await db.worker.findUnique({
    where: { id: workerId },
    select: { id: true, userId: true, fullName: true },
  });
  if (!worker) throw new TransitionError("Worker not found");
  const newWorkerName = worker.fullName;

  const previousWorker = project.workerId
    ? await db.worker.findUnique({ where: { id: project.workerId }, select: { userId: true, fullName: true } })
    : null;

  const now = new Date();
  const data: Prisma.ProjectUncheckedUpdateInput = { workerId, assignedDate: now };
  if (isFirstAssignment) {
    data.status = "ASSIGNED";
    data.workerAccepted = false;
  } else if (project.status === "ASSIGNED") {
    // Original worker hadn't accepted yet — the new one still needs to.
    data.workerAccepted = false;
  } else {
    // Work is already underway — treat a manual reassignment as an immediate handoff.
    data.workerAccepted = true;
    data.workerAcceptedDate = now;
  }

  const assignedFeed = statusFeedEntry(project.status, "ASSIGNED");
  await db.$transaction([
    db.project.update({ where: { id: project.id }, data }),
    db.projectStatusLog.create({
      data: {
        projectId: project.id,
        fromStatus: project.status,
        toStatus: (data.status as ProjectStatus | undefined) ?? project.status,
        changedById,
        notes: isFirstAssignment ? "Worker assigned" : "Worker reassigned",
      },
    }),
    // The COO's timeline: who was put on it (and who came off).
    db.projectNote.create({
      data: {
        projectId: project.id,
        kind: "REASSIGN",
        authorType: "SYSTEM",
        authorId: changedById,
        content: isFirstAssignment
          ? `Assigned to ${newWorkerName}`
          : `Reassigned${previousWorker?.fullName ? ` from ${previousWorker.fullName}` : ""} to ${newWorkerName}`,
      },
    }),
    // The client hears once that a specialist is on it; hand-offs stay internal.
    ...(isFirstAssignment && assignedFeed
      ? [
          db.projectUpdate.createMany({
            data: [
              {
                projectId: project.id,
                kind: "STATUS" as const,
                title: assignedFeed.title,
                body: assignedFeed.body ?? null,
                dedupeKey: `assigned:${project.id}`,
              },
            ],
            skipDuplicates: true,
          }),
        ]
      : []),
  ]);
  if (isFirstAssignment) {
    await notifyClient(project.id, {
      title: "Specialist assigned",
      message: `A specialist in your field is now on ${project.projectId}.`,
    });
  }

  await notifyUsers([worker.userId], {
    title: isFirstAssignment ? "New project assigned" : "Project reassigned to you",
    message: isFirstAssignment
      ? `${project.projectId} has been assigned to you — accept it to start.`
      : `${project.projectId} has been reassigned to you.`,
    type: "info",
    link: workerProjectPath(project.projectId),
  });
  if (previousWorker?.userId) {
    await notifyUsers([previousWorker.userId], {
      title: "Reassigned off a project",
      message: `${project.projectId} has been reassigned to another worker.`,
      type: "warning",
      link: "/worker/projects",
    });
  }

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

/**
 * Removes an assignment — only while it's still unaccepted (status ASSIGNED).
 * Once a worker has accepted and started, use assignWorker to hand it to
 * someone else instead of leaving the project in a worker-less in-progress state.
 */
export async function unassignWorker(idOrCode: string, changedById: string): Promise<ProjectDetail> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, projectId: true, status: true, workerId: true },
  });
  if (!project) throw new TransitionError("Project not found");
  if (project.status !== "ASSIGNED") {
    throw new TransitionError("Only an unaccepted assignment can be removed");
  }

  const worker = project.workerId
    ? await db.worker.findUnique({ where: { id: project.workerId }, select: { userId: true } })
    : null;

  await db.$transaction([
    db.project.update({
      where: { id: project.id },
      data: { workerId: null, assignedDate: null, workerAccepted: false, status: "REQUIREMENTS_CONFIRMED" },
    }),
    db.projectStatusLog.create({
      data: {
        projectId: project.id,
        fromStatus: "ASSIGNED",
        toStatus: "REQUIREMENTS_CONFIRMED",
        changedById,
        notes: "Assignment removed",
      },
    }),
  ]);

  if (worker?.userId) {
    await notifyUsers([worker.userId], {
      title: "Assignment removed",
      message: `You are no longer assigned to ${project.projectId}.`,
      type: "warning",
      link: "/worker/projects",
    });
  }

  const detail = await getProjectDetail(project.id);
  if (!detail) throw new TransitionError("Project vanished mid-update");
  return detail;
}

export async function updateInternalNotes(
  idOrCode: string,
  notes: string
): Promise<{ internalNotes: string | null }> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true },
  });
  if (!project) throw new TransitionError("Project not found");

  return db.project.update({
    where: { id: project.id },
    data: { internalNotes: notes.trim() || null },
    select: { internalNotes: true },
  });
}

// ─────────────────────────────────────────────────────────────
// Manual creation
// ─────────────────────────────────────────────────────────────

export interface CreateProjectResult {
  id: string;
  projectId: string;
}

/**
 * Admin-side project creation for WhatsApp intake. Resolves or creates the
 * client, prices the service, links a referring ambassador if the code checks
 * out, and opens the project at NEW with a status-log entry — all in one
 * transaction so a half-created project can never exist.
 */
export async function createProjectManual(
  input: CreateProjectInput,
  createdById: string
): Promise<CreateProjectResult> {
  const service = await db.service.findUnique({
    where: { id: input.serviceId },
    include: { variants: true },
  });
  if (!service) throw new TransitionError("Service not found");
  // Publication orders hold a number of papers, priced on their own ladder.
  const papers = isPublicationService(service.serviceCode) ? normalizePaperCount(input.papers) : null;
  // The structure in force now is the one this project is computed under for good.
  const cashflow = await getActiveCashflow();
  const structure = cashflow.structure;

  let variantAddon = 0;
  let serviceVariantId: string | null = null;
  if (input.serviceVariantId) {
    const variant = service.variants.find((v) => v.id === input.serviceVariantId && v.isActive);
    if (!variant) throw new TransitionError("Service variant not found");
    variantAddon = variant.priceAddon;
    serviceVariantId = variant.id;
  }

  // Express (8 Dec 2026): the days picked, priced from the CEO's schedule on the
  // base + option. An override replaces the whole total and is read as including the fee.
  // A publication order's ladder already holds its per-paper option, so nothing is added on top.
  const base = papers
    ? { basePrice: intakeBasePrice({ serviceCode: service.serviceCode, basePrice: service.basePrice, variantAddon, papers }), variantAddon: 0 }
    : { basePrice: service.basePrice, variantAddon };
  const express = input.proBono
    ? { pick: null, expressSurcharge: 0, isExpressDelivery: false }
    : expressPriceFields(service, base.basePrice + base.variantAddon, input, (m) => new TransitionError(m));
  const price = computePrice({
    ...base,
    expressSurcharge: express.expressSurcharge,
    isExpressDelivery: express.isExpressDelivery,
    override: input.priceOverride ?? null,
    downpaymentPercentage: service.downpaymentPercentage,
  });

  // An instalment plan picked on the form (2 or 3 parts), held to the same
  // rules as a plan link: the first part becomes the downpayment leg and the
  // later parts add up to the balance leg (src/lib/finance/instalment-rules.ts).
  const planShares = !input.proBono && input.paymentShares?.length ? input.paymentShares : null;
  if (planShares) {
    const problems = planProblems(planShares, structure);
    if (problems.length) throw new TransitionError(problems[0]);
  }
  const legs = planShares
    ? legsForPlan(price.payable, { shares: planShares })
    : { downpaymentAmount: price.downpaymentAmount, balanceAmount: price.balanceAmount };

  // Ambassador allocation: picked on the form (any rate the admin sets, or
  // their tier rate), else a referral code for a brand-new client, else none.
  let ambassadorId: string | null = null;
  let ambassadorCommRate: number | null = null;
  let referralCodeUsed: string | null = null;
  let ambassadorName = "";

  const proBono = input.proBono;
  const referralCode =
    input.clientMode === "new" && !proBono ? (input.referralCode ?? "").trim() : "";
  if (input.ambassadorId && !proBono) {
    try {
      const picked = await resolveAmbassadorRate(input.ambassadorId, input.ambassadorRate);
      ambassadorId = picked.id;
      ambassadorName = picked.fullName;
      ambassadorCommRate = picked.rate;
    } catch (error) {
      if (error instanceof CommissionError) throw new TransitionError(error.message);
      throw error;
    }
  } else if (referralCode) {
    const ambassador = await db.ambassador.findUnique({
      where: { referralCode },
      select: { id: true, tier: true, status: true, fullName: true },
    });
    if (ambassador && ambassador.status !== "Suspended" && ambassador.status !== "Terminated") {
      ambassadorId = ambassador.id;
      ambassadorName = ambassador.fullName;
      ambassadorCommRate = ratePercentForTier(ambassador.tier, structure.tiers);
      referralCodeUsed = referralCode;
    }
  }

  // Commissions are shares of the price without the express fee; the fee is split on its own.
  const split = computeSplit(price.commissionBase, ambassadorCommRate, workersPercent(structure));
  const expressCols = expressColumns(express.pick, expressWorkerSharePercent(structure));
  const parentInfo = ambassadorId && !proBono ? await resolveParentCommission(ambassadorId, ambassadorCommRate ?? 0) : null;
  const parentCommission = parentInfo ? commissionFor(price.commissionBase, parentInfo.rate) : null;

  const now = new Date();
  const clientDeadline = input.clientDeadline ? new Date(input.clientDeadline) : null;
  const internalDeadline = express.pick
    ? expressDueFrom(now, express.pick.days) // provisional: the downpayment restarts the express clock
    : (clientDeadline ?? new Date(now.getTime() + service.estimatedDays * 86_400_000));

  const additionalData: Record<string, unknown> = {};
  if (input.courseTitle) additionalData.courseTitle = input.courseTitle;
  if (input.courseCode) additionalData.courseCode = input.courseCode;
  if (input.wordCount) additionalData.wordCount = input.wordCount;
  if (papers) additionalData.papers = papers;

  // One client ID per person: a "new" client whose email is already on record
  // must be picked as the existing client instead of becoming a second record.
  if (input.clientMode === "new" && input.email?.trim()) {
    const sameEmail = await db.client.findFirst({
      where: { email: { equals: input.email.trim(), mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      select: { clientId: true, fullName: true },
    });
    if (sameEmail) {
      throw new TransitionError(
        `${sameEmail.fullName} (${sameEmail.clientId}) already uses this email. Choose "Existing client" and pick them, so they keep one client ID.`
      );
    }
  }

  // Ids generated up front so the transaction only does writes.
  const newProjectId = await nextId("PROJECT");
  const newClientId = input.clientMode === "new" ? await nextId("CLIENT") : null;
  // A person with an EduCraft login with this email (worker, ambassador, client) sees it in the same dashboard.
  const ownerLoginId = input.clientMode === "new" ? await loginForEmail(input.email) : null;

  const created = await db.$transaction(async (tx) => {
    let clientId: string;

    if (input.clientMode === "existing") {
      if (!input.clientId) throw new TransitionError("No client selected");
      const existing = await tx.client.findUnique({
        where: { id: input.clientId },
        select: { id: true, referredById: true },
      });
      if (!existing) throw new TransitionError("Selected client not found");
      clientId = existing.id;
      // First ambassador credited for this client becomes their referrer.
      if (ambassadorId && !existing.referredById) {
        await tx.client.update({ where: { id: existing.id }, data: { referredById: ambassadorId } });
      }
    } else {
      const newClient = await tx.client.create({
        data: {
          clientId: newClientId as string,
          fullName: (input.fullName ?? "").trim(),
          phone: (input.phone ?? "").trim(),
          email: input.email ? input.email : null,
          universityId: input.universityId as string,
          faculty: input.faculty ?? "",
          department: (input.department ?? "").trim(),
          level: (input.level ?? "").trim(),
          referredById: ambassadorId,
          referralCodeUsed,
          status: "Active",
          userId: ownerLoginId,
        },
        select: { id: true },
      });
      clientId = newClient.id;
    }

    const project = await tx.project.create({
      data: {
        projectId: newProjectId,
        clientId,
        serviceId: service.id,
        serviceVariantId,
        status: proBono ? "DOWNPAYMENT_VERIFIED" : "NEW",
        ...expressCols,
        projectTitle: input.projectTitle,
        matricNumber: input.matricNumber || null,
        supervisorName: input.supervisorName || null,
        otherSupervisors: input.otherSupervisors || null,
        hodName: input.hodName || null,
        referencingStyle: input.referencingStyle ? input.referencingStyle : null,
        minimumPages: input.minimumPages || null,
        projectType: input.projectType ? input.projectType : "NOT_APPLICABLE",
        // The service says the level; the admin form may override it (a PhD is always made here).
        degreeLevel: input.degreeLevel || degreeLevelForService(service.serviceCode),
        intakeModeAnswer: input.intakeModeAnswer ? input.intakeModeAnswer : null,
        chapterCount: input.chapterCount ?? null,
        specialInstructions: input.specialInstructions || null,
        additionalData:
          Object.keys(additionalData).length > 0
            ? (additionalData as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        clientDeadline,
        internalDeadline,
        expectedDeliveryAt: express.pick ? internalDeadline : (clientDeadline ?? internalDeadline),
        cashflowVersionId: cashflow.id,
        ...(proBono
          ? { ...proBonoFinancials(), proBonoReason: input.proBonoReason?.trim() || null }
          : {
              price: price.total,
              downpaymentAmount: legs.downpaymentAmount,
              balanceAmount: legs.balanceAmount,
              ...(planShares ? { paymentPlan: { shares: planShares } as Prisma.InputJsonValue } : {}),
              downpaymentStatus: "Unpaid",
              balanceStatus: "Unpaid",
              ambassadorId,
              ambassadorCommRate,
              ambassadorCommission: split.ambassadorCommission,
              ambassadorAllocatedAt: ambassadorId ? now : null,
              parentAmbassadorId: parentInfo?.id ?? null,
              parentCommRate: parentInfo?.rate ?? null,
              parentCommission,
              workerPayoutRate: workersPercent(structure),
              workerPayout: split.workerPayout,
              educraftRevenue:
                split.educraftRevenue - (parentCommission ?? 0) + (expressCols.expressSurcharge ?? 0) - (expressCols.expressWorkerShare ?? 0),
            }),
      },
      select: { id: true, projectId: true },
    });

    if (ambassadorId && ambassadorCommRate != null && split.ambassadorCommission != null) {
      await upsertCommissionExpense(tx, {
        projectDbId: project.id,
        projectCode: project.projectId,
        ambassadorName,
        rate: ambassadorCommRate,
        commission: split.ambassadorCommission,
        date: now,
      });
    }
    if (parentInfo && parentCommission != null) {
      await upsertParentCommissionExpense(tx, {
        projectDbId: project.id,
        projectCode: project.projectId,
        parentName: parentInfo.fullName,
        subName: ambassadorName,
        rate: parentInfo.rate,
        commission: parentCommission,
        date: now,
      });
    }

    // The ambassador's referral row for this job (PENDING until the downpayment is confirmed).
    if (ambassadorId) await ensureProjectReferral(tx, project.id, "ADMIN", createdById);

    await tx.projectStatusLog.create({
      data: {
        projectId: project.id,
        fromStatus: "NEW",
        toStatus: proBono ? "DOWNPAYMENT_VERIFIED" : "NEW",
        changedById: createdById,
        notes: proBono
          ? `Pro bono project created manually by admin: ${input.proBonoReason?.trim()}`
          : "Project created manually by admin",
      },
    });
    await recordUpdate(tx, {
      projectId: project.id,
      kind: "STATUS",
      title: "Order received",
      body: proBono ? "Your project is confirmed. No payment needed." : "We have your order.",
      dedupeKey: `created:${project.id}`,
    });

    return project;
  }, { timeout: 30_000 });

  // The admin logged this job against an ambassador — email them (and their
  // parent, if one earns a cut too) their commission now, as the original
  // panel's "Log" did. If not now (or the send fails), they're emailed when
  // the downpayment is verified. A mail failure never fails project creation.
  if (ambassadorId && input.notifyAmbassador) {
    await emailCommission(created.id);
    if (parentInfo) await emailParentCommission(created.id);
  }

  return { id: created.id, projectId: created.projectId };
}

// ─────────────────────────────────────────────────────────────
// ID generation
// ─────────────────────────────────────────────────────────────

/**
 * Where each ID lives, and which stored spellings count towards the next
 * number. The pre-Sept-2026 client/worker spellings (EC-C-, EC-W-) still count,
 * so a row created before `npm run migrate:ids` runs can never take a number
 * that migration will need. Table and column names are fixed here, never
 * user input — the only reason they may go into raw SQL.
 */
const ID_SOURCE: Record<IdKind, { table: string; column: string; pattern: string }> = {
  PROJECT: { table: "Project", column: "projectId", pattern: "^EC-([0-9]+)$" },
  CLIENT: { table: "Client", column: "clientId", pattern: "^(?:ECC-|EC-C-)([0-9]+)$" },
  WORKER: { table: "Worker", column: "workerId", pattern: "^(?:ECW-|EC-W-)([0-9]+)$" },
  AMBASSADOR: { table: "Ambassador", column: "ambassadorId", pattern: "^EC-A-([0-9]+)$" },
  PAYMENT: { table: "Payment", column: "paymentId", pattern: "^EC-PAY-([0-9]+)$" },
};

/** Where the codes of deleted test projects are kept (Settings > Test data). */
const TOMBSTONE_SOURCE: Partial<Record<IdKind, { column: string; onlyClientDeleted: boolean }>> = {
  PROJECT: { column: "projectCode", onlyClientDeleted: false },
  CLIENT: { column: "clientCode", onlyClientDeleted: true },
};

async function idTaken(kind: IdKind, id: string): Promise<boolean> {
  switch (kind) {
    case "PROJECT":
      return (await db.project.count({ where: { projectId: id } })) > 0;
    case "CLIENT":
      return (await db.client.count({ where: { clientId: id } })) > 0;
    case "WORKER":
      return (await db.worker.count({ where: { workerId: id } })) > 0;
    case "AMBASSADOR":
      return (await db.ambassador.count({ where: { ambassadorId: id } })) > 0;
    case "PAYMENT":
      return (await db.payment.count({ where: { paymentId: id } })) > 0;
  }
}

/**
 * Next sequential id for an entity type (formats in src/lib/id-format.ts):
 * the highest number already used, plus one. Max-based rather than
 * count-based, so deleting a row in the middle can never hand out a number
 * that is still taken.
 *
 * Always reads through `db` (never a transaction client) and is meant to be
 * called BEFORE opening a transaction — keeping these round-trips out of the
 * interactive-transaction budget. Callers that write inside a transaction
 * should catch a P2002 on the id column and retry with a fresh call.
 */
export async function nextId(kind: IdKind): Promise<string> {
  const { table, column, pattern } = ID_SOURCE[kind];
  const rows = await db.$queryRaw<{ max: number | null }[]>(
    Prisma.sql`SELECT MAX(CAST(substring(${Prisma.raw(`"${column}"`)} FROM ${pattern}::text) AS INTEGER)) AS max
               FROM ${sqlTable(table)}`
  );
  let highest = rows[0]?.max ?? 0;
  // A deleted test project's code (and its client's, when that went too) is never handed out again:
  // emails, receipts and the client's own notes may still quote it.
  const tombstone = TOMBSTONE_SOURCE[kind];
  if (tombstone) {
    const deleted = await db.$queryRaw<{ max: number | null }[]>(
      Prisma.sql`SELECT MAX(CAST(substring(${Prisma.raw(`"${tombstone.column}"`)} FROM ${pattern}::text) AS INTEGER)) AS max
                 FROM ${sqlTable("DeletedProject")}
                 WHERE ${tombstone.onlyClientDeleted ? Prisma.sql`"clientDeleted" = true` : Prisma.sql`TRUE`}`
    );
    highest = Math.max(highest, deleted[0]?.max ?? 0);
  }

  for (let attempt = 1; attempt <= 5; attempt++) {
    const candidate = formatId(kind, highest + attempt);
    if (!(await idTaken(kind, candidate))) return candidate;
  }

  // Fall back to a timestamp suffix rather than loop forever.
  return `${ID_FORMAT[kind].prefix}${Date.now().toString().slice(-6)}`;
}
