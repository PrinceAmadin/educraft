import { Prisma, type ProjectStatus } from "@prisma/client";
import { FINISHED_STATUSES, deadlineView } from "@/lib/project-display";
import { NOT_ACTIVE_WORK_STATUSES } from "@/lib/balance-hold";
import { db } from "@/lib/db";
import { NOT_OWED, isPaid } from "@/lib/finance/payout-status";
import { WORKER_FILE_WHERE } from "@/lib/services/file-access";
import { transitionProject, TransitionError } from "@/lib/services/projects";
import {
  workerMetrics,
  WORKER_ACTIVE_STATUSES,
  type WorkerProjectFacts,
} from "@/lib/worker-metrics";
import { NOT_SUB_ORDER } from "@/lib/presentation/sub-order";
import { nextActionsFor } from "@/lib/services/next-action";
import type { NextAction } from "@/lib/operations/next-action";

/** The Worker row for the signed-in worker user. */
export async function getWorkerByUserId(userId: string) {
  return db.worker.findUnique({ where: { userId } });
}

const factSelect = {
  status: true,
  revisionCount: true,
  qaScore: true,
  assignedDate: true,
  deliveryDate: true,
  internalDeadline: true,
  workerPayout: true,
  workerPayoutPaid: true,
} satisfies Prisma.ProjectSelect;

function toFacts(
  rows: Prisma.ProjectGetPayload<{ select: typeof factSelect }>[]
): WorkerProjectFacts[] {
  return rows.map((r) => ({
    status: r.status,
    revisionCount: r.revisionCount,
    qaScore: r.qaScore,
    assignedDate: r.assignedDate,
    deliveryDate: r.deliveryDate,
    internalDeadline: r.internalDeadline,
    workerPayout: r.workerPayout,
    workerPayoutPaid: r.workerPayoutPaid,
  }));
}

// ── Dashboard ────────────────────────────────────────────────

export interface WorkerAssignmentRow {
  id: string;
  projectId: string;
  projectTitle: string | null;
  status: ProjectStatus;
  serviceName: string;
  clientName: string;
  deadline: string | null;
  /** "Paused · 12 days" while the clock is stopped, else null. */
  paused: string | null;
  /** "Delivered 4 Dec 2026 · on time" once the work is over (no countdown), else null. */
  finished: string | null;
  /** True when it was delivered late: the finished line reads gold, not green. */
  late: boolean;
  /** Express (8 Dec 2026): the bonus for handing it in by the express date. */
  express: { bonus: number; dueAt: string | null; state: "possible" | "earned" | "missed" } | null;
  /** What happens now, from `next-action.ts`: "Your turn: read the draft of Paper 1", "With QA". */
  next: { title: string; yours: boolean } | null;
}

const nextLine = (n: NextAction | undefined): WorkerAssignmentRow["next"] => (n ? { title: n.worker.title, yours: n.worker.yours } : null);

function expressForRow(p: { expressWorkerShare?: number | null; expressDueAt?: Date | null; expressOnTime?: boolean | null }): WorkerAssignmentRow["express"] {
  if (!(p.expressWorkerShare && p.expressWorkerShare > 0)) return null;
  return {
    bonus: Math.round(p.expressWorkerShare),
    dueAt: p.expressDueAt ? p.expressDueAt.toISOString() : null,
    state: p.expressOnTime === true ? "earned" : p.expressOnTime === false ? "missed" : "possible",
  };
}

/** A specialist's list: the work still to do, or the work that is over. */
export type WorkerProjectView = "active" | "finished";

/** How many finished projects one page of the Finished tab shows, newest first. */
export const WORKER_FINISHED_PAGE = 50;

export interface WorkerDashboard {
  name: string;
  stats: {
    activeAssignments: number;
    completedThisMonth: number;
    earningsThisMonth: number;
    rating: number | null;
  };
  assignments: WorkerAssignmentRow[];
}

