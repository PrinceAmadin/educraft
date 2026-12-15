/**
 * "Fix these points" — the service side (10 Dec 2026, founder). An uploaded chapter that failed its
 * check is corrected on exactly the points the check named, saved as a new version of the chapter
 * (by the person who pressed the button: the COO/founder on the Documents card, or the specialist on
 * their panel), and checked again. The rules and every sentence are pure, in
 * src/lib/quality/upload-fix.ts.
 *
 * One click is up to MAX_FIX_ROUNDS rounds. A round: code fixes, Claude's edits, the free layers of the
 * check on the result (and one more Claude call for anything they still find), a table or figure never
 * mentioned introduced by code, then the fixed Word file saved as a new version and the FULL check run.
 * A round whose full check fails on points that can be fixed is followed by a second round on the new
 * version; a pass can approve the chapter at once (staff only, when they ticked it).
 *
 * The job lives in one Setting row per chapter (`chapter_fix:<project>:<chapter>`): a lease while it
 * runs (a dead process frees it after FIX_LEASE_MS), then what was fixed and what is left, for the card.
 */

import { Prisma } from "@prisma/client";
import { callClaudeForJson } from "@/lib/anthropic";
import type { AssemblyInput } from "@/lib/assembly/assemble";
import { db } from "@/lib/db";
import { putPrivateFile } from "@/lib/files/storage";
import { findingLines } from "@/lib/quality/chapter-gate";
import { QUALITY_SUBSYSTEM, CHAPTER_CHECK_STEPS } from "@/lib/quality/chapter-ai";
import {
  anyFixable,
  applyFixOps,
  editLine,
  fixInstructions,
  fixIsLive,
  fixRouteFor,
  fixSettingKey,
  FIX_LEASE_MS,
  FIX_TEXT,
  FIX_VIEW_TEXT,
  FIXES_SCHEMA,
  isolateChapter,
  dropLoneRules,
  repairCaptionPairing,
  isSupportFailure,
  MAX_FIX_CALLS_PER_ROUND,
  MAX_FIX_ROUNDS,
  parseFixOps,
  parseFixState,
  referToItems,
  renumberHeadings,
  supportStillCited,
  unreferencedItems,
  UPLOAD_FIX_STEP,
  wrongChapterFile,
  type FixStage,
  type UploadFixState,
} from "@/lib/quality/upload-fix";
import type { QualityItem } from "@/lib/quality/types";
import { getApprovedBrief } from "@/lib/research/source-stage-actions";
import { chapterGateCurrentUploadHash, freeCheckOfText, loadUploadSubject, runChapterCheck } from "@/lib/services/chapter-gate";
import { chapterTextHash } from "@/lib/quality/chapter-hash";
import { readBackVersion } from "@/lib/services/chapter-readback";
import { generatedReportPath, recordVersion, reviewVersion } from "@/lib/services/deliverables";

const TAG = "[upload fix]";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const FIX_MAX_TOKENS = 16_000;

export class UploadFixError extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code = "FIX_REFUSED",
  ) {
    super(message);
  }
}

// ─── The job row ─────────────────────────────────────────────────────────────

export async function readFixState(projectDbId: string, chapter: number): Promise<UploadFixState | null> {
  const row = await db.setting.findUnique({ where: { key: fixSettingKey(projectDbId, chapter) }, select: { value: true } }).catch(() => null);
  return parseFixState(row?.value);
}

/** Every chapter's fix of a project (for the Documents cards). */
export async function projectFixStates(projectDbId: string): Promise<Map<number, UploadFixState>> {
  const rows = await db.setting.findMany({ where: { key: { startsWith: `chapter_fix:${projectDbId}:` } }, select: { key: true, value: true } }).catch(() => []);
  const out = new Map<number, UploadFixState>();
  for (const r of rows) {
    const chapter = Number(r.key.split(":").pop());
    const state = parseFixState(r.value);
    if (Number.isInteger(chapter) && state) out.set(chapter, state);
  }
  return out;
}

