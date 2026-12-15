import crypto from "crypto";
import { onVercel } from "@/lib/host";
import {
  GatewayError,
  type GatewayTransaction,
  type GatewayTransactionListItem,
  type InitializeTransactionInput,
  type InitializeTransactionResult,
} from "@/lib/payment-types";

/**
 * Thin wrapper over Paystack's REST API — no SDK dependency, just fetch.
 * Amounts in and out of this module are naira; Paystack itself speaks kobo.
 * Reached through payment-gateway.ts: since 15 Dec 2026 new checkouts go to Money
 * Moves, and this stays for the payments Paystack already took.
 */

const PAYSTACK_BASE_URL = "https://api.paystack.co";

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return key;
}

/**
 * Vercel sets these automatically on every deployment — preferring them over
 * a manually-maintained env var means production and every preview deploy
 * always redirect back to themselves, never to whatever localhost the site
 * happened to be built from. PAYSTACK_CALLBACK_BASE_URL still wins if set
 * explicitly (e.g. a custom domain Vercel doesn't know about yet).
 */
export function callbackBaseUrl(): string {
  const override = process.env.PAYSTACK_CALLBACK_BASE_URL;
  // A localhost override is what a developer copies from .env.local into Vercel.
  // On a real deployment it would send every paying client to a page on their
  // own machine, so it is ignored there.
  const deployed = onVercel() || process.env.APP_ENV !== undefined;
  const isLocal = override ? /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(override.trim()) : false;
  if (override && !(deployed && isLocal)) return override.replace(/\/+$/, "");
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

export class PaystackError extends GatewayError {}

async function paystackFetchFull(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.status) {
    throw new PaystackError(json?.message || `Paystack request failed (${res.status})`);
  }
  return json;
}

async function paystackFetch(path: string, init?: RequestInit): Promise<any> {
  const json = await paystackFetchFull(path, init);
  return json.data;
}

/** Starts a Paystack transaction. Fee is billed to the client (Paystack's default). */
export async function initializeTransaction(
  input: InitializeTransactionInput
): Promise<InitializeTransactionResult> {
  const data = await paystackFetch("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      amount: Math.round(input.amountNaira * 100),
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata ?? {},
    }),
  });

  return {
    authorizationUrl: data.authorization_url,
    reference: data.reference,
  };
}

/** Server-to-server confirmation — always call this before trusting a webhook payload. */
export async function verifyTransaction(reference: string): Promise<GatewayTransaction> {
  return paystackFetch(`/transaction/verify/${encodeURIComponent(reference)}`);
}

/** Lists transactions for reconciliation — defaults to successful charges in the window given. */
export async function listTransactions(params: {
  from?: string;
  to?: string;
  perPage?: number;
  page?: number;
  status?: string;
}): Promise<{ data: GatewayTransactionListItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  qs.set("perPage", String(params.perPage ?? 50));
  qs.set("page", String(params.page ?? 1));
  if (params.status) qs.set("status", params.status);

  const json = await paystackFetchFull(`/transaction?${qs.toString()}`);
  return { data: json.data, total: json.meta?.total ?? json.data.length };
}

/** Paystack signs webhook bodies with the secret key (HMAC-SHA512, hex). */
export function isValidWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac("sha512", secretKey()).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expected);
  const signatureBuf = Buffer.from(signature);
  if (expectedBuf.length !== signatureBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, signatureBuf);
}
