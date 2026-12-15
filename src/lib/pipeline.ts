import type { ProjectStatus } from "@prisma/client";
import { CORRECTION_LIMIT_MESSAGE, MAX_CORRECTION_ROUNDS, roundsSoFar } from "@/lib/operations/corrections";
import { RECALL_WINDOW_MINUTES, recallState } from "@/lib/quality/recall";

/**
 * The project pipeline state machine — pure, no database. Both the API
 * (enforcement) and the project detail page (which buttons to show) import
 * from here.
 */

export interface TransitionRule {
  to: ProjectStatus;
  /** Label for the action button that performs this move. */
  action: string;
  /** Prompt the admin for a note before this transition (reason / details). */
  requiresNote?: boolean;
  /** Rendered by a dedicated control elsewhere — don't show a generic button. */
  external?: boolean;
  /** Returns null when allowed, or a reason string when blocked. */
  guard?: (p: TransitionCandidate) => string | null;
}

/** Everything a guard might read about a project. */
export interface TransitionCandidate {
  status: ProjectStatus;
  workerId: string | null;
  workerAccepted: boolean;
  downpaymentStatus: string;
  balanceStatus: string;
  qaStatus: string | null;
  projectTitle: string | null;
  serviceId: string;
  /** True when the brief has at least one of: instructions, outline, extra data. */
  hasRequirementDetail: boolean;
  /** Files uploaded in the `from_worker` category. Only read when the project has no finished-work items. */
  workerFileCount: number;
  /**
   * The parts of the finished work (the complete document, or each paper) that have no version waiting
   * for review or released, by name. Null when the project has no finished-work items at all. Who
   * uploaded a part does not matter: an admin's copy counts like the specialist's (15 Dec 2026, EC-00067).
   */
  finishedMissing?: string[] | null;
  /**
   * A complete document has been uploaded (Documents tab) but never released
   * to the client. Delivery waits for the release; projects that only ever
   * had a pasted link are not held up.
   */
  finalAwaitingRelease?: boolean;
  /**
   * Supervisor correction rounds so far. Three are part of the service; a
   * fourth is a new order, so the move into corrections is refused at three.
   */
  correctionRounds?: number;
  /**
   * D4: the report is paused for the client's data files (a data pause OPEN or
   * SUBMITTED). Its own clock already holds the delivery date, so the older
   * "waiting for client" pause is refused meanwhile (two clocks would add the
   * same days twice).
   */
  activeDataPause?: boolean;
  /**
   * D8: the quality gate sent this report to QA on its own less than 30 minutes
   * ago and no reviewer has started: the specialist (or the founder/COO) may
   * still recall it.
   */
  recallOpen?: boolean;
  /** The CEO let the work start before the downpayment (src/lib/trust.ts): the first step opens without it. */
  startedOnTrust?: boolean;
  /** The CEO or COO delivered it from the balance hold with the balance still owed (src/lib/balance-hold.ts). */
  deliveredOnTrust?: boolean;
}

export const DELIVER_WITHOUT_BALANCE_REFUSAL = "Only the CEO or COO can deliver before the balance is paid, from the balance hold.";

export const RECALL_CLOSED_MESSAGE = `Only a report the quality check sent to QA can be recalled, within ${RECALL_WINDOW_MINUTES} minutes and before a reviewer starts.`;

/** "Paper 1", "Paper 1 and Paper 2", "Paper 1, Paper 2 and Paper 3". */
export function namesInWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Why the finished work cannot go to QA yet, naming what is missing; null when it can. */
function sendToQaGuard(p: TransitionCandidate): string | null {
  if (p.finishedMissing == null) return p.workerFileCount > 0 ? null : "The finished work has not been uploaded yet. Add it on the Documents tab first.";
  if (!p.finishedMissing.length) return null;
  const corrected = p.status === "REVISION_NEEDED" ? "corrected " : "";
  return `Upload the ${corrected}${namesInWords(p.finishedMissing)} on the Documents tab first.`;
}

export const MAX_REVISIONS = 3;
export const DATA_PAUSE_OVERLAP_MESSAGE = "The report is already paused for the client's data files. Use that request, or cancel it first.";

/**
 * Allowed forward transitions, keyed by current status. Admin-only holds
 * (ON_HOLD, CANCELLED, REFUNDED, DISPUTED) are handled separately.
 */
