/**
 * Mode 2's questionnaire, written in HQ (9 Dec 2026, founder): the client no
 * longer brings their own instrument.
 *
 *   startQuestionnaire     writer or COO/CEO picks Printed / Online / Client's own; HQ drafts it
 *   saveQuestionnaire      hand edits (a draft overwrites its own version; after corrections, the next)
 *   reviseQuestionnaire    rewrite from the supervisor's corrections (a new version)
 *   submitQuestionnaire    writer → COO/CEO
 *   returnQuestionnaire    COO/CEO → writer, with a note
 *   approveAndSend         COO/CEO → client (the delivery clock stops)
 *   recordSupervisor       the client (or COO/CEO for them) says approved or sends corrections
 *   switchFormat           Printed ⇄ Online, same items (no new version, no new approval)
 *   openForm / closeForm   online: collect responses, then build the data sheet
 *   submitPublicResponse   one respondent at /q/<token>
 *
 * Rules are pure in src/lib/questionnaire/* (npm run check:questionnaire).
 * Chapter 3 waits for a settled questionnaire (questionnaireReady); the
 * approved instrument reaches Chapters 1, 3 and 4 and the report's annexures.
 */

import { randomBytes } from "node:crypto";
import type { Prisma, QuestionnaireFormat, QuestionnaireStatus } from "@prisma/client";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { waitUntil } from "@/lib/background";
import { putPrivateFile, deleteStoredFile } from "@/lib/files/storage";
import { checkUploadedFile, type UploadedFileInput } from "@/lib/files/register";
import { buildPrivatePath } from "@/lib/files/paths";
import { getApprovedBrief } from "@/lib/research/source-stage-actions";
import { notifyOperations, notifyUsers } from "@/lib/services/notifications";
import { notifyClient } from "@/lib/services/client-notify";
import { recordUpdate } from "@/lib/services/client-updates";
import { releaseClock, stopProjectClock } from "@/lib/services/data-pause";
import { hashDeviceSecret } from "@/lib/pro-bono";
import { normaliseContent, onlineWording, validateContent } from "@/lib/questionnaire/rules";
import { canDo, canSwitchFormat, clientVisible, switchEffects, type SwitchableFormat, questionnaireReady, questionnaireStopsClock, STATUS_TEXT, versionToWrite, type QuestionnaireAction, type QuestionnaireActor } from "@/lib/questionnaire/status";
import { buildDataSheet, dataSheetCsv, summariseResponses, validateResponse, type ResponseSummary } from "@/lib/questionnaire/responses";
import { previewSecret, readPreview, signPreview } from "@/lib/questionnaire/preview-link";
import { buildQuestionnaireDocx, questionnaireFileName } from "@/lib/questionnaire/build-docx";
import { draftQuestionnaire, reviseQuestionnaire as reviseWithClaude, type DraftContext } from "@/lib/questionnaire/drafter";
import { questionnairePromptText } from "@/lib/questionnaire/report-text";
import { CLIENT_TEXT, QUESTIONNAIRE_ERRORS, STAFF_TEXT } from "@/lib/questionnaire/copy";
import type { QuestionnaireContent } from "@/lib/questionnaire/types";

type Tx = Prisma.TransactionClient;

export const QUESTIONNAIRE_SUBSYSTEM = "questionnaire";
export const QUESTIONNAIRE_DATA_CATEGORY = "questionnaire_data";
export const QUESTIONNAIRE_CORRECTIONS_CATEGORY = "questionnaire_corrections";
/** One drafting call (Opus, one retry) must finish inside this; the lease then lapses and Try again works. */
const DRAFT_LEASE_MS = 8 * 60_000;
/** A slow link to the database must not cut a state change in half (the data pauses use the same). */
const TX = { timeout: 20_000, maxWait: 10_000 } as const;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class QuestionnaireError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 409,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

export interface QuestionnaireActorInfo {
  userId: string;
  name: string | null;
  kind: QuestionnaireActor;
}

async function projectFor(idOrCode: string) {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      specialInstructions: true,
      worker: { select: { userId: true } },
      client: { select: { fullName: true, faculty: true, department: true, level: true, university: { select: { name: true } } } },
      researchMode: { select: { modeNumber: true, isLocked: true, department: true } },
    },
  });
  if (!project) throw new QuestionnaireError("Project not found", 404);
  return project;
}
type ProjectRow = Awaited<ReturnType<typeof projectFor>>;

function isSurvey(p: ProjectRow): boolean {
  return p.researchMode?.modeNumber === 2;
}

async function rowFor(projectDbId: string) {
  return db.questionnaire.findUnique({ where: { projectId: projectDbId } });
}

function guard(action: QuestionnaireAction, q: { status: QuestionnaireStatus; format: QuestionnaireFormat }, actor: QuestionnaireActor) {
  const r = canDo(action, q, actor);
  if (!r.ok) throw new QuestionnaireError(r.reason, 403);
  return r.to;
}

async function draftContext(p: ProjectRow, format: "PRINTED" | "ONLINE"): Promise<DraftContext> {
  const brief = await getApprovedBrief(db, p.id).catch(() => {
    throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.needsObjectives, 409);
  });
  return {
    topic: p.projectTitle ?? "",
    aim: brief.aim,
    objectives: brief.objectives,
    department: p.researchMode?.department || p.client.department,
    faculty: p.client.faculty || null,
    university: p.client.university?.name ?? null,
    studentName: p.client.fullName,
    level: p.client.level || null,
    format,
    notes: p.specialInstructions,
  };
}

