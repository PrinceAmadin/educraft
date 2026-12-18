import { NextRequest, NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { chapterRangeDownload } from "@/lib/assembly/respond";
import { MERGE_TEXT, MIN_MERGE, parseRange } from "@/lib/chapter-merge";
import { rateLimited } from "@/lib/rate-limit";
import { PDF_TEXT, requestedFormat } from "@/lib/documents/download-formats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * GET ?from=1&to=3&source=approved|latest: a range of chapters as one Word file
 * (cover + title page + the chapters), founder + COO, at any stage.
 * approved  = only the approved uploads (409 CHAPTERS_NOT_APPROVED lists the rest)
 * latest    = a working copy: each chapter's newest file (the specialist's upload, else the AI draft);
 *             409 names a chapter not written yet. "canonical" is the old name, still sent by open pages.
 * Nothing is released to the client by this: the client merges what it can already open.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
    if (!range || range.to < range.from) return NextResponse.json({ error: MERGE_TEXT.refusal.badRange, code: "BAD_RANGE" }, { status: 400 });
    if (range.to - range.from + 1 < MIN_MERGE) return NextResponse.json({ error: MERGE_TEXT.refusal.tooFew, code: "TOO_FEW" }, { status: 400 });
    const limited = await rateLimited(guard.session.userId, "admin-merge-chapters", 20);
    if (limited) return limited;
    const asked = req.nextUrl.searchParams.get("source");
    const source = asked === "latest" || asked === "canonical" ? "latest" : "approved";
    // PDF only for the approved chapters; a working copy stays in Word (download-formats.ts).
    const wantsPdf = requestedFormat(req.nextUrl.searchParams) === "pdf";
    if (wantsPdf && source !== "approved") return NextResponse.json({ error: PDF_TEXT.notApproved, code: "PDF_NOT_APPROVED" }, { status: 409 });
    return await chapterRangeDownload(project.id, { ...range, source, pdf: wantsPdf ? { userId: guard.session.userId } : undefined });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/documents/merged", error);
  }
}
