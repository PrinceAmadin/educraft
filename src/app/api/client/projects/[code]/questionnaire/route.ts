import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireClient } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { requestedFormat } from "@/lib/documents/download-formats";
import { pdfDownloadResponse } from "@/lib/files/pdf-copies";
import { findClientProject } from "@/lib/services/client-portal";
import { getClientQuestionnaire, questionnaireDocx, recordSupervisor, registerCorrectionFile } from "@/lib/services/questionnaire";
import { questionnaireErrorResponse } from "@/lib/services/questionnaire-routes";
import { clientQuestionnaireSchema } from "@/lib/validations/questionnaire";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/** GET: the questionnaire on the client's own project ({ questionnaire: null } until it is sent), or ?docx=1 the Word file they were sent. */
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const project = await findClientProject(guard.scope, params.code);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    if (new URL(req.url).searchParams.get("docx")) {
      const file = await questionnaireDocx(project.id, { forClient: true });
      // The client only ever gets the version EduCraft approved and sent: PDF on request.
      if (requestedFormat(new URL(req.url).searchParams) === "pdf") {
        return await pdfDownloadResponse({ projectId: file.projectDbId, bytes: new Uint8Array(file.buffer), downloadAs: file.fileName, userId: guard.scope.userId });
      }
      return new NextResponse(new Uint8Array(file.buffer), {
        headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.fileName.replace(/"/g, "")}"`, ...NO_STORE },
      });
    }
    return NextResponse.json({ questionnaire: await getClientQuestionnaire(project.id) }, { headers: NO_STORE });
  } catch (error) {
    return questionnaireErrorResponse("GET /api/client/projects/[code]/questionnaire", error);
  }
}

/** POST { action: "approved" | "changes", note?, file? }: the client tells us what their supervisor said. */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.scope.userId, "questionnaire-client", 20);
  if (limited) return limited;
  const parsed = clientQuestionnaireSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  const project = await findClientProject(guard.scope, params.code);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    const b = parsed.data;
    const fileId = b.action === "changes" && b.file ? await registerCorrectionFile(project.id, guard.scope.userId, b.file) : null;
    await recordSupervisor(project.id, { userId: guard.scope.userId, name: null, kind: "client" }, { action: b.action, note: b.note, fileId });
    if (b.action === "approved") {
      const { nudge } = await import("@/lib/generation/orchestrator");
      await nudge(project.id).catch(() => {});
    }
    return NextResponse.json({ questionnaire: await getClientQuestionnaire(project.id) }, { headers: NO_STORE });
  } catch (error) {
    return questionnaireErrorResponse("POST /api/client/projects/[code]/questionnaire", error);
  }
}
