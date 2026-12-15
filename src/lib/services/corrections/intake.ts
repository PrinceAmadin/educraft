import { db } from "@/lib/db";
import { checkUploadedFile, UploadCheckError, type UploadedFileInput } from "@/lib/files/register";
import { deleteStoredFile } from "@/lib/files/storage";
import {
  CORRECTION_FILE_CATEGORY,
  CORRECTION_TEXT,
  MAX_NOTE_CHARS,
  MAX_VOICE_SECONDS,
  addRefusal,
  chapterOptions,
  cleanChapterHint,
  correctionWindow,
  inputKindForFile,
  sendRefusal,
  type ChapterOption,
  type CorrectionInputKind,
  type CorrectionWindow,
} from "@/lib/corrections/rules";
import { getClientDocuments } from "@/lib/services/client-portal";
import { countRounds } from "@/lib/services/operations/supervisor-corrections";
import { writeProjectNote } from "@/lib/services/operations/project-ops";
import { notifyRole, notifyUsers } from "@/lib/services/notifications";
import { TransitionError, transitionProject } from "@/lib/services/projects";
import { startReading } from "./reading";

/**
 * Correction Arm, Phase 1 (10 Dec 2026): the client fills a DRAFT submission
 * on the Supervisor tab (voice notes, the marked Word file, photos, a PDF,
 * typed notes) and presses Send. Sending after delivery opens (or joins) a
 * supervisor-corrections round; the worker and the COO are told. Nothing is
 * fixed yet; since Phase 2 (14 Dec 2026) sending starts reading it (reading.ts).
 */

export class CorrectionError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

export interface CorrectionInputView {
  id: string;
  kind: CorrectionInputKind;
  fileName: string | null;
  fileId: string | null;
  text: string | null;
  chapterHint: number | null;
  durationSec: number | null;
  recorded: boolean;
  createdAt: string;
}

export interface CorrectionSubmissionView {
  id: string;
  status: "DRAFT" | "SENT";
  sentAt: string | null;
  roundNumber: number | null;
  inputs: CorrectionInputView[];
}

export interface ClientCorrectionsView {
  window: CorrectionWindow;
  chapters: ChapterOption[];
  draft: CorrectionSubmissionView | null;
  sent: CorrectionSubmissionView[];
  /** Phase 3: questions our team put to the client about a correction (unanswered first). */
  questions: ClientQuestionView[];
}

const inputSelect = {
  id: true,
  kind: true,
  text: true,
  chapterHint: true,
  durationSec: true,
  recorded: true,
  createdAt: true,
  file: { select: { id: true, fileName: true, deletedAt: true } },
} as const;

const submissionSelect = {
  id: true,
  status: true,
  sentAt: true,
  round: { select: { roundNumber: true } },
  inputs: { select: inputSelect, orderBy: { createdAt: "asc" as const } },
} as const;

type SubmissionRow = {
  id: string;
  status: string;
  sentAt: Date | null;
  round: { roundNumber: number } | null;
  inputs: {
    id: string;
    kind: string;
    text: string | null;
    chapterHint: number | null;
    durationSec: number | null;
    recorded: boolean;
    createdAt: Date;
    file: { id: string; fileName: string; deletedAt: Date | null } | null;
  }[];
};

function toView(row: SubmissionRow): CorrectionSubmissionView {
  return {
    id: row.id,
    status: row.status === "SENT" ? "SENT" : "DRAFT",
    sentAt: row.sentAt?.toISOString() ?? null,
    roundNumber: row.round?.roundNumber ?? null,
    inputs: row.inputs.map((i) => ({
      id: i.id,
      kind: i.kind as CorrectionInputKind,
      fileName: i.file && !i.file.deletedAt ? i.file.fileName : null,
      fileId: i.file && !i.file.deletedAt ? i.file.id : null,
      text: i.text,
      chapterHint: i.chapterHint,
      durationSec: i.durationSec,
      recorded: i.recorded,
      createdAt: i.createdAt.toISOString(),
    })),
  };
}

