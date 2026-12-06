import { NextRequest, NextResponse } from "next/server";
import { ChapterFiguresError, drawCompletedChapterFigures, verifyChapterFiguresToken } from "@/lib/services/chapter-figures";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// A chapter's figures are drawn side by side, one short Claude call each (about 20 to 60 seconds).
export const maxDuration = 300;

/**
 * POST { projectId, chapter }: the same work as the founder/COO's "Draw the figures"
 * button, for a server-side caller (a script or another function). The diagrams are
 * stored in the private store, which only a deployment can reach, so this runs here.
 * Signed with AUTH_SECRET over `chapter-figures:<projectDbId>:<chapter>`; no session.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { projectId?: unknown; chapter?: unknown } | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const chapter = Number(body?.chapter);
  if (!projectId || !Number.isInteger(chapter) || chapter < 1 || chapter > 10) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  if (!verifyChapterFiguresToken(projectId, chapter, req.headers.get("x-chapter-figures-token"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const outcome = await drawCompletedChapterFigures(projectId, chapter);
    return NextResponse.json({ drawn: outcome.drawn, failed: outcome.failed, leftForSpecialist: outcome.leftForSpecialist });
  } catch (error) {
    if (error instanceof ChapterFiguresError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[chapter figures] internal run failed", projectId, chapter, error);
    return NextResponse.json({ error: "Drawing failed" }, { status: 500 });
  }
}
