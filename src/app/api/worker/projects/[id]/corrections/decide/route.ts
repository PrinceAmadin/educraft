import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireWorker } from "@/lib/api";
import { db } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { CorrectionError } from "@/lib/services/corrections/intake";
import { decide } from "@/lib/services/corrections/decisions";
import { correctionDecisionSchema } from "@/lib/validations/corrections";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { action, ... }: the assigned worker's decision on one of the client's supervisor corrections
 * (approve HQ's proposed fix, edit it, reject it, ask the client, send it to another arm, propose it
 * again, undo), or "approve the clear wording fixes" on a submission. Only on their own project.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.userId, "corrections-decide", 300);
  if (limited) return limited;
  const parsed = correctionDecisionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  const project = await db.project.findFirst({
    where: { workerId: guard.workerId, OR: [{ id: params.id }, { projectId: decodeURIComponent(params.id) }] },
    select: { id: true, worker: { select: { fullName: true } } },
  });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    return NextResponse.json(await decide(project.id, { userId: guard.userId, name: project.worker?.fullName ?? "The worker" }, parsed.data));
  } catch (error) {
    if (error instanceof CorrectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[POST /api/worker/projects/[id]/corrections/decide]", error);
    return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
