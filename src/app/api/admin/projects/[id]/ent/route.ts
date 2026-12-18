import { NextRequest, NextResponse } from "next/server";
import { startEntRepair } from "@/lib/ent/ent-repair";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { handInStates } from "@/lib/services/hand-in-state";
import { getCreditBalance } from "@/lib/services/ai-usage";
import { EntRunError, entView, refreshEntChecks, saveEntBrief, startEntReport } from "@/lib/ent/ent-run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The first slice of a run (the inputs call, often a first part) runs in this invocation's background.
export const maxDuration = 300;

/** GET: the order's ENT report for the tab. A run whose chain broke is carried on from here. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const [view, balance] = await Promise.all([entView(project.id, { restartStalled: true }), getCreditBalance().catch(() => null)]);
    const credit = balance?.configured ? { remainingUsd: balance.remainingUsd, remainingNaira: balance.remainingNaira, percentRemaining: balance.percentRemaining, level: balance.level } : null;
    return NextResponse.json({ ...view, handIn: (await handInStates(project.id, [{ key: "final", writtenAt: view.completedAt }])).final, credit, canWrite: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof EntRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("GET /api/admin/projects/[id]/ent", error);
  }
}

const text = (max: number) => z.string().trim().max(max);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), replace: z.boolean().optional(), costCapNaira: z.number().int().min(500).max(50_000).optional().nullable() }),
  z.object({ action: z.literal("recheck") }),
  // Fix only what failed, in place, and check again (the shared repair engine). Spends Claude credits.
  z.object({ action: z.literal("repair") }),
  z.object({
    action: z.literal("brief"),
    coverWording: z.enum(["PROPOSAL", "FEASIBILITY"]).optional(),
    businessName: text(120).min(1).optional(),
    idea: text(3000).min(5).optional(),
    offer: text(1500).optional(),
    city: text(120).optional(),
    capital: z.number().int().min(1).max(100_000_000_000).optional().nullable(),
    matricNumber: text(60).min(2).optional(),
  }),
]);

/**
 * POST { action: "start", replace?, costCapNaira? }: writes the report (spends Claude credits, so
 * founder and COO only). `replace` writes a written report again. The cap stops the run once its
 * own spend reaches it (default ₦3,000).
 * POST { action: "recheck" }: builds the report again and re-runs its checks (no Claude call).
 * POST { action: "brief", ... }: fills in what an order is missing, under the form's own keys.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action: start, recheck or brief");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    if (parsed.data.action === "repair") {
      const run = await db.businessReportRun.findUnique({ where: { projectId: project.id }, select: { id: true } });
      if (!run) return NextResponse.json({ error: "The report has not been written yet." }, { status: 404 });
      const who = await db.user.findUnique({ where: { id: guard.session.userId }, select: { displayName: true, email: true } });
      const started = await startEntRepair(run.id, who?.displayName || who?.email || "Staff");
      if (!started) return NextResponse.json({ error: "A fix is already running, or the report is not finished yet." }, { status: 409 });
      return NextResponse.json({ started: true }, { status: 202 });
    }
    if (parsed.data.action === "recheck") {
      const run = await db.businessReportRun.findUnique({ where: { projectId: project.id }, select: { id: true } });
      if (!run) return NextResponse.json({ error: "The report has not been written yet." }, { status: 404 });
      const checks = await refreshEntChecks(run.id);
      if (!checks) return NextResponse.json({ error: "The report is not finished yet." }, { status: 409 });
      return NextResponse.json({ checks });
    }
    if (parsed.data.action === "brief") {
      const { action: _action, ...update } = parsed.data;
      void _action;
      await saveEntBrief(project.id, update);
      return NextResponse.json({ saved: true });
    }
    const run = await startEntReport({ projectDbId: project.id, replace: parsed.data.replace, costCapNaira: parsed.data.costCapNaira ?? null, actorId: guard.session.userId });
    return NextResponse.json({ started: true, status: run.status }, { status: 202 });
  } catch (error) {
    if (error instanceof EntRunError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/ent", error);
  }
}
