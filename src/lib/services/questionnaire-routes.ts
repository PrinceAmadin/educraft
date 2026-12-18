/**
 * The admin and worker questionnaire routes share one body: the guard differs
 * (COO/CEO are approvers, the assigned worker is the writer), the actions and
 * the answers do not.
 */

import { PDF_TEXT, requestedFormat } from "@/lib/documents/download-formats";
import { pdfDownloadResponse } from "@/lib/files/pdf-copies";
import { NextResponse } from "next/server";
import { serverError } from "@/lib/api";
import { UploadCheckError } from "@/lib/files/register";
import { StorageNotConfigured } from "@/lib/files/storage";
import { nudge } from "@/lib/generation/orchestrator";
import {
  approveAndSend,
  closeForm,
  getQuestionnaireCard,
  openForm,
  QuestionnaireError,
  questionnaireDocx,
  questionnaireResponsesSheet,
  recordSupervisor,
  redraftQuestionnaire,
  returnQuestionnaire,
  reviseQuestionnaire,
  saveQuestionnaire,
  startQuestionnaire,
  submitQuestionnaire,
  switchFormat,
  type QuestionnaireActorInfo,
} from "@/lib/services/questionnaire";
import type { QuestionnaireActionInput } from "@/lib/validations/questionnaire";

export function questionnaireErrorResponse(tag: string, error: unknown): NextResponse {
  if (error instanceof QuestionnaireError) {
    return NextResponse.json({ error: error.message, ...(error.problems.length ? { problems: error.problems } : {}) }, { status: error.status });
  }
  if (error instanceof UploadCheckError) return NextResponse.json({ error: error.message }, { status: 400 });
  if (error instanceof StorageNotConfigured) {
    console.error(`[${tag}] private file store is not configured:`, error.message);
    return NextResponse.json({ error: "Files aren't available right now. Tell an admin." }, { status: 503 });
  }
  return serverError(tag, error);
}

const NO_STORE = { "Cache-Control": "no-store" };

/** GET: the card, ?docx=1[&version=N] the Word file, or ?sheet=1 the responses so far. */
export async function questionnaireGet(req: Request, projectDbId: string, tag: string, userId: string): Promise<Response> {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get("sheet")) {
      const file = await questionnaireResponsesSheet(projectDbId);
      return new NextResponse(new Uint8Array(file.buffer), {
        headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.fileName.replace(/"/g, "")}"`, ...NO_STORE },
      });
    }
    if (url.searchParams.get("docx")) {
      const v = Number(url.searchParams.get("version"));
      const file = await questionnaireDocx(projectDbId, { version: Number.isInteger(v) && v > 0 ? v : undefined });
      if (requestedFormat(url.searchParams) === "pdf") {
        if (!file.approved) return NextResponse.json({ error: PDF_TEXT.notApproved, code: "PDF_NOT_APPROVED" }, { status: 409 });
        return await pdfDownloadResponse({ projectId: file.projectDbId, bytes: new Uint8Array(file.buffer), downloadAs: file.fileName, userId });
      }
      return new NextResponse(new Uint8Array(file.buffer), {
        headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.fileName.replace(/"/g, "")}"`, ...NO_STORE },
      });
    }
    return NextResponse.json({ card: await getQuestionnaireCard(projectDbId) }, { headers: NO_STORE });
  } catch (error) {
    return questionnaireErrorResponse(tag, error);
  }
}

export async function questionnairePost(projectDbId: string, actor: QuestionnaireActorInfo, b: QuestionnaireActionInput, tag: string): Promise<NextResponse> {
  try {
    let problems: string[] = [];
    let holdChanged = false;
    if (b.action === "start") await startQuestionnaire(projectDbId, actor, b.format);
    else if (b.action === "redraft") await redraftQuestionnaire(projectDbId, actor);
    else if (b.action === "save") problems = (await saveQuestionnaire(projectDbId, actor, b.content)).problems;
    else if (b.action === "revise") await reviseQuestionnaire(projectDbId, actor);
    else if (b.action === "submit") await submitQuestionnaire(projectDbId, actor);
    else if (b.action === "return") await returnQuestionnaire(projectDbId, actor, b.note);
    else if (b.action === "approve_send") await approveAndSend(projectDbId, actor);
    else if (b.action === "record") await recordSupervisor(projectDbId, actor, { action: b.answer, note: b.note });
    else if (b.action === "open") await openForm(projectDbId, actor, { targetResponses: b.targetResponses ?? null, closesAt: b.closesAt ? new Date(b.closesAt) : null });
    else if (b.action === "switch_format") holdChanged = (await switchFormat(projectDbId, actor, b.format)).holdChanged;
    else await closeForm(projectDbId, actor);
    // A settled questionnaire is what Chapter 3 was waiting for.
    if (b.action === "record" || b.action === "close" || holdChanged) await nudge(projectDbId).catch(() => {});
    return NextResponse.json({ card: await getQuestionnaireCard(projectDbId), problems }, { headers: NO_STORE });
  } catch (error) {
    return questionnaireErrorResponse(tag, error);
  }
}
