import { isProductionDeploy } from "@/lib/host";
import * as moneymoves from "@/lib/moneymoves";
import * as paystack from "@/lib/paystack";
import {
  MONEYMOVES_SUFFIX,
  chooseProvider,
  providerOfReference,
  type GatewayTransaction,
  type InitializeTransactionInput,
  type InitializeTransactionResult,
  type PaymentProvider,
} from "@/lib/payment-types";

/**
 * The one door to the payment providers (15 Dec 2026, founder: HQ moves from
 * Paystack to Money Moves). New checkouts go to the active provider; anything
 * about an existing payment goes to whoever took it, read off its reference.
 * So Paystack checkouts opened before the switch are still confirmed.
 *
 * Back to Paystack: set PAYMENT_PROVIDER=paystack and redeploy.
 */

export function activeProvider(): PaymentProvider {
  return chooseProvider({
    override: process.env.PAYMENT_PROVIDER,
    key: process.env.MONEYMOVES_SECRET_KEY,
    webhookSecret: process.env.MONEYMOVES_WEBHOOK_SECRET,
    production: isProductionDeploy(),
  });
}

/** Marks a new reference with the provider that will take it. Every checkout's reference goes through here. */
export function checkoutReference(base: string): string {
  return activeProvider() === "MONEYMOVES" ? `${base}${MONEYMOVES_SUFFIX}` : base;
}

export async function initializeTransaction(input: InitializeTransactionInput): Promise<InitializeTransactionResult> {
  return providerOfReference(input.reference) === "MONEYMOVES" ? moneymoves.createCheckout(input) : paystack.initializeTransaction(input);
}

/** Server-to-server confirmation — always call this before trusting a webhook payload. */
export async function verifyTransaction(reference: string): Promise<GatewayTransaction> {
  return providerOfReference(reference) === "MONEYMOVES" ? moneymoves.verifyByReference(reference) : paystack.verifyTransaction(reference);
}

export { callbackBaseUrl } from "@/lib/paystack";
