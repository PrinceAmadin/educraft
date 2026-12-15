import crypto from "crypto";
import { realEmail } from "@/lib/client-email";
import {
  GatewayError,
  type GatewayTransaction,
  type GatewayTransactionListItem,
  type InitializeTransactionInput,
  type InitializeTransactionResult,
} from "@/lib/payment-types";

/**
 * Thin wrapper over the Money Moves Business API (https://docs.usemoneymoves.xyz,
 * API v1) — no SDK, just fetch, the same as paystack.ts. Money Moves speaks
 * naira; this module hands kobo back so callers treat both providers alike.
 * Test and live share one address: the key decides the mode.
 */

const BASE_URL = "https://business.usemoneymoves.xyz/api/v1";
const TIMEOUT_MS = 20_000;
/** A checkout stays open this long: the window in which HQ shows it as being confirmed. */
const CHECKOUT_SECONDS = 48 * 3600;
const SIGNATURE_TOLERANCE_S = 300;

export class MoneyMovesError extends GatewayError {
  constructor(
    message: string,
    readonly code: string | null = null
  ) {
    super(message);
  }
}

export interface MoneyMovesPayment {
  id: string;
  mode: "test" | "live";
  status: "open" | "successful" | "underpaid" | "expired";
  reference: string;
  checkout_reference: string | null;
  metadata: Record<string, unknown> | null;
  currency: string;
  amount_ngn: number;
  received_ngn: number | null;
  method: string | null;
  customer?: { email?: string | null; name?: string | null; phone?: string | null } | null;
  paid_at: string | null;
}

export interface MoneyMovesCheckout {
  id: string;
  status: "open" | "paid" | "expired" | "cancelled";
  url: string;
  amount: number;
  currency: string;
  reference: string | null;
  metadata: Record<string, unknown> | null;
  payment: MoneyMovesPayment | null;
}

export interface MoneyMovesDispute {
  id: string;
  kind: "customer" | "bank_claim";
  status: string;
  reference: string;
  payment: string;
  reason: string;
  amount_ngn: number;
  reply_by: string | null;
}

export interface MoneyMovesEvent {
  id: string;
  type: string;
  mode: "test" | "live";
  data: { object: unknown };
}

function secretKey(): string {
  const key = process.env.MONEYMOVES_SECRET_KEY?.trim();
  if (!key) throw new MoneyMovesError("Online payment is not set up right now. Message us and we'll help.");
  return key;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${secretKey()}`, "Content-Type": "application/json", ...init?.headers },
    });
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    console.error("[moneymoves] no answer", path, error);
    throw new MoneyMovesError("The payment service did not answer. Please try again.", "no_answer");
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string; request_id?: string } }) | null;
  if (!res.ok || !json) {
    const e = json?.error;
    console.error(`[moneymoves] ${res.status} ${e?.code ?? "?"} on ${path}: ${e?.message ?? ""} (${e?.request_id ?? "no request id"})`);
    throw new MoneyMovesError(e?.message || `Payment request failed (${res.status})`, e?.code ?? null);
  }
  return json;
}

/** The client pays the fee, and only by bank transfer (founder, 15 Dec 2026). */
export function checkoutBody(input: InitializeTransactionInput): Record<string, unknown> {
  const email = realEmail(input.email);
  const name = input.customerName?.trim();
  const code = typeof input.metadata?.projectCode === "string" ? input.metadata.projectCode : null;
  return {
    amount: Math.round(input.amountNaira * 100) / 100,
    currency: "NGN",
    reference: input.reference,
    description: code ? `EduCraft project ${code}` : "Your EduCraft order",
    methods: ["bank_transfer"],
    fee_payer: "customer",
    expires_in: CHECKOUT_SECONDS,
    redirect_url: input.callbackUrl,
    ...(email || name ? { customer: { ...(email ? { email } : {}), ...(name ? { name } : {}) } } : {}),
    metadata: input.metadata ?? {},
  };
}

export async function createCheckout(input: InitializeTransactionInput): Promise<InitializeTransactionResult> {
  const checkout = await call<MoneyMovesCheckout>("/checkouts", {
    method: "POST",
    // The reference is unique per attempt, so a resend can never open a second checkout.
    headers: { "Idempotency-Key": input.reference },
    body: JSON.stringify(checkoutBody(input)),
  });
  return { authorizationUrl: checkout.url, reference: input.reference };
}

/**
 * A checkout as HQ's crediting code reads it. Only "paid" is success. Open,
 * expired, cancelled and underpaid are all "pending": a transfer already on
 * its way still completes after a checkout closes, and it must be credited.
 */
export function transactionFromCheckout(reference: string, checkout: MoneyMovesCheckout): GatewayTransaction {
  const p = checkout.payment;
  const paid = checkout.status === "paid" && p?.status === "successful";
  return {
    status: paid ? "success" : "pending",
    reference,
    amount: paid ? Math.round((p.received_ngn ?? p.amount_ngn) * 100) : 0,
    currency: checkout.currency,
    channel: p?.method ?? null,
    paid_at: p?.paid_at ?? null,
    metadata: checkout.metadata,
  };
}

/** Server-to-server check of one HQ reference. The webhook's own payload is never trusted for money. */
export async function verifyByReference(reference: string): Promise<GatewayTransaction> {
  const list = await call<{ data: MoneyMovesCheckout[] }>(`/checkouts?limit=20&reference=${encodeURIComponent(reference)}`);
  const ours = list.data.filter((c) => c.reference === reference);
  const checkout = ours.find((c) => c.status === "paid") ?? ours[0];
  if (!checkout) throw new MoneyMovesError("Money Moves has no checkout with this reference", "not_found");
  return transactionFromCheckout(reference, checkout);
}

export async function retrievePayment(idOrReference: string): Promise<MoneyMovesPayment> {
  return call<MoneyMovesPayment>(`/payments/${encodeURIComponent(idOrReference)}`);
}

/** Successful payments since `from` that came from HQ's own checkouts, newest first. */
export async function listSuccessful(from: string, maxPages = 5): Promise<GatewayTransactionListItem[]> {
  const out: GatewayTransactionListItem[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const qs = new URLSearchParams({ status: "successful", limit: "100", created_after: from });
    if (after) qs.set("starting_after", after);
    const list: { data: MoneyMovesPayment[]; has_more: boolean; next_cursor: string | null } = await call(`/payments?${qs}`);
    for (const p of list.data) {
      if (!p.checkout_reference) continue;
      out.push({
        reference: p.checkout_reference,
        amount: Math.round((p.received_ngn ?? p.amount_ngn) * 100),
        status: "success",
        channel: p.method,
        paid_at: p.paid_at,
        metadata: p.metadata,
      });
    }
    if (!list.has_more || !list.next_cursor) break;
    after = list.next_cursor;
  }
  return out;
}

/** `mm-signature: t=<unix seconds>,v1=<hex>` — HMAC-SHA256 of `{t}.{raw body}`; older than five minutes is refused. */
export function isValidSignature(rawBody: string, header: string | null, secret: string | undefined, nowMs = Date.now()): boolean {
  if (!header || !secret?.trim()) return false;
  const parts = new Map(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    })
  );
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !v1 || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > SIGNATURE_TOLERANCE_S) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret.trim()).update(`${t}.${rawBody}`).digest("hex"));
  const given = Buffer.from(v1);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
