import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { opsGuard, parseBody } from "@/lib/services/operations/route-helpers";
import { startReading } from "@/lib/services/corrections/reading";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({ submissionId: z.string().min(1).max(64) });

/**
 * POST: "Read again" on a client's supervisor corrections, for the founder and the COO.
 * Clears what was read and the items, and reads the submission again in the background.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await opsGuard(["COO"]);
  if (!guard.ok) return guard.response;
  const body = await parseBody(req, Body);
  if (!body.ok) return body.response;
  const project = await db.project.findUnique({ where: { projectId: decodeURIComponent(params.id) }, select: { id: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const sub = await db.correctionSubmission.findFirst({ where: { id: body.data.submissionId, projectId: project.id, status: { not: "DRAFT" } }, select: { id: true } });
  if (!sub) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const started = await startReading(sub.id, { restart: true });
  if (!started) return NextResponse.json({ error: "These corrections are being read right now. Try again in a few minutes." }, { status: 409 });
  return NextResponse.json({ started: true }, { status: 202 });
}
