import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { createLoginSchema } from "@/lib/validations/portal-access";
import { createClientLogin, PortalAccessError } from "@/lib/services/portal-access";

/** Gives a client a sign-in with a password. Founder only: the Clients tab is read-only for every other role. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }

  const parsed = createLoginSchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the form", parsed.error.flatten());

  try {
    const outcome = await createClientLogin(params.id, parsed.data);
    return NextResponse.json({ ok: true, outcome }, { status: 201 });
  } catch (error) {
    if (error instanceof PortalAccessError) {
      const status = error.message === "Client not found" ? 404 : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    return serverError("POST /api/admin/clients/[id]/login", error);
  }
}