export async function getWorkerDashboard(workerId: string): Promise<WorkerDashboard> {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const worker = await db.worker.findUniqueOrThrow({
    where: { id: workerId },
    select: {
      fullName: true,
      maxConcurrentProjects: true,
      projects: {
        select: {
          ...factSelect,
          id: true,
          projectId: true,
          projectTitle: true,
          clientDeadline: true,
          deadlinePausedAt: true,
          finalCompletionDate: true,
          expressOnTime: true,
          expressWorkerShare: true,
          expressDueAt: true,
          service: { select: { serviceName: true } },
          client: { select: { fullName: true } },
        },
      },
    },
  });

  const metrics = workerMetrics(toFacts(worker.projects), worker.maxConcurrentProjects);

  const completedThisMonth = worker.projects.filter(
    (p) =>
      p.status === "COMPLETED" &&
      p.finalCompletionDate != null &&
      p.finalCompletionDate >= monthStart
  ).length;

  // Earnings recognised in the month a project completes.
  const earningsThisMonth = worker.projects
    .filter(
      (p) =>
        p.status === "COMPLETED" &&
        p.finalCompletionDate != null &&
        p.finalCompletionDate >= monthStart
    )
    // An express bonus counts once it was earned (handed in by the express date).
    .reduce((s, p) => s + (p.workerPayout ?? 0) + (p.expressOnTime === true ? (p.expressWorkerShare ?? 0) : 0), 0);

  const nextOf = await nextActionsFor(worker.projects.filter((p) => WORKER_ACTIVE_STATUSES.includes(p.status)).map((p) => p.id));
  const assignments: WorkerAssignmentRow[] = worker.projects
    .filter((p) => WORKER_ACTIVE_STATUSES.includes(p.status))
    .map((p) => {
      // A stopped clock: the date shown moves with the pause, so a paused
      // assignment never reads as late for waiting.
      const { pause, deadline } = deadlineView(p);
      return {
        id: p.id,
        projectId: p.projectId,
        projectTitle: p.projectTitle,
        status: p.status,
        serviceName: p.service.serviceName,
        clientName: p.client.fullName,
        deadline: deadline?.toISOString() ?? null,
        paused: pause ? pause.label : null,
        finished: null,
        late: false,
        express: expressForRow(p),
        next: nextLine(nextOf.get(p.id)),
      };
    })
    .sort((a, b) => {
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return a.deadline.localeCompare(b.deadline);
    });

  return {
    name: worker.fullName,
    stats: {
      activeAssignments: metrics.activeProjects,
      completedThisMonth,
      earningsThisMonth,
      rating: metrics.rating,
    },
    assignments,
  };
}

// ── Assignment list + detail ─────────────────────────────────

/**
 * A specialist's projects, split at the database so the list stays short however many jobs they have
 * done (founder, 5 Dec 2026): Active = everything still to work on, soonest deadline first; Finished =
 * delivered, completed, cancelled or refunded, latest delivery first, one page at a time. Counts for
 * both tabs come back with every call.
 */
export async function listWorkerProjects(
  workerId: string,
  view: WorkerProjectView = "active",
): Promise<{ rows: WorkerAssignmentRow[]; counts: Record<WorkerProjectView, number> }> {
  // Defence slides added to a report are worked on the report itself, so they are not a row here.
  // The balance hold (src/lib/balance-hold.ts): the specialist's part is done, so it reads as finished for them.
  const finishedWhere = { workerId, status: { in: [...FINISHED_STATUSES, ...NOT_ACTIVE_WORK_STATUSES] }, ...NOT_SUB_ORDER };
  const activeWhere = { workerId, status: { notIn: [...FINISHED_STATUSES, ...NOT_ACTIVE_WORK_STATUSES] }, ...NOT_SUB_ORDER };
  const [projects, active, finished] = await Promise.all([
    db.project.findMany({
      where: view === "finished" ? finishedWhere : activeWhere,
      orderBy: view === "finished" ? [{ deliveryDate: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }] : { createdAt: "desc" },
      ...(view === "finished" ? { take: WORKER_FINISHED_PAGE } : {}),
      select: {
        id: true,
        projectId: true,
        projectTitle: true,
        status: true,
        internalDeadline: true,
        clientDeadline: true,
        deadlinePausedAt: true,
        deliveryDate: true,
        expressWorkerShare: true,
        expressDueAt: true,
        expressOnTime: true,
        service: { select: { serviceName: true } },
        client: { select: { fullName: true } },
      },
    }),
    db.project.count({ where: activeWhere }),
    db.project.count({ where: finishedWhere }),
  ]);

  // Finished work has nothing left to say: its line is when it was delivered.
  const nextOf = view === "active" ? await nextActionsFor(projects.map((p) => p.id)) : new Map<string, NextAction>();
  const rows = projects.map((p) => {
    const { pause, deadline, finished: done } = deadlineView(p);
    return {
      id: p.id,
      projectId: p.projectId,
      projectTitle: p.projectTitle,
      status: p.status,
      serviceName: p.service.serviceName,
      clientName: p.client.fullName,
      deadline: deadline?.toISOString() ?? null,
      paused: pause ? pause.label : null,
      finished: done ? done.label : null,
      late: Boolean(done?.daysLate),
      express: expressForRow(p),
      next: nextLine(nextOf.get(p.id)),
    };
  });
  // The work still to do reads soonest deadline first.
  if (view === "active") rows.sort((a, b) => (!a.deadline ? 1 : !b.deadline ? -1 : a.deadline.localeCompare(b.deadline)));
  return { rows, counts: { active, finished } };
}

