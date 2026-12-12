import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { createServiceFormSchema } from "@/lib/validations/settings";
import { createService, ServiceCatalogError } from "@/lib/services/service-catalog";

export async function POST(req: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }

  const parsed = createServiceFormSchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the form", parsed.error.flatten());

  try {
    const limited = await rateLimited(guard.session.userId, "services:save", 30);
    if (limited) return limited;
    const service = await createService(parsed.data, guard.session.userId);
    return NextResponse.json(service, { status: 201 });
  } catch (error) {
    if (error instanceof ServiceCatalogError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return serverError("POST /api/admin/settings/services", error);
  }
}
