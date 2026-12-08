import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { intakeSubmitSchema } from "@/lib/validations/intake";
import { PaystackPaymentError } from "@/lib/services/paystack-payments";
import { initializeCartPayment, MAX_CART_UNITS } from "@/lib/services/cart-payments";

const cartSchema = z.object({
  items: z
    .array(z.object({ data: intakeSubmitSchema, afterIndex: z.number().int().min(0).nullable() }))
    .min(2)
    .max(MAX_CART_UNITS),
  couponCode: z.string().trim().max(32).nullish(),
});

/**
 * Public — no auth. Starts ONE payment for a multi-service order (the cart).
 * Nothing is created until the webhook confirms it (see cart-payments.ts).
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body" }, { status: 400 });
  }
  const parsed = cartSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please check the form", details: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const result = await initializeCartPayment(parsed.data.items, parsed.data.couponCode);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof PaystackPaymentError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("[POST /api/intake/initialize-cart]", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