const assignmentSelect = {
  id: true,
  projectId: true,
  projectTitle: true,
  status: true,
  matricNumber: true,
  supervisorName: true,
  otherSupervisors: true,
  hodName: true,
  projectType: true,
  chapterCount: true,
  referencingStyle: true,
  dataRequirements: true,
  minimumPages: true,
  departmentOutline: true,
  specialInstructions: true,
  additionalData: true,
  internalDeadline: true,
  clientDeadline: true,
  deadlinePausedAt: true,
  // Express (8 Dec 2026): the bonus the worker can earn and the date it hangs on.
  expressWorkerShare: true,
  expressDueAt: true,
  expressOnTime: true,
  workerAccepted: true,
  qaStatus: true,
  qaNotes: true,
  revisionCount: true,
  // The report a linked slides order belongs to (its Presentation tab reads it).
  parentProjectId: true,
  service: { select: { serviceName: true, serviceCode: true, estimatedDays: true, intakeFormTemplate: true } },
  // No phone or email: workers never contact clients directly.
  client: {
    select: {
      fullName: true,
      department: true,
      faculty: true,
      level: true,
      universityId: true,
      university: { select: { abbreviation: true, name: true } },
    },
  },
  // Never message attachments (client <-> EduCraft only) or files an admin hid.
  files: {
    where: WORKER_FILE_WHERE,
    orderBy: { createdAt: "desc" },
    select: { id: true, fileName: true, fileUrl: true, storage: true, category: true, deliverableId: true, createdAt: true },
  },
} satisfies Prisma.ProjectSelect;

export type WorkerAssignment = Prisma.ProjectGetPayload<{ select: typeof assignmentSelect }>;

