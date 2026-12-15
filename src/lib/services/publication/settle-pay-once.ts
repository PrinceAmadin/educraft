/**
 * An order paid once, when it is ready (src/lib/publication/papers-order-rules.ts),
 * has its whole price on the first payment and nothing on the balance. When that
 * payment is verified this closes the empty balance and, if the work is already
 * approved and waiting, moves it on and delivers it through the same path a paid
 * balance takes.
 *
 * Called after the payment commits, by finance's Verify and by the online
 * payment path, and by the scheduler's tick in case either call was lost.
 * Idempotent: every write is claimed on the state it was read in.
 */

import { db } from "@/lib/db";
import { PAPERS_ORDER_TEXT, payOnceUnsettled } from "@/lib/publication/papers-order-rules";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";

const FACTS = {
  id: true,
  status: true,
  isProBono: true,
  trustOpen: true,
  startedOnTrustAt: true,
  downpaymentAmount: true,
  downpaymentStatus: true,
  balanceAmount: true,
  balanceStatus: true,
} as const;

/** True when it changed something. */
export async function settlePayOnce(projectDbId: string, actorUserId: string | null): Promise<boolean> {
  const now = new Date();
  const outcome = await db.$transaction(
    async (tx) => {
      const p = await tx.project.findUnique({ where: { id: projectDbId }, select: FACTS });
      if (!p || !payOnceUnsettled(p)) return { settled: false, advanced: false };
      const settled = await tx.project.updateMany({
        where: { id: p.id, downpaymentStatus: "Verified", balanceAmount: 0, balanceStatus: { not: "Verified" } },
        data: { balanceStatus: "Verified", balanceDate: now },
      });
      const moved = await tx.project.updateMany({
        where: { id: p.id, status: "APPROVED", downpaymentStatus: "Verified", balanceStatus: "Verified" },
        data: { status: "BALANCE_VERIFIED" },
      });
      if (moved.count === 1) {
        await tx.projectStatusLog.create({
          data: { projectId: p.id, fromStatus: "APPROVED", toStatus: "BALANCE_VERIFIED", changedById: actorUserId, notes: PAPERS_ORDER_TEXT.settledNote },
        });
      }
      if (settled.count === 1) await reconcileProjectPayouts(tx, p.id);
      return { settled: settled.count === 1, advanced: moved.count === 1 };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  if (outcome.advanced) {
    // Dynamic: balance-hold imports projects.ts, which calls this file.
    const { afterBalanceCleared } = await import("@/lib/services/balance-hold");
    await afterBalanceCleared(projectDbId, actorUserId);
  }
  return outcome.settled || outcome.advanced;
}

/** The tick's safety net: a one-payment order whose settling was lost. Usually finds nothing. */
export async function settleMissedPayOnce(): Promise<number> {
  const rows = await db.project.findMany({
    where: {
      trustOpen: true,
      startedOnTrustAt: { not: null },
      isProBono: false,
      downpaymentStatus: "Verified",
      downpaymentAmount: { gt: 0 },
      balanceAmount: 0,
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      OR: [{ balanceStatus: { not: "Verified" } }, { status: "APPROVED" }],
    },
    select: { id: true },
    take: 10,
  });
  let done = 0;
  for (const r of rows) {
    if (await settlePayOnce(r.id, null).catch((e) => (console.error("[papers] settle failed", r.id, e), false))) done += 1;
  }
  return done;
}
