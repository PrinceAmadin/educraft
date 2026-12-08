/**
 * Started on trust: the CEO opens the pipeline before the downpayment (rules
 * and wording in src/lib/trust.ts). The order moves NEW -> DOWNPAYMENT_VERIFIED
 * without a payment, so the COO confirms requirements and assigns it as usual;
 * the downpayment leg stays Unpaid, so nothing is owed or paid to anyone, and
 * when the client pays, the normal confirmation verifies the leg, converts the
 * referral and fires the downpayment legs exactly as on any order.
 *
 * Deliberately NOT done here: no client feed line, no client bell (the client
 * keeps seeing an unpaid order), no money row, no bucket movement.
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { startExpressClock } from "@/lib/services/express";
import { TRUST_TEXT, trustRefusals } from "@/lib/trust";
import { notifyOperations } from "@/lib/services/notifications";
import type { Actor } from "@/lib/services/operations/actor";

export class TrustError extends Error {
  constructor(message: string, readonly status = 409, readonly refusals: string[] = []) {
    super(message);
  }
}

export async function startOnTrust(idOrCode: string, reason: string, actor: Actor): Promise<{ projectCode: string }> {
  if (actor.role !== "SUPER_ADMIN") throw new TrustError("Only the CEO can start an order on trust.", 403);
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, projectId: true, status: true, isProBono: true, downpaymentStatus: true, topicDeposit: true, startedOnTrustAt: true },
  });
  if (!project) throw new TrustError("Project not found", 404);
  const refusals = trustRefusals(project, reason);
  if (refusals.length) throw new TrustError(refusals[0], 409, refusals);

  const now = new Date();
  const text = reason.trim().slice(0, 300);
  await db.$transaction(async (tx) => {
    // Claimed on what was read: a double click, or a payment landing meanwhile, starts nothing twice.
    const moved = await tx.project.updateMany({
      where: { id: project.id, status: "NEW", startedOnTrustAt: null, downpaymentStatus: { not: "Verified" } },
      data: { status: "DOWNPAYMENT_VERIFIED", startedOnTrustAt: now, startedOnTrustById: actor.userId, trustReason: text },
    });
    if (moved.count !== 1) throw new TrustError("This order has just changed. Refresh and try again.");
    await recordTrustStart(tx, project.id, { userId: actor.userId, name: actor.name, note: TRUST_TEXT.note(actor.name, text) }, now);
  });
  await notifyOperations({
    title: TRUST_TEXT.opsTitle,
    message: TRUST_TEXT.opsMessage(project.projectId),
    type: "info",
    link: `/admin/projects/${project.projectId}`,
  });
  return { projectCode: project.projectId };
}

/**
 * What every trust start writes, once the project is at DOWNPAYMENT_VERIFIED
 * with startedOnTrustAt set: the express clock starts, the status log and the
 * staff note say who trusted the client and why. Shared by Start on trust and
 * by an order placed through a trusted payment link.
 */
export async function recordTrustStart(
  tx: Prisma.TransactionClient,
  projectDbId: string,
  by: { userId: string; name: string; note: string },
  now: Date
): Promise<void> {
  await startExpressClock(tx, projectDbId, now);
  await tx.projectStatusLog.create({
    data: { projectId: projectDbId, fromStatus: "NEW", toStatus: "DOWNPAYMENT_VERIFIED", changedById: by.userId, notes: by.note },
  });
  await tx.projectNote.create({
    data: { projectId: projectDbId, content: by.note, authorType: "EXEC", authorId: by.userId, authorName: by.name, kind: "STATUS" },
  });
}
