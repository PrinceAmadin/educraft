import { NextRequest, NextResponse } from "next/server";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { opsGuard } from "@/lib/services/operations/route-helpers";
import { startReportRepair } from "@/lib/repair/report-repair";
import { qualityErrorResponse } from "@/lib/quality/routes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST: fix the report's failures in place, then check again (the shared repair engine). Founder and COO: it spends credits. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const started = await startReportRepair(project.id, guard.actor);
    if (!started) return NextResponse.json({ error: "A fix is already running, or none of these failures can be fixed in place." }, { status: 409 });
    return NextResponse.json({ started: true }, { status: 202 });
  } catch (error) {
    return qualityErrorResponse("POST /api/admin/projects/[id]/quality/repair", error);
  }
}
