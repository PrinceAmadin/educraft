import type { ProjectStatus } from "@prisma/client";
import { deadlineInfo, formatDate } from "@/lib/utils";
import { clockPause, liveDeadline, type ClockPause } from "@/lib/pause-clock";

/**
 * Pure display helpers shared by server and client components — no Prisma,
 * no DB. Everything here takes plain fields, not model instances.
 */

export type PaymentStanding = "Unpaid" | "Partial" | "Paid";

export function paymentStanding(input: {
  downpaymentStatus: string;
  balanceStatus: string;
}): PaymentStanding {
  if (input.balanceStatus === "Verified") return "Paid";
  if (input.downpaymentStatus === "Paid" || input.downpaymentStatus === "Verified") {
    return "Partial";
  }
  return "Unpaid";
}

export function paymentStandingLabel(input: {
  downpaymentStatus: string;
  balanceStatus: string;
  isProBono?: boolean;
}): string {
  if (input.isProBono) return "Pro bono";
  const standing = paymentStanding(input);
  if (standing === "Paid") return "Paid in full";
  if (standing === "Partial") {
    return input.downpaymentStatus === "Verified" ? "45% verified" : "45% paid";
  }
  return "Unpaid";
}

export const PAYMENT_BADGE: Record<PaymentStanding, string> = {
  Unpaid: "border-transparent bg-elevated text-muted-foreground",
  Partial: "border-transparent bg-gold/15 text-gold",
  Paid: "border-transparent bg-success/15 text-success",
};

export type RowAccent = "none" | "ok" | "soon" | "risk" | "waiting" | "done";

/**
 * Left-border tint for a list row, per the blueprint colour code:
 * blue = awaiting client, yellow = deadline within 5 days, red = overdue,
 * grey/none = completed or closed.
 */
export function rowAccent(input: {
  status: ProjectStatus;
  internalDeadline: Date | string | null;
  deadlinePausedAt?: Date | string | null;
}): RowAccent {
  if (input.status === "AWAITING_CLIENT_INPUT") return "waiting";
  if (isFinishedStatus(input.status)) return "done";
  // A stopped clock is a wait, not a risk: never paint a paused row red.
  if (clockPause({ status: input.status, deadlinePausedAt: input.deadlinePausedAt })) return "waiting";

  const { urgency } = deadlineInfo(input.internalDeadline);
  if (urgency === "overdue") return "risk";
  if (urgency === "urgent" || urgency === "critical" || urgency === "soon") return "soon";
  if (urgency === "ok") return "ok";
  return "none";
}

/**
 * The same colour code as a small dot beside the project ID — the list keeps
 * its meaning without drawing a coloured edge on every row.
 */
export const ROW_ACCENT_DOT: Record<RowAccent, string> = {
  none: "bg-transparent",
  ok: "bg-success/60",
  soon: "bg-gold",
  risk: "bg-danger",
  waiting: "bg-info",
  done: "bg-border-hover",
};

export const ROW_ACCENT_CLASS: Record<RowAccent, string> = {
  none: "border-l-2 border-l-transparent",
  ok: "border-l-2 border-l-success/50",
  soon: "border-l-2 border-l-gold",
  risk: "border-l-2 border-l-danger",
  waiting: "border-l-2 border-l-info",
  done: "border-l-2 border-l-border",
};

export interface FinancialBreakdown {
  total: number;
  downpaymentAmount: number;
  downpaymentStatus: string;
  balanceAmount: number;
  balanceStatus: string;
  ambassadorName: string | null;
  ambassadorRate: number | null;
  ambassadorCommission: number | null;
  ambassadorCommPaid: boolean;
  workerName: string | null;
  workerPayoutRate: number;
  workerPayout: number | null;
  educraftRevenue: number | null;
  /** Payouts are only due once the project is COMPLETED. */
  payoutsDue: boolean;
}

export function financialBreakdown(project: {
  price: number;
  status: ProjectStatus;
  downpaymentAmount: number;
  downpaymentStatus: string;
  balanceAmount: number;
  balanceStatus: string;
  ambassadorCommRate: number | null;
  ambassadorCommission: number | null;
  ambassadorCommPaid: boolean;
  workerPayoutRate: number;
  workerPayout: number | null;
  educraftRevenue: number | null;
  ambassador: { fullName: string } | null;
  worker: { fullName: string } | null;
}): FinancialBreakdown {
  const workerRate = project.workerPayoutRate || 40;
  const workerPayout = project.workerPayout ?? (project.price * workerRate) / 100;
  const ambassadorCommission =
    project.ambassadorCommission ??
    (project.ambassadorCommRate ? (project.price * project.ambassadorCommRate) / 100 : null);
  const educraftRevenue =
    project.educraftRevenue ??
    project.price - workerPayout - (ambassadorCommission ?? 0);

  return {
    total: project.price,
    downpaymentAmount: project.downpaymentAmount,
    downpaymentStatus: project.downpaymentStatus,
    balanceAmount: project.balanceAmount,
    balanceStatus: project.balanceStatus,
    ambassadorName: project.ambassador?.fullName ?? null,
    ambassadorRate: project.ambassadorCommRate,
    ambassadorCommission,
    ambassadorCommPaid: project.ambassadorCommPaid,
    workerName: project.worker?.fullName ?? null,
    workerPayoutRate: workerRate,
    workerPayout,
    educraftRevenue,
    payoutsDue: project.status === "COMPLETED",
  };
}