// ─── Starting and drafting ──────────────────────────────────────────────────

/**
 * Picks the format and, for Printed or Online, drafts version 1 in the
 * background (the card polls). The mode card must be approved: the
 * questionnaire is written from the approved objectives.
 */
export async function startQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo, format: QuestionnaireFormat): Promise<void> {
  const p = await projectFor(idOrCode);
  if (!isSurvey(p)) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notMode2, 409);
  if (!p.researchMode?.isLocked) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.needsObjectives, 409);
  const existing = await rowFor(p.id);
  if (existing && existing.format !== "CLIENT_SUPPLIED") throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.exists, 409);

  if (format === "CLIENT_SUPPLIED") {
    await db.questionnaire.upsert({
      where: { projectId: p.id },
      create: { projectId: p.id, format, status: "FINAL" },
      update: { format, status: "FINAL" },
    });
    return;
  }
  // Fails here, before anything is written, when the objectives are not approved.
  const ctx = await draftContext(p, format);
  const lease = new Date(Date.now() + DRAFT_LEASE_MS);
  const q = existing
    ? await db.questionnaire.update({ where: { id: existing.id }, data: { format, status: "DRAFT", draftingUntil: lease, draftError: null, currentVersion: 1 } })
    : await db.questionnaire.create({ data: { projectId: p.id, format, status: "DRAFT", draftingUntil: lease } });
  waitUntil(runDraft(q.id, lease, actor, () => draftQuestionnaire(ctx, { projectId: p.id, subsystem: QUESTIONNAIRE_SUBSYSTEM, step: "draft" }), "DRAFTED"));
}

/** Draft again after a failure (only while there is no version yet). */
export async function redraftQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo): Promise<void> {
  const p = await projectFor(idOrCode);
  const q = await rowFor(p.id);
  if (!q) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  if (q.format === "CLIENT_SUPPLIED") throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 409);
  const versions = await db.questionnaireVersion.count({ where: { questionnaireId: q.id } });
  if (versions > 0) throw new QuestionnaireError("It has already been written. Edit it, or rewrite it from corrections.", 409);
  guard("save", q, actor.kind);
  const ctx = await draftContext(p, q.format);
  const lease = await takeLease(q.id);
  waitUntil(runDraft(q.id, lease, actor, () => draftQuestionnaire(ctx, { projectId: p.id, subsystem: QUESTIONNAIRE_SUBSYSTEM, step: "draft" }), "DRAFTED"));
}

async function takeLease(questionnaireId: string): Promise<Date> {
  const now = new Date();
  const lease = new Date(now.getTime() + DRAFT_LEASE_MS);
  const taken = await db.questionnaire.updateMany({
    where: { id: questionnaireId, OR: [{ draftingUntil: null }, { draftingUntil: { lt: now } }] },
    data: { draftingUntil: lease, draftError: null },
  });
  if (taken.count === 0) throw new QuestionnaireError("It is already being written. Wait a minute.", 409);
  return lease;
}

