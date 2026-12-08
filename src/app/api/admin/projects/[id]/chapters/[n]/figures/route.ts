import { finishWithinBudget, pendingResponse } from "@/lib/within-budget";
import { NextRequest, NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { ChapterFiguresError, drawCompletedChapterFigures } from "@/lib/services/chapter-figures";
import { opsGuard } from "@/lib/services/operations/route-helpers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A chapter's figures are drawn side by side, one short Claude call each (about 20 to 60 seconds).
export const maxDuration = 300;

/**
 * Founder + COO: "Draw the figures" for a chapter already written. HQ draws every
 * structural figure still a placeholder (flowcharts, data flow, ER, use case, class,
 * activity diagrams, architecture, frameworks) and replaces the chapter's text; the
 * chapter is then checked again and a new AI draft is made. Screenshots and charts of
 * results stay with the specialist. About ₦25-40 a figure.
 * 200 { drawn, failed, leftForSpecialist }; 409 when the chapter is not written or has
 * nothing HQ can draw.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const chapter = Number(params.n);
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > 10) return badRequest("Unknown chapter.");
  try {
    const project = await db.project.findFirst({ where: { OR: [{ id: params.id }, { projectId: params.id }] }, select: { id: true } });
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const within = await finishWithinBudget(drawCompletedChapterFigures(project.id, chapter), "chapter figures");
    if (!within.finished) return pendingResponse("The figures are still being drawn. They show on the chapter when they are ready.");
    const outcome = within.value;
    return NextResponse.json({ drawn: outcome.drawn, failed: outcome.failed, leftForSpecialist: outcome.leftForSpecialist });
  } catch (error) {
    if (error instanceof ChapterFiguresError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/chapters/[n]/figures", error);
  }
}
