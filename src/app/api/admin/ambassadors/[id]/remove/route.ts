import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { AmbassadorEditError, removeAmbassador } from "@/lib/services/ambassadors";
import { TransitionError } from "@/lib/services/projects";
import { REMOVE_REASON_MAX, REMOVE_REASON_MIN, REMOVAL_TEXT } from "@/lib/ambassadors/removal";

const bodySchema = z.object({
  reason: z.string().trim().min(REMOVE_REASON_MIN, REMOVAL_TEXT.reasonTooShort).max(REMOVE_REASON_MAX),
});

/** Remove an ambassador from the team (the CEO and the Head of Growth). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["HOG"]);
  if (!guard.ok) return guard.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");

  try {
    const result = await removeAmbassador(params.id, guard.session.userId, parsed.data.reason);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof AmbassadorEditError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof TransitionError) return NextResponse.json({ error: error.message }, { status: 404 });
    return serverError("POST /api/admin/ambassadors/[id]/remove", error);
  }
}
