import { NextResponse } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { ResearchError, getResearchJob } from "@/lib/services/research";
import { buildPapersZip, zipResponse } from "@/lib/services/research-zip";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** GET: every free PDF of the kept references, and the reference list, in one zip. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;

  try {
    const job = await getResearchJob(guard.workerId, params.id);
    const kept = job?.references.filter((r) => r.status === "KEPT") ?? [];
    if (!job || kept.length === 0) return NextResponse.json({ error: "No papers to download yet" }, { status: 404 });
    const project = await db.project.findUnique({ where: { id: job.projectId }, select: { projectId: true, referencingStyle: true } });
    const built = await buildPapersZip({
      projectCode: project?.projectId ?? params.id,
      references: kept,
      style: project?.referencingStyle ?? null,
    });
    if (!built) return NextResponse.json({ error: "None of these papers has a stored PDF" }, { status: 404 });
    return zipResponse(built, contentDisposition);
  } catch (error) {
    if (error instanceof ResearchError) return NextResponse.json({ error: error.message }, { status: 404 });
    return serverError("GET /api/worker/projects/[id]/research/papers.zip", error);
  }
}
