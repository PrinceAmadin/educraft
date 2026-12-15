import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireAdminRoles } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { resolveGenerationProject } from "@/lib/generation/generate-chapter";
import { projectNotFound } from "@/lib/generation/route-helpers";
import { fileActionError } from "@/lib/files/route-errors";
import { deckScope } from "@/lib/presentation/deck-respond";
import { submitHqDraft } from "@/lib/services/hq-draft";
import { hqDraftSchema } from "@/lib/validations/deliverables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** POST { draft, read }: the founder or the COO read HQ's draft and sends it on as it is. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const guard = await requireAdminRoles(["COO"]);
  if (!guard.ok) return guard.response;
  const parsed = hqDraftSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Say which draft to send.");
  const limited = await rateLimited(guard.session.userId, "hq-draft", 10, 60_000);
  if (limited) return limited;
  try {
    const project = await resolveGenerationProject(params.id);
    if (!project) return projectNotFound();
    const holder = parsed.data.draft.kind === "deck" ? ((await deckScope(project.id))?.reportId ?? project.id) : project.id;
    return NextResponse.json(await submitHqDraft({ projectDbId: holder, draft: parsed.data.draft, read: parsed.data.read, actor: { userId: guard.session.userId, side: "ADMIN" } }), { status: 201 });
  } catch (error) {
    return fileActionError("POST /api/admin/projects/[id]/draft", error);
  }
}
