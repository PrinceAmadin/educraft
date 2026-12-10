import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { effectiveRole } from "@/lib/rbac";
import { rateLimited } from "@/lib/rate-limit";
import { TOPIC_CHANGE_KINDS } from "@/lib/topic-change/rules";
import {
  TopicChangeError,
  acceptTopicChange,
  applyTopicChange,
  cancelTopicChange,
  getTopicChangeView,
  logTopicChange,
  previewTopicChange,
} from "@/lib/services/topic-change";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET: the project's topic changes, its current wording, the fee table. Founder + COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await getTopicChangeView(params.id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TopicChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("GET /api/admin/projects/[id]/topic-changes", error);
  }
}

const kind = z.enum(TOPIC_CHANGE_KINDS);
const size = z.enum(["SMALL", "LARGE"]).nullable().optional();

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    kind,
    expandSize: size,
    newTitle: z.string().trim().max(400),
    reusePercent: z.number().int().min(0).max(100).optional(),
  }),
  z.object({
    action: z.literal("log"),
    kind,
    expandSize: size,
    newTitle: z.string().trim().min(10, "Write the new title in full").max(400),
    newAim: z.string().trim().max(600).nullable().optional(),
    newObjectives: z.array(z.string().trim().max(600)).max(10).nullable().optional(),
    supervisorNote: z.string().trim().min(10, "Say what the supervisor asked for and how they approved it").max(2000),
    instructions: z.string().trim().max(2000).nullable().optional(),
    chapters: z.array(z.number().int().min(1).max(12)).max(12).nullable().optional(),
    reusePercent: z.number().int().min(0).max(100).optional(),
    extraDays: z.number().int().min(0).max(90).optional(),
  }),
  z.object({ action: z.literal("accept"), changeId: z.string().min(1) }),
  z.object({ action: z.literal("apply"), changeId: z.string().min(1), onTrust: z.boolean().optional() }),
  z.object({ action: z.literal("cancel"), changeId: z.string().min(1), reason: z.string().trim().min(3).max(500) }),
]);

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "topic-change", 40, 60_000);
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  const input = parsed.data;

  try {
    const me = await db.user.findUnique({ where: { id: guard.session.userId }, select: { displayName: true, preferredName: true, email: true } });
    const actor = { userId: guard.session.userId, name: me?.displayName ?? me?.preferredName ?? me?.email ?? "Staff", role: effectiveRole(guard.session.role) };

    // Every change must belong to this project.
    if (input.action === "accept" || input.action === "apply" || input.action === "cancel") {
      const owns = await db.topicChange.findFirst({
        where: { id: input.changeId, project: { OR: [{ id: params.id }, { projectId: params.id }] } },
        select: { id: true },
      });
      if (!owns) return NextResponse.json({ error: "Topic change not found" }, { status: 404 });
    }

    switch (input.action) {
      case "preview":
        return NextResponse.json(await previewTopicChange(params.id, input));
      case "log":
        return NextResponse.json(await logTopicChange(params.id, input, actor));
      case "accept":
        return NextResponse.json(await acceptTopicChange(input.changeId, { side: "STAFF", userId: actor.userId, name: actor.name }));
      case "apply":
        return NextResponse.json(await applyTopicChange(input.changeId, actor, { onTrust: input.onTrust }));
      case "cancel":
        await cancelTopicChange(input.changeId, input.reason, actor);
        return NextResponse.json({ ok: true });
    }
  } catch (error) {
    if (error instanceof TopicChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/topic-changes", error);
  }
}