/** What the client has received (open in their Documents tab), the round count and the window. */
async function loadWindow(projectDbId: string): Promise<{ window: CorrectionWindow; received: number[] }> {
  const [project, docs, rounds] = await Promise.all([
    db.project.findUnique({ where: { id: projectDbId }, select: { status: true, topicStage: true } }),
    getClientDocuments(projectDbId),
    countRounds(db, projectDbId),
  ]);
  if (!project) throw new CorrectionError("Project not found", 404);
  const open = docs.filter((d) => d.state === "open");
  const received = open.filter((d) => d.chapter != null).map((d) => d.chapter as number);
  const window = correctionWindow({
    status: project.status,
    topicStage: project.topicStage != null,
    receivedChapters: received,
    receivedComplete: open.some((d) => d.isFinal),
    roundsSoFar: rounds,
  });
  return { window, received };
}

/** True when the client may upload correction files now (the upload route's context). */
export async function correctionsOpenFor(projectDbId: string): Promise<boolean> {
  return (await loadWindow(projectDbId)).window.open;
}

/** The draft's id, for the upload ticket's target (only a draft of this project). */
export async function draftIdForUpload(projectDbId: string, targetId: string): Promise<boolean> {
  const draft = await db.correctionSubmission.findFirst({ where: { id: targetId, projectId: projectDbId, status: "DRAFT" }, select: { id: true } });
  return Boolean(draft);
}

export async function getClientCorrections(projectDbId: string): Promise<ClientCorrectionsView> {
  const [{ window, received }, rows, questions] = await Promise.all([
    loadWindow(projectDbId),
    db.correctionSubmission.findMany({ where: { projectId: projectDbId }, select: submissionSelect, orderBy: { createdAt: "desc" }, take: 20 }),
    clientQuestions(projectDbId),
  ]);
  const views = rows.map(toView);
  return {
    window,
    chapters: chapterOptions(received),
    draft: views.find((v) => v.status === "DRAFT") ?? null,
    sent: views.filter((v) => v.status === "SENT"),
    questions,
  };
}

export interface ClientQuestionView {
  id: string;
  chapter: number | null;
  supervisorSaid: string;
  question: string;
  askedAt: string | null;
  answer: string | null;
  answeredAt: string | null;
}

/** The questions put to the client (open ones first), for their Corrections tab. */
export async function clientQuestions(projectDbId: string): Promise<ClientQuestionView[]> {
  const rows = await db.correctionItem.findMany({
    where: { submission: { projectId: projectDbId }, clientQuestion: { not: null } },
    select: { id: true, chapterNumber: true, supervisorSaid: true, clientQuestion: true, askedAt: true, clientAnswer: true, answeredAt: true },
    orderBy: { askedAt: "desc" },
    take: 40,
  });
  return rows
    .map((r) => ({
      id: r.id,
      chapter: r.chapterNumber,
      supervisorSaid: r.supervisorSaid,
      question: r.clientQuestion as string,
      askedAt: r.askedAt?.toISOString() ?? null,
      answer: r.clientAnswer,
      answeredAt: r.answeredAt?.toISOString() ?? null,
    }))
    .sort((a, b) => Number(Boolean(a.answer)) - Number(Boolean(b.answer)));
}


/** The project's one open draft, made on first use (only while corrections are open). */
export async function ensureDraft(projectDbId: string, userId: string): Promise<string> {
  const existing = await db.correctionSubmission.findFirst({ where: { projectId: projectDbId, status: "DRAFT" }, select: { id: true } });
  if (existing) return existing.id;
  const { window } = await loadWindow(projectDbId);
  if (!window.open) throw new CorrectionError(CORRECTION_TEXT.closed[window.reason], 403);
  const created = await db.correctionSubmission.create({ data: { projectId: projectDbId, createdById: userId }, select: { id: true } });
  return created.id;
}

async function openDraft(projectDbId: string, submissionId: string) {
  const draft = await db.correctionSubmission.findFirst({
    where: { id: submissionId, projectId: projectDbId },
    select: { id: true, status: true, _count: { select: { inputs: true } } },
  });
  if (!draft) throw new CorrectionError("Not found", 404);
  if (draft.status !== "DRAFT") throw new CorrectionError("These corrections were already sent. Start new ones.", 409);
  const tooMany = addRefusal(draft._count.inputs);
  if (tooMany) throw new CorrectionError(tooMany);
  return draft;
}

