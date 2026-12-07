import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { actorFor } from "@/lib/services/operations/actor";
import { TrustError, startOnTrust } from "@/lib/services/trust";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ reason: z.string().trim().min(1).max(300) });

/** POST { reason }: the CEO starts an unpaid order on trust (src/lib/trust.ts). CEO only. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "start-on-trust", 10);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Say why, in a few words");
  try {
    const result = await startOnTrust(params.id, parsed.data.reason, await actorFor(guard.session));
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof TrustError) return NextResponse.json({ error: error.message, refusals: error.refusals }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/trust", error);
  }
}
