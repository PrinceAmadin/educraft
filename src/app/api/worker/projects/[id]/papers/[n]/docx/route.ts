import { NextRequest } from "next/server";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { paperDownload, paperNumberParam } from "@/lib/publication/paper-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the assigned specialist's copy of paper N to correct in Word. 404 for anyone else's project. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const paper = paperNumberParam(params.n);
  if (!paper) return badRequest("Not a paper number");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    return await paperDownload(project.id, paper);
  } catch (error) {
    return serverError("GET /api/worker/projects/[id]/papers/[n]/docx", error);
  }
}
