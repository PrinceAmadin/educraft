import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireAdminRoles } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { fileActionError } from "@/lib/files/route-errors";
import { FormattingRunError, formatOrder, formattingView, submitFormattedCopy, waiveRule } from "@/lib/formatting/run";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (tag: string, error: unknown) => (error instanceof FormattingRunError ? NextResponse.json({ error: error.message }, { status: error.status }) : fileActionError(tag, error));

/** GET: the Formatting order's copy, checks and the client's list. Founder and COO. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    return NextResponse.json({ ...(await formattingView(project.id)), founder: guard.session.role === "SUPER_ADMIN" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail("GET /api/admin/projects/[id]/formatting", error);
  }
}

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("format"), fileId: z.string().min(1).max(60).optional() }),
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("waive"), ruleId: z.string().min(1).max(8), reason: z.string().trim().min(5).max(500).nullable() }),
]);

/**
 * POST { action: "format", fileId? }: formats the client's file again (no Claude call, no cost).
 * POST { action: "submit" }: HQ's copy passes everything, so it goes to QA as it is.
 * POST { action: "waive", ruleId, reason }: the founder lets one rule through on this order (null = applies again).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send an action: format, submit or waive (with a reason of at least 5 letters).");
  const limited = await rateLimited(guard.session.userId, "formatting-run", 30, 60_000);
  if (limited) return limited;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const body = parsed.data;
    if (body.action === "waive") {
      if (guard.session.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the founder can let a rule through." }, { status: 403 });
      await waiveRule(project.id, body.ruleId, body.reason, { id: guard.session.userId, name: "Founder" });
    } else if (body.action === "submit") await submitFormattedCopy(project.id, guard.session.userId);
    else await formatOrder(project.id, body.fileId);
    return NextResponse.json({ ...(await formattingView(project.id)), founder: guard.session.role === "SUPER_ADMIN" });
  } catch (error) {
    return fail("POST /api/admin/projects/[id]/formatting", error);
  }
}
