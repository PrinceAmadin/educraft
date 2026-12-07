/**
 * Instalment plans — the database side. The rules are in
 * src/lib/finance/instalment-rules.ts; this file only reads what has been paid.
 *
 * A plan project keeps the two legs. What changes is how the balance leg is
 * paid: in pieces, each charged as "what closes the next part", and the leg
 * turns Verified only when the confirmed pieces cover all of it.
 */

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { balanceComplete, INSTALMENT_TEXT, planOf, planProgress, type PlanProgress } from "@/lib/finance/instalment-rules";

type Client = Prisma.TransactionClient | typeof db;

/** Σ confirmed balance money on a project (refunds are handled by the refund flow, not here). */
export async function balancePaidSoFar(client: Client, projectId: string): Promise<number> {
  const agg = await client.payment.aggregate({
    where: { projectId, type: "CLIENT_BALANCE", direction: "INFLOW", status: "Confirmed" },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? 0;
}

export interface PlanFields {
  id: string;
  paymentPlan: Prisma.JsonValue | null;
  downpaymentAmount: number;
  downpaymentStatus: string;
  balanceAmount: number;
}

/** The plan and where the project stands on it, or null for a standard project. */
export async function progressFor(client: Client, project: PlanFields): Promise<PlanProgress | null> {
  const plan = planOf(project.paymentPlan);
  if (!plan) return null;
  const paid = await balancePaidSoFar(client, project.id);
  return planProgress(
    plan,
    {
      downpaymentAmount: project.downpaymentAmount,
      balanceAmount: project.balanceAmount,
      downpaymentVerified: project.downpaymentStatus === "Verified",
    },
    paid
  );
}

/**
 * How much to charge for the balance leg now: the whole balance on a standard
 * project, the piece that closes the next part on a plan project.
 */
export async function nextBalanceCharge(
  client: Client,
  project: PlanFields
): Promise<{ amount: number; instalment: { number: number; count: number } | null }> {
  const progress = await progressFor(client, project);
  if (!progress) return { amount: project.balanceAmount, instalment: null };
  const next = progress.next;
  if (!next || next.number === 1) return { amount: 0, instalment: null };
  return { amount: next.amount, instalment: { number: next.number, count: next.count } };
}

/**
 * Inside the transaction that just confirmed a balance payment: is the balance
 * leg now complete? Always true for a standard project (one payment closes it).
 */
export async function balanceLegComplete(
  tx: Prisma.TransactionClient,
  project: { id: string; paymentPlan: Prisma.JsonValue | null; balanceAmount: number }
): Promise<boolean> {
  if (!planOf(project.paymentPlan)) return true;
  return balanceComplete(project.balanceAmount, await balancePaidSoFar(tx, project.id));
}

/** Which piece a confirmed balance payment was, counted in date order ("Instalment 2"). */
export function instalmentNumbersFor(
  payments: readonly { id: string; type: string; status: string; date: Date | string }[]
): Map<string, number> {
  const balance = payments
    .filter((p) => p.type === "CLIENT_BALANCE" && p.status === "Confirmed")
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return new Map(balance.map((p, i) => [p.id, i + 2]));
}

/** "Instalment 2 of 3" for a payment on an instalment plan; null otherwise. */
export function receiptPartLabel(
  paymentPlan: unknown,
  confirmed: readonly { id: string; type: string; date: Date }[],
  payment: { id: string; type: string }
): string | null {
  const plan = planOf(paymentPlan);
  if (!plan) return null;
  if (payment.type === "CLIENT_DOWNPAYMENT") return INSTALMENT_TEXT.partLabel(1, plan.shares.length);
  const n = instalmentNumbersFor(confirmed.map((p) => ({ ...p, status: "Confirmed" }))).get(payment.id);
  return n ? INSTALMENT_TEXT.partLabel(n, plan.shares.length) : null;
}
