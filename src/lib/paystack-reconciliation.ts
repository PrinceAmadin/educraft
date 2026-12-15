/**
 * The online-payment reconciliation row (Paystack and Money Moves) and its status vocabulary. Pure, so the
 * client-side table can import it without dragging the server-only payment
 * service (mailer, web push) into the browser bundle.
 */
export interface ReconciliationRow {
  reference: string;
  /** "Paystack" or "Money Moves". */
  provider: string;
  projectCode: string | null;
  amount: number; // naira, the gross amount the provider confirmed
  channel: string | null;
  paidAt: string | null;
  /**
   * Duplicate (a second charge held for refund), Reversed and Rejected are settled: nothing to sync.
   * Deleted = the founder deleted the payment with its test project (Settings > Test data).
   */
  ourStatus: "Confirmed" | "Duplicate" | "Reversed" | "Rejected" | "Deleted" | "Pending" | "Failed" | "Missing";
}

/** Local statuses that mean the provider's record is fully accounted for on our side. */
export const RECONCILED_STATUSES: ReadonlySet<ReconciliationRow["ourStatus"]> = new Set(["Confirmed", "Duplicate", "Reversed", "Rejected", "Deleted"]);

export function isReconciled(status: ReconciliationRow["ourStatus"]): boolean {
  return RECONCILED_STATUSES.has(status);
}
