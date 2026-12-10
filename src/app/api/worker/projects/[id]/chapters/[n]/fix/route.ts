import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { waitUntil } from "@/lib/background";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { startUploadFix, UploadFixError } from "@/lib/services/upload-fix";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({ versionId: z.string().min(1).max(64) });

/**
 * POST { versionId }: "Fix these points" on the specialist's own assigned project. The current upload
 * of Chapter n is fixed on exactly the points its failed check names, saved as their new version and
 * checked again; the COO still approves it. 202 when taken, 409 with the reason, 404 elsewhere.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const chapter = Number(params.n);
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > 10) return badRequest("Unknown chapter.");
  const parsed = bodySchema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return badRequest("Say which upload to fix.");
  try {
    const project = await db.project.findFirst({ where: { workerId: guard.workerId, OR: [{ id: params.id }, { projectId: params.id }] }, select: { id: true } });
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const { work } = await startUploadFix({ projectDbId: project.id, chapter, versionId: parsed.data.versionId, userId: guard.userId, role: "WORKER", approveIfPassed: false });
    waitUntil(work().catch((error) => console.error("[upload fix] stopped with an error", project.id, chapter, error)));
    return NextResponse.json({ state: "running" }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadFixError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return serverError("POST /api/worker/projects/[id]/chapters/[n]/fix", error);
  }
}
