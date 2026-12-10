import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, serverError } from "@/lib/api";
import { db } from "@/lib/db";
import { UploadCheckError } from "@/lib/files/register";
import { uploadedFileSchema } from "@/lib/validations/deliverables";
import { opsGuard } from "@/lib/services/operations/route-helpers";
import { currentOwnPages, OwnPagesServiceError, removeOwnPages, saveOwnPages } from "@/lib/services/own-pages";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const slotSchema = z.enum(["front", "back"]);
const postSchema = z.object({ slot: slotSchema, upload: uploadedFileSchema });

async function projectFor(idOrCode: string) {
  return db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: { id: true, deliverables: { where: { kind: "FINAL", archivedAt: null }, select: { id: true }, orderBy: { sortOrder: "asc" }, take: 1 } },
  });
}

/**
 * The founder's own preliminary and supplementary pages (own-pages.ts), founder + COO.
 * GET: what each slot holds. POST { slot, upload }: keep a Word file in the slot (the upload is made
 * against the Complete project document; a file that cannot go into a report is refused, 400).
 * DELETE ?slot=front|back: empty the slot.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await projectFor(params.id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    return NextResponse.json({ pages: await currentOwnPages(project.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return serverError("GET /api/admin/projects/[id]/report/own-pages", error);
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Upload a Word file for the preliminary or the supplementary pages.");
  try {
    const project = await projectFor(params.id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    const final = project.deliverables[0];
    if (!final) return NextResponse.json({ error: "This project has no complete document." }, { status: 409 });
    const file = await saveOwnPages({ projectDbId: project.id, finalDeliverableId: final.id, slot: parsed.data.slot, upload: parsed.data.upload, userId: guard.actor.userId });
    return NextResponse.json({ file });
  } catch (error) {
    if (error instanceof OwnPagesServiceError || error instanceof UploadCheckError) {
      return NextResponse.json({ error: error.message }, { status: error instanceof OwnPagesServiceError ? error.status : 400 });
    }
    return serverError("POST /api/admin/projects/[id]/report/own-pages", error);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const slot = slotSchema.safeParse(req.nextUrl.searchParams.get("slot"));
  if (!slot.success) return badRequest("Say which pages to remove.");
  try {
    const project = await projectFor(params.id);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    await removeOwnPages(project.id, slot.data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return serverError("DELETE /api/admin/projects/[id]/report/own-pages", error);
  }
}