async function runDraft(
  questionnaireId: string,
  lease: Date,
  actor: QuestionnaireActorInfo,
  write: () => Promise<QuestionnaireContent>,
  origin: "DRAFTED" | "REVISED",
  resolveCorrections: string[] = [],
): Promise<void> {
  let projectCode = "";
  try {
    const content = await write();
    await db.$transaction(
      async (tx: Tx) => {
        const q = await tx.questionnaire.findUniqueOrThrow({ where: { id: questionnaireId }, include: { project: { select: { projectId: true } } } });
        projectCode = q.project.projectId;
        if (!q.draftingUntil || q.draftingUntil.getTime() !== lease.getTime()) return; // superseded
        const version = origin === "DRAFTED" && q.status === "DRAFT" ? q.currentVersion : versionToWrite(q);
        await tx.questionnaireVersion.upsert({
          where: { questionnaireId_version: { questionnaireId, version } },
          create: { questionnaireId, version, content: content as unknown as Prisma.InputJsonValue, origin, createdById: actor.userId, createdByName: actor.name },
          update: { content: content as unknown as Prisma.InputJsonValue, origin, createdById: actor.userId, createdByName: actor.name },
        });
        await tx.questionnaire.update({ where: { id: questionnaireId }, data: { currentVersion: version, status: "DRAFT", draftingUntil: null, draftError: null } });
        if (resolveCorrections.length) await tx.questionnaireCorrection.updateMany({ where: { id: { in: resolveCorrections } }, data: { resolvedAt: new Date() } });
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[questionnaire] could not write it", questionnaireId, error);
    const failed = await db.questionnaire.updateMany({ where: { id: questionnaireId, draftingUntil: lease }, data: { draftingUntil: null, draftError: message.slice(0, 500) } });
    if (failed.count === 1) {
      const q = await db.questionnaire.findUnique({ where: { id: questionnaireId }, select: { project: { select: { projectId: true } } } });
      projectCode = q?.project.projectId ?? projectCode;
      await notifyUsers([actor.userId], { title: "Questionnaire could not be written", message: `${projectCode}: ${message.slice(0, 200)} Try again from the project.`, type: "warning", link: `/admin/projects/${projectCode}?tab=report` }).catch(() => {});
    }
  }
}

// ─── Editing, submitting, approving ─────────────────────────────────────────

async function loadForAction(idOrCode: string) {
  const p = await projectFor(idOrCode);
  const q = await rowFor(p.id);
  if (!q) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  if (q.draftingUntil && q.draftingUntil > new Date()) throw new QuestionnaireError("It is being written right now. Wait a minute.", 409);
  return { p, q };
}

async function currentContent(questionnaireId: string, version: number): Promise<QuestionnaireContent | null> {
  const v = await db.questionnaireVersion.findUnique({ where: { questionnaireId_version: { questionnaireId, version } }, select: { content: true } });
  return v ? normaliseContent(v.content) : null;
}

/** Saves hand edits. Problems are returned, not refused: a half-finished draft may be saved; submitting checks it all. */
export async function saveQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo, raw: unknown): Promise<{ problems: string[]; version: number }> {
  const { p, q } = await loadForAction(idOrCode);
  guard("save", q, actor.kind);
  const brief = await getApprovedBrief(db, p.id).catch(() => null);
  const check = validateContent(raw, brief ? { objectives: brief.objectives } : null);
  const version = versionToWrite(q);
  await db.$transaction(async (tx: Tx) => {
    const moved = await tx.questionnaire.updateMany({ where: { id: q.id, status: q.status, currentVersion: q.currentVersion }, data: { status: "DRAFT", currentVersion: version } });
    if (moved.count === 0) throw new QuestionnaireError("Someone else changed it a moment ago. Refresh the page.", 409);
    await tx.questionnaireVersion.upsert({
      where: { questionnaireId_version: { questionnaireId: q.id, version } },
      create: { questionnaireId: q.id, version, content: check.content as unknown as Prisma.InputJsonValue, origin: "EDITED", createdById: actor.userId, createdByName: actor.name },
      update: { content: check.content as unknown as Prisma.InputJsonValue, origin: "EDITED", createdById: actor.userId, createdByName: actor.name },
    });
  }, TX);
  return { problems: check.ok ? [] : check.problems, version };
}

/** Rewrites it from every open correction (the supervisor's and the COO's), as the next version. */
export async function reviseQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  guard("revise", q, actor.kind);
  const open = await db.questionnaireCorrection.findMany({ where: { questionnaireId: q.id, resolvedAt: null }, orderBy: { createdAt: "asc" } });
  const notes = [...open.map((c) => (c.fromRole === "CLIENT" ? `Supervisor: ${c.note}` : `Reviewer: ${c.note}`)), ...(q.returnNote && !open.some((c) => c.note === q.returnNote) ? [`Reviewer: ${q.returnNote}`] : [])];
  if (notes.length === 0) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.noCorrections, 409);
  const current = await currentContent(q.id, q.currentVersion);
  if (!current) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  const ctx = await draftContext(p, q.format === "ONLINE" ? "ONLINE" : "PRINTED");
  const lease = await takeLease(q.id);
  waitUntil(
    runDraft(q.id, lease, actor, () => reviseWithClaude({ ...ctx, current, corrections: notes }, { projectId: p.id, subsystem: QUESTIONNAIRE_SUBSYSTEM, step: "revise" }), "REVISED", open.map((c) => c.id)),
  );
}

export async function submitQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  guard("submit", q, actor.kind);
  const content = await currentContent(q.id, q.currentVersion);
  const brief = await getApprovedBrief(db, p.id).catch(() => null);
  const check = validateContent(content, brief ? { objectives: brief.objectives } : null);
  if (!check.ok) throw new QuestionnaireError(check.problems[0], 400, check.problems);
  const moved = await db.questionnaire.updateMany({ where: { id: q.id, status: "DRAFT" }, data: { status: "SUBMITTED", submittedAt: new Date(), returnNote: null } });
  if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
  if (actor.kind === "writer") {
    await notifyOperations({ title: "Questionnaire to approve", message: `${p.projectId}: the specialist submitted the questionnaire. Approve it and send it to the client, or send it back.`, type: "info", link: `/admin/projects/${p.projectId}?tab=report` }).catch(() => {});
  }
}

export async function returnQuestionnaire(idOrCode: string, actor: QuestionnaireActorInfo, note: string): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  guard("return", q, actor.kind);
  const text = note.trim().slice(0, 2000);
  if (!text) throw new QuestionnaireError("Say what to change.", 400);
  await db.$transaction(async (tx: Tx) => {
    const moved = await tx.questionnaire.updateMany({ where: { id: q.id, status: "SUBMITTED" }, data: { status: "DRAFT", returnNote: text } });
    if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
    await tx.questionnaireCorrection.create({ data: { questionnaireId: q.id, version: q.currentVersion, fromRole: "STAFF", note: text, createdById: actor.userId } });
  }, TX);
  if (p.worker?.userId) await notifyUsers([p.worker.userId], { title: "Questionnaire sent back", message: `${p.projectId}: ${text.slice(0, 200)}`, type: "warning", link: `/worker/projects/${p.projectId}?tab=report` }).catch(() => {});
}

