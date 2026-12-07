import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { pricingSettingsSchema } from "@/lib/validations/settings";
import { loadPricingSettings, setPricingSettings } from "@/lib/services/pricing-engine";

/** The shared combo discount and express fees (founder only). */
export async function GET() {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await loadPricingSettings());
  } catch (error) {
    return serverError("GET /api/admin/settings/services/pricing", error);
  }
}

export async function PATCH(req: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = pricingSettingsSchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the form", parsed.error.flatten());

  try {
    const limited = await rateLimited(guard.session.userId, "services:pricing", 20);
    if (limited) return limited;
    const repriced = await setPricingSettings(parsed.data, guard.session.userId);
    return NextResponse.json({ ok: true, repriced });
  } catch (error) {
    return serverError("PATCH /api/admin/settings/services/pricing", error);
  }
}
