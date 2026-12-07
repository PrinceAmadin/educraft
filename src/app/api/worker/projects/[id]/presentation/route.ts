import { NextRequest, NextResponse } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { presentationState } from "@/lib/presentation/deck-run";
import { deckError, deckScope } from "@/lib/presentation/deck-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET: the decks of the specialist's own project, to download and correct in PowerPoint. The
 * specialist on a linked slides order sees that order's deck only. No costs; nothing is started here.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "This project has no report to build slides from." }, { status: 404 });
    const state = await presentationState(scope.reportId);
    const decks = state.decks.filter((d) => !scope.onlyOrderId || d.order?.id === scope.onlyOrderId).map((d) => ({ ...d, costNaira: 0 }));
    return NextResponse.json({ ...state, decks, allowance: null, canStartNew: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return deckError(error) ?? serverError("GET /api/worker/projects/[id]/presentation", error);
  }
}