/** COO/CEO: the client receives it (bell, email, feed) and the delivery clock stops. */
export async function approveAndSend(idOrCode: string, actor: QuestionnaireActorInfo): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  guard("approve_send", q, actor.kind);
  const now = new Date();
  await db.$transaction(async (tx: Tx) => {
    const moved = await tx.questionnaire.updateMany({
      where: { id: q.id, status: "SUBMITTED" },
      data: { status: "SENT", approvedById: actor.userId, approvedByName: actor.name, approvedAt: now, sentAt: now, clockPausedAt: q.clockPausedAt ?? now },
    });
    if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
    await recordUpdate(tx, {
      projectId: p.id,
      kind: "REQUEST",
      title: "Your questionnaire is ready for your supervisor",
      body: CLIENT_TEXT.intro,
      dedupeKey: `questionnaire-sent:${q.id}:${q.currentVersion}`,
    });
  }, TX);
  await stopProjectClock(p.id, q.clockPausedAt ?? now);
  await notifyClient(p.id, {
    title: "Your questionnaire is ready",
    message: "Show it to your supervisor, then tell us if they approved it or want changes.",
    type: "info",
    email: { kind: "questionnaire", heading: "Your questionnaire is ready", lines: ["Your study's questionnaire is ready. Download it from your project page and show it to your supervisor.", "Then tell us on the same page whether they approved it or asked for changes."], ctaLabel: "Open my project" },
  });
}

/** Ends the questionnaire's stop of the delivery clock: the dates move on by the days it waited. */
async function settleClock(tx: Tx, q: { id: string; projectId: string; clockPausedAt: Date | null }, now: Date): Promise<void> {
  if (!q.clockPausedAt) return;
  await releaseClock(tx, q.projectId, q.clockPausedAt, now);
  await tx.questionnaire.update({ where: { id: q.id }, data: { clockPausedAt: null } });
}

export interface SupervisorAnswer {
  action: "approved" | "changes";
  note?: string;
  /** A marked-up copy the client uploaded (already registered as a ProjectFile). */
  fileId?: string | null;
}

/** The supervisor's answer, from the client or recorded for them by the COO/CEO. */
export async function recordSupervisor(idOrCode: string, actor: QuestionnaireActorInfo, answer: SupervisorAnswer): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  const now = new Date();
  if (answer.action === "approved") {
    guard("client_approve", q, actor.kind);
    await db.$transaction(async (tx: Tx) => {
      const moved = await tx.questionnaire.updateMany({ where: { id: q.id, status: "SENT" }, data: { status: "FINAL", clientConfirmedAt: now } });
      if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
      // Printed: settled now. Online: the clock keeps waiting through the collection, until the form closes.
      if (q.format === "PRINTED") await settleClock(tx, q, now);
    }, TX);
    const who = p.worker?.userId;
    const msg = q.format === "ONLINE" ? `${p.projectId}: the supervisor approved the questionnaire. Open the form so respondents can answer.` : `${p.projectId}: the supervisor approved the questionnaire. Chapter 3 can now be written.`;
    if (who) await notifyUsers([who], { title: "Questionnaire approved", message: msg, type: "success", link: `/worker/projects/${p.projectId}?tab=report` }).catch(() => {});
    await notifyOperations({ title: "Questionnaire approved", message: msg, type: "success", link: `/admin/projects/${p.projectId}?tab=report` }).catch(() => {});
    return;
  }
  guard("client_changes", q, actor.kind);
  const note = (answer.note ?? "").trim().slice(0, 4000);
  if (!note && !answer.fileId) throw new QuestionnaireError(CLIENT_TEXT.changesNote, 400);
  await db.$transaction(async (tx: Tx) => {
    const moved = await tx.questionnaire.updateMany({ where: { id: q.id, status: "SENT" }, data: { status: "CORRECTIONS" } });
    if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
    await tx.questionnaireCorrection.create({
      data: { questionnaireId: q.id, version: q.currentVersion, fromRole: "CLIENT", note: note || "See the marked-up copy.", fileId: answer.fileId ?? null, createdById: actor.userId },
    });
  }, TX);
  const msg = `${p.projectId}: the supervisor asked for changes to the questionnaire.`;
  if (p.worker?.userId) await notifyUsers([p.worker.userId], { title: "Questionnaire corrections", message: msg, type: "warning", link: `/worker/projects/${p.projectId}?tab=report` }).catch(() => {});
  await notifyOperations({ title: "Questionnaire corrections", message: msg, type: "warning", link: `/admin/projects/${p.projectId}?tab=report` }).catch(() => {});
}

// ─── Printed ⇄ Online ────────────────────────────────────────────────────────

async function switchFacts(q: { id: string; projectId: string; draftingUntil: Date | null }) {
  const [responses, pauses] = await Promise.all([
    db.questionnaireResponse.count({ where: { questionnaireId: q.id } }),
    db.pipelinePause.count({ where: { projectId: q.projectId, status: { not: "CANCELLED" } } }),
  ]);
  return { drafting: Boolean(q.draftingUntil && q.draftingUntil > new Date()), responses, dataRequested: pauses > 0 };
}

/**
 * Turns a questionnaire HQ wrote into an online form, or back into a printed
 * one. The items stay as they are, so the version and the supervisor's
 * approval stand; only what happens after approval changes (and the delivery
 * clock and Chapter 3's hold with it). Returns whether the report's hold moved.
 */
