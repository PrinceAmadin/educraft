import { NextRequest, NextResponse } from "next/server";
import { requireWorker } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { wakeRun } from "@/lib/generation/orchestrator";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { runQualityGate } from "@/lib/quality-gate";
import { finishWithinBudget, pendingResponse } from "@/lib/within-budget";

const QUALITY_STILL_RUNNING = "The quality check is still running. Its result shows here when it finishes.";
import { qualityErrorResponse, workerActor } from "@/lib/quality/routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST: the assigned worker runs the quality gate on their report (Phase D8).
 * A run only pays for AI on chapters that changed since the last one, and
 * chapters only change by a founder/COO re-generation, so a repeat run is free.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const projectId = project.id;
    const work = runQualityGate(projectId, await workerActor(guard.workerId, guard.userId)).finally(() => wakeRun(projectId)); // D9: the report's run reads this result on its next tick
    const outcome = await finishWithinBudget(work, "quality gate");
    if (!outcome.finished) return pendingResponse(QUALITY_STILL_RUNNING);
    return NextResponse.json({ ...outcome.value, costNaira: null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return qualityErrorResponse("POST /api/worker/projects/[id]/quality/run", error);
  }
}
