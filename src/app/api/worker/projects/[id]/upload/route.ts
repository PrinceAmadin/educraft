import { NextRequest, NextResponse } from "next/server";
import { requireWorker } from "@/lib/api";
import { db } from "@/lib/db";
import { handleUploadRequest } from "@/lib/files/upload-route";
import { reportUploadRefusal } from "@/lib/services/company-collection";
import { MESSAGE_TARGET, REPORT_TARGET } from "@/lib/files/paths";
import { canSubmitDeliverable, whySubmitClosed } from "@/lib/services/deliverables";

export const dynamic = "force-dynamic";

/** POST: where the assigned worker uploads a chapter or document (see files/upload-route.ts). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;

  const project = await db.project.findFirst({
    where: { workerId: guard.workerId, OR: [{ id: params.id }, { projectId: params.id }] },
    select: { id: true, status: true },
  });
  if (!project) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });

  return handleUploadRequest(req, {
    userId: guard.userId,
    role: "WORKER",
    projectDbId: project.id,
    checkTarget: async (purpose, targetId) => {
      // A file or voice note for the Team chat (the client chat is never theirs: the chat routes refuse it).
      if (purpose === "message") return targetId === MESSAGE_TARGET ? null : "Invalid upload.";
      if (purpose === "report") return targetId === REPORT_TARGET ? reportUploadRefusal(project.id) : "Invalid upload.";
      if (purpose === "data") {
        // D3c/D4: the specialist's own files, only into this project's active pause once its request is ready.
        const pause = await db.pipelinePause.findFirst({
          where: { id: targetId, projectId: project.id, status: { in: ["OPEN", "SUBMITTED"] }, formStatus: "READY" },
          select: { id: true },
        });
        return pause ? null : "This project is not waiting for data.";
      }
      if (purpose !== "deliverable") return "Workers upload chapters and documents only.";
      const d = await db.projectDeliverable.findFirst({
        where: { id: targetId, projectId: project.id, archivedAt: null },
        select: { kind: true },
      });
      if (!d) return "That document isn't part of this project.";
      return canSubmitDeliverable(d.kind, project.status) ? null : whySubmitClosed(d.kind, project.status);
    },
  });
}
