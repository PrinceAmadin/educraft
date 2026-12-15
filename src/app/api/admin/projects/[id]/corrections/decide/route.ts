import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { CorrectionError } from "@/lib/services/corrections/intake";
import { decide } from "@/lib/services/corrections/decisions";
import { correctionDecisionSchema } from "@/lib/validations/corrections";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { action, ... }: the founder's or the COO's decision on one of the client's supervisor
 * corrections (approve, edit, reject, ask the client, send to another arm, propose again, undo), or
 * "approve the clear wording fixes" on a submission. The worker decides from their own page.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.actor.userId, "corrections-decide", 300);
  if (limited) return limited;
  const body = await parseBody(req, correctionDecisionSchema);
  if (!body.ok) return body.response;
  const project = await db.project.findUnique({ where: { projectId: decodeURIComponent(params.id) }, select: { id: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    return NextResponse.json(await decide(project.id, { userId: guard.actor.userId, name: guard.actor.name }, body.data));
  } catch (error) {
    if (error instanceof CorrectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[POST /api/admin/projects/[id]/corrections/decide]", error);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
