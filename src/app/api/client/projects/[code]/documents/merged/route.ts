import { NextRequest, NextResponse } from "next/server";
import { requireClientOrPreview } from "@/lib/api";
import { db } from "@/lib/db";
import { chapterRangeDownload } from "@/lib/assembly/respond";
import { checkRange, parseRange, MERGE_TEXT } from "@/lib/chapter-merge";
import { getClientDocuments } from "@/lib/services/client-portal";
import { rateLimited } from "@/lib/rate-limit";
import { requestedFormat } from "@/lib/documents/download-formats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET ?from=1&to=3: a continuous range of the client's chapters as one Word file
 * (cover + title page + the chapters). No approval of its own: only chapters the
 * client can already download one by one are allowed (chapter-merge.ts), and the
 * file is rebuilt from exactly those approved uploads. 404 another client's
 * project, 400 a bad range, 403 a chapter still locked.
 */
export async function GET(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClientOrPreview(params.code);
  if (!guard.ok) return guard.response;
  const project = await db.project.findFirst({
    where: { OR: [{ projectId: params.code }, { id: params.code }], clientId: { in: guard.scope.clientIds } },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
  if (!range) return NextResponse.json({ error: MERGE_TEXT.refusal.badRange, code: "BAD_RANGE" }, { status: 400 });

  const limited = await rateLimited(guard.scope.userId, "client-merge-chapters", 20);
  if (limited) return limited;

  const documents = await getClientDocuments(project.id);
  const chapters = documents
    .filter((d) => d.chapter != null)
    .map((d) => ({ number: d.chapter as number, open: d.state === "open", wordReady: d.mergeReady }));
  const check = checkRange(chapters, range.from, range.to);
  if (!check.ok) return NextResponse.json({ error: check.error, code: check.code, chapters: check.chapters }, { status: check.status });

  // Only chapters the client can already open are joined, so the joined file is approved: PDF on request.
  const pdf = requestedFormat(req.nextUrl.searchParams) === "pdf" ? { userId: guard.scope.userId } : undefined;
  return chapterRangeDownload(project.id, { from: range.from, to: range.to, source: "approved", pdf });
}
