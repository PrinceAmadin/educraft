import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireClient, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { findClientProject } from "@/lib/services/client-portal";
import { TopicError, chooseTopic, getTopicView, recordSupervisorAnswer, upgradeTopicProject } from "@/lib/services/topics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Choosing a topic drafts the page in this invocation's background.
export const maxDuration = 300;

/** GET: the client's own topic package (their current topics, the page once sent). */
export async function GET(_req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const view = await getTopicView(project.id, "client");
    if (!view) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/client/projects/[code]/topic", error);
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("choose"), optionId: z.string().min(1).max(60) }),
  z.object({
    action: z.literal("answer"),
    answer: z.enum(["approved", "changes", "rejected"]),
    note: z.string().trim().max(2000).optional().nullable(),
  }),
  z.object({ action: z.literal("upgrade") }),
]);

/** POST { choose | answer | upgrade }: only ever on the signed-in client's own project. */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.scope.userId, "topic-client", 20);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const body = parsed.data;
    if (body.action === "choose") await chooseTopic(project.id, body.optionId);
    else if (body.action === "answer") await recordSupervisorAnswer(project.id, body.answer, body.note ?? null);
    else await upgradeTopicProject(project.id);
    return NextResponse.json(await getTopicView(project.id, "client"), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TopicError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/client/projects/[code]/topic", error);
  }
}
