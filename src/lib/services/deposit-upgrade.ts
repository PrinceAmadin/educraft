/**
 * A deposit becomes a project. A topic package (Start my project) and a project
 * registration (Activate) both hold a small deposit that owes nobody a share;
 * this moves the SAME row onto the real service and price, credits the deposit
 * to the downpayment, freezes the commissions on the full price at the
 * referrer's tier today, and starts the days. Callers own their stage rules and
 * run `applyDepositUpgrade` inside their own transaction, after locking the row.
 */

import type { Prisma, ProjectStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { degreeLevelForService } from "@/lib/degree-level";
import { computeSplit } from "@/lib/pricing";
import { commissionFor } from "@/lib/commission";
import { ratePercentForTier, workersPercent } from "@/lib/finance/commission-config";
import type { CashflowStructure } from "@/lib/finance/cashflow-types";
import { ensureProjectReferral } from "@/lib/services/ambassador-platform/referrals";
import {
  resolveParentCommission,
  upsertCommissionExpense,
  upsertParentCommissionExpense,
} from "@/lib/services/ambassador-commission";
import { monthKeyOf, projectNetInflow, syncProjectBuckets } from "@/lib/services/finance/buckets";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";
import { upgradeLegs, type UpgradeLegs } from "@/lib/topics/rules";

export interface UpgradeService {
  id: string;
  serviceCode: string;
  serviceName: string;
  downpaymentPercentage: number;
  estimatedDays: number;
}

export interface DepositUpgradeTerms {
  price: number;
  ambassadorId: string | null;
  ambassadorCommRate: number | null;
  ambassadorName: string;
  ambassadorCommission: number | null;
  parent: { id: string; fullName: string; rate: number } | null;
  parentCommission: number | null;
  workerPayoutRate: number;
  workerPayout: number;
  educraftRevenue: number;
}

/** The commissions on the full price. The referrer earns at their tier today, the same as an order placed now. */
export async function depositUpgradeTerms(
  price: number,
  referrerId: string | null,
  structure: CashflowStructure,
): Promise<DepositUpgradeTerms> {
  let rate: number | null = null;
  let name = "";
  if (referrerId) {
    const amb = await db.ambassador.findUnique({ where: { id: referrerId }, select: { tier: true, status: true, fullName: true } });
    if (amb && amb.status !== "Suspended" && amb.status !== "Terminated") {
      rate = ratePercentForTier(amb.tier, structure.tiers);
      name = amb.fullName;
    }
  }
  const ambassadorId = rate != null ? referrerId : null;
  const split = computeSplit(price, rate, workersPercent(structure));
  const parent = ambassadorId ? await resolveParentCommission(ambassadorId, rate ?? 0) : null;
  const parentCommission = parent ? commissionFor(price, parent.rate) : null;
  return {
    price,
    ambassadorId,
    ambassadorCommRate: rate,
    ambassadorName: name,
    ambassadorCommission: split.ambassadorCommission,
    parent: parent ? { id: parent.id, fullName: parent.fullName, rate: parent.rate } : null,
    parentCommission,
    workerPayoutRate: workersPercent(structure),
    workerPayout: split.workerPayout,
    educraftRevenue: split.educraftRevenue - (parentCommission ?? 0),
  };
}

export async function applyDepositUpgrade(
  tx: Prisma.TransactionClient,
  input: {
    projectDbId: string;
    projectCode: string;
    fromStatus: ProjectStatus;
    service: UpgradeService;
    variantId: string | null;
    terms: DepositUpgradeTerms;
    now: Date;
    /** The caller's own columns (its stage, the title, the brief), written in the same update. */
    extra: Prisma.ProjectUncheckedUpdateInput;
    /** The status log's line, told the credit. */
    logNote: (credit: number) => string;
    changedById?: string | null;
    bucketNote: string;
  },
): Promise<{ credit: number; legs: UpgradeLegs }> {
  const { terms, service, now } = input;
  const credit = await projectNetInflow(tx, input.projectDbId);
  const legs = upgradeLegs(terms.price, credit, service.downpaymentPercentage);
  const internalDeadline = new Date(now.getTime() + service.estimatedDays * 86_400_000);
  const status: ProjectStatus = legs.downpaymentCovered ? "DOWNPAYMENT_VERIFIED" : "NEW";

  await tx.project.update({
    where: { id: input.projectDbId },
    data: {
      topicDeposit: false,
      serviceId: service.id,
      serviceVariantId: input.variantId,
      degreeLevel: degreeLevelForService(service.serviceCode),
      status,
      price: terms.price,
      downpaymentAmount: legs.downpaymentAmount,
      downpaymentStatus: legs.downpaymentCovered ? "Verified" : "Unpaid",
      downpaymentDate: legs.downpaymentCovered ? now : null,
      downpaymentReference: null,
      balanceAmount: legs.balanceAmount,
      balanceStatus: legs.balanceAmount > 0 ? "Unpaid" : "Verified",
      balanceDate: null,
      balanceReference: null,
      ambassadorId: terms.ambassadorId,
      ambassadorCommRate: terms.ambassadorCommRate,
      ambassadorCommission: terms.ambassadorCommission,
      ambassadorAllocatedAt: terms.ambassadorId ? now : null,
      parentAmbassadorId: terms.parent?.id ?? null,
      parentCommRate: terms.parent?.rate ?? null,
      parentCommission: terms.parentCommission,
      workerPayoutRate: terms.workerPayoutRate,
      workerPayout: terms.workerPayout,
      educraftRevenue: terms.educraftRevenue,
      internalDeadline,
      expectedDeliveryAt: internalDeadline,
      clientDeadline: null,
      ...input.extra,
    },
  });
  await tx.projectStatusLog.create({
    data: {
      projectId: input.projectDbId,
      fromStatus: input.fromStatus,
      toStatus: status,
      changedById: input.changedById ?? null,
      notes: input.logNote(credit),
    },
  });
  if (terms.ambassadorId && terms.ambassadorCommRate != null && terms.ambassadorCommission != null) {
    await upsertCommissionExpense(tx, {
      projectDbId: input.projectDbId,
      projectCode: input.projectCode,
      ambassadorName: terms.ambassadorName,
      rate: terms.ambassadorCommRate,
      commission: terms.ambassadorCommission,
      date: now,
    });
  }
  if (terms.parent && terms.parentCommission != null) {
    await upsertParentCommissionExpense(tx, {
      projectDbId: input.projectDbId,
      projectCode: input.projectCode,
      parentName: terms.parent.fullName,
      subName: terms.ambassadorName,
      rate: terms.parent.rate,
      commission: terms.parentCommission,
      date: now,
    });
  }
  // The referral row exists from now on; it converts when the downpayment is confirmed.
  if (terms.ambassadorId) await ensureProjectReferral(tx, input.projectDbId, "INTAKE");
  // The deposit leaves the Operations Reserve-only hold and joins the normal split.
  await syncProjectBuckets(tx, input.projectDbId, { reason: "REALLOCATION", month: monthKeyOf(now), note: input.bucketNote });
  await reconcileProjectPayouts(tx, input.projectDbId);
  return { credit, legs };
}