/** A voice note, Word file, photo or PDF the client uploaded with a ticket for this draft. */
export async function addFileInput(
  projectDbId: string,
  userId: string,
  input: { submissionId: string; file: UploadedFileInput; chapterHint: number | null; durationSec: number | null; recorded: boolean }
): Promise<void> {
  await openDraft(projectDbId, input.submissionId);
  const kind = inputKindForFile(input.file.fileName);
  if (!kind) throw new CorrectionError(CORRECTION_TEXT.wrongFile);
  if (kind === "VOICE" && input.durationSec != null && input.durationSec > MAX_VOICE_SECONDS + 5) throw new CorrectionError(CORRECTION_TEXT.tooLong);
  const { received } = await loadWindow(projectDbId);

  let checked;
  try {
    checked = await checkUploadedFile(input.file, { userId, projectDbId, purpose: "correction", targetId: input.submissionId });
  } catch (error) {
    if (error instanceof UploadCheckError) throw new CorrectionError(error.message);
    throw error;
  }
  try {
    await db.$transaction(async (tx) => {
      const file = await tx.projectFile.create({
        data: {
          projectId: projectDbId,
          fileName: checked.fileName,
          fileUrl: checked.url,
          fileSize: checked.size,
          fileType: checked.contentType,
          category: CORRECTION_FILE_CATEGORY,
          uploadedBy: userId,
          uploaderRole: "CLIENT",
          storage: "PRIVATE_BLOB",
          blobPathname: checked.pathname,
        },
        select: { id: true },
      });
      await tx.correctionInput.create({
        data: {
          submissionId: input.submissionId,
          kind,
          fileId: file.id,
          chapterHint: cleanChapterHint(input.chapterHint, received),
          durationSec: kind === "VOICE" && input.durationSec != null ? Math.max(0, Math.round(input.durationSec)) : null,
          recorded: kind === "VOICE" && input.recorded,
        },
      });
    });
  } catch (error) {
    await deleteStoredFile(checked.pathname).catch(() => {});
    throw error;
  }
}

/** A typed note. */
export async function addTextInput(projectDbId: string, input: { submissionId: string; text: string; chapterHint: number | null }): Promise<void> {
  await openDraft(projectDbId, input.submissionId);
  const text = input.text.trim().slice(0, MAX_NOTE_CHARS);
  if (!text) throw new CorrectionError(CORRECTION_TEXT.nothingToSend);
  const { received } = await loadWindow(projectDbId);
  await db.correctionInput.create({
    data: { submissionId: input.submissionId, kind: "TEXT", text, chapterHint: cleanChapterHint(input.chapterHint, received) },
  });
}

/** Take something out of a draft before sending (its stored file goes too). */
export async function removeInput(projectDbId: string, inputId: string): Promise<void> {
  const row = await db.correctionInput.findFirst({
    where: { id: inputId, submission: { projectId: projectDbId } },
    select: { id: true, submission: { select: { status: true } }, file: { select: { id: true, blobPathname: true } } },
  });
  if (!row) throw new CorrectionError("Not found", 404);
  if (row.submission.status !== "DRAFT") throw new CorrectionError("These corrections were already sent.", 409);
  await db.$transaction(async (tx) => {
    await tx.correctionInput.delete({ where: { id: row.id } });
    if (row.file) await tx.projectFile.update({ where: { id: row.file.id }, data: { deletedAt: new Date() } });
  });
  if (row.file?.blobPathname) await deleteStoredFile(row.file.blobPathname).catch(() => {});
}

function describeInputs(inputs: { kind: string; chapterHint: number | null }[]): string {
  const count = (k: string) => inputs.filter((i) => i.kind === k).length;
  const parts = [
    [count("VOICE"), "voice note"],
    [count("DOCUMENT"), "Word file"],
    [count("IMAGE"), "photo"],
    [count("PDF"), "PDF"],
    [count("TEXT"), "typed note"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, label]) => `${n} ${label}${n === 1 ? "" : "s"}`);
  const chapters = [...new Set(inputs.map((i) => i.chapterHint).filter((c): c is number => c != null))].sort((a, b) => a - b);
  return `${parts.join(", ")}${chapters.length ? ` (about Chapter ${chapters.join(", ")})` : ""}`;
}

