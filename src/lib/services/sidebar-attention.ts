/**
 * The "needs attention" count behind each main admin sidebar item: a roll-up of
 * the action items waiting inside that section, so an executive sees at a glance
 * whether anything is waiting on them without opening every tab.
 *
 * Keyed by the sidebar item's `href`, so the client reads `counts[item.href]`
 * directly — `NavItem` and `sidebar-config.ts` need no new field. Each executive
 * is only handed the keys for sections they can act on (the same role split the
 * sidebar already uses), so a shared GET leaks nothing.
 *
 * "Action items only" (founder's call): a count is things an executive must DO —
 * approvals, unassigned/overdue QA, applications, payments to verify, messages
 * and documents waiting, pending expenses/draws/refunds, payouts to clear. It
 * excludes passive time warnings (overdue deadlines, at-risk, overdue balances),
 * and never double-counts across badges (QA lines on the projects board are left
 * to the QA badge; unpaid payouts to the Payouts badge, not Finance).
 */
import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";
import { effectiveRole } from "@/lib/rbac";
import { UNPAID_STATUSES } from "@/lib/finance/payout-status";
import { getActionRequired } from "@/lib/services/operations/pipeline";
import { listQaQueueOps } from "@/lib/services/operations/qa-reviews";
import { countPendingResearchRequests } from "@/lib/services/operations/research-requests";
import { countPendingRerunRequests } from "@/lib/services/research-runs";
import { countUnansweredThreads } from "@/lib/services/client-messages";
import { countVersionsToReview } from "@/lib/services/deliverables";
import { countPendingWorkerApplications } from "@/lib/services/worker-applications";
import { countScreeningToReview } from "@/lib/services/screening";
import { countFinalToReview } from "@/lib/services/final-practical";
import { countCouponsPendingApproval } from "@/lib/services/finance/coupons";
import { countPendingAmbassadorApplications } from "@/lib/services/applications";
import { getDashboardAlerts } from "@/lib/services/finance/dashboard";

/**
 * Project-board reasons that are a genuine executive to-do and are not already
 * surfaced by another badge. The kind is the suffix of an action item's `key`
 * (`<projectDbId>:<kind>`). Everything else — at-risk, paused, overdue,
 * approaching-deadline, awaiting-balance, delivered-N-days, marked-paid (a
 * finance act), and the QA lines (qa-late / qa-unassigned, the QA badge's) — is
 * left out.
 */
const PROJECT_ACTION_KINDS = new Set(["confirm", "unassigned", "not-started", "team", "your-turn", "revision-cap", "deliver", "corrections"]);

/** This month as a UTC `YYYY-MM` key — the finance-wide convention. */
function currentMonthKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function countProjectActions(): Promise<number> {
  const { items } = await getActionRequired();
  return items.filter((i) => PROJECT_ACTION_KINDS.has(i.key.split(":")[1] ?? "")).length;
}

async function countQaActions(): Promise<number> {
  const { counts } = await listQaQueueOps();
  return counts.unassigned + counts.overdue;
}

async function countResearchActions(): Promise<number> {
  const [pending, rerun] = await Promise.all([countPendingResearchRequests(), countPendingRerunRequests()]);
  return pending + rerun;
}

async function countClientInboxActions(): Promise<number> {
  const [threads, versions] = await Promise.all([countUnansweredThreads(), countVersionsToReview()]);
  return threads.total + versions;
}

async function countWorkerActions(): Promise<number> {
  const [apps, screening, final] = await Promise.all([countPendingWorkerApplications(), countScreeningToReview(), countFinalToReview()]);
  return apps + screening + final;
}

async function countPayoutActions(): Promise<number> {
  return db.payoutRecord.count({ where: { status: { in: [...UNPAID_STATUSES] } } });
}

async function countFinanceActions(): Promise<number> {
  const a = await getDashboardAlerts(currentMonthKey());
  return (
    a.awaitingVerification.count +
    a.duplicates.count +
    a.pendingExpenses.count +
    (a.founderDrawPending.pending ? 1 : 0) +
    a.cancelledUndecided.count +
    (a.semesterBonusPending ? 1 : 0)
  );
}

/** Each sidebar key, its approver roles, and how to count it. */
const SOURCES: { key: string; roles: readonly string[]; count: () => Promise<number> }[] = [
  { key: "/admin/projects", roles: ["SUPER_ADMIN", "COO"], count: countProjectActions },
  { key: "/admin/qa", roles: ["SUPER_ADMIN", "COO"], count: countQaActions },
  { key: "/admin/research-requests", roles: ["SUPER_ADMIN", "COO"], count: countResearchActions },
  { key: "/admin/client-inbox", roles: ["SUPER_ADMIN", "COO"], count: countClientInboxActions },
  { key: "/admin/workers", roles: ["SUPER_ADMIN", "COO"], count: countWorkerActions },
  // Coupon approval is the founder's alone, even though the Coupons tab shows for the COO too.
  { key: "/admin/coupons", roles: ["SUPER_ADMIN"], count: countCouponsPendingApproval },
  { key: "/admin/ambassadors", roles: ["SUPER_ADMIN", "HOG"], count: countPendingAmbassadorApplications },
  { key: "/admin/finance", roles: ["SUPER_ADMIN", "CO_CEO_CFO"], count: countFinanceActions },
  { key: "/admin/finance/payouts", roles: ["SUPER_ADMIN", "COO"], count: countPayoutActions },
];

async function computeSidebarAttention(role: string): Promise<Record<string, number>> {
  const r = effectiveRole(role);
  const mine = SOURCES.filter((s) => r === "SUPER_ADMIN" || s.roles.includes(r));
  const values = await Promise.all(
    mine.map(async (s) => {
      try {
        return [s.key, await s.count()] as const;
      } catch (error) {
        // A failing source is a badge that stays quiet, never a broken sidebar.
        console.error(`[sidebar-attention] ${s.key} failed:`, error);
        return [s.key, 0] as const;
      }
    })
  );
  return Object.fromEntries(values);
}

const cached = unstable_cache(computeSidebarAttention, ["sidebar-attention"], { revalidate: 30, tags: ["sidebar-attention"] });

/**
 * The attention counts this executive should see, keyed by sidebar href. Cached
 * ~30s per role, so the heavier sources run at most once per 30s across every
 * open admin tab; a nudge badge tolerates that staleness.
 */
export async function getSidebarAttention(role: string): Promise<Record<string, number>> {
  return cached(role);
}
