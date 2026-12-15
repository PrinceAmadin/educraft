import { NextRequest, NextResponse } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { auth } from "@/lib/auth";
import { showsAiBalance } from "@/lib/rbac";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { handInStates } from "@/lib/services/hand-in-state";
import { EntRunError, entView } from "@/lib/ent/ent-run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET: the ENT report of the specialist's own order, read only: its progress, its checks and the
 * download. Writing it spends Claude credits, so that stays with the founder and the COO. Claude
 * costs show only to a login that may see the Claude balance.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const session = await auth();
    const showCost = showsAiBalance(session?.user?.role);
    const view = await entView(project.id);
    return NextResponse.json({ ...view, handIn: (await handInStates(project.id, [{ key: "final", writtenAt: view.completedAt }])).final, costNaira: showCost ? view.costNaira : 0, costCapNaira: showCost ? view.costCapNaira : null, canWrite: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof EntRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("GET /api/worker/projects/[id]/ent", error);
  }
}
