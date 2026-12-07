/**
 * What the client sees of slides added to their report: one line per charge in
 * the report's Payments tab, with its own Pay button and receipts. The
 * sub-order behind it is never shown as a project (see sub-order.ts).
 *
 * Server only.
 */

import { db } from "@/lib/db";
import { SUB_ORDER } from "@/lib/presentation/sub-order";
import { getClientPayments, type ClientPaymentRow } from "@/lib/services/client-portal";

export interface ClientSlidesCharge {
  /** The sub-order's code: the pay and receipt routes are keyed by it, never shown. */
  code: string;
  amount: number;
  state: "to_pay" | "paid" | "free";
  payments: ClientPaymentRow[];
}

export async function clientSlidesCharges(reportDbId: string): Promise<ClientSlidesCharge[]> {
  const subs = await db.project.findMany({
    where: { AND: [SUB_ORDER, { parentProjectId: reportDbId, status: { notIn: ["CANCELLED", "REFUNDED"] } }] },
    orderBy: { createdAt: "asc" },
    select: { id: true, projectId: true, isProBono: true, downpaymentStatus: true, downpaymentAmount: true },
  });
  return Promise.all(
    subs.map(async (s) => ({
      code: s.projectId,
      amount: s.downpaymentAmount ?? 0,
      state: s.isProBono ? ("free" as const) : s.downpaymentStatus === "Verified" ? ("paid" as const) : ("to_pay" as const),
      payments: s.isProBono ? [] : await getClientPayments(s.id),
    })),
  );
}

/** The report a client-facing sub-order belongs to, for sending a Paystack return back to it. */
export async function reportCodeForSubOrder(projectDbId: string): Promise<string | null> {
  const p = await db.project.findFirst({ where: { AND: [SUB_ORDER, { id: projectDbId }] }, select: { parentProject: { select: { projectId: true } } } });
  return p?.parentProject?.projectId ?? null;
}