/**
 * Send the draft. A typed note still in the box is added first. After delivery
 * this opens the next supervisor-corrections round (DELIVERED ->
 * SUPERVISOR_CORRECTIONS, the same move and guard the COO's button uses) or
 * joins the open one. The worker and the COO are told.
 */
export async function sendSubmission(
  projectDbId: string,
  userId: string,
  input: { submissionId: string; note: string; chapterHint: number | null }
): Promise<void> {
  const draft = await db.correctionSubmission.findFirst({
    where: { id: input.submissionId, projectId: projectDbId },
    select: { id: true, status: true, inputs: { select: { kind: true, chapterHint: true } } },
  });
  if (!draft) throw new CorrectionError("Not found", 404);
  if (draft.status !== "DRAFT") throw new CorrectionError("These corrections were already sent.", 409);
  const refusal = sendRefusal(draft.inputs.map((i) => ({ kind: i.kind as CorrectionInputKind })), input.note);
  if (refusal) throw new CorrectionError(refusal);
  const { window } = await loadWindow(projectDbId);
  if (!window.open) throw new CorrectionError(CORRECTION_TEXT.closed[window.reason], 403);

  if (input.note.trim()) await addTextInput(projectDbId, { submissionId: draft.id, text: input.note, chapterHint: input.chapterHint });
  const inputs = await db.correctionInput.findMany({ where: { submissionId: draft.id }, select: { kind: true, chapterHint: true } });
  const summary = describeInputs(inputs);

  // Claim the send first (a double tap sends once), then move the project if this opens a round.
  const claimed = await db.correctionSubmission.updateMany({ where: { id: draft.id, status: "DRAFT" }, data: { status: "SENT", sentAt: new Date() } });
  if (claimed.count !== 1) throw new CorrectionError("These corrections were already sent.", 409);

  try {
    if (window.opensRound) {
      await transitionProject(projectDbId, "SUPERVISOR_CORRECTIONS", { note: `Sent from the client's dashboard: ${summary}`, changedById: userId });
    }
    if (window.afterDelivery) {
      const round = await db.supervisorCorrection.findFirst({
        where: { projectId: projectDbId, status: "IN_PROGRESS" },
        orderBy: { roundNumber: "desc" },
        select: { id: true },
      });
      if (round) await db.correctionSubmission.update({ where: { id: draft.id }, data: { roundId: round.id } });
    }
  } catch (error) {
    await db.correctionSubmission.update({ where: { id: draft.id }, data: { status: "DRAFT", sentAt: null } }).catch(() => {});
    if (error instanceof TransitionError) throw new CorrectionError(error.message, 409);
    throw error;
  }

  // During writing the round note is not written by the transition, so write the timeline line here.
  if (!window.opensRound) {
    await writeProjectNote(db, projectDbId, {
      kind: "CORRECTION",
      authorType: "SYSTEM",
      content: `Supervisor corrections sent by the client from their dashboard: ${summary}.`,
    }).catch((e) => console.error("[corrections] project note", e));
  }
  await alertTeam(projectDbId, summary);
  // Phase 2: HQ reads what was sent in the background (never in this request).
  await startReading(draft.id).catch((e) => console.error("[corrections] could not start reading", e));
}

async function alertTeam(projectDbId: string, summary: string): Promise<void> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: { projectId: true, worker: { select: { userId: true } } },
  });
  if (!project) return;
  const message = `${project.projectId}: the client sent their supervisor's corrections (${summary}).`;
  await Promise.all([
    notifyUsers([project.worker?.userId], {
      title: "Supervisor corrections received",
      message,
      type: "warning",
      link: `/worker/projects/${project.projectId}`,
    }),
    // The COO runs corrections; the CEO watches from the project page (founder, 10 Dec 2026).
    notifyRole("COO", { title: "Supervisor corrections received", message, type: "warning", link: `/admin/projects/${project.projectId}` }),
  ]).catch((e) => console.error("[corrections] alerts", e));
}

/** Every submission on a project, for the worker's and the staff project pages (drafts left out). */
export async function listSentCorrections(projectDbId: string): Promise<CorrectionSubmissionView[]> {
  const rows = await db.correctionSubmission.findMany({
    where: { projectId: projectDbId, status: { not: "DRAFT" } },
    select: submissionSelect,
    orderBy: { sentAt: "desc" },
    take: 30,
  });
  return rows.map(toView);
}
