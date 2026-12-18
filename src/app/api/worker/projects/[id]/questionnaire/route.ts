import { NextRequest, NextResponse } from "next/server";
import { requireWorker } from "@/lib/api";
import { db } from "@/lib/db";
import { parseBody } from "@/lib/services/operations/route-helpers";
import { questionnaireGet, questionnairePost } from "@/lib/services/questionnaire-routes";
import { questionnaireActionSchema } from "@/lib/validations/questionnaire";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function assigned(workerId: string, idOrCode: string) {
  return db.project.findFirst({
    where: { workerId, OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, worker: { select: { fullName: true } } },
  });
}

/** GET: the questionnaire of a project assigned to this worker, or ?docx=1 its Word file. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const project = await assigned(guard.workerId, params.id);
  if (!project) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
  return questionnaireGet(req, project.id, "GET /api/worker/projects/[id]/questionnaire", guard.userId);
}

/** POST { action, ... }: the assigned worker writes and submits it; approving and sending is the COO's or the founder's. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, questionnaireActionSchema);
  if (!body.ok) return body.response;
  const project = await assigned(guard.workerId, params.id);
  if (!project) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
  return questionnairePost(project.id, { userId: guard.userId, name: project.worker?.fullName ?? null, kind: "writer" }, body.data, "POST /api/worker/projects/[id]/questionnaire");
}
