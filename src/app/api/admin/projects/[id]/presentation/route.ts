import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { presentationState, refreshDeckChecks, setDeckTheme, startDeck } from "@/lib/presentation/deck-run";
import { deckError, deckScope } from "@/lib/presentation/deck-respond";
import { THEME_KEYS } from "@/lib/presentation/themes";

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
    const state = await presentationState(scope.reportId, { restartStalled: true });
    return NextResponse.json(scope.onlyOrderId ? { ...state, decks: state.decks.filter((d) => d.order?.id === scope.onlyOrderId) } : state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return deckError(error) ?? serverError("GET /api/admin/projects/[id]/presentation", error);
  }
}

const theme = { themeKey: z.enum(THEME_KEYS), themeTone: z.enum(["dark", "white"]) };
const chapter = z.number().int().min(1).max(9);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), from: chapter, to: chapter, orderProjectId: z.string().min(1).optional().nullable(), ...theme }),
  z.object({ action: z.literal("rebuild"), deckNumber: z.number().int().min(1), from: chapter, to: chapter, ...theme }),
  z.object({ action: z.literal("theme"), deckNumber: z.number().int().min(1), ...theme }),
  z.object({ action: z.literal("recheck"), deckNumber: z.number().int().min(1) }),
]);

/**
 * POST start {from, to, themeKey, themeTone, orderProjectId?}: plans a new deck on those chapters.
 * POST rebuild {deckNumber, from, to, ...}: plans that deck again (another range or theme).
 * POST theme {deckNumber, themeKey, themeTone}: re-skins a built deck, no Claude call.
 * POST recheck {deckNumber}: builds it again and re-runs its checks.
 * Founder and COO: a plan spends Claude credits.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action (start, rebuild, theme or recheck) with its fields");
  try {
    const project = await resolveGenerationProject(params.id);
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
      orderProjectId: d.action === "start" ? (d.orderProjectId ?? scope.onlyOrderId) : null,
      actorId: guard.session.userId,
    });
    return NextResponse.json({ started: true, deckNumber: run.deckNumber }, { status: 202 });
  } catch (error) {
    return deckError(error) ?? serverError("POST /api/admin/projects/[id]/presentation", error);
  }
}
