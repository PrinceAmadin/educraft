import { NextRequest, NextResponse } from "next/server";
import { requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { chapterRangeDownload } from "@/lib/assembly/respond";
import { MERGE_TEXT, MIN_MERGE, parseRange } from "@/lib/chapter-merge";
import { rateLimited } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET ?from=1&to=3: the assigned specialist's chapters in a range as one Word file
 * (cover + title page + the chapters), each in its newest version: their own upload,
 * else the AI draft they can already download on its own. 409 names a chapter not written yet.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
    if (!range || range.to < range.from) return NextResponse.json({ error: MERGE_TEXT.refusal.badRange, code: "BAD_RANGE" }, { status: 400 });
    if (range.to - range.from + 1 < MIN_MERGE) return NextResponse.json({ error: MERGE_TEXT.refusal.tooFew, code: "TOO_FEW" }, { status: 400 });
    const limited = await rateLimited(guard.userId, "worker-merge-chapters", 20);
    if (limited) return limited;
    return await chapterRangeDownload(project.id, { ...range, source: "latest" });
  } catch (error) {
    return serverError("GET /api/worker/projects/[id]/documents/merged", error);
  }
}