/** Writes the job's state only while this run still holds it (its sourceVersionId and startedAt). */
async function saveState(projectDbId: string, chapter: number, state: UploadFixState): Promise<void> {
  const key = fixSettingKey(projectDbId, chapter);
  const current = await readFixState(projectDbId, chapter);
  if (!current || current.startedAt !== state.startedAt || current.sourceVersionId !== state.sourceVersionId) {
    throw new UploadFixError("Another fix of this chapter took over.");
  }
  await db.setting.update({ where: { key }, data: { value: JSON.stringify(state) } });
}

async function heartbeat(projectDbId: string, chapter: number, state: UploadFixState, patch: Partial<UploadFixState> & { stage?: FixStage }): Promise<UploadFixState> {
  const next: UploadFixState = { ...state, ...patch, lockedUntil: new Date(Date.now() + FIX_LEASE_MS).toISOString() };
  await saveState(projectDbId, chapter, next);
  return next;
}

/** Takes the chapter's job row: refused while another fix of it is live. */
async function claimJob(projectDbId: string, chapter: number, state: UploadFixState): Promise<void> {
  const key = fixSettingKey(projectDbId, chapter);
  const existing = await db.setting.findUnique({ where: { key }, select: { value: true } });
  if (!existing) {
    try {
      await db.setting.create({ data: { key, value: JSON.stringify(state) } });
      return;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new UploadFixError("This chapter is already being fixed.");
      throw error;
    }
  }
  if (fixIsLive(parseFixState(existing.value), new Date())) throw new UploadFixError("This chapter is already being fixed.");
  // Compare-and-set on the value read: two clicks at once cannot both take it.
  const took = await db.setting.updateMany({ where: { key, value: existing.value }, data: { value: JSON.stringify(state) } });
  if (took.count === 0) throw new UploadFixError("This chapter is already being fixed.");
}

// ─── Starting ────────────────────────────────────────────────────────────────

interface CurrentUpload {
  versionId: string;
  versionNo: number;
  deliverableId: string;
  fileName: string;
  failures: QualityItem[];
  /**
   * An AI draft being fixed (11 Dec 2026, founder): its text, which the first round works on in place
   * of an upload read back. The fixed result is saved as a staff version and checked like an upload.
   */
  aiText?: string;
}

/** The chapter's current upload and its settled failed check, or why it cannot be fixed. */
async function currentFailedUpload(projectDbId: string, chapter: number, versionId: string): Promise<CurrentUpload> {
  const v = await db.deliverableVersion.findUnique({
    where: { id: versionId },
    select: {
      id: true,
      version: true,
      status: true,
      submittedByRole: true,
      deliverableId: true,
      deliverable: { select: { projectId: true, chapter: true, kind: true } },
      file: { select: { fileName: true, deletedAt: true } },
    },
  });
  if (!v || v.deliverable.projectId !== projectDbId || v.deliverable.kind !== "CHAPTER" || v.deliverable.chapter !== chapter) throw new UploadFixError("That upload is not this chapter's.", 404, "NOT_FOUND");
  if (v.submittedByRole === "SYSTEM") return currentFailedDraft(projectDbId, chapter, v);
  if (v.status !== "SUBMITTED" || v.submittedByRole === "SYSTEM" || v.file.deletedAt) throw new UploadFixError("Only the chapter's current upload, waiting for approval, can be fixed.");
  const hash = await chapterGateCurrentUploadHash(projectDbId, chapter, versionId);
  if (!hash) throw new UploadFixError("This upload could not be read back, so it cannot be fixed here.");
  const check = await db.chapterCheck.findUnique({
    where: { projectId_chapterNumber_subject_textHash: { projectId: projectDbId, chapterNumber: chapter, subject: "UPLOAD", textHash: hash } },
    select: { status: true, failures: true },
  });
  if (!check) throw new UploadFixError("This upload has not been checked yet.");
  if (check.status === "RUNNING") throw new UploadFixError("This upload is being checked; wait for the result.");
  if (check.status === "PASSED") throw new UploadFixError("This upload already passed its check.");
  if (check.status !== "FAILED") throw new UploadFixError("This upload's check did not run; press Check again first.");
  const failures = Array.isArray(check.failures) ? (check.failures as unknown as QualityItem[]) : [];
  if (!anyFixable(failures)) throw new UploadFixError("None of these points can be fixed here; they need a person in Word.");
  return { versionId: v.id, versionNo: v.version, deliverableId: v.deliverableId, fileName: v.file.fileName, failures };
}

