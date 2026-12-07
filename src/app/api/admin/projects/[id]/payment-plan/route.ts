import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { PaymentPlanError, switchProjectToPlan } from "@/lib/services/finance/payment-plans";
import { switchPlanSchema } from "@/lib/validations/payment-plans";

/** Puts an existing order on an instalment plan (or back on the standard terms). Founder + COO. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "payment-plan-switch", 20);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = switchPlanSchema.safeParse(body);
  if (!parsed.success) return badRequest("Invalid request", parsed.error.flatten());
  try {
    return NextResponse.json(await switchProjectToPlan(params.id, parsed.data.shares, { userId: guard.session.userId }));
  } catch (error) {
    if (error instanceof PaymentPlanError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("admin/projects/[id]/payment-plan", error);
  }
}
