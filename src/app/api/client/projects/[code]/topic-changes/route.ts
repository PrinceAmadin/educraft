import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireClient, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { findClientProject } from "@/lib/services/client-portal";
import { TopicChangeError, acceptTopicChange, getClientTopicChanges } from "@/lib/services/topic-change";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the client's own project's topic changes, in client wording. */
export async function GET(_req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    return NextResponse.json({ changes: await getClientTopicChanges(project.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/client/projects/[code]/topic-changes", error);
  }
}

const bodySchema = z.object({ action: z.literal("accept"), changeId: z.string().min(1).max(60) });

/** POST { accept }: the client agrees to the fee their supervisor's change adds. Only on their own project. */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.scope.userId, "topic-change-client", 10);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const project = await findClientProject(guard.scope, params.code);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const change = await db.topicChange.findFirst({ where: { id: parsed.data.changeId, projectId: project.id }, select: { id: true, fee: true } });
    if (!change) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // The client only ever accepts a fee; a free change is the COO's to apply.
    if (change.fee <= 0) return NextResponse.json({ error: "Nothing to accept: this change is free." }, { status: 409 });
    await acceptTopicChange(change.id, { side: "CLIENT", userId: guard.scope.userId, name: "The client" });
    return NextResponse.json({ changes: await getClientTopicChanges(project.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TopicChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/client/projects/[code]/topic-changes", error);
  }
}
