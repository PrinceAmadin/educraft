import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { deckHandInStates } from "@/lib/services/hand-in-state";
import { presentationState, refreshDeckChecks, setDeckTheme, startDeck } from "@/lib/presentation/deck-run";
import { deckError, deckScope } from "@/lib/presentation/deck-respond";
import { isThemeKey } from "@/lib/presentation/themes";
import { reconcileSubOrders } from "@/lib/services/presentation/slides-order";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The plan call runs in this invocation's background.
export const maxDuration = 300;

/**
 * GET: the decks of the specialist's own report. The slides are part of the report, so its
 * specialist builds, re-themes and checks them here; nobody assigns them separately. No costs.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "This project has no report to build slides from." }, { status: 404 });
    await reconcileSubOrders({ reportProjectDbId: scope.reportId }).catch((e) => console.error("[slides] reconcile failed", e));
    const state = await presentationState(scope.reportId, { restartStalled: true });
    const decks = state.decks.filter((d) => !scope.onlyOrderId || d.order?.id === scope.onlyOrderId).map((d) => ({ ...d, costNaira: 0 }));
    return NextResponse.json({ ...state, decks, handIn: await deckHandInStates(scope.reportId, decks) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return deckError(error) ?? serverError("GET /api/worker/projects/[id]/presentation", error);
  }
}

// A house theme, or the client's own colour ("custom:RRGGBB").
const theme = { themeKey: z.string().max(20).refine(isThemeKey, "Choose a theme"), themeTone: z.enum(["dark", "white"]) };
const chapter = z.number().int().min(1).max(9);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), from: chapter, to: chapter, ...theme }),
  z.object({ action: z.literal("rebuild"), deckNumber: z.number().int().min(1), from: chapter, to: chapter, ...theme }),
  z.object({ action: z.literal("theme"), deckNumber: z.number().int().min(1), ...theme }),
  z.object({ action: z.literal("recheck"), deckNumber: z.number().int().min(1) }),
]);

/**
 * POST start | rebuild | theme | recheck, for the report the specialist is assigned to.
 * A new deck still needs one the order allows (a slide combo, or paid / free slides added to it);
 * adding or giving slides stays with the CEO and COO.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action (start, rebuild, theme or recheck) with its fields");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "This project has no report to build slides from." }, { status: 404 });
    const d = parsed.data;
    if (d.action === "theme") {
      await setDeckTheme(scope.reportId, d.deckNumber, d.themeKey, d.themeTone);
      return NextResponse.json({ ok: true });
    }
    if (d.action === "recheck") {
      const run = await db.presentationRun.findUnique({ where: { projectId_deckNumber: { projectId: scope.reportId, deckNumber: d.deckNumber } }, select: { id: true } });
      if (!run) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
      const checks = await refreshDeckChecks(run.id);
      if (!checks) return NextResponse.json({ error: "This deck has not been planned yet." }, { status: 409 });
      return NextResponse.json({ checks });
    }
    const run = await startDeck({
      reportProjectDbId: scope.reportId,
      from: d.from,
      to: d.to,
      themeKey: d.themeKey,
      themeTone: d.themeTone,
      deckNumber: d.action === "rebuild" ? d.deckNumber : null,
      orderProjectId: d.action === "start" ? scope.onlyOrderId : null,
      actorId: guard.userId,
    });
    return NextResponse.json({ started: true, deckNumber: run.deckNumber }, { status: 202 });
  } catch (error) {
    return deckError(error) ?? serverError("POST /api/worker/projects/[id]/presentation", error);
  }
}
