import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { deckDownload, deckNumberParam, deckScope } from "@/lib/presentation/deck-respond";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/** GET: deck N as a PowerPoint file, built on demand. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; n: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const n = deckNumberParam(params.n);
  if (!n) return badRequest("Not a deck number");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const scope = await deckScope(project.id);
    if (!scope) return NextResponse.json({ error: "Deck not found." }, { status: 404 });
    return await deckDownload(scope.reportId, n, scope.onlyOrderId);
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/presentation/[n]/pptx", error);
  }
}
