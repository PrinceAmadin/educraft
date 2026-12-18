import { NextRequest, NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { approvalPageFile } from "@/lib/services/topics";
import { docxDownload } from "@/lib/topics/download";
import { db } from "@/lib/db";
import { PDF_TEXT, requestedFormat, topicPageApproved } from "@/lib/documents/download-formats";
import { pdfDownloadResponse } from "@/lib/files/pdf-copies";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the topic approval page as Word, for staff to check before sending. Founder + COO. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const file = await approvalPageFile(project.id);
    if (!file) return NextResponse.json({ error: "There is no page yet" }, { status: 404 });
    if (requestedFormat(req.nextUrl.searchParams) === "pdf") {
      // Only once the page has gone to the client (approved by EduCraft); a page still being checked stays in Word.
      const sent = await db.project.findUnique({ where: { id: project.id }, select: { topicStage: true } });
      if (!sent?.topicStage || !topicPageApproved(sent.topicStage)) return NextResponse.json({ error: PDF_TEXT.notApproved, code: "PDF_NOT_APPROVED" }, { status: 409 });
      return await pdfDownloadResponse({ projectId: project.id, bytes: new Uint8Array(file.buffer), downloadAs: file.fileName, userId: guard.session.userId });
    }
    return docxDownload(file.buffer, file.fileName);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/topic/page", error);
  }
}
