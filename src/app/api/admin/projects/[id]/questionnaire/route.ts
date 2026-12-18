import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { questionnaireGet, questionnairePost } from "@/lib/services/questionnaire-routes";
import { questionnaireActionSchema } from "@/lib/validations/questionnaire";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function projectDbId(idOrCode: string): Promise<string | null> {
  const p = await db.project.findFirst({ where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] }, select: { id: true } });
  return p?.id ?? null;
}

/** GET: the project's questionnaire card, or ?docx=1[&version=N] its Word file. Founder and COO. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const id = await projectDbId(params.id);
  if (!id) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return questionnaireGet(req, id, "GET /api/admin/projects/[id]/questionnaire", guard.actor.userId);
}

/** POST { action, ... }: the founder or the COO write, approve and send the questionnaire (they are approvers). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, questionnaireActionSchema);
  if (!body.ok) return body.response;
  const id = await projectDbId(params.id);
  if (!id) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  return questionnairePost(id, { userId: guard.actor.userId, name: guard.actor.name, kind: "approver" }, body.data, "POST /api/admin/projects/[id]/questionnaire");
}
