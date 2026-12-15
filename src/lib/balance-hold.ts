import type { ProjectStatus } from "@prisma/client";

/**
 * The balance hold (10 Dec 2026, founder, from EC-00010): a project whose work
 * is finished and approved, waiting only for the client's balance. Pure: no
 * database. The status that carries it is APPROVED: a project only stays
 * there while its balance is unpaid (a paid or pro bono one goes straight on
 * to BALANCE_VERIFIED at approval, `transitionProject` in services/projects.ts).
 *
 * While held the project
 *   - is not active work (Projects > Active, the Command Center's active count),
 *   - does not tie up its specialist (APPROVED is not in WORKER_ACTIVE_STATUSES),
 *   - has its deadline clock stopped (`deadlinePausedAt`, reason BALANCE in
 *     pause-clock.ts), so it is never overdue and raises no deadline alert,
 *   - reminds the client on day 3, 7 and 14, then every 14 days.
 *
 * It ends when the client pays the balance (Paystack, or the COO/CFO marking
 * it paid and finance verifying), or when the CEO or COO delivers it by hand
 * with the balance still owed. Either way the finished work is released and
 * the project delivered at once, then completed on its own 30 days later if
 * no supervisor corrections came in (founder's decisions, 10 Dec 2026). The
 * worker's share is owed at completion, as for every project.
 */

export const BALANCE_HOLD_STATUS = "APPROVED" as const satisfies ProjectStatus;

export function isBalanceHold(status: ProjectStatus | string): boolean {
  return status === BALANCE_HOLD_STATUS;
}

/** Statuses that are no longer active work, beyond finished ones: the balance hold. */
export const NOT_ACTIVE_WORK_STATUSES: readonly ProjectStatus[] = [BALANCE_HOLD_STATUS];

// ── Reminders to the client ────────────────────────────────────────────────

/** The first reminders, in days since the hold began. */
export const BALANCE_REMINDER_DAYS = [3, 7, 14] as const;
/** After the last of those, one every this many days. */
export const BALANCE_REMINDER_EVERY_DAYS = 14;

const DAY_MS = 86_400_000;

/** The day (since the hold began) that reminder `n` (1-based) is due on. */
export function reminderDay(n: number): number {
  if (n < 1) return 0;
  if (n <= BALANCE_REMINDER_DAYS.length) return BALANCE_REMINDER_DAYS[n - 1];
  const last = BALANCE_REMINDER_DAYS[BALANCE_REMINDER_DAYS.length - 1];
  return last + (n - BALANCE_REMINDER_DAYS.length) * BALANCE_REMINDER_EVERY_DAYS;
}

/** Whole days the hold has lasted (a started day does not count until it is over). */
export function holdDays(since: Date | string, now: Date = new Date()): number {
  const at = since instanceof Date ? since : new Date(since);
  if (Number.isNaN(at.getTime())) return 0;
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY_MS));
}

/**
 * The reminder to send now, or null. `sent` is how many went out already. Only
 * one goes out per call, so a hold the tick missed for a while never sends a
 * burst: the next one is simply the next number.
 */
export function reminderDue(since: Date | string | null, sent: number, now: Date = new Date()): number | null {
  if (!since) return null;
  const next = Math.max(0, sent) + 1;
  return holdDays(since, now) >= reminderDay(next) ? next : null;
}

/** Who gets reminded: an unpaid balance, not one marked paid and waiting for finance, not pro bono, not on a plan. */
export function remindsClient(p: {
  status: ProjectStatus | string;
  balanceStatus: string;
  isProBono: boolean;
  /** Projects on an instalment plan are reminded by the instalment rules instead (finance/instalment-reminders.ts). */
  onPaymentPlan: boolean;
}): boolean {
  return isBalanceHold(p.status) && p.balanceStatus === "Unpaid" && !p.isProBono && !p.onPaymentPlan;
}

/**
 * What a waiting order still owes: its balance, plus a first payment that never
 * came in (an order started on trust; on one paid once, when it is ready, that
 * first payment is the whole price and the balance is zero).
 */
export function amountOwedAtHold(p: { downpaymentStatus: string; downpaymentAmount: number; balanceStatus: string; balanceAmount: number }): number {
  return (p.downpaymentStatus === "Verified" ? 0 : p.downpaymentAmount) + (p.balanceStatus === "Verified" ? 0 : p.balanceAmount);
}

