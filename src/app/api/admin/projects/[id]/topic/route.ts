import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { rateLimited } from "@/lib/rate-limit";
import {
  TopicError,
  getTopicView,
  kickPageDrafting,
  releasePage,
  releaseTopics,
  saveBusinessPage,
  savePage,
  startNewRound,
  upgradeTopicProject,
} from "@/lib/services/topics";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Drafting (topics, or the page with its check) runs in this invocation's background.
export const maxDuration = 300;

/** GET: the topic package as staff see it (every round, the page with its check). Founder + COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const view = await getTopicView(project.id, "staff");
    if (!view) return NextResponse.json({ error: "This project is not a topic package" }, { status: 404 });
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/topic", error);
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("release_topics"),
    edits: z.array(z.object({ optionId: z.string().min(1).max(60), title: z.string().trim().min(3).max(220) })).max(6).optional(),
  }),
  // Draft again (before release) or a new round (after a rejection): both spend credits.
  z.object({ action: z.literal("new_round") }),
  z.object({ action: z.literal("draft_page") }),
  z.object({
    action: z.literal("save_page"),
    title: z.string().trim().min(10).max(220),
    aim: z.string().trim().min(10).max(400),
    objectives: z.array(z.string().trim().max(500)).min(1).max(8),
    questions: z.array(z.string().trim().max(400)).max(8),
  }),
  // An ENT package's page: the business idea, no aim or objectives.
  z.object({
    action: z.literal("save_business"),
    name: z.string().trim().min(3).max(80),
    sells: z.string().trim().min(10).max(400),
    customers: z.string().trim().min(10).max(400),
    place: z.string().trim().max(120),
    why: z.string().trim().max(400),
  }),
  z.object({ action: z.literal("release_page") }),
  // The founder or COO starts the project for the student (e.g. they paid by transfer).
  z.object({ action: z.literal("upgrade") }),
]);

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.session.userId, "topic-staff", 30);
  if (limited) return limited;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const body = parsed.data;
    switch (body.action) {
      case "release_topics":
        await releaseTopics(project.id, body.edits ?? []);
        break;
      case "new_round":
        await startNewRound(project.id);
        break;
      case "draft_page":
        kickPageDrafting(project.id);
        break;
      case "save_page":
        await savePage(project.id, body);
        break;
      case "save_business":
        await saveBusinessPage(project.id, body);
        break;
      case "release_page":
        await releasePage(project.id);
        break;
      case "upgrade":
        await upgradeTopicProject(project.id, { staffOverride: true });
        break;
    }
    return NextResponse.json(await getTopicView(project.id, "staff"), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TopicError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/topic", error);
  }
}