/** Files grouped by their `category` for the Files tab. */
export const FILE_CATEGORY_LABELS: Record<string, string> = {
  from_client: "From client",
  from_worker: "From worker",
  qa_reviewed: "QA reviewed",
  delivered: "Delivered to client",
  supervisor_correction: "Supervisor corrections",
  ch34_data: "Chapter 3/4 data",
  department_outline: "Department outline",
  message_attachment: "Sent in messages",
  team_attachment: "Sent in the Team chat",
  own_prelims: "Our preliminary pages",
  own_supplementary: "Our supplementary pages",
};


// ── The deadline as a screen should show it ─────────────────────────────────

/**
 * A project whose work is over: delivered (or completed after it), cancelled or refunded. Its deadline
 * has nothing left to count down to, so it is never "N days left" or "Overdue" (EC-00005 read
 * "Overdue 30 Sept" in red two months after it was delivered, 5 Dec 2026). SUPERVISOR_CORRECTIONS is
 * not finished: the specialist is working on it again.
 */
export const FINISHED_STATUSES = ["DELIVERED", "COMPLETED", "CANCELLED", "REFUNDED"] as const;

export function isFinishedStatus(status: ProjectStatus | string): boolean {
  return (FINISHED_STATUSES as readonly string[]).includes(status);
}

/** How a finished project ended, in place of a countdown. */
export interface FinishedView {
  kind: "delivered" | "cancelled" | "refunded";
  /** The first delivery date (null for cancelled or refunded work, or an old row with none). */
  date: Date | null;
  /** Days late against the deadline: 0 = on time, null = not known (no delivery date or deadline). */
  daysLate: number | null;
  /** "Delivered 4 Dec 2026 · on time", "Delivered 4 Dec 2026 · 3 days late", "Cancelled". */
  label: string;
}

export function finishedView(
  input: { status: ProjectStatus | string; deliveryDate?: Date | string | null },
  deadline: Date | null,
): FinishedView | null {
  if (!isFinishedStatus(input.status)) return null;
  if (input.status === "CANCELLED") return { kind: "cancelled", date: null, daysLate: null, label: "Cancelled" };
  if (input.status === "REFUNDED") return { kind: "refunded", date: null, daysLate: null, label: "Refunded" };
  const date = input.deliveryDate ? new Date(input.deliveryDate) : null;
  if (!date || Number.isNaN(date.getTime())) return { kind: "delivered", date: null, daysLate: null, label: "Delivered" };
  // Late by whole days, counted from the deadline day itself: delivered on the due day is on time.
  const daysLate = deadline ? Math.max(0, Math.ceil((date.getTime() - deadline.getTime()) / 86_400_000)) : null;
  const when = daysLate === null ? "" : daysLate === 0 ? " · on time" : ` · ${daysLate} day${daysLate === 1 ? "" : "s"} late`;
  return { kind: "delivered", date, daysLate, label: `Delivered ${formatDate(date)}${when}` };
}

export interface DeadlineView {
  /** The pause the project is under, or null when its clock is running. */
  pause: ClockPause | null;
  /** The date to show: it moves with a pause, so a paused project is never late for waiting. */
  deadline: Date | null;
  info: ReturnType<typeof deadlineInfo>;
  /** Set once the work is over: show this instead of a countdown. */
  finished: FinishedView | null;
}

/**
 * One answer for every staff screen that shows a deadline. Ask this rather
 * than reading `internalDeadline` directly, or a paused project drifts into
 * "overdue" for every day it stands still.
 */
export function deadlineView(
  input: {
    status: ProjectStatus | string;
    internalDeadline: Date | string | null;
    clientDeadline?: Date | string | null;
    deadlinePausedAt?: Date | string | null;
    /** The first delivery date: what a finished project shows in place of its countdown. */
    deliveryDate?: Date | string | null;
  },
  now: Date = new Date()
): DeadlineView {
  const rawDeadline = input.internalDeadline ?? input.clientDeadline ?? null;
  const finished = finishedView(input, rawDeadline ? new Date(rawDeadline) : null);
  if (finished) {
    // The work is over: no pause, no countdown, no urgency colour.
    return { pause: null, deadline: rawDeadline ? new Date(rawDeadline) : null, info: { urgency: "none", daysLeft: null, label: finished.label }, finished };
  }
  const pause = clockPause({ status: input.status, deadlinePausedAt: input.deadlinePausedAt }, now);
  const deadline = liveDeadline(rawDeadline, pause, now);
  return { pause, deadline, info: deadlineInfo(deadline, now), finished: null };
}
