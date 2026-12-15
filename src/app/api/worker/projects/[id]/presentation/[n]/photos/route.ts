import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireWorker, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { changePhotoFrom, deckError, deckNumberParam, deckPhoto, deckScope } from "@/lib/presentation/deck-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** GET ?subject=&option=: a small copy of one photograph. The report's own specialist. */
export async function GET(req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const n = deckNumberParam(params.n);
  if (!n) return badRequest("Not a deck number");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
    return await deckPhoto(req, scope.reportId, n, scope.onlyOrderId);
  } catch (error) {
    return deckError(error) ?? serverError("GET /api/worker/projects/[id]/presentation/[n]/photos", error);
  }
}

/** POST {subject, slot, option} or a form with `file`: another photograph on the deck. The report's own specialist. */
export async function POST(req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const n = deckNumberParam(params.n);
  if (!n) return badRequest("Not a deck number");
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
    return await changePhotoFrom(req, scope.reportId, n, scope.onlyOrderId);
  } catch (error) {
    return deckError(error) ?? serverError("POST /api/worker/projects/[id]/presentation/[n]/photos", error);
  }
}
