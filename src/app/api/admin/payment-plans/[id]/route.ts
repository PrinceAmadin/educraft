import { NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { PaymentPlanError, revokePlanOffer } from "@/lib/services/finance/payment-plans";

/** Withdraws an unused plan link. */
export async function PATCH(_req: Request, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await revokePlanOffer(params.id, { userId: guard.session.userId }));
  } catch (error) {
    if (error instanceof PaymentPlanError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("admin/payment-plans/[id]", error);
  }
}
