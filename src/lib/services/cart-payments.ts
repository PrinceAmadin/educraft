/**
 * The cart's payment (8 Dec 2026): one Paystack charge for several projects.
 *
 * initializeCartPayment  validates and prices every line again on the server,
 *                        stores them on ONE PendingIntake (`items`) and charges
 *                        the downpayments of the lines that start now.
 * processCartIntake      run by the webhook (through creditPendingIntake's
 *                        PROCESSING claim): creates each project with one shared
 *                        `orderGroupId`, remembering every code the moment it
 *                        exists so a replay never creates a line twice, then
 *                        settles the paid ones. Waiting lines (papers drawn from
 *                        a report in the same order) are created unpaid and
 *                        linked to that report.
 *
 * Instalment plan links are single-service only: a cart refuses them. A coupon
 * (8 Dec 2026) is ONE code for the whole cart, used ONCE: it goes on the line
 * that starts now where it saves the most (`pickCartCoupon`), so a one-use code
 * stays one use and the commission maths run on one project as they always have.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { cartProblem, cartSaving, isCartable, spreadSaving, type CartLine, type CartService } from "@/lib/cart";
import { loadPricingSettings } from "@/lib/services/pricing-engine";
import { intakeBasePrice, isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import { isPublicationService } from "@/lib/publication-pricing";
import { computePrice } from "@/lib/pricing";
import { expressPriceFields } from "@/lib/express";
import { resolveTemplate } from "@/lib/intake-templates";
import { callbackBaseUrl, checkoutReference, initializeTransaction } from "@/lib/payment-gateway";
import { GatewayError, gatewayName, type GatewayTransaction } from "@/lib/payment-types";
import { IntakeAccountError, passwordHashForNewLogin } from "@/lib/services/intake-account";
import { IntakeError, submitIntake } from "@/lib/services/intake";
import { notifyOperations } from "@/lib/services/notifications";
import { CouponError, prospectiveLegs, resolveCouponForOrder } from "@/lib/services/finance/coupons";
import { alertPaidIntakeFailed } from "@/lib/services/team-alerts";
import {
  PaystackPaymentError,
  settleIntakeProject,
  type CreditReferenceResult,
  type InitializePaystackPaymentResult,
} from "@/lib/services/paystack-payments";
import type { IntakeSubmitInput } from "@/lib/validations/intake";

/** The most projects one checkout may create. */
export const MAX_CART_UNITS = 20;

export interface CartItemInput {
  data: IntakeSubmitInput;
  /** Index (in the items sent) of the report this line waits for; null = starts now. */
  afterIndex: number | null;
}

/** As stored on PendingIntake.items (no password: it is hashed once, on the row). */
interface StoredCartItem {
  payload: Partial<IntakeSubmitInput>;
  afterIndex: number | null;
  /** The multi-service saving taken off this line's price (naira). */
  saving?: number;
  /** The cart's coupon, priced before payment, on the one line it went to. */
  coupon?: { couponId: string | null; discountAmount: number; broughtByCouponId: string | null };
}

/** What the coupon needs to know about one line. */
export interface CartPricedLine {
  serviceCode: string;
  serviceName: string;
  startsNow: boolean;
  priceInputs: Parameters<typeof computePrice>[0];
}

/**
 * The multi-service saving on priced lines, in place: ₦perExtra for each
 * service after the first, spread over the dearest lines that start now
 * (ranked on the price before express). Returns each line's share. The payment
 * start and the coupon quote both call this, as the order review does in the
 * browser through `spreadSaving`.
 */
export function applyCartSaving(lines: CartPricedLine[], perExtra: number): number[] {
  const distinct = new Set(lines.map((l) => l.serviceCode)).size;
  const shares = spreadSaving(
    cartSaving(distinct, perExtra),
    lines.map((l) => ({ startsNow: l.startsNow, price: computePrice({ ...l.priceInputs, isExpressDelivery: false, expressSurcharge: 0 }).total }))
  );
  for (const [i, share] of shares.entries()) {
    if (share > 0) lines[i] = { ...lines[i], priceInputs: { ...lines[i].priceInputs, basePrice: lines[i].priceInputs.basePrice - share } };
  }
  return shares;
}

export interface CartCouponPick {
  index: number;
  code: string;
  message: string;
  couponId: string | null;
  discountAmount: number;
  broughtByCouponId: string | null;
}

