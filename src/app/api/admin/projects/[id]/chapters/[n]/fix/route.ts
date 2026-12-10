import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { waitUntil } from "@/lib/background";
import { badRequest, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { fixView } from "@/lib/quality/upload-fix";
import { readFixState, startUploadFix, UploadFixError } from "@/lib/services/upload-fix";
import { opsGuard } from "@/lib/services/operations/route-helpers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// The fix runs after the answer (a few minutes: Claude's edits, then the full check of the new version).
export const maxDuration = 300;

const bodySchema = z.object({
  versionId: z.string().min(1).max(64),
  /** Approve the fixed version as soon as it passes its check. */
  approveIfPassed: z.boolean().optional(),
});

async function projectFor(idOrCode: string) {
  return db.project.findFirst({ where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] }, select: { id: true } });
}

function chapterOf(n: string): number | null {
  const chapter = Number(n);
  return Number.isInteger(chapter) && chapter >= 1 && chapter <= 10 ? chapter : null;
}

/**
 * "Fix these points", founder + COO.
 * GET: the chapter's fix (running, or how the last one ended), with its cost.
 * POST { versionId, approveIfPassed? }: fix the current upload of Chapter n on exactly the points its
 * failed check names, save the result as a new version and check it again: 202 when taken, 409 with
 * the reason when it cannot be (not failed, already being fixed, nothing fixable), 404 elsewhere.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const chapter = chapterOf(params.n);
  if (!chapter) return badRequest("Unknown chapter.");
  try {
    const project = await projectFor(params.id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    return NextResponse.json({ fix: fixView(await readFixState(project.id, chapter), new Date(), true) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/chapters/[n]/fix", error);
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const chapter = chapterOf(params.n);
  if (!chapter) return badRequest("Unknown chapter.");
  const parsed = bodySchema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return badRequest("Say which upload to fix.");
  try {
    const project = await projectFor(params.id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const { work } = await startUploadFix({
      projectDbId: project.id,
      chapter,
      versionId: parsed.data.versionId,
      userId: guard.session.userId,
      role: "ADMIN",
      approveIfPassed: parsed.data.approveIfPassed ?? false,
      isSuperAdmin: guard.session.role === "SUPER_ADMIN",
    });
    waitUntil(work().catch((error) => console.error("[upload fix] stopped with an error", project.id, chapter, error)));
    return NextResponse.json({ state: "running" }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadFixError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/chapters/[n]/fix", error);
  }
}
