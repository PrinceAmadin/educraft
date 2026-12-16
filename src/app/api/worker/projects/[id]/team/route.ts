import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { MessageError } from "@/lib/services/client-messages";
import { getTeamThread, postTeamMessage } from "@/lib/services/team-messages";
import { messageBodySchema } from "@/lib/validations/client-portal";

export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "Project not found" }, { status: 404 });

/** GET: the team thread (the assigned specialist only). Opening it marks the other side's messages read. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return notFound();
    return NextResponse.json({ messages: await getTeamThread(project.id, "WORKER") }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/worker/projects/[id]/team", error);
  }
}

/** POST { body }: write to the other side. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const parsed = messageBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Write a message first.");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return notFound();
    const message = await postTeamMessage({ projectDbId: project.id, authorUserId: guard.userId, side: "WORKER", body: parsed.data.body });
    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    if (error instanceof MessageError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/worker/projects/[id]/team", error);
  }
}
