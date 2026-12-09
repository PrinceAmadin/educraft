import { NextRequest } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { entDownload } from "@/lib/ent/ent-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the ENT report as a Word file, built on demand. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    return await entDownload(project.id);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/ent/docx", error);
  }
}