export async function switchFormat(idOrCode: string, actor: QuestionnaireActorInfo, to: SwitchableFormat): Promise<{ holdChanged: boolean }> {
  const p = await projectFor(idOrCode);
  const q = await rowFor(p.id);
  if (!q) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  const check = canSwitchFormat(q, to, actor.kind, await switchFacts(q));
  if (!check.ok) throw new QuestionnaireError(check.reason, 409);
  const fx = switchEffects(q, to);
  const now = new Date();
  await db.$transaction(async (tx: Tx) => {
    const moved = await tx.questionnaire.updateMany({
      where: { id: q.id, format: q.format, status: q.status },
      data: {
        format: to,
        status: fx.status,
        ...(fx.clearLink ? { publicToken: null, openedAt: null, closesAt: null, targetResponses: null } : {}),
        ...(fx.pauseClock ? { clockPausedAt: q.clockPausedAt ?? now } : {}),
      },
    });
    if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
    // An answer that came in a moment ago keeps the form as it was.
    if (q.status === "COLLECTING" && (await tx.questionnaireResponse.count({ where: { questionnaireId: q.id } })) > 0) {
      throw new QuestionnaireError("Someone has just answered the form. Refresh the page.", 409);
    }
    if (fx.settleClock) await settleClock(tx, q, now);
    if (clientVisible(q)) {
      await recordUpdate(tx, {
        projectId: p.id,
        kind: "REQUEST",
        title: to === "ONLINE" ? CLIENT_TEXT.nowOnlineTitle : CLIENT_TEXT.nowPrintedTitle,
        body: to === "ONLINE" ? CLIENT_TEXT.nowOnline : CLIENT_TEXT.nowPrinted,
        dedupeKey: `questionnaire-format:${q.id}:${to}:${now.getTime()}`,
      });
    }
  }, TX);
  if (fx.pauseClock) await stopProjectClock(p.id, q.clockPausedAt ?? now);
  if (clientVisible(q)) {
    await notifyClient(p.id, {
      title: to === "ONLINE" ? CLIENT_TEXT.nowOnlineTitle : CLIENT_TEXT.nowPrintedTitle,
      message: to === "ONLINE" ? CLIENT_TEXT.nowOnline : CLIENT_TEXT.nowPrinted,
      type: "info",
    }).catch(() => {});
  }
  const after = { status: fx.status, format: to as QuestionnaireFormat };
  return { holdChanged: questionnaireReady(q) !== questionnaireReady(after) };
}

// ─── Online form ────────────────────────────────────────────────────────────

export async function openForm(idOrCode: string, actor: QuestionnaireActorInfo, opts: { targetResponses: number | null; closesAt: Date | null }): Promise<{ token: string }> {
  const { q } = await loadForAction(idOrCode);
  guard("open", q, actor.kind);
  if (opts.closesAt && opts.closesAt.getTime() <= Date.now()) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.closesAt, 400);
  const token = q.publicToken ?? randomBytes(18).toString("base64url");
  const moved = await db.questionnaire.updateMany({
    where: { id: q.id, status: "FINAL" },
    data: { status: "COLLECTING", publicToken: token, openedAt: new Date(), targetResponses: opts.targetResponses, closesAt: opts.closesAt },
  });
  if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
  return { token };
}

/** Closes the form: no more answers, the data sheet is stored, the clock moves on, Chapter 3 may start. */
export async function closeForm(idOrCode: string, actor: QuestionnaireActorInfo): Promise<void> {
  const { p, q } = await loadForAction(idOrCode);
  guard("close", q, actor.kind);
  const count = await db.questionnaireResponse.count({ where: { questionnaireId: q.id } });
  if (count === 0) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.noResponses, 409);
  const sheet = await dataSheetFor(q.id, q.currentVersion);
  const pathname = buildPrivatePath({ projectDbId: p.id, purpose: "data", targetId: q.id, random: randomBytes(12).toString("hex"), ext: "xlsx" });
  const { url } = await putPrivateFile(pathname, sheet.bytes, XLSX);
  const now = new Date();
  try {
    await db.$transaction(async (tx: Tx) => {
      const file = await tx.projectFile.create({
        data: {
          projectId: p.id,
          fileName: `Questionnaire responses - ${p.projectId}.xlsx`,
          fileUrl: url,
          fileSize: sheet.bytes.byteLength,
          fileType: XLSX,
          category: QUESTIONNAIRE_DATA_CATEGORY,
          uploadedBy: actor.userId,
          uploaderRole: "SYSTEM",
          storage: "PRIVATE_BLOB",
          blobPathname: pathname,
          extractedText: sheet.csv,
        },
        select: { id: true },
      });
      const moved = await tx.questionnaire.updateMany({ where: { id: q.id, status: "COLLECTING" }, data: { status: "CLOSED", closedAt: now, dataFileId: file.id } });
      if (moved.count === 0) throw new QuestionnaireError("It has moved on. Refresh the page.", 409);
      await settleClock(tx, q, now);
    }, TX);
  } catch (error) {
    await deleteStoredFile(pathname).catch(() => {});
    throw error;
  }
}

async function dataSheetFor(questionnaireId: string, version: number): Promise<{ bytes: Uint8Array; csv: string; rows: number }> {
  const [content, responses] = await Promise.all([
    currentContent(questionnaireId, version),
    db.questionnaireResponse.findMany({ where: { questionnaireId, version }, orderBy: { submittedAt: "asc" }, select: { answers: true, submittedAt: true } }),
  ]);
  if (!content) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  const sheet = buildDataSheet(content, responses);
  const wb = new ExcelJS.Workbook();
  const data = wb.addWorksheet("Responses");
  sheet.rows.forEach((r) => data.addRow(r));
  data.getRow(1).font = { bold: true };
  const book = wb.addWorksheet("Codebook");
  book.addRow(["Code", "Question", "Values"]).font = { bold: true };
  sheet.columns.forEach((c) => book.addRow([c.code, c.question, c.values]));
  book.getColumn(2).width = 70;
  book.getColumn(3).width = 60;
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  return { bytes, csv: dataSheetCsv(sheet), rows: responses.length };
}

