import { NextRequest, NextResponse } from "next/server";
import { requireAdminRoles, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { EntLogoError, removeEntLogo, saveEntLogo } from "@/lib/ent/ent-logo";
import { ENT_LOGO_MAX_BYTES } from "@/lib/ent/ent-logo-image";
import { isEntService } from "@/lib/ent/ent-rules";
import { refreshEntChecks } from "@/lib/ent/ent-run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function entProjectOr404(id: string) {
  const project = await resolveGenerationProject(id);
  if (!project) return null;
  const row = await db.project.findUnique({ where: { id: project.id }, select: { id: true, service: { select: { serviceCode: true } } } });
  return row && isEntService(row.service?.serviceCode) ? row : null;
}

/** A written report's stored checks follow the cover it now has (no Claude call). */
async function recheckIfWritten(projectDbId: string) {
  const run = await db.businessReportRun.findUnique({ where: { projectId: projectDbId }, select: { id: true, status: true } });
  if (run?.status === "COMPLETED") await refreshEntChecks(run.id).catch((e) => console.error("[ent] recheck after logo failed", e));
}

/** POST (multipart, field "file"): the school's logo for this order's cover, PNG or JPEG up to 3 MB. Founder and COO. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await entProjectOr404(params.id);
    if (!project) return projectNotFound();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose the logo file." }, { status: 400 });
    if (file.size > ENT_LOGO_MAX_BYTES) return NextResponse.json({ error: "The logo is larger than 3 MB: save a smaller copy and upload that." }, { status: 413 });
    await saveEntLogo({ projectDbId: project.id, fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), actorId: guard.session.userId });
    await recheckIfWritten(project.id);
    return NextResponse.json({ saved: true });
  } catch (error) {
    if (error instanceof EntLogoError) return NextResponse.json({ error: error.message }, { status: error.status });
    return serverError("POST /api/admin/projects/[id]/ent/logo", error);
  }
}

/** DELETE: removes the uploaded logo; the cover falls back to the school's built-in logo, or none. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await entProjectOr404(params.id);
    if (!project) return projectNotFound();
    await removeEntLogo(project.id);
    await recheckIfWritten(project.id);
    return NextResponse.json({ removed: true });
  } catch (error) {
    return serverError("DELETE /api/admin/projects/[id]/ent/logo", error);
  }
}