/** Scoped to the worker — returns null if the project isn't theirs. */
export async function getWorkerAssignment(
  workerId: string,
  idOrCode: string
): Promise<WorkerAssignment | null> {
  return db.project.findFirst({
    where: { workerId, OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: assignmentSelect,
  });
}

// ── Actions ──────────────────────────────────────────────────

export async function acceptAssignment(
  workerId: string,
  idOrCode: string,
  userId: string
): Promise<void> {
  const project = await db.project.findFirst({
    where: { workerId, OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, status: true },
  });
  if (!project) throw new TransitionError("Assignment not found");
  if (project.status !== "ASSIGNED") {
    throw new TransitionError("This assignment can't be accepted right now");
  }

  await db.project.update({
    where: { id: project.id },
    data: { workerAccepted: true, workerAcceptedDate: new Date() },
  });
  await transitionProject(project.id, "IN_PROGRESS", { changedById: userId });
}

// ── Earnings ─────────────────────────────────────────────────

export interface WorkerEarningsRow {
  projectId: string;
  serviceName: string;
  status: ProjectStatus;
  amount: number;
  paid: boolean;
  /**
   * Express (8 Dec 2026): the bonus on an express job, its own line. "possible"
   * = hand it in by `dueAt` to earn it; "earned" = owed with the payout;
   * "paid"; "missed" = handed in after the express date.
   */
  expressBonus: { amount: number; state: "possible" | "earned" | "paid" | "missed"; dueAt: Date | null } | null;
}

export interface WorkerEarnings {
  totalEarned: number;
  totalPaid: number;
  balance: number;
  rows: WorkerEarningsRow[];
}

function expressBonusView(
  p: { expressSurcharge: number | null; expressWorkerShare: number | null; expressOnTime: boolean | null; expressDueAt: Date | null },
  rec: { amount: number; status: string } | undefined,
): WorkerEarningsRow["expressBonus"] {
  if (!(p.expressSurcharge && p.expressSurcharge > 0) || !(p.expressWorkerShare && p.expressWorkerShare > 0)) return null;
  if (rec) return { amount: rec.amount, state: isPaid(rec.status as never) ? "paid" : "earned", dueAt: p.expressDueAt };
  if (p.expressOnTime === false) return { amount: p.expressWorkerShare, state: "missed", dueAt: p.expressDueAt };
  if (p.expressOnTime === true) return { amount: p.expressWorkerShare, state: "earned", dueAt: p.expressDueAt };
  return { amount: p.expressWorkerShare, state: "possible", dueAt: p.expressDueAt };
}

export async function getWorkerEarnings(workerId: string): Promise<WorkerEarnings> {
  // What is owed and paid comes from the payout ledger (a WORKER record per project, owed once the
  // project completes); the list also shows assigned work that has not accrued yet, so the worker
  // still sees what is coming, but only ledger records count toward the totals.
  const [projects, records] = await Promise.all([
    db.project.findMany({
      where: { workerId, workerPayout: { not: null } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        projectId: true,
        status: true,
        workerPayout: true,
        expressSurcharge: true,
        expressWorkerShare: true,
        expressOnTime: true,
        expressDueAt: true,
        service: { select: { serviceName: true } },
      },
    }),
    db.payoutRecord.findMany({
      where: { leg: { in: ["WORKER", "EXPRESS"] }, recipientId: workerId, status: { notIn: [...NOT_OWED] } },
      select: { projectId: true, amount: true, status: true, leg: true },
    }),
  ]);
  const byProject = new Map(records.filter((r) => r.projectId && r.leg === "WORKER").map((r) => [r.projectId as string, r]));
  const expressByProject = new Map(records.filter((r) => r.projectId && r.leg === "EXPRESS").map((r) => [r.projectId as string, r]));

  const rows: WorkerEarningsRow[] = projects.map((p) => {
    const rec = byProject.get(p.id);
    return {
      projectId: p.projectId,
      serviceName: p.service.serviceName,
      status: p.status,
      amount: rec?.amount ?? p.workerPayout ?? 0,
      paid: rec ? isPaid(rec.status) : false,
      expressBonus: expressBonusView(p, expressByProject.get(p.id)),
    };
  });

  const totalEarned = Math.round(records.reduce((s, r) => s + r.amount, 0));
  const totalPaid = Math.round(records.filter((r) => isPaid(r.status)).reduce((s, r) => s + r.amount, 0));

  return { totalEarned, totalPaid, balance: totalEarned - totalPaid, rows };
}

// ── Profile ──────────────────────────────────────────────────

export async function getWorkerProfile(workerId: string) {
  const worker = await db.worker.findUniqueOrThrow({
    where: { id: workerId },
    select: {
      workerId: true,
      fullName: true,
      phone: true,
      email: true,
      educationLevel: true,
      specialties: true,
      skills: true,
      status: true,
      maxConcurrentProjects: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
      updatedAt: true,
      updatedByRole: true,
      updatedBy: { select: { displayName: true, email: true } },
      projects: { select: factSelect },
    },
  });

  const metrics = workerMetrics(toFacts(worker.projects), worker.maxConcurrentProjects);
  const { projects: _projects, ...profile } = worker;
  void _projects;
  return { profile, metrics };
}