/** The responses so far as an Excel sheet (staff), at any time once someone has answered. */
export async function questionnaireResponsesSheet(idOrCode: string): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
  const p = await projectFor(idOrCode);
  const q = await rowFor(p.id);
  if (!q || q.format === "CLIENT_SUPPLIED") throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  const n = await db.questionnaireResponse.count({ where: { questionnaireId: q.id, version: q.currentVersion } });
  if (n === 0) throw new QuestionnaireError("No one has answered the form yet.", 404);
  const sheet = await dataSheetFor(q.id, q.currentVersion);
  return { buffer: Buffer.from(sheet.bytes), fileName: `Questionnaire responses - ${p.projectId}.xlsx`, contentType: XLSX };
}

/**
 * When the report pauses for data after Chapter 3 on a project whose online
 * form has closed, the responses ARE the data: the pause is EduCraft's to
 * supply (the client is not asked) and the sheet is attached to it as a fresh
 * file. Called by openDataPause.
 */
export async function onlineDataForPause(projectDbId: string): Promise<boolean> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { format: true, status: true } });
  return q?.format === "ONLINE" && q.status === "CLOSED";
}

export async function attachOnlineDataToPause(projectDbId: string, pauseId: string): Promise<void> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { id: true, format: true, status: true, currentVersion: true } });
  if (!q || q.format !== "ONLINE" || q.status !== "CLOSED") return;
  const already = await db.projectFile.count({ where: { pauseId, deletedAt: null, uploaderRole: "SYSTEM" } });
  if (already > 0) return;
  const project = await db.project.findUniqueOrThrow({ where: { id: projectDbId }, select: { projectId: true } });
  const sheet = await dataSheetFor(q.id, q.currentVersion);
  const pathname = buildPrivatePath({ projectDbId, purpose: "data", targetId: pauseId, random: randomBytes(12).toString("hex"), ext: "xlsx" });
  const { url } = await putPrivateFile(pathname, sheet.bytes, XLSX);
  try {
    await db.projectFile.create({
      data: {
        projectId: projectDbId,
        fileName: `Questionnaire responses - ${project.projectId}.xlsx`,
        fileUrl: url,
        fileSize: sheet.bytes.byteLength,
        fileType: XLSX,
        category: "data_upload",
        uploadedBy: null,
        uploaderRole: "SYSTEM",
        storage: "PRIVATE_BLOB",
        blobPathname: pathname,
        pauseId,
        extractedText: sheet.csv,
      },
    });
  } catch (error) {
    await deleteStoredFile(pathname).catch(() => {});
    throw error;
  }
}

// ─── The public form ────────────────────────────────────────────────────────

export interface PublicFormView {
  state: "open" | "closed" | "missing";
  title?: string;
  content?: QuestionnaireContent;
}

/** The content as a respondent reads it on a phone (the printed wording adapted, display only). */
function phoneContent(content: QuestionnaireContent): QuestionnaireContent {
  return {
    ...content,
    instruction: onlineWording(content.instruction),
    sections: content.sections.map((sec) => ({ ...sec, instruction: sec.instruction ? onlineWording(sec.instruction) : sec.instruction })),
  };
}

/** The signed preview address of one version (null when the server has no secret to sign with). */
function previewPath(questionnaireId: string, version: number): string | null {
  const secret = previewSecret();
  return secret ? `/q/preview/${signPreview(secret, questionnaireId, version)}` : null;
}

/**
 * The preview: the version the link names, exactly as respondents will see it.
 * Works before the form opens and while it collects; stops once the
 * questionnaire is printed. Nothing answered in a preview is ever saved.
 */
export async function getPreviewForm(token: string): Promise<PublicFormView> {
  const secret = previewSecret();
  const link = secret ? readPreview(secret, token) : null;
  if (!link) return { state: "missing" };
  const q = await db.questionnaire.findUnique({ where: { id: link.questionnaireId }, select: { id: true, format: true } });
  if (!q) return { state: "missing" };
  if (q.format !== "ONLINE") return { state: "closed" };
  const content = await currentContent(q.id, link.version);
  if (!content) return { state: "missing" };
  return { state: "open", title: content.title, content: phoneContent(content) };
}

export async function getPublicForm(token: string): Promise<PublicFormView> {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return { state: "missing" };
  const q = await db.questionnaire.findUnique({ where: { publicToken: token }, select: { id: true, status: true, currentVersion: true, closesAt: true } });
  if (!q) return { state: "missing" };
  if (q.status !== "COLLECTING" || (q.closesAt && q.closesAt < new Date())) return { state: "closed" };
  const content = await currentContent(q.id, q.currentVersion);
  if (!content) return { state: "missing" };
  return { state: "open", title: content.title, content: phoneContent(content) };
}

export type PublicSubmitResult = { ok: true } | { ok: false; reason: "missing" | "closed" | "duplicate" | "invalid"; problems?: string[] };