/**
 * The line a cart's coupon goes on: of the lines that start now, the one where
 * it saves the most (a tag-only code, saving nothing, goes on the first it is
 * valid for). Refused everywhere = the first line's refusal, in plain words.
 */
export async function pickCartCoupon(input: {
  code: string;
  lines: CartPricedLine[];
  referralCode: string | null;
  email: string | null;
}): Promise<CartCouponPick> {
  const email = input.email?.trim() || "";
  const returning = email
    ? await db.client.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, orderBy: { createdAt: "asc" }, select: { id: true } })
    : null;
  let best: CartCouponPick | null = null;
  let firstRefusal: string | null = null;
  for (const [index, line] of input.lines.entries()) {
    if (!line.startsNow) continue;
    const listPrice = computePrice(line.priceInputs).total;
    try {
      const r = await resolveCouponForOrder({
        code: input.code,
        serviceCode: line.serviceCode,
        serviceLabel: line.serviceName,
        legs: await prospectiveLegs({ listPrice, referralCode: input.referralCode }),
        clientId: returning?.id ?? null,
        audience: "client",
      });
      if (!best || r.discountAmount > best.discountAmount) {
        best = { index, code: r.code, message: r.message, couponId: r.couponId, discountAmount: r.discountAmount, broughtByCouponId: r.broughtByCouponId };
      }
    } catch (error) {
      if (!(error instanceof CouponError)) throw error;
      firstRefusal ??= error.message;
    }
  }
  if (!best) throw new CouponError(firstRefusal ?? "That code doesn't apply to this order.", 400);
  return best;
}