/**
 * The chapter's AI draft and the failed check of its text: what "Fix these points" works on when no one
 * has uploaded a version. Only the draft still waiting for approval, and only while its text is the
 * chapter's current text (the check is keyed by that text).
 */
async function currentFailedDraft(
  projectDbId: string,
  chapter: number,
  v: { id: string; version: number; status: string; deliverableId: string; file: { fileName: string; deletedAt: Date | null } },
): Promise<CurrentUpload> {
  if (v.status !== "SUBMITTED" || v.file.deletedAt) throw new UploadFixError("Only the chapter's current AI draft, waiting for approval, can be fixed.");
  const newer = await db.deliverableVersion.count({ where: { deliverableId: v.deliverableId, version: { gt: v.version }, status: { not: "SUPERSEDED" } } });
  if (newer > 0) throw new UploadFixError("A newer version of this chapter exists; fix that one.");
  const cp = await db.generationCheckpoint.findUnique({
    where: { projectId_chapterNumber: { projectId: projectDbId, chapterNumber: chapter } },
    select: { status: true, fullOutput: true },
  });
  if (cp?.status !== "COMPLETED" || !cp.fullOutput) throw new UploadFixError("This chapter's AI text is being written again; wait for it.");
  const check = await db.chapterCheck.findUnique({
    where: { projectId_chapterNumber_subject_textHash: { projectId: projectDbId, chapterNumber: chapter, subject: "AI_TEXT", textHash: chapterTextHash(cp.fullOutput) } },
    select: { status: true, failures: true },
  });
  if (!check) throw new UploadFixError("This draft has not been checked yet.");
  if (check.status === "RUNNING") throw new UploadFixError("This draft is being checked; wait for the result.");
  if (check.status === "PASSED") throw new UploadFixError("This draft already passed its check.");
  if (check.status !== "FAILED") throw new UploadFixError("This draft's check did not run; press Check again first.");
  const failures = Array.isArray(check.failures) ? (check.failures as unknown as QualityItem[]) : [];
  if (!anyFixable(failures)) throw new UploadFixError("None of these points can be fixed here; they need a person in Word.");
  return { versionId: v.id, versionNo: v.version, deliverableId: v.deliverableId, fileName: v.file.fileName, failures, aiText: cp.fullOutput };
}

/**
 * Validates and takes the job, and returns the work (the route runs it after answering; it takes a few
 * minutes). Throws UploadFixError with an HTTP status for anything that refuses it.
 */
export async function startUploadFix(a: {
  projectDbId: string;
  chapter: number;
  versionId: string;
  userId: string;
  role: "ADMIN" | "WORKER";
  approveIfPassed: boolean;
  isSuperAdmin?: boolean;
}): Promise<{ work: () => Promise<void> }> {
  const upload = await currentFailedUpload(a.projectDbId, a.chapter, a.versionId);
  const now = new Date();
  const state: UploadFixState = {
    status: "RUNNING",
    stage: "fixing",
    round: 1,
    sourceVersionId: upload.versionId,
    latestVersionId: null,
    startedAt: now.toISOString(),
    lockedUntil: new Date(now.getTime() + FIX_LEASE_MS).toISOString(),
    finishedAt: null,
    byUserId: a.userId,
    byRole: a.role,
    approveIfPassed: a.role === "ADMIN" && a.approveIfPassed,
    outcome: null,
    fixed: [],
    left: [],
    error: null,
    costNaira: 0,
  };
  await claimJob(a.projectDbId, a.chapter, state);
  return { work: () => runFix(a, upload, state) };
}

// ─── One round: the text ─────────────────────────────────────────────────────

