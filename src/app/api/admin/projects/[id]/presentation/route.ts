import { NextRequest, NextResponse } from "next/server";
import { startDeckRepair } from "@/lib/presentation/deck-repair";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { deckHandInStates } from "@/lib/services/hand-in-state";
import { presentationState, refreshDeckChecks, setDeckTheme, startDeck } from "@/lib/presentation/deck-run";
import { deckError, deckScope } from "@/lib/presentation/deck-respond";
import { isThemeKey } from "@/lib/presentation/themes";
import { addSlidesOrder, reconcileSubOrders, requestSlidesFree, slidesOffer, SlidesOrderError } from "@/lib/services/presentation/slides-order";
import { TransitionError } from "@/lib/services/projects";
import { actorFor } from "@/lib/services/operations/actor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The plan call runs in this invocation's background.
export const maxDuration = 300;

/** GET: the report's decks, what it may still have, and HQ's theme suggestion. A stalled plan is carried on from here. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "This project has no report to build slides from." }, { status: 404 });
    await reconcileSubOrders({ reportProjectDbId: scope.reportId }).catch((e) => console.error("[slides] reconcile failed", e));
    const [state, offer] = await Promise.all([presentationState(scope.reportId, { restartStalled: true }), scope.onlyOrderId ? null : slidesOffer(scope.reportId)]);
    const can = { addOrder: !scope.onlyOrderId, giveFree: !scope.onlyOrderId && guard.session.role === "SUPER_ADMIN", requestFree: !scope.onlyOrderId && guard.session.role !== "SUPER_ADMIN" };
    const body = { ...state, offer, can, handIn: await deckHandInStates(scope.reportId, state.decks) };
    return NextResponse.json(scope.onlyOrderId ? { ...body, decks: state.decks.filter((d) => d.order?.id === scope.onlyOrderId) } : body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return deckError(error) ?? serverError("GET /api/admin/projects/[id]/presentation", error);
  }
}

// A house theme, or the client's own colour ("custom:RRGGBB").
const theme = { themeKey: z.string().max(20).refine(isThemeKey, "Choose a theme"), themeTone: z.enum(["dark", "white"]) };
const chapter = z.number().int().min(1).max(9);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), from: chapter, to: chapter, orderProjectId: z.string().min(1).optional().nullable(), ...theme }),
  z.object({ action: z.literal("rebuild"), deckNumber: z.number().int().min(1), from: chapter, to: chapter, allowAppScreens: z.boolean().optional(), ...theme }),
  z.object({ action: z.literal("theme"), deckNumber: z.number().int().min(1), ...theme }),
  z.object({ action: z.literal("recheck"), deckNumber: z.number().int().min(1) }),
  // Fix only what failed, in place, and check again (the shared repair engine). Spends Claude credits.
  z.object({ action: z.literal("repair"), deckNumber: z.number().int().min(1) }),
  z.object({ action: z.literal("add_order") }),
  z.object({ action: z.literal("give_free"), reason: z.string().trim().min(3).max(300) }),
  z.object({ action: z.literal("request_free"), reason: z.string().trim().min(3).max(300) }),
]);

/**
 * POST start {from, to, themeKey, themeTone, orderProjectId?}: plans a new deck on those chapters.
 * POST rebuild {deckNumber, from, to, ...}: plans that deck again (another range or theme).
 * POST theme {deckNumber, themeKey, themeTone}: re-skins a built deck, no Claude call.
 * POST recheck {deckNumber}: builds it again and re-runs its checks.
 * POST add_order: a linked slides order the client pays for (PPT-FYP / PPT-PG by level).
 * POST give_free {reason}: the same order at no charge (CEO only).
 * POST request_free {reason}: the COO asks the CEO to make it free.
 * Founder and COO: a plan spends Claude credits.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action (start, rebuild, theme, recheck, add_order, give_free or request_free) with its fields");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "This project has no report to build slides from." }, { status: 404 });
    const d = parsed.data;
    if (d.action === "add_order" || d.action === "give_free" || d.action === "request_free") {
      if (scope.onlyOrderId) return NextResponse.json({ error: "Add slides from the report itself." }, { status: 409 });
      if (d.action === "request_free") {
        const actor = await actorFor(guard.session);
        await requestSlidesFree({ reportProjectDbId: scope.reportId, actor: { userId: guard.session.userId, name: actor.name }, reason: d.reason });
        return NextResponse.json({ requested: true });
      }
      const order = await addSlidesOrder({
        reportProjectDbId: scope.reportId,
        actor: { userId: guard.session.userId, role: guard.session.role },
        free: d.action === "give_free" ? { reason: d.reason } : null,
      });
      return NextResponse.json({ order }, { status: 201 });
    }
    if (d.action === "theme") {
      await setDeckTheme(scope.reportId, d.deckNumber, d.themeKey, d.themeTone);
      return NextResponse.json({ ok: true });
    }
    if (d.action === "repair") {
      const run = await db.presentationRun.findUnique({ where: { projectId_deckNumber: { projectId: scope.reportId, deckNumber: d.deckNumber } }, select: { id: true } });
      if (!run) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
      const started = await startDeckRepair(run.id, "Staff");
      if (!started) return NextResponse.json({ error: "A fix is already running, or the deck is not finished yet." }, { status: 409 });
      return NextResponse.json({ started: true }, { status: 202 });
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
      orderProjectId: d.action === "start" ? (d.orderProjectId ?? scope.onlyOrderId) : null,
      allowAppScreens: d.action === "rebuild" ? d.allowAppScreens : undefined,
      actorId: guard.session.userId,
    });
    return NextResponse.json({ started: true, deckNumber: run.deckNumber }, { status: 202 });
  } catch (error) {
    if (error instanceof SlidesOrderError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    if (error instanceof TransitionError) return NextResponse.json({ error: error.message }, { status: 409 });
    return deckError(error) ?? serverError("POST /api/admin/projects/[id]/presentation", error);
  }
}