export async function initializeCartPayment(
  items: CartItemInput[],
  couponCode?: string | null
): Promise<InitializePaystackPaymentResult> {
  if (items.length < 2) throw new PaystackPaymentError("A cart needs at least two projects");
  if (items.length > MAX_CART_UNITS) throw new PaystackPaymentError(`One order can hold up to ${MAX_CART_UNITS} projects`);

  const email = items[0].data.email?.trim().toLowerCase() ?? "";
  if (items.some((it) => (it.data.email?.trim().toLowerCase() ?? "") !== email)) {
    throw new PaystackPaymentError("Every service in one order must be under the same email");
  }
  if (items.some((it) => it.data.planToken?.trim())) {
    throw new PaystackPaymentError("An instalment plan link works for one service at a time. Order that service on its own.");
  }

  const codes = [...new Set(items.map((it) => it.data.serviceCode))];
  const rows = await db.service.findMany({
    where: { serviceCode: { in: codes }, isActive: true },
    select: {
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      pricingModel: true,
      intakeFormTemplate: true,
      estimatedDays: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      allowsQuantity: true,
      maxQuantity: true,
      variants: { where: { isActive: true }, select: { id: true, name: true, priceAddon: true } },
    },
  });
  const byCode = new Map(rows.map((r) => [r.serviceCode, r]));

  // The same cart rules the services page used, rebuilt from what was sent.
  const lines: CartLine[] = [];
  for (const [i, it] of items.entries()) {
    const code = it.data.serviceCode;
    const after = it.afterIndex;
    if (after != null && (!Number.isInteger(after) || after < 0 || after >= items.length || after === i)) {
      throw new PaystackPaymentError("This order does not add up. Please start it again from the price list.");
    }
    const line = lines.find((l) => l.serviceCode === code);
    if (line) {
      line.quantity += 1;
      continue;
    }
    lines.push({
      serviceCode: code,
      quantity: 1,
      ...(isChapterService(code) ? { chapters: normalizeChapters(it.data.chapters, code) } : {}),
      ...(isPublicationService(code) ? { papers: it.data.papers ?? 1 } : {}),
      ...(after != null ? { after: items[after].data.serviceCode } : {}),
      ...(after != null && it.data.serviceVariantId ? { variantId: it.data.serviceVariantId } : {}),
    });
  }
  const problem = cartProblem(lines, rows as CartService[]);
  if (problem) throw new PaystackPaymentError(problem);

  const stored: StoredCartItem[] = [];
  const priced: CartPricedLine[] = [];
  for (const it of items) {
    const input = it.data;
    const service = byCode.get(input.serviceCode)!;
    if (!isCartable(service)) throw new PaystackPaymentError(`${service.serviceName} is priced on request. Order it on its own.`);
    const template = resolveTemplate(service.intakeFormTemplate);
    if (!template || template !== input.template) {
      throw new PaystackPaymentError("This form does not match the selected service");
    }
    let variantAddon = 0;
    if (input.serviceVariantId) {
      const variant = service.variants.find((v) => v.id === input.serviceVariantId);
      if (!variant) throw new PaystackPaymentError(`An option you chose for ${service.serviceName} is no longer available`);
      variantAddon = variant.priceAddon;
    }
    const basePrice = intakeBasePrice({
      serviceCode: input.serviceCode,
      basePrice: service.basePrice,
      variantAddon,
      chapters: normalizeChapters(input.chapters, input.serviceCode),
      papers: input.papers,
    });
    const express = expressPriceFields(service, basePrice, input, (m) => new PaystackPaymentError(`${service.serviceName}: ${m}`));
    const priceInputs = {
      basePrice,
      expressSurcharge: express.expressSurcharge,
      isExpressDelivery: express.isExpressDelivery,
      downpaymentPercentage: service.downpaymentPercentage,
    };
    if (!(computePrice(priceInputs).downpaymentAmount > 0)) {
      throw new PaystackPaymentError(`${service.serviceName} doesn't have a fixed price yet. Order it on its own.`);
    }
    priced.push({ serviceCode: input.serviceCode, serviceName: service.serviceName, startsNow: it.afterIndex == null, priceInputs });
    const payload: Partial<IntakeSubmitInput> = { ...input, couponCode: "", planToken: "" };
    delete payload.password;
    delete payload.passwordConfirm;
    stored.push({ payload, afterIndex: it.afterIndex });
  }

  // The multi-service saving (₦X per extra service), on the dearest lines that
  // start now; the same spread the services page showed. It lowers the price
  // itself, so it is stored per line and the webhook builds the line at it.
  const { comboDiscount } = await loadPricingSettings();
  const shares = applyCartSaving(priced, comboDiscount);
  for (const [i, share] of shares.entries()) if (share > 0) stored[i].saving = share;

  // One code for the whole cart, priced now and never resolved again: the
  // webhook builds that line at exactly the figure Paystack charged.
  if (couponCode?.trim()) {
    try {
      const pick = await pickCartCoupon({
        code: couponCode,
        lines: priced,
        referralCode: items[0].data.referralCode || null,
        email: items[0].data.email || null,
      });
      stored[pick.index].coupon = { couponId: pick.discountAmount > 0 ? pick.couponId : null, discountAmount: pick.discountAmount, broughtByCouponId: pick.broughtByCouponId };
      stored[pick.index].payload.couponCode = pick.code;
    } catch (error) {
      if (error instanceof CouponError) throw new PaystackPaymentError(error.message);
      throw error;
    }
  }
  const dueNow = priced.reduce(
    (n, line, i) => n + (line.startsNow ? computePrice({ ...line.priceInputs, discountAmount: stored[i].coupon?.discountAmount ?? 0 }).downpaymentAmount : 0),
    0
  );
  if (!(dueNow > 0)) throw new PaystackPaymentError("Nothing in this order starts now");

  // Lines that wait come after the report they wait for, so the webhook always
  // creates the report first. Indices are remapped to the new order.
  const order = stored.map((_, i) => i).sort((a, b) => Number(stored[a].afterIndex != null) - Number(stored[b].afterIndex != null));
  const newIndex = new Map(order.map((old, i) => [old, i]));
  const sorted = order.map((old) => ({
    ...stored[old],
    afterIndex: stored[old].afterIndex == null ? null : newIndex.get(stored[old].afterIndex!)!,
  }));

  let passwordHash: string | null;
  try {
    passwordHash = await passwordHashForNewLogin({ email: items[0].data.email, password: items[0].data.password });
  } catch (error) {
    if (error instanceof IntakeAccountError) throw new PaystackPaymentError(error.message);
    throw error;
  }

  const reference = checkoutReference(`INTAKE-${crypto.randomUUID()}`);
  const pending = await db.pendingIntake.create({
    data: {
      serviceCode: sorted[0].payload.serviceCode!,
      template: sorted[0].payload.template!,
      // The first line, for the alerts that read a name and phone off `payload`.
      payload: sorted[0].payload as unknown as Prisma.InputJsonValue,
      items: sorted as unknown as Prisma.InputJsonValue,
      passwordHash,
      reference,
    },
    select: { id: true },
  });

  try {
    const tx = await initializeTransaction({
      email: items[0].data.email?.trim() || `${pending.id}@no-email.educraft.ng`,
      customerName: [items[0].data.firstName, items[0].data.surname].filter(Boolean).join(" ") || items[0].data.fullName,
      amountNaira: dueNow,
      reference,
      callbackUrl: `${callbackBaseUrl()}/intake/success?ref=${encodeURIComponent(reference)}`,
      metadata: { pendingIntakeId: pending.id },
    });
    return { authorizationUrl: tx.authorizationUrl };
  } catch (error) {
    await db.pendingIntake.update({ where: { id: pending.id }, data: { status: "FAILED" } });
    if (error instanceof GatewayError) throw new PaystackPaymentError(error.message);
    throw error;
  }
}

