import { NextResponse } from "next/server";
import { nudge } from "@/lib/generation/orchestrator";
import { opsGuard } from "@/lib/services/operations/route-helpers";
import { ConversionError, convertToSocioLegal } from "@/lib/services/evidence-conversion";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST: convert a doctrinal (Mode 1) Law report into a socio-legal survey (Mode 2 with documents).
 * Founder only (B2, 10 Dec 2026): it changes an approved mode and rewrites three chapters.
 */
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const guard = await opsGuard([]);
  if (!guard.ok) return guard.response;
  try {
    const result = await convertToSocioLegal(params.id, { userId: guard.actor.userId, name: guard.actor.name });
    const { db } = await import("@/lib/db");
    const p = await db.project.findFirst({ where: { projectId: result.projectCode }, select: { id: true } });
    if (p) await nudge(p.id).catch(() => undefined);
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    if (error instanceof ConversionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("POST /api/admin/projects/[id]/convert-socio-legal", error);
    return NextResponse.json({ error: "The report could not be converted." }, { status: 500 });
  }
}
