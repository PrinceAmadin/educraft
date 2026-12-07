import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { updateServiceSchema } from "@/lib/validations/settings";
import { updateService, ServiceCatalogError } from "@/lib/services/service-catalog";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }

  const parsed = updateServiceSchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the form", parsed.error.flatten());

  try {
    const limited = await rateLimited(guard.session.userId, "services:save", 30);
    if (limited) return limited;
    const { repriced } = await updateService(params.id, parsed.data, guard.session.userId);
    return NextResponse.json({ ok: true, repriced });
  } catch (error) {
    if (error instanceof ServiceCatalogError) {
      const status = error.message === "Service not found" ? 404 : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    return serverError("PATCH /api/admin/settings/services/[id]", error);
  }
}
