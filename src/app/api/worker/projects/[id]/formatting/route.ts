import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireWorker } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { fileActionError } from "@/lib/files/route-errors";
import { formattingAction, runFormattingAction } from "@/lib/formatting/actions";
import { FormattingRunError, formattingView } from "@/lib/formatting/run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (tag: string, error: unknown) => (error instanceof FormattingRunError ? NextResponse.json({ error: error.message }, { status: error.status }) : fileActionError(tag, error));

/** GET: the specialist's own order: HQ's copy, what is left to do, and the last check. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    return NextResponse.json({ ...(await formattingView(project.id, false)), founder: false }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail("GET /api/worker/projects/[id]/formatting", error);
  }
}

/** POST { action, ... }: the same actions on the specialist's own order, without the founder's two. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireWorker();
  if (!guard.ok) return guard.response;
  const parsed = formattingAction.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("That action is not known, or something is missing from it.");
  const limited = await rateLimited(guard.userId, "formatting-run", 20, 60_000);
  if (limited) return limited;
  try {
    const project = await resolveGenerationProject(params.id, guard.workerId);
    if (!project) return projectNotFound();
    await runFormattingAction(project.id, parsed.data, { userId: guard.userId, name: "Specialist", founder: false });
    return NextResponse.json({ ...(await formattingView(project.id, false)), founder: false });
  } catch (error) {
    return fail("POST /api/worker/projects/[id]/formatting", error);
  }
}
