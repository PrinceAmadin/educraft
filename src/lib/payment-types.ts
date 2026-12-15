/**
 * What every payment provider hands back to HQ, whichever one took the money.
 * Pure: no keys, no network.
 */

/** A provider refused, or could not be reached. Its message is safe to show the payer. */
export class GatewayError extends Error {}

export interface InitializeTransactionInput {
  email: string;
  customerName?: string | null;
  amountNaira: number;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface InitializeTransactionResult {
  authorizationUrl: string;
  reference: string;
}

export interface GatewayTransaction {
  /**
   * "pending" = the money has not (fully) arrived but still can. It is never a
   * failure: nothing is written for it, so a late bank transfer is still credited.
   */
  status: "success" | "failed" | "abandoned" | "pending";
  reference: string;
  /** Kobo, as Paystack speaks it. Includes a fee the payer bore. */
  amount: number;
  currency: string;
  channel: string | null;
  paid_at: string | null;
  metadata: Record<string, unknown> | null;
}

export interface GatewayTransactionListItem {
  reference: string;
  amount: number; // kobo
  status: string;
  channel: string | null;
  paid_at: string | null;
  metadata: Record<string, unknown> | null;
}

export type PaymentProvider = "PAYSTACK" | "MONEYMOVES";

export const PROVIDER_LABEL: Record<PaymentProvider, string> = {
  PAYSTACK: "Paystack",
  MONEYMOVES: "Money Moves",
};

/** Every Money Moves reference HQ makes ends with this, so a reference alone says who to ask about it. */
export const MONEYMOVES_SUFFIX = "-MM";

export function providerOfReference(reference: string | null | undefined): PaymentProvider {
  return reference?.endsWith(MONEYMOVES_SUFFIX) ? "MONEYMOVES" : "PAYSTACK";
}

/** "Paystack" or "Money Moves", from the payment's reference. */
export function gatewayName(reference: string | null | undefined): string {
  return PROVIDER_LABEL[providerOfReference(reference)];
}

/** "Money Moves (bank transfer)", as stored on Payment.paymentMethod. */
export function gatewayMethod(reference: string, channel: string | null): string {
  const name = gatewayName(reference);
  return channel ? `${name} (${channel.replace(/_/g, " ")})` : name;
}

export interface ProviderEnv {
  /** PAYMENT_PROVIDER: "paystack" forces new checkouts back onto Paystack. */
  override?: string;
  key?: string;
  webhookSecret?: string;
  production: boolean;
}

/**
 * Who takes NEW checkouts. Money Moves once its key is set; on the live site
 * only with a LIVE key and a webhook secret, so a test key deployed by mistake
 * can never let a client "pay" with pretend money.
 */
export function chooseProvider(env: ProviderEnv): PaymentProvider {
  if (env.override?.trim().toLowerCase() === "paystack") return "PAYSTACK";
  const key = env.key?.trim();
  if (!key) return "PAYSTACK";
  if (env.production && (!key.startsWith("sk_live_") || !env.webhookSecret?.trim())) return "PAYSTACK";
  return "MONEYMOVES";
}
