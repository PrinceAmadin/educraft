import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { auth } from "@/lib/auth";
import { showsAiBalance } from "@/lib/rbac";
import { getCreditBalance } from "@/lib/services/ai-usage";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { paperHandInStates } from "@/lib/services/hand-in-state";
import { PaperRunError, paperViews, refreshPaperChecks, startPaper } from "@/lib/publication/paper-run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The first slice of a run (the plan, often a first part) runs in this invocation's background.
export const maxDuration = 300;

/**
 * GET: the papers of the specialist's own publication order. Claude costs and the credit left are
 * shown only to a login that may see the Claude balance (the founder and the CFO holding a worker
 * record); every other specialist gets the same card without them.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const session = await auth();
    const showCost = showsAiBalance(session?.user?.role);
    const [views, balance] = await Promise.all([
      paperViews(project.id, { restartStalled: true }),
      showCost ? getCreditBalance().catch(() => null) : Promise.resolve(null),
    ]);
    const credit = balance?.configured
      ? { remainingUsd: balance.remainingUsd, remainingNaira: balance.remainingNaira, percentRemaining: balance.percentRemaining, level: balance.level }
      : null;
    const handIn = await paperHandInStates(project.id, views.papers);
    return NextResponse.json(
      { ...views, handIn, papers: showCost ? views.papers : views.papers.map((p) => ({ ...p, costNaira: 0 })), showCost, credit },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PaperRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("GET /api/worker/projects/[id]/papers", error);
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
]);

/**
 * POST { action: "start", paper, focus? }: the assigned specialist writes a paper that has not been
 * written yet, as they start a report. Writing one again (a failed or finished paper) spends credits
 * a second time, so that stays with the founder and the COO, like a chapter retry.
 * POST { action: "recheck", paper }: builds the paper again and re-runs its checks (no Claude call).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action (start or recheck) and a paper number");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const existing = await db.paperRun.findUnique({
      where: { projectId_paperNumber: { projectId: project.id, paperNumber: parsed.data.paper } },
      select: { id: true },
    });
    if (parsed.data.action === "recheck") {
      if (!existing) return NextResponse.json({ error: `Paper ${parsed.data.paper} has not been written yet.` }, { status: 404 });
      const checks = await refreshPaperChecks(existing.id);
      if (!checks) return NextResponse.json({ error: `Paper ${parsed.data.paper} is not finished yet.` }, { status: 409 });
      return NextResponse.json({ checks });
    }
    if (existing || parsed.data.replace) {
      return NextResponse.json(
        { error: `Paper ${parsed.data.paper} has already been written. Ask the COO to write it again.`, code: "REWRITE_NEEDS_APPROVAL" },
        { status: 403 },
      );
    }
    const run = await startPaper({
      projectDbId: project.id,
      paper: parsed.data.paper,
      focus: parsed.data.focus ?? null,
      journalId: parsed.data.journalId ?? null,
      replace: false,
      actorId: guard.userId,
    });
    return NextResponse.json({ started: true, paper: run.paperNumber }, { status: 202 });
  } catch (error) {
    if (error instanceof PaperRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("POST /api/worker/projects/[id]/papers", error);
  }
}