interface FixedText {
  text: string;
  changed: boolean;
  fixed: string[];
  left: string[];
  buffer: Uint8Array;
}

export async function verifiedReferences(projectDbId: string): Promise<string[]> {
  const rows = await db.reference.findMany({
    where: { projectId: projectDbId, status: "KEPT" },
    select: { authors: true, year: true, title: true, journal: true },
    orderBy: { authors: "asc" },
  });
  return rows.map((r) => `${r.authors ?? "Unknown"} (${r.year ?? "n.d."}). ${r.title}${r.journal ? `. ${r.journal}` : ""}`);
}

/**
 * Fixes one upload's text against its failures and verifies the result with the free layers of the
 * check; returns the fixed text, its Word file (built by the same builder as the check's formatted
 * copy) and what changed.
 */
export async function fixUploadedText(projectDbId: string, chapter: number, input: { text: string; media: AssemblyInput["media"] }, failures: QualityItem[]): Promise<FixedText> {
  const fixed: string[] = [];
  let text = input.text;

  // 1. Code: another chapter's material in the file, and heading numbers.
  const isolated = isolateChapter(text, chapter);
  if (isolated) {
    text = isolated.text;
    fixed.push(FIX_VIEW_TEXT.fixedLines.isolated(chapter, isolated.dropped));
  }
  // A picture split from its caption (an earlier edit, before the guard) and rule lines under equations.
  const rules = dropLoneRules(text);
  if (rules.dropped) {
    text = rules.text;
    fixed.push(FIX_VIEW_TEXT.fixedLines.rules(rules.dropped));
  }
  const paired = repairCaptionPairing(text);
  if (paired.repaired.length) {
    text = paired.text;
    fixed.push(FIX_VIEW_TEXT.fixedLines.captions(paired.repaired));
  }
  if (isolated || failures.some((f) => f.id === "ST2")) {
    const renumbered = renumberHeadings(text, chapter);
    if (renumbered.changes.length) {
      text = renumbered.text;
      fixed.push(FIX_VIEW_TEXT.fixedLines.renumbered(renumbered.changes.length, chapter));
    }
  }

  // The AI support review's failures cannot be re-run for free; they are carried, and read from the citation matching.
  const support = failures.filter(isSupportFailure);
  let free = await freeCheckOfText(projectDbId, chapter, text, input.media);
  const pendingOf = (f: typeof free) => [
    ...f.result.failures.filter((x) => fixRouteFor(x).route !== "none"),
    ...support.filter((s) => supportStillCited(s, f.matched)),
  ];
  let pending = pendingOf(free);

  // 2. Claude, for what needs words; then once more for what the free re-check still finds.
  const [project, brief, references] = await Promise.all([
    db.project.findUnique({ where: { id: projectDbId }, select: { projectTitle: true, projectId: true } }),
    pending.some((f) => f.id === "ST8") ? getApprovedBrief(db, projectDbId).catch(() => null) : Promise.resolve(null),
    pending.some((f) => f.id === "REF" || f.id === "ST13") ? verifiedReferences(projectDbId) : Promise.resolve(null),
  ]);
  let editCount = 0;
  const sectionsAdded: string[] = [];
  const previous: string[] = [];
  for (let call = 0; call < MAX_FIX_CALLS_PER_ROUND && pending.length; call++) {
    let raw: unknown;
    try {
      raw = await callClaudeForJson<unknown>({
        system: FIX_TEXT.system,
        cacheSystem: true,
        user: FIX_TEXT.user({
          chapter,
          title: project?.projectTitle ?? "the report",
          text,
          lines: fixInstructions(pending, chapter, text),
          references,
          aim: brief?.aim ?? null,
          objectives: brief?.objectives ?? [],
          previous: call > 0 ? previous : null,
        }),
        toolName: FIX_TEXT.toolName,
        toolDescription: FIX_TEXT.toolDescription,
        inputSchema: FIXES_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: FIX_MAX_TOKENS,
        effort: "medium",
        usage: { projectId: projectDbId, subsystem: QUALITY_SUBSYSTEM, step: UPLOAD_FIX_STEP, chapterNumber: chapter },
      });
    } catch (error) {
      if (call === 0) throw new UploadFixError(`The fix call to Claude failed: ${error instanceof Error ? error.message : String(error)}`, 502, "AI_FAILED");
      console.warn(`${TAG} ${project?.projectId} Ch.${chapter}: the second fix call failed`, error instanceof Error ? error.message : error);
      break;
    }
    const out = applyFixOps(text, parseFixOps(raw), chapter);
    for (const r of out.refused) console.warn(`${TAG} ${project?.projectId} Ch.${chapter}: refused an edit — ${r.reason}`);
    for (const r of out.sectionsRefused) console.warn(`${TAG} ${project?.projectId} Ch.${chapter}: refused section "${r.heading}" — ${r.reason}`);
    if (out.text === text) break;
    text = out.text;
    editCount += out.edits;
    sectionsAdded.push(...out.sectionsAdded);
    previous.push(...out.applied.map(editLine), ...out.sectionsAdded.map((h) => `added section ${h}`));
    free = await freeCheckOfText(projectDbId, chapter, text, input.media);
    pending = pendingOf(free);
  }
  if (editCount) fixed.push(FIX_VIEW_TEXT.fixedLines.edits(editCount));
  for (const h of sectionsAdded) fixed.push(FIX_VIEW_TEXT.fixedLines.section(h));

  // 3. Code again: a table or figure still never mentioned is introduced in one plain sentence.
  const unreferenced = unreferencedItems(free.result.failures);
  if (unreferenced.length) {
    const r = referToItems(text, unreferenced);
    if (r.added.length) {
      text = r.text;
      fixed.push(FIX_VIEW_TEXT.fixedLines.introduced(r.added));
      free = await freeCheckOfText(projectDbId, chapter, text, input.media);
    }
  }

  const left = [
    ...findingLines(free.result.failures, "fix"),
    ...support.filter((s) => supportStillCited(s, free.matched)).flatMap((s) => findingLines([s], "fix")),
    ...failures.filter((f) => fixRouteFor(f).route === "none").map((f) => `${f.message} (${fixRouteFor(f).reason})`),
  ];
  return { text, changed: text !== input.text, fixed, left: [...new Set(left)], buffer: free.buffer };
}

