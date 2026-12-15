import { NextRequest, NextResponse } from "next/server";
import { badRequest, requireClient } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { findClientProject } from "@/lib/services/client-portal";
import {
  CorrectionError,
  addFileInput,
  addTextInput,
  ensureDraft,
  getClientCorrections,
  removeInput,
  sendSubmission,
} from "@/lib/services/corrections/intake";
import { clientCorrectionSchema } from "@/lib/validations/corrections";
import { answerQuestion } from "@/lib/services/corrections/decisions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/** GET: the client's supervisor corrections on their own project (the open draft and what they sent). */
export async function GET(_req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const project = await findClientProject(guard.scope, params.code);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  try {
    return NextResponse.json({ corrections: await getClientCorrections(project.id) }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse("GET", error);
  }
}

/**
 * POST { action }: start a draft, add a voice note / file (already uploaded with a
 * ticket for the draft) or a typed note, remove one, send, or answer a question
 * our team asked about one of the corrections. Answers with the
 * whole view so the page never drifts from the server.
 */
export async function POST(req: NextRequest, { params }: { params: { code: string } }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;
  const limited = await rateLimited(guard.scope.userId, "corrections-client", 120);
  if (limited) return limited;
  const parsed = clientCorrectionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid request");
  const project = await findClientProject(guard.scope, params.code);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const b = parsed.data;
  const userId = guard.scope.userId;
  try {
    let draftId: string | null = null;
    if (b.action === "start") draftId = await ensureDraft(project.id, userId);
    else if (b.action === "add_file") {
      await addFileInput(project.id, userId, { submissionId: b.submissionId, file: b.file, chapterHint: b.chapterHint, durationSec: b.durationSec, recorded: b.recorded });
    } else if (b.action === "add_note") await addTextInput(project.id, { submissionId: b.submissionId, text: b.text, chapterHint: b.chapterHint });
    else if (b.action === "remove") await removeInput(project.id, b.inputId);
    else if (b.action === "answer") await answerQuestion(project.id, b.itemId, b.answer);
    else await sendSubmission(project.id, userId, { submissionId: b.submissionId, note: b.note, chapterHint: b.chapterHint });
    return NextResponse.json({ corrections: await getClientCorrections(project.id), draftId }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse("POST", error);
  }
}

function errorResponse(method: string, error: unknown) {
  if (error instanceof CorrectionError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(`[${method} /api/client/projects/[code]/corrections]`, error);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
}
