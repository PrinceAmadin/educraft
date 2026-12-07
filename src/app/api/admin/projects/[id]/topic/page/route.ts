import { NextRequest, NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { approvalPageFile } from "@/lib/services/topics";
import { docxDownload } from "@/lib/topics/download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the topic approval page as Word, for staff to check before sending. Founder + COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const file = await approvalPageFile(project.id);
    if (!file) return NextResponse.json({ error: "There is no page yet" }, { status: 404 });
    return docxDownload(file.buffer, file.fileName);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/topic/page", error);
  }
}
