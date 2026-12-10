import { NextRequest, NextResponse } from "next/server";
import { requireClient } from "@/lib/api";
import { db } from "@/lib/db";
import { MESSAGE_TARGET } from "@/lib/files/paths";
import { handleUploadRequest } from "@/lib/files/upload-route";
import { findClientProject } from "@/lib/services/client-portal";
import { questionnaireAwaitingClient } from "@/lib/services/questionnaire";
import { correctionsOpenFor, draftIdForUpload } from "@/lib/services/corrections/intake";

export const dynamic = "force-dynamic";

/**
 * POST: the signed-in client uploads to their own project: a message attachment,
 * (D4) a data file while the report waits for their data, or their supervisor's
 * marked-up questionnaire while it is with them. Nothing else.
 */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;

  const project = await findClientProject(guard.scope, params.code);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  // The one pause a client may upload to: this project's own, waiting for them, with its request ready.
  const openPause = await db.pipelinePause.findFirst({
    where: { projectId: project.id, status: "OPEN", formStatus: "READY", suppliedByEduCraft: false },
    select: { id: true },
  });

  // Or the supervisor's marked-up copy of the questionnaire, while it is with them.
  const questionnaireId = await questionnaireAwaitingClient(project.id);

  // Or their supervisor's corrections (Correction Arm), into their open draft, while corrections are open.
  const correctionsOpen = await correctionsOpenFor(project.id);

  return handleUploadRequest(req, {
    userId: guard.scope.userId,
    role: "CLIENT",
    projectDbId: project.id,
    uploadContext: { ownsProject: true, activeDataPause: Boolean(openPause), questionnaireWithClient: Boolean(questionnaireId), correctionsOpen },
    checkTarget: async (purpose, targetId) => {
      if (purpose === "message") return targetId === MESSAGE_TARGET ? null : "Invalid upload.";
      if (purpose === "correction") return (await draftIdForUpload(project.id, targetId)) ? null : "These corrections were already sent. Start new ones.";
      if (purpose === "data") {
        if (openPause && targetId === openPause.id) return null;
        if (questionnaireId && targetId === questionnaireId) return null;
        return "This project is not waiting for your files right now.";
      }
      return "Invalid upload.";
    },
  });
}
