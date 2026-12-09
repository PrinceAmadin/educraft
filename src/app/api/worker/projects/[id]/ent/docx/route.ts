import { NextRequest } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { entDownload } from "@/lib/ent/ent-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the ENT report of the specialist's own order as a Word file, to correct and upload. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    return await entDownload(project.id);
  } catch (error) {
    return serverError("GET /api/worker/projects/[id]/ent/docx", error);
  }
}