export async function submitPublicResponse(token: string, raw: Record<string, unknown>, deviceSecret: string | null): Promise<PublicSubmitResult> {
  const view = await getPublicForm(token);
  if (view.state !== "open" || !view.content) return { ok: false, reason: view.state === "closed" ? "closed" : "missing" };
  const q = await db.questionnaire.findUniqueOrThrow({ where: { publicToken: token }, select: { id: true, currentVersion: true } });
  const check = validateResponse(view.content, raw);
  if (!check.ok) return { ok: false, reason: "invalid", problems: check.problems };
  const deviceHash = deviceSecret && /^[A-Za-z0-9_-]{16,80}$/.test(deviceSecret) ? hashDeviceSecret(`${q.id}:${deviceSecret}`) : null;
  try {
    await db.questionnaireResponse.create({ data: { questionnaireId: q.id, version: q.currentVersion, answers: check.answers as Prisma.InputJsonValue, deviceHash } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return { ok: false, reason: "duplicate" };
    throw error;
  }
  return { ok: true };
}

// ─── What the pipeline reads ────────────────────────────────────────────────

/** Whether Chapter 3 may start (no questionnaire, or the client's own, never holds). */
export async function questionnaireIsReady(projectDbId: string): Promise<boolean> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { status: true, format: true } });
  return questionnaireReady(q);
}

/** The approved instrument as the chapters read it; undefined when HQ wrote none or it is not settled. */
export async function questionnaireForChapters(projectDbId: string, objectives: string[]): Promise<string | undefined> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { id: true, status: true, format: true, currentVersion: true } });
  if (!q || q.format === "CLIENT_SUPPLIED" || !questionnaireReady(q)) return undefined;
  const content = await currentContent(q.id, q.currentVersion);
  return content ? questionnairePromptText(content, q.format, objectives) : undefined;
}

/** The settled instrument for the report's annexures (null when there is none). */
export async function questionnaireForAnnexures(projectDbId: string): Promise<QuestionnaireContent | null> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { id: true, status: true, format: true, currentVersion: true } });
  if (!q || q.format === "CLIENT_SUPPLIED" || !questionnaireReady(q)) return null;
  return currentContent(q.id, q.currentVersion);
}

// ─── Downloads and views ────────────────────────────────────────────────────

/** `approved` (format picker): the version the client was sent, once EduCraft approved and sent it; only that is offered as PDF. */
export async function questionnaireDocx(idOrCode: string, opts: { version?: number; forClient?: boolean }): Promise<{ buffer: Buffer; fileName: string; contentType: string; projectDbId: string; approved: boolean }> {
  const p = await projectFor(idOrCode);
  const q = await rowFor(p.id);
  if (!q || q.format === "CLIENT_SUPPLIED") throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  if (opts.forClient && !clientVisible(q)) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  // The client gets the version that was sent: after corrections a newer draft may exist.
  const version = opts.forClient ? await sentVersion(q) : (opts.version ?? q.currentVersion);
  const content = await currentContent(q.id, version);
  if (!content) throw new QuestionnaireError(QUESTIONNAIRE_ERRORS.notFound, 404);
  const approved = clientVisible(q) && (opts.forClient === true || version === (await sentVersion(q)));
  return { buffer: await buildQuestionnaireDocx(content), fileName: questionnaireFileName(p.projectTitle ?? p.projectId, version), contentType: DOCX, projectDbId: p.id, approved };
}

/** The version the client was last sent: the current one unless a newer draft is being written after corrections. */
async function sentVersion(q: { id: string; status: QuestionnaireStatus; currentVersion: number }): Promise<number> {
  if (q.status !== "DRAFT" && q.status !== "SUBMITTED") return q.currentVersion;
  const last = await db.questionnaireCorrection.findFirst({ where: { questionnaireId: q.id, fromRole: "CLIENT" }, orderBy: { createdAt: "desc" }, select: { version: true } });
  return last?.version ?? q.currentVersion;
}

export interface QuestionnaireCardView {
  eligible: boolean;
  /** Why it cannot start yet (mode, objectives). */
  blocker: string | null;
  objectives: string[];
  questionnaire: null | {
    format: QuestionnaireFormat;
    status: QuestionnaireStatus;
    statusText: string;
    currentVersion: number;
    drafting: boolean;
    draftError: string | null;
    returnNote: string | null;
    content: QuestionnaireContent | null;
    versions: { version: number; origin: string; by: string | null; at: string }[];
    corrections: { id: string; version: number; fromRole: string; note: string; fileId: string | null; resolved: boolean; at: string }[];
    responses: number;
    targetResponses: number | null;
    closesAt: string | null;
    publicPath: string | null;
    holdsChapter3: boolean;
    clockStopped: boolean;
    /** The other format it may switch to now, or why not (null for the client's own). */
    switchTo: SwitchableFormat | null;
    switchRefusal: string | null;
    /** The online form to try before (and while) it collects: nothing answered there is saved. */
    previewPath: string | null;
    /** What the answers so far say, question by question (null until someone answers). */
    summary: ResponseSummary | null;
  };
}