export const TRANSITIONS: Partial<Record<ProjectStatus, TransitionRule[]>> = {
  NEW: [
    {
      to: "DOWNPAYMENT_VERIFIED",
      action: "Verify downpayment",
      external: true, // done through the payment-verify control
      guard: (p) =>
        p.downpaymentStatus === "Verified" || p.startedOnTrust ? null : "Downpayment is not verified yet",
    },
  ],
  DOWNPAYMENT_VERIFIED: [
    {
      to: "REQUIREMENTS_CONFIRMED",
      action: "Confirm requirements",
      // Missing brief detail is no longer a dead end here — the UI prompts
      // for a note and the service layer saves it as the project's
      // instructions instead of just logging it, so there's always a way
      // through. Only a genuinely broken project record (no title/service)
      // stays blocked.
      guard: (p) => (!p.projectTitle || !p.serviceId ? "Project needs a title and a service" : null),
    },
  ],
  REQUIREMENTS_CONFIRMED: [
    {
      to: "ASSIGNED",
      action: "Assign worker",
      external: true, // done through the assignment screen
      guard: (p) => (p.workerId ? null : "No worker assigned"),
    },
  ],
  ASSIGNED: [
    {
      to: "IN_PROGRESS",
      action: "Mark in progress",
      guard: (p) => (p.workerAccepted ? null : "Worker has not accepted yet"),
    },
  ],
  IN_PROGRESS: [
    {
      to: "AWAITING_CLIENT_INPUT",
      action: "Pause for client input",
      requiresNote: true,
      guard: (p) => (p.activeDataPause ? DATA_PAUSE_OVERLAP_MESSAGE : null),
    },
    {
      to: "SUBMITTED",
      action: "Send to QA",
      guard: sendToQaGuard,
    },
  ],
  AWAITING_CLIENT_INPUT: [{ to: "IN_PROGRESS", action: "Resume work" }],
  SUBMITTED: [
    { to: "IN_QA_REVIEW", action: "Start the QA review" },
    // D8: the recall button on the quality panel; the guard is the 30-minute window.
    { to: "IN_PROGRESS", action: "Recall from QA", external: true, guard: (p) => (p.recallOpen ? null : RECALL_CLOSED_MESSAGE) },
  ],
  IN_QA_REVIEW: [
    {
      to: "APPROVED",
      action: "Approve",
      guard: (p) => (p.qaStatus === "Passed" ? null : "QA has not passed"),
    },
    { to: "REVISION_NEEDED", action: "Request revision", requiresNote: true },
  ],
  REVISION_NEEDED: [{ to: "SUBMITTED", action: "Send back to QA", guard: sendToQaGuard }],
  // APPROVED is the balance hold (src/lib/balance-hold.ts): the work is done, the client's balance is not.
  APPROVED: [
    {
      to: "BALANCE_VERIFIED",
      action: "Verify balance",
      external: true,
      guard: (p) => (p.balanceStatus === "Verified" ? null : "Balance is not verified yet"),
    },
    {
      // The CEO or COO delivers by hand, the balance still owed (services/balance-hold.ts deliverWithoutBalance).
      to: "DELIVERED",
      action: "Deliver without the balance",
      external: true,
      guard: (p) =>
        !p.deliveredOnTrust
          ? DELIVER_WITHOUT_BALANCE_REFUSAL
          : p.finalAwaitingRelease
            ? "Release the complete document to the client first (Documents tab)."
            : null,
    },
  ],
  BALANCE_VERIFIED: [
    {
      to: "DELIVERED",
      action: "Deliver",
      guard: (p) =>
        p.finalAwaitingRelease
          ? "Release the complete document to the client first (Documents tab). Releasing it delivers the project."
          : null,
    },
  ],
  DELIVERED: [
    {
      to: "SUPERVISOR_CORRECTIONS",
      action: "Log supervisor corrections",
      requiresNote: true,
      guard: (p) => ((p.correctionRounds ?? 0) >= MAX_CORRECTION_ROUNDS ? CORRECTION_LIMIT_MESSAGE : null),
    },
    { to: "COMPLETED", action: "Mark completed" },
  ],
  SUPERVISOR_CORRECTIONS: [{ to: "DELIVERED", action: "Re-deliver" }],
};

/** Admin overrides available from most non-terminal statuses. Refunding is its
 *  own flow (Phase 6: Process refund), not a hold. */
export const ADMIN_HOLDS = ["ON_HOLD", "CANCELLED", "DISPUTED"] as const;
export type AdminHold = (typeof ADMIN_HOLDS)[number];

