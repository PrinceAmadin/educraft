import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireAdminRoles } from "@/lib/api";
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

/** GET: the order's copy, checks and the client's list. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    return NextResponse.json({ ...(await formattingView(project.id, true)), founder: guard.session.role === "SUPER_ADMIN" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail("GET /api/admin/projects/[id]/formatting", error);
  }
}

/**
 * POST { action, ... } (`@/lib/formatting/actions`): format the client's file, send HQ's copy to QA, edit the
 * writing, check the references. Letting a rule through and the cost limit are the founder's alone.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = formattingAction.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("That action is not known, or something is missing from it (a reason needs at least 5 letters).");
  const limited = await rateLimited(guard.session.userId, "formatting-run", 30, 60_000);
  if (limited) return limited;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const founder = guard.session.role === "SUPER_ADMIN";
    await runFormattingAction(project.id, parsed.data, { userId: guard.session.userId, name: founder ? "Founder" : "COO", founder });
    return NextResponse.json({ ...(await formattingView(project.id, true)), founder: guard.session.role === "SUPER_ADMIN" });
  } catch (error) {
    return fail("POST /api/admin/projects/[id]/formatting", error);
  }
}
