import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { paperHandInStates } from "@/lib/services/hand-in-state";
import { startPaperRepair } from "@/lib/publication/paper-repair";
import { PaperRunError, approvePaper, paperViews, refreshPaperChecks, startPaper } from "@/lib/publication/paper-run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The first slice of a run (the plan, often a first part) runs in this invocation's background.
export const maxDuration = 300;

/** GET: the order's papers for the Papers tab. A run whose chain broke is carried on from here. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const views = await paperViews(project.id, { restartStalled: true });
    return NextResponse.json({ ...views, handIn: await paperHandInStates(project.id, views.papers) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PaperRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("GET /api/admin/projects/[id]/papers", error);
  }
}

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    paper: z.number().int().min(1).max(20),
    focus: z.string().trim().max(600).optional().nullable(),
    replace: z.boolean().optional(),
    journalId: z.string().max(60).optional().nullable(),
  }),
  z.object({ action: z.literal("recheck"), paper: z.number().int().min(1).max(20) }),
  // Fix only what failed, in place, and check again (the shared repair engine). Spends Claude credits.
  z.object({ action: z.literal("repair"), paper: z.number().int().min(1).max(20) }),
  z.object({
    action: z.literal("approve"),
    paper: z.number().int().min(1).max(20),
    author: z.string().trim().min(3).max(160),
    how: z.string().trim().min(3).max(200),
    // Both must be true: the author read and approved it, and knows AI tools helped.
    readIt: z.literal(true),
    aiUse: z.literal(true),
  }),
]);

/**
 * POST { action: "start", paper, focus?, replace? }: writes paper N from the report. Founder and COO
 * only, because each run spends Claude credits. `replace` writes a written paper again.
 * POST { action: "approve", paper, author, how, readIt, aiUse }: records the author's approval.
 * POST { action: "recheck", paper }: builds the paper again and re-runs its checks (no Claude call).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Fill in every field, and tick both boxes for an approval.");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    if (parsed.data.action === "approve") {
      const { paper, author, how } = parsed.data;
      const actor = await db.user.findUnique({ where: { id: guard.session.userId }, select: { displayName: true, email: true } });
      await approvePaper({ projectDbId: project.id, paper, author, how, actor: { id: guard.session.userId, name: actor?.displayName || actor?.email || "Staff" } });
      return NextResponse.json({ approved: true });
    }
    if (parsed.data.action === "repair") {
      const run = await db.paperRun.findUnique({ where: { projectId_paperNumber: { projectId: project.id, paperNumber: parsed.data.paper } }, select: { id: true } });
      if (!run) return NextResponse.json({ error: `Paper ${parsed.data.paper} has not been written yet.` }, { status: 404 });
      const actor = await db.user.findUnique({ where: { id: guard.session.userId }, select: { displayName: true, email: true } });
      const started = await startPaperRepair(run.id, actor?.displayName || actor?.email || "Staff");
      if (!started) return NextResponse.json({ error: "A fix is already running for this paper, or it is not finished yet." }, { status: 409 });
      return NextResponse.json({ started: true }, { status: 202 });
    }
    if (parsed.data.action === "recheck") {
      const run = await db.paperRun.findUnique({
        where: { projectId_paperNumber: { projectId: project.id, paperNumber: parsed.data.paper } },
        select: { id: true },
      });
      if (!run) return NextResponse.json({ error: `Paper ${parsed.data.paper} has not been written yet.` }, { status: 404 });
      const checks = await refreshPaperChecks(run.id);
      if (!checks) return NextResponse.json({ error: `Paper ${parsed.data.paper} is not finished yet.` }, { status: 409 });
      return NextResponse.json({ checks });
    }
    const run = await startPaper({
      projectDbId: project.id,
      paper: parsed.data.paper,
      focus: parsed.data.focus ?? null,
      journalId: parsed.data.journalId ?? null,
      replace: parsed.data.replace,
      actorId: guard.session.userId,
    });
    return NextResponse.json({ started: true, paper: run.paperNumber, source: run.sourceLabel }, { status: 202 });
  } catch (error) {
    if (error instanceof PaperRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/papers", error);
  }
}
