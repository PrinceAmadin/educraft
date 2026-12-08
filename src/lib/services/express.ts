/**
 * Express delivery, the database side (8 Dec 2026). The rules are pure in
 * src/lib/express.ts; this file only writes what they decide.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { expressDueFrom, expressOutcome } from "@/lib/express";
import { formatNaira } from "@/lib/utils";
import { nextId } from "@/lib/services/projects";
import { recordUpdate } from "@/lib/services/client-updates";
import { monthKeyOf, projectNetInflow, syncProjectBuckets } from "@/lib/services/finance/buckets";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";

type Tx = Prisma.TransactionClient;

/**
 * The express clock starts when the downpayment is confirmed (or the CEO starts
 * the order on trust), never when the order is placed. Sets the express due
 * date and moves both deadlines to it. Idempotent: a clock already started is
 * left alone, and a project with no express days is untouched.
 */
export async function startExpressClock(tx: Tx, projectDbId: string, start: Date): Promise<Date | null> {
  const p = await tx.project.findUnique({ where: { id: projectDbId }, select: { expressDays: true, expressDueAt: true } });
  if (!p?.expressDays || p.expressDueAt) return null;
  const due = expressDueFrom(start, p.expressDays);
  await tx.project.updateMany({
    where: { id: projectDbId, expressDueAt: null },
    data: { expressDueAt: due, internalDeadline: due, expectedDeliveryAt: due },
  });
  return due;
}

/**
 * Decide the express outcome as of `now` if it has not been decided yet: on
 * time when the due date has not passed. For the paths that move a project
 * into a handed-in status without `transitionProject` (the super admin's
 * direct status change).
 */
export async function decideExpressOutcome(tx: Tx, projectDbId: string, now: Date): Promise<void> {
  const base = { id: projectDbId, expressOnTime: null, expressSurcharge: { gt: 0 } } as const;
  await tx.project.updateMany({ where: { ...base, expressDueAt: { gte: now } }, data: { expressOnTime: true } });
  await tx.project.updateMany({ where: { ...base, expressDueAt: { lt: now } }, data: { expressOnTime: false } });
}

// ── The missed express date: give the client the fee back ─────────────────

export class ExpressRefundError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Who may give an express fee back: money leaves EduCraft, so finance (the CEO and the CFO). */
export const EXPRESS_REFUND_ROLES = ["SUPER_ADMIN", "CO_CEO_CFO"] as const;

/**
 * The express date was missed and the client is given the express fee back
 * (founder, 8 Dec 2026: offered, never automatic; a person clicks). The fee
 * first comes off any balance still unpaid; whatever of it the client has
 * already paid is recorded as a refund going out. The fee then leaves what the
 * client pays and EduCraft's share; the worker's bonus was already lost by the
 * late hand-in. Buckets and payouts are trued up in the same transaction.
 */
export async function refundExpressFee(
  idOrCode: string,
  actor: { userId: string; role: string },
  note: string,
): Promise<{ projectCode: string; fee: number; credited: number; refunded: number }> {
  if (!(EXPRESS_REFUND_ROLES as readonly string[]).includes(actor.role)) {
    throw new ExpressRefundError("Only the CEO or the CFO can give an express fee back.", 403);
  }
  const reason = note.trim();
  if (reason.length < 3) throw new ExpressRefundError("Say why the fee is being given back.");

  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      expressSurcharge: true,
      expressDueAt: true,
      expressOnTime: true,
      expressRefundedAt: true,
      balanceAmount: true,
      balanceStatus: true,
      paymentPlan: true,
      client: { select: { fullName: true } },
    },
  });
  if (!project) throw new ExpressRefundError("Project not found", 404);
  const fee = Math.round(project.expressSurcharge ?? 0);
  if (fee <= 0) throw new ExpressRefundError("This is not an express order.");
  if (project.expressRefundedAt) throw new ExpressRefundError("The express fee was already given back.");
  if (["CANCELLED", "REFUNDED"].includes(project.status)) throw new ExpressRefundError("A cancelled or refunded project is settled through the refund screen.");
  const outcome = expressOutcome({
    expressSurcharge: fee,
    expressDueAt: project.expressDueAt,
    firstSubmittedAt: null,
    now: new Date(),
  });
  if (project.expressOnTime === true || (project.expressOnTime == null && outcome !== "late")) {
    throw new ExpressRefundError("The express date has not been missed, so the fee stays.");
  }
  if (project.paymentPlan !== null) {
    throw new ExpressRefundError("This order is on an instalment plan. Put it back on standard terms first, then give the fee back.");
  }

  const now = new Date();
  const unpaidBalance = project.balanceStatus === "Verified" ? 0 : Math.max(0, Math.round(project.balanceAmount));
  const credited = Math.min(fee, unpaidBalance);
  const refunded = fee - credited;
  const paymentCode = refunded > 0 ? await nextId("PAYMENT") : null;

  await db.$transaction(
    async (tx) => {
      const claimed = await tx.project.updateMany({
        where: { id: project.id, expressRefundedAt: null },
        data: {
          expressRefundedAt: now,
          expressOnTime: false,
          ...(credited > 0 ? { balanceAmount: { decrement: credited } } : {}),
        },
      });
      if (claimed.count !== 1) throw new ExpressRefundError("The express fee was just given back. Refresh the page.");
      if (refunded > 0) {
        const moneyIn = await projectNetInflow(tx, project.id);
        if (moneyIn < refunded) throw new ExpressRefundError("Less money has come in than the fee to give back. Check the payments first.");
        await tx.payment.create({
          data: {
            paymentId: paymentCode!,
            type: "REFUND",
            direction: "OUTFLOW",
            projectId: project.id,
            personName: project.client.fullName,
            personRole: "Client",
            amount: refunded,
            confirmedById: actor.userId,
            status: "Confirmed",
            source: "MANUAL",
            notes: `Express fee given back: ${reason}`,
            date: now,
          },
        });
      }
      await tx.projectStatusLog.create({
        data: {
          projectId: project.id,
          fromStatus: project.status,
          toStatus: project.status,
          changedById: actor.userId,
          notes: `Express fee of ${formatNaira(fee)} given back (${credited > 0 ? `${formatNaira(credited)} off the balance` : ""}${credited > 0 && refunded > 0 ? ", " : ""}${refunded > 0 ? `${formatNaira(refunded)} refunded` : ""}): ${reason}`,
        },
      });
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "PAYMENT",
        title: "Express fee given back",
        body:
          refunded > 0
            ? `We missed the express date, so we have given you back the ${formatNaira(fee)} express fee.${credited > 0 ? ` ${formatNaira(credited)} came off your balance and` : ""} ${formatNaira(refunded)} is on its way to you.`
            : `We missed the express date, so the ${formatNaira(fee)} express fee has come off your balance.`,
        createdById: actor.userId,
      });
      await tx.cashflowAuditLog.create({
        data: {
          actorUserId: actor.userId,
          action: "refunded_express_fee",
          entityType: "Project",
          entityId: project.projectId,
          afterJson: { fee, credited, refunded } as Prisma.InputJsonValue,
          reason,
        },
      });
      await syncProjectBuckets(tx, project.id, { reason: "REFUND", month: monthKeyOf(now), recordedById: actor.userId, note: "Express fee given back" });
      await reconcileProjectPayouts(tx, project.id);
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  return { projectCode: project.projectId, fee, credited, refunded };
}