// ─── One round: saving the fixed version ─────────────────────────────────────

const fixedFileName = (name: string) => `${name.replace(/\.docx$/i, "").replace(/\s*\(fixed(?: \d+)?\)\s*$/i, "")} (fixed).docx`;

async function saveFixedVersion(projectDbId: string, upload: CurrentUpload, buffer: Uint8Array, by: { userId: string; role: "ADMIN" | "WORKER" }, lines: string[]): Promise<string> {
  const pathname = generatedReportPath(projectDbId, upload.deliverableId);
  const { url } = await putPrivateFile(pathname, buffer, DOCX);
  const { versionId } = await recordVersion({
    projectDbId,
    deliverableId: upload.deliverableId,
    file: { fileName: fixedFileName(upload.fileName), url, size: buffer.byteLength, contentType: DOCX, pathname },
    submittedById: by.userId,
    submittedByRole: by.role,
    note: FIX_VIEW_TEXT.note(upload.versionNo, lines).slice(0, 4000),
    category: by.role === "ADMIN" ? "qa_reviewed" : "from_worker",
  });
  return versionId;
}

async function costSince(projectDbId: string, chapter: number, since: Date): Promise<number> {
  const r = await db.aiUsageLog
    .aggregate({
      where: { projectId: projectDbId, subsystem: QUALITY_SUBSYSTEM, step: { in: [UPLOAD_FIX_STEP, ...Object.values(CHAPTER_CHECK_STEPS)] }, chapterNumber: chapter, createdAt: { gte: since } },
      _sum: { costNaira: true },
    })
    .catch(() => null);
  return Math.round((r?._sum.costNaira ?? 0) * 100) / 100;
}

// ─── The job ─────────────────────────────────────────────────────────────────

