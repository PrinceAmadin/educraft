import { NextRequest, NextResponse } from "next/server";
import { requireClient, serverError } from "@/lib/api";
import { findClientProject } from "@/lib/services/client-portal";
import { approvalPageFile, getTopicView } from "@/lib/services/topics";
import { docxDownload } from "@/lib/topics/download";
import { requestedFormat } from "@/lib/documents/download-formats";
import { pdfDownloadResponse } from "@/lib/files/pdf-copies";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the client's approval page as Word, once EduCraft has sent it. Their own project only. */
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    // The client view only carries the page once it has been sent to them.
    const view = await getTopicView(project.id, "client");
    if (!view?.page) return NextResponse.json({ error: "Your page is not ready yet" }, { status: 409 });
    const file = await approvalPageFile(project.id);
    if (!file) return NextResponse.json({ error: "Your page is not ready yet" }, { status: 409 });
    // The client only has the page once EduCraft sent it (approved): PDF on request.
    if (requestedFormat(req.nextUrl.searchParams) === "pdf") {
      return await pdfDownloadResponse({ projectId: project.id, bytes: new Uint8Array(file.buffer), downloadAs: file.fileName, userId: guard.scope.userId });
    }
    return docxDownload(file.buffer, file.fileName);
  } catch (error) {
    return serverError("GET /api/client/projects/[code]/topic/page", error);
  }
}