export async function getQuestionnaireCard(idOrCode: string): Promise<QuestionnaireCardView> {
  const p = await projectFor(idOrCode);
  const eligible = isSurvey(p);
  const brief = p.researchMode?.isLocked ? await getApprovedBrief(db, p.id).catch(() => null) : null;
  const blocker = !eligible ? STAFF_TEXT.notMode2 : !brief ? STAFF_TEXT.needsObjectives : null;
  const q = await db.questionnaire.findUnique({
    where: { projectId: p.id },
    include: {
      versions: { orderBy: { version: "desc" }, select: { version: true, origin: true, createdByName: true, updatedAt: true } },
      corrections: { orderBy: { createdAt: "asc" } },
      _count: { select: { responses: true } },
    },
  });
  if (!q) return { eligible, blocker, objectives: brief?.objectives ?? [], questionnaire: null };
  const switchTo: SwitchableFormat | null = q.format === "PRINTED" ? "ONLINE" : q.format === "ONLINE" ? "PRINTED" : null;
  const switchCheck = switchTo ? canSwitchFormat(q, switchTo, "approver", await switchFacts(q)) : null;
  const content = q.format === "CLIENT_SUPPLIED" ? null : await currentContent(q.id, q.currentVersion);
  const summary =
    content && q._count.responses > 0
      ? summariseResponses(content, await db.questionnaireResponse.findMany({ where: { questionnaireId: q.id, version: q.currentVersion }, orderBy: { submittedAt: "asc" }, select: { answers: true } }))
      : null;
  return {
    eligible,
    blocker,
    objectives: brief?.objectives ?? [],
    questionnaire: {
      format: q.format,
      status: q.status,
      statusText: STATUS_TEXT[q.status],
      currentVersion: q.currentVersion,
      drafting: Boolean(q.draftingUntil && q.draftingUntil > new Date()),
      draftError: q.draftError,
      returnNote: q.returnNote,
      content,
      versions: q.versions.map((v) => ({ version: v.version, origin: v.origin, by: v.createdByName, at: v.updatedAt.toISOString() })),
      corrections: q.corrections.map((c) => ({ id: c.id, version: c.version, fromRole: c.fromRole, note: c.note, fileId: c.fileId, resolved: Boolean(c.resolvedAt), at: c.createdAt.toISOString() })),
      responses: q._count.responses,
      targetResponses: q.targetResponses,
      closesAt: q.closesAt?.toISOString() ?? null,
      publicPath: q.publicToken ? `/q/${q.publicToken}` : null,
      holdsChapter3: !questionnaireReady(q),
      clockStopped: questionnaireStopsClock(q),
      switchTo,
      switchRefusal: switchCheck && !switchCheck.ok ? switchCheck.reason : null,
      previewPath: q.format === "ONLINE" && content ? previewPath(q.id, q.currentVersion) : null,
      summary,
    },
  };
}

export interface ClientQuestionnaireView {
  status: QuestionnaireStatus;
  format: QuestionnaireFormat;
  statusText: string;
  /** May the client answer for their supervisor now? */
  awaitingSupervisor: boolean;
  publicPath: string | null;
  canDownload: boolean;
  /** The upload target for the supervisor's marked-up copy (only while it is with them). */
  uploadTargetId: string | null;
  /** An online form's preview, for the supervisor to try (the version that was sent; nothing is saved). */
  previewPath: string | null;
}

/** What the client sees: nothing until it is sent, never a draft. */
export async function getClientQuestionnaire(projectDbId: string): Promise<ClientQuestionnaireView | null> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { id: true, status: true, format: true, publicToken: true, currentVersion: true } });
  if (!q || q.format === "CLIENT_SUPPLIED") return null;
  // After corrections the client still sees that we are working on it (DRAFT/SUBMITTED of a later version).
  const corrected = await db.questionnaireCorrection.count({ where: { questionnaire: { projectId: projectDbId }, fromRole: "CLIENT" } });
  if (!clientVisible(q) && corrected === 0) return null;
  const working = q.status === "DRAFT" || q.status === "SUBMITTED" || q.status === "CORRECTIONS";
  return {
    status: q.status,
    format: q.format,
    statusText: working ? CLIENT_TEXT.waitingRevision : q.status === "SENT" ? CLIENT_TEXT.intro : q.status === "COLLECTING" ? CLIENT_TEXT.collecting : q.status === "CLOSED" ? CLIENT_TEXT.closedOnline : CLIENT_TEXT.final,
    awaitingSupervisor: q.status === "SENT",
    publicPath: q.status === "COLLECTING" && q.publicToken ? `/q/${q.publicToken}` : null,
    canDownload: !working || corrected > 0,
    uploadTargetId: q.status === "SENT" ? q.id : null,
    previewPath: q.format === "ONLINE" && q.status !== "COLLECTING" && q.status !== "CLOSED" ? previewPath(q.id, await sentVersion(q)) : null,
  };
}

/** The questionnaire's id, for a client's correction upload ticket (only while it is with them). */
export async function questionnaireAwaitingClient(projectDbId: string): Promise<string | null> {
  const q = await db.questionnaire.findUnique({ where: { projectId: projectDbId }, select: { id: true, status: true } });
  return q?.status === "SENT" ? q.id : null;
}

/**
 * The marked-up copy a client attaches to their supervisor's corrections:
 * uploaded with a ticket for purpose "data" and the questionnaire's own id,
 * checked here (ticket, size, first bytes) and kept as a ProjectFile.
 */
export async function registerCorrectionFile(projectDbId: string, userId: string, ref: UploadedFileInput): Promise<string> {
  const qid = await questionnaireAwaitingClient(projectDbId);
  if (!qid) throw new QuestionnaireError("This questionnaire is not waiting for your supervisor's answer.", 403);
  const checked = await checkUploadedFile(ref, { userId, projectDbId, purpose: "data", targetId: qid });
  try {
    const file = await db.projectFile.create({
      data: {
        projectId: projectDbId,
        fileName: checked.fileName,
        fileUrl: checked.url,
        fileSize: checked.size,
        fileType: checked.contentType,
        category: QUESTIONNAIRE_CORRECTIONS_CATEGORY,
        uploadedBy: userId,
        uploaderRole: "CLIENT",
        storage: "PRIVATE_BLOB",
        blobPathname: checked.pathname,
      },
      select: { id: true },
    });
    return file.id;
  } catch (error) {
    await deleteStoredFile(checked.pathname).catch(() => {});
    throw error;
  }
}