/** The webhook's half. Called only from processPendingIntake, under the PROCESSING claim. */
export async function processCartIntake(
  reference: string,
  pending: { id: string; items: Prisma.JsonValue; passwordHash: string | null; resultProjectCodes: string[]; payload: Prisma.JsonValue },
  verified: GatewayTransaction
): Promise<CreditReferenceResult> {
  const items = (Array.isArray(pending.items) ? pending.items : []) as unknown as StoredCartItem[];
  const codes = [...pending.resultProjectCodes];
  // Deterministic, so a replay stamps the same group on the lines it adds.
  const orderGroupId = `ORDER-${pending.id}`;

  for (let i = codes.length; i < items.length; i++) {
    const it = items[i];
    let parentId: string | null = null;
    if (it.afterIndex != null) {
      const parent = await db.project.findUnique({ where: { projectId: codes[it.afterIndex] }, select: { id: true } });
      parentId = parent?.id ?? null;
    }
    let created: { projectId: string };
    try {
      created = await submitIntake(it.payload as IntakeSubmitInput, {
        // The login is made once, by the first line; the rest join it by email.
        passwordHash: i === 0 ? pending.passwordHash ?? null : null,
        lockedCoupon: it.coupon ?? { couponId: null, discountAmount: 0, broughtByCouponId: null },
        multiSaving: it.saving ?? 0,
        lockedPlan: { offerId: null, shares: null },
        orderGroupId,
        waitsForParentId: parentId,
      });
    } catch (error) {
      console.error(`[paystack] cart line ${i + 1} failed for pending intake ${pending.id}`, error);
      if (!(error instanceof IntakeError)) throw error;
      await db.pendingIntake.update({ where: { id: pending.id }, data: { status: "FAILED" } });
      const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
      const reason = `line ${i + 1} of ${items.length}: ${error.message}${codes.length ? ` (created so far: ${codes.join(", ")})` : ""}`;
      alertPaidIntakeFailed(pending.id, { reference, amountNaira: verified.amount / 100, paidOn, reason });
      await notifyOperations({
        title: "Payment received, order not fully created",
        message: `${gatewayName(reference)} confirmed ${reference}, but ${reason}. Contact the client, then create the rest by hand or refund them in ${gatewayName(reference)}.`,
        type: "urgent",
        link: "/admin/projects/new",
      });
      return { status: "missing_metadata" };
    }
    codes.push(created.projectId);
    // Remembered at once: a crash after this point never makes the line again.
    await db.pendingIntake.update({ where: { id: pending.id }, data: { resultProjectCodes: codes } });
  }

  // The money: every line that starts now has its downpayment verified.
  // Settling is idempotent per project, so a replay only finishes what is left.
  for (const [i, it] of items.entries()) {
    if (it.afterIndex != null) continue;
    await settleIntakeProject(reference, pending.id, verified, codes[i], { consume: false, checkAmount: false });
  }

  const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
  const closed = await db.pendingIntake.updateMany({
    where: { id: pending.id, status: { not: "CONSUMED" } },
    data: { status: "CONSUMED", consumedAt: paidOn, resultProjectCode: codes[0] },
  });
  return closed.count === 1 ? { status: "confirmed" } : { status: "already_confirmed" };
}
