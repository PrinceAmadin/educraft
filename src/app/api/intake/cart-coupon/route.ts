import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { intakeBasePrice, normalizeChapters } from "@/lib/chapter-pricing";
import { computePrice } from "@/lib/pricing";
import { expressPriceFields } from "@/lib/express";
import { CouponError } from "@/lib/services/finance/coupons";
import { applyCartSaving, MAX_CART_UNITS, pickCartCoupon, type CartPricedLine } from "@/lib/services/cart-payments";
import { loadPricingSettings } from "@/lib/services/pricing-engine";

const schema = z
  .object({
    code: z.string().trim().min(1).max(32),
    items: z
      .array(
        z.object({
          serviceCode: z.string().trim().min(1).max(32),
          serviceVariantId: z.string().trim().max(64).nullish(),
          chapters: z.array(z.coerce.number().int().min(1).max(5)).max(5).optional(),
          papers: z.coerce.number().int().min(1).max(10).optional(),
          isExpressDelivery: z.boolean().optional(),
          expressDays: z.coerce.number().int().min(1).max(365).nullish(),
          startsNow: z.boolean(),
        })
      )
      .min(1)
      .max(MAX_CART_UNITS),
    referralCode: z.string().trim().max(40).nullish(),
    email: z.string().trim().max(200).nullish(),
  })
  .strict();

/**
 * Quotes a coupon for a cart (one code, one line: where it saves the most).
 * Prices come from the services' own figures, never the browser, and this is
 * only a quote: the cart is priced again when payment starts. Shares the
 * single-order coupon route's rate limit, so neither becomes a code hunt.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(`ip:${ip}`, "intake-coupon", 20, 10 * 60 * 1000))) {
    return NextResponse.json({ ok: false, reason: "Too many tries. Wait a few minutes." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "Expected a JSON body" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, reason: "We couldn't read that" }, { status: 400 });
  const input = parsed.data;

  const codes = [...new Set(input.items.map((i) => i.serviceCode))];
  const services = await db.service.findMany({
    where: { serviceCode: { in: codes }, isActive: true },
    select: {
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      estimatedDays: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      variants: { where: { isActive: true }, select: { id: true, priceAddon: true } },
    },
  });
  const byCode = new Map(services.map((s) => [s.serviceCode, s]));
  const lines: CartPricedLine[] = [];
  for (const it of input.items) {
    const s = byCode.get(it.serviceCode);
    if (!s) return NextResponse.json({ ok: false, reason: "A service in your order is no longer available" }, { status: 400 });
    const variantAddon = it.serviceVariantId ? (s.variants.find((v) => v.id === it.serviceVariantId)?.priceAddon ?? 0) : 0;
    const basePrice = intakeBasePrice({
      serviceCode: s.serviceCode,
      basePrice: s.basePrice,
      variantAddon,
      chapters: normalizeChapters(it.chapters, s.serviceCode),
      papers: it.papers,
    });
    let express: ReturnType<typeof expressPriceFields>;
    try {
      express = expressPriceFields(s, basePrice, it, (m) => new Error(`${s.serviceName}: ${m}`));
    } catch (error) {
      return NextResponse.json({ ok: false, reason: error instanceof Error ? error.message : "Check the delivery days" }, { status: 400 });
    }
    lines.push({
      serviceCode: s.serviceCode,
      serviceName: s.serviceName,
      startsNow: it.startsNow,
      priceInputs: {
        basePrice,
        expressSurcharge: express.expressSurcharge,
        isExpressDelivery: express.isExpressDelivery,
        downpaymentPercentage: s.downpaymentPercentage,
      },
    });
  }

  // The multi-service saving comes off first, exactly as at payment.
  applyCartSaving(lines, (await loadPricingSettings()).comboDiscount);

  try {
    const pick = await pickCartCoupon({ code: input.code, lines, referralCode: input.referralCode ?? null, email: input.email ?? null });
    const billed = computePrice({ ...lines[pick.index].priceInputs, discountAmount: pick.discountAmount });
    return NextResponse.json({
      ok: true,
      code: pick.code,
      message: pick.message,
      lineIndex: pick.index,
      discountAmount: billed.discountAmount,
    });
  } catch (error) {
    if (error instanceof CouponError) return NextResponse.json({ ok: false, reason: error.message }, { status: 200 });
    throw error;
  }
}
