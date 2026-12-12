import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireWorker } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { fileActionError } from "@/lib/files/route-errors";
import { FormattingRunError, formatOrder, formattingView, submitFormattedCopy } from "@/lib/formatting/run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (tag: string, error: unknown) => (error instanceof FormattingRunError ? NextResponse.json({ error: error.message }, { status: error.status }) : fileActionError(tag, error));

/** GET: the specialist's own Formatting order: HQ's copy, what is left to do, and the last check. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    return NextResponse.json({ ...(await formattingView(project.id)), founder: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail("GET /api/worker/projects/[id]/formatting", error);
  }
}

const schema = z.discriminatedUnion("action", [z.object({ action: z.literal("format"), fileId: z.string().min(1).max(60).optional() }), z.object({ action: z.literal("submit") })]);

/** POST: format the client's file (free), or send HQ's copy to QA when nothing is left to correct. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action: format or submit.");
  const limited = await rateLimited(guard.userId, "formatting-run", 20, 60_000);
  if (limited) return limited;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    if (parsed.data.action === "submit") await submitFormattedCopy(project.id, guard.userId);
    else await formatOrder(project.id, parsed.data.fileId);
    return NextResponse.json({ ...(await formattingView(project.id)), founder: false });
  } catch (error) {
    return fail("POST /api/worker/projects/[id]/formatting", error);
  }
}