// ── Leaving the hold ───────────────────────────────────────────────────────

/** Only the CEO and the COO may deliver a waiting project without the balance. */
export function canDeliverWithoutBalance(role: string | null | undefined): boolean {
  return role === "SUPER_ADMIN" || role === "COO" || role === "OPS_MANAGER";
}

/** A project that left the hold is completed on its own this many days after delivery. */
export const AUTO_COMPLETE_AFTER_DAYS = 30;

/**
 * Whether a delivered project that went through the hold may now be completed
 * on its own: 30 days since it was (last) delivered, no correction round open,
 * and no corrections the client is still putting together.
 */
export function autoCompleteDue(p: {
  status: ProjectStatus | string;
  /** Set when the project entered the hold; never cleared, so it marks a project that went through it. */
  balanceHoldSince: Date | string | null;
  /** The last move into DELIVERED (a re-delivery after corrections restarts the 30 days). */
  deliveredAt: Date | string | null;
  /** Corrections the client started but has not sent. */
  draftCorrections: number;
  now?: Date;
}): boolean {
  if (p.status !== "DELIVERED" || !p.balanceHoldSince || !p.deliveredAt) return false;
  if (p.draftCorrections > 0) return false;
  return holdDays(p.deliveredAt, p.now ?? new Date()) >= AUTO_COMPLETE_AFTER_DAYS;
}

// ── What staff read ────────────────────────────────────────────────────────

export interface BalanceHoldView {
  since: Date | null;
  days: number;
  remindersSent: number;
  /** The day the next reminder goes out (since the hold began), or null when the client is not reminded. */
  nextReminderDay: number | null;
  /** "Waiting for the client's balance · 9 days". */
  label: string;
}

export function balanceHoldView(
  p: { status: ProjectStatus | string; balanceHoldSince: Date | string | null; balanceStatus: string; isProBono: boolean; onPaymentPlan: boolean },
  remindersSent: number,
  now: Date = new Date(),
): BalanceHoldView | null {
  if (!isBalanceHold(p.status)) return null;
  const since = p.balanceHoldSince ? new Date(p.balanceHoldSince) : null;
  const days = since ? holdDays(since, now) : 0;
  return {
    since,
    days,
    remindersSent,
    nextReminderDay: remindsClient(p) ? reminderDay(remindersSent + 1) : null,
    label: since && days > 0 ? `${BALANCE_HOLD_TEXT.title} · ${days} day${days === 1 ? "" : "s"}` : BALANCE_HOLD_TEXT.title,
  };
}

export const BALANCE_HOLD_TEXT = {
  title: "Waiting for the client's balance",
  staffDetail:
    "The work is finished and approved. It no longer counts as active work, the specialist is free, and the deadline clock is stopped. It is delivered as soon as the balance is paid.",
  paidUnverified: "The client marked the balance paid. Finance verifies it, then the project is delivered.",
  deliverButton: "Deliver without the balance",
  deliverPrompt: "Why deliver before the balance is paid?",
  deliverWarning:
    "The client gets the complete document now. The balance stays owed and they can still pay it. The project is completed on its own 30 days after delivery.",
  deliveredNote: (reason: string) => `Delivered by hand with the balance still owed. ${reason}`,
  paidNote: "Delivered: balance paid and the finished work released",
  completedNote: `Completed ${AUTO_COMPLETE_AFTER_DAYS} days after delivery with no supervisor corrections`,
  nothingToRelease:
    "There is no complete document to deliver yet. Upload it on the Documents tab, then deliver.",
  notWaiting: "This project is not waiting for its balance.",
  reminderTitle: "Your balance is still due",
  reminderMessage: (code: string, amount: string) => `${code} is finished. Pay your balance of ${amount} to receive it.`,
  reminderLines: (amount: string) => [
    `Your project is finished and has passed our quality check. Pay your balance of ${amount} and it is delivered to you straight away.`,
    "You can pay from the Payments tab of your dashboard.",
  ],
  clientDeliveredOnTrust: "Your project has been delivered. Your balance is still due: you can pay it from the Payments tab.",
} as const;
