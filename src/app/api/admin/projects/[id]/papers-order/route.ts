import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles, serverError } from "@/lib/api";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { MAX_PAPERS } from "@/lib/publication-pricing";
import { actorFor } from "@/lib/services/operations/actor";
import { TransitionError } from "@/lib/services/projects";
import { PapersOrderError, addPapersOrder } from "@/lib/services/publication/papers-order";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  papers: z.number().int().min(1).max(MAX_PAPERS),
  payment: z.enum(["standard", "when_ready"]),
  reason: z.string().trim().max(300).optional().nullable(),
});

/**
 * POST {papers, payment, reason?}: a publication order linked to this report.
 * Founder and COO; "when_ready" (pay once, when the papers are ready) is the
 * CEO's alone, refused in the service.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Choose how many papers and when the client pays");
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const order = await addPapersOrder({ reportProjectDbId: project.id, ...parsed.data, actor: await actorFor(guard.session) });
    return NextResponse.json({ order }, { status: 201 });
  } catch (error) {
    if (error instanceof PapersOrderError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof TransitionError) return NextResponse.json({ error: error.message }, { status: 409 });
    return serverError("POST /api/admin/projects/[id]/papers-order", error);
  }
}
