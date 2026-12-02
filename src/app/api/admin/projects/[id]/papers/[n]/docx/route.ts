import { NextRequest } from "next/server";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { paperDownload, paperNumberParam } from "@/lib/publication/paper-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: paper N as a Word file (US Letter, two columns), built on demand. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const paper = paperNumberParam(params.n);
  if (!paper) return badRequest("Not a paper number");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    return await paperDownload(project.id, paper);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/papers/[n]/docx", error);
  }
}