export const HOLD_LABELS: Record<AdminHold, string> = {
  ON_HOLD: "Put on hold",
  CANCELLED: "Cancel project",
  DISPUTED: "Mark disputed",
};

const TERMINAL: ProjectStatus[] = ["COMPLETED", "CANCELLED", "REFUNDED"];

/**
 * Admin holds are allowed from any non-terminal status. ON_HOLD can also be
 * lifted back to the status the project was in before (handled server-side).
 */
export function canHold(from: ProjectStatus, to: AdminHold): boolean {
  if (from === to) return false;
  return !TERMINAL.includes(from);
}

export function allowedTransitions(candidate: TransitionCandidate): TransitionRule[] {
  return TRANSITIONS[candidate.status] ?? [];
}

/** All rules for a status (ignoring guards) — used for label lookups. */
export function transitionRule(from: ProjectStatus, to: ProjectStatus): TransitionRule | null {
  return (TRANSITIONS[from] ?? []).find((r) => r.to === to) ?? null;
}

export function isTerminal(status: ProjectStatus): boolean {
  return TERMINAL.includes(status);
}

/** Build the guard candidate from a loaded project. */
export function toCandidate(project: {
  status: ProjectStatus;
  workerId: string | null;
  workerAccepted: boolean;
  downpaymentStatus: string;
  balanceStatus: string;
  qaStatus: string | null;
  projectTitle: string | null;
  serviceId: string;
  specialInstructions: string | null;
  departmentOutline: string | null;
  additionalData: unknown;
  files: { category: string }[];
  /** The finished-work items only (FINISHED_WORK_WHERE), not archived. */
  deliverables?: { title: string; versions: { releaseNo: number | null; status: string }[] }[];
  supervisorCorrectionCount?: number;
  /** `pauses` = data pauses OPEN or SUBMITTED (select it with that filter). */
  _count?: { correctionRounds?: number; pauses?: number };
  /** D8: the quality gate's auto-submission, for the recall guard. */
  qaReview?: { autoSubmittedAt: Date | null; recallWindowExpiresAt: Date | null; recalledAt: Date | null } | null;
  /** The CEO started this order before payment (src/lib/trust.ts). */
  startedOnTrustAt?: Date | null;
  /** Delivered from the balance hold with the balance still owed (src/lib/balance-hold.ts). */
  deliveredOnTrustAt?: Date | null;
}): TransitionCandidate {
  const hasRequirementDetail =
    Boolean(project.specialInstructions?.trim()) ||
    Boolean(project.departmentOutline?.trim()) ||
    (project.additionalData != null &&
      typeof project.additionalData === "object" &&
      Object.keys(project.additionalData as object).length > 0);

  return {
    status: project.status,
    workerId: project.workerId,
    workerAccepted: project.workerAccepted,
    downpaymentStatus: project.downpaymentStatus,
    balanceStatus: project.balanceStatus,
    qaStatus: project.qaStatus,
    projectTitle: project.projectTitle,
    serviceId: project.serviceId,
    hasRequirementDetail,
    workerFileCount: project.files.filter((f) => f.category === "from_worker").length,
    finishedMissing: finishedMissing(project.deliverables ?? []),
    finalAwaitingRelease: finalAwaitingRelease(project.deliverables ?? []),
    correctionRounds: roundsSoFar(project._count?.correctionRounds ?? 0, project.supervisorCorrectionCount ?? 0),
    activeDataPause: (project._count?.pauses ?? 0) > 0,
    recallOpen: project.qaReview ? recallState({ status: project.status, ...project.qaReview }) === "OPEN" : false,
    startedOnTrust: !!project.startedOnTrustAt,
    deliveredOnTrust: !!project.deliveredOnTrustAt,
  };
}

/** The finished parts with no version waiting for review or released; null when there are no such items. */
export function finishedMissing(parts: { title: string; versions: { status: string }[] }[]): string[] | null {
  if (!parts.length) return null;
  return parts.filter((d) => !d.versions.some((v) => v.status === "SUBMITTED" || v.status === "RELEASED")).map((d) => d.title);
}

/**
 * True when a part of the finished work was uploaded but no version of it has been released: the
 * complete document, or any one of a publication order's papers. With one complete document this is
 * the same answer it always gave.
 */
export function finalAwaitingRelease(finals: { versions: { releaseNo: number | null }[] }[]): boolean {
  return finals.some((d) => d.versions.length > 0 && !d.versions.some((v) => v.releaseNo != null));
}
