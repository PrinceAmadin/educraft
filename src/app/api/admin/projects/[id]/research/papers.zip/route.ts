import { NextResponse } from "next/server";
import { requireAdmin, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { contentDisposition } from "@/lib/files/policy";
import { buildPapersZip, zipResponse } from "@/lib/services/research-zip";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** GET: every free PDF of the project's kept references, and the reference list, in one zip (founder + COO, by the API table). */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  try {
    const project = await db.project.findFirst({
      where: { OR: [{ id: params.id }, { projectId: params.id }] },
      select: {
        projectId: true,
        referencingStyle: true,
        researchJob: {
          select: {
            status: true,
            references: {
              where: { status: "KEPT" },
              select: { title: true, proposedTitle: true, authors: true, year: true, journal: true, doi: true, pdfBlobPath: true, driveFileId: true },
            },
          },
        },
      },
    });
    const job = project?.researchJob;
    if (!project || !job || job.status !== "PASSED") return NextResponse.json({ error: "No finished research" }, { status: 404 });
    const built = await buildPapersZip({ projectCode: project.projectId, references: job.references, style: project.referencingStyle });
    if (!built) return NextResponse.json({ error: "None of these papers has a stored PDF" }, { status: 404 });
    return zipResponse(built, contentDisposition);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/research/papers.zip", error);
  }
}