async function runFix(
  a: { projectDbId: string; chapter: number; userId: string; role: "ADMIN" | "WORKER"; isSuperAdmin?: boolean },
  first: CurrentUpload,
  initial: UploadFixState,
): Promise<void> {
  const { projectDbId, chapter } = a;
  const started = new Date(initial.startedAt);
  let state = initial;
  let upload = first;
  const allFixed: string[] = [];
  const finish = async (patch: Partial<UploadFixState>) => {
    state = { ...state, ...patch, status: "DONE", stage: "done", finishedAt: new Date().toISOString(), costNaira: await costSince(projectDbId, chapter, started) };
    await saveState(projectDbId, chapter, state).catch((error) => console.warn(`${TAG} the final state was not saved`, error instanceof Error ? error.message : error));
  };

  try {
    for (let round = 1; round <= MAX_FIX_ROUNDS; round++) {
      state = await heartbeat(projectDbId, chapter, state, { stage: "fixing", round });
      const subject = upload.aiText ? { text: upload.aiText, media: new Map() as AssemblyInput["media"] } : await loadUploadSubject(projectDbId, chapter, upload.versionId);
      if (!subject) throw new UploadFixError("The upload could not be read back.");
      const other = wrongChapterFile(subject.text, chapter);
      if (other !== null) throw new UploadFixError(`This file is Chapter ${other}, not Chapter ${chapter}: upload Chapter ${chapter}'s own file.`);

      const result = await fixUploadedText(projectDbId, chapter, subject, upload.failures);
      if (!result.changed) {
        await finish({ outcome: "failed", fixed: allFixed, left: result.left, error: round === 1 ? "Nothing in the chapter could be changed safely for these points." : null });
        return;
      }
      allFixed.push(...result.fixed.map((l) => (round > 1 ? `Round 2: ${l}` : l)));
      const versionId = await saveFixedVersion(projectDbId, upload, result.buffer, { userId: a.userId, role: a.role }, result.fixed);
      await readBackVersion(versionId);
      state = await heartbeat(projectDbId, chapter, state, { stage: "checking", latestVersionId: versionId, fixed: allFixed, left: result.left });

      const outcome = await runChapterCheck(projectDbId, chapter, "UPLOAD", { versionId });
      if (outcome.state !== "settled" || (outcome.check.status !== "PASSED" && outcome.check.status !== "FAILED")) {
        await finish({ outcome: "error", fixed: allFixed, error: "The fixed version was saved, but its check did not finish. Press Check again on it." });
        return;
      }
      if (outcome.check.status === "PASSED") {
        if (state.approveIfPassed) {
          state = await heartbeat(projectDbId, chapter, state, { stage: "approving" });
          try {
            await reviewVersion({ projectIdOrCode: projectDbId, versionId, decision: "approve", adminUserId: a.userId, isSuperAdmin: a.isSuperAdmin });
            await finish({ outcome: "approved", fixed: allFixed, left: [] });
          } catch (error) {
            await finish({ outcome: "passed", fixed: allFixed, left: [], error: `It passed, but approving it failed: ${error instanceof Error ? error.message : String(error)}` });
          }
          return;
        }
        await finish({ outcome: "passed", fixed: allFixed, left: [] });
        return;
      }
      // Failed again: fix the new version once more if there is anything left to fix.
      const failures = outcome.check.failures;
      const fixable = anyFixable(failures);
      if (round < MAX_FIX_ROUNDS && fixable) {
        upload = { versionId, versionNo: upload.versionNo + 1, deliverableId: upload.deliverableId, fileName: fixedFileName(upload.fileName), failures };
        const v = await db.deliverableVersion.findUnique({ where: { id: versionId }, select: { version: true } });
        if (v) upload.versionNo = v.version;
        continue;
      }
      await finish({ outcome: "failed", fixed: allFixed, left: findingLines(failures, "fix") });
      return;
    }
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 600);
    console.warn(`${TAG} ${projectDbId} Ch.${chapter}: the fix stopped`, message);
    await finish({ outcome: "error", fixed: allFixed, error: message });
  }
}
