import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { PaymentPlanError, createPlanOffer, listPlanOffers } from "@/lib/services/finance/payment-plans";
import { createPlanOfferSchema } from "@/lib/validations/payment-plans";

/** Every instalment plan link (founder, COO, and the CFO to read). */
export async function GET() {
  const guard = await requireAdminRoles(["COO", "CO_CEO_CFO"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await listPlanOffers());
  } catch (error) {
    return serverError("admin/payment-plans", error);
  }
}

/** Makes a one-use link that lets a client order on an instalment plan. */
export async function POST(req: NextRequest) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "payment-plan-create", 20);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = createPlanOfferSchema.safeParse(body);
  if (!parsed.success) return badRequest("Invalid request", parsed.error.flatten());
  try {
    const created = await createPlanOffer(parsed.data, { userId: guard.session.userId, role: guard.session.role });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof PaymentPlanError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("admin/payment-plans", error);
  }
}
