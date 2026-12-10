/**
 * Phase D2 — generates one chapter as a resumable background job.
 *
 *   start   startChapterGeneration: assembles the D1 prompt, freezes it with
 *           the project brief on a GenerationCheckpoint row (PENDING).
 *   step 1  OUTLINING: one call plans the chapter's sections with word
 *           targets (the plan tool); the sections are packed into parts.
 *   step 2+ WRITING: one call per part, streamed. The text is saved every
 *           few thousand characters (draftText) so progress is live; a
 *           finished part is appended to partialOutput.
 *   end     COMPLETED: fullOutput holds the chapter. FAILED: retries ran out
 *           or the error cannot be retried; partialOutput keeps the parts
 *           already written and retryChapterGeneration carries on from the
 *           part that failed. STALLED (D9): the orchestrator's watchdog found
 *           no plan or part saved for 90 minutes; restarted the same way.
 *
 * The prompt goes to Claude as two system blocks (D9): the project block,
 * which every chapter of the project shares and the chapters after the first
 * read from the prompt cache, then the chapter block.
 *
 * Steps are driven by generation-runner.ts (lease, time slices, retries).
 * Every step is compare-and-set on the status and part it read, so a step
 * replayed by a second runner can never apply twice.
 *
 * The output stays internal: nothing here reaches a client. The finished
 * report becomes a normal document version at assembly (D7).
 */
import { isProductionDeploy } from "@/lib/host";
import { fixMechanicalVoice } from "@/lib/quality/voice-scan";
import { Prisma, type GenerationCheckpoint, type GenerationStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { costUsd, getUsdToNairaRate } from "@/lib/ai-usage-log";
import { ClaudeStreamError, streamClaude, type ClaudeEffort, type ClaudeStreamInput, type ClaudeStreamResult, type ClaudeTextBlock } from "@/lib/anthropic";
import type { ClaudeUsage } from "@/lib/anthropic-stream";
import { loadChapterPrompt, splitPromptBlocks, type ChapterPromptInput } from "./prompt-loader";
import { matchDepartment, resolveSection } from "./department-map";
import { ModeNotApprovedError, lockApprovedMode, type ApprovedModeSettings } from "@/lib/services/research-mode";
import { getApprovedBrief, type ApprovedBrief } from "@/lib/research/source-stage-actions";
import { toPromptPrimarySources } from "./approved-inputs";
import { pausesBeforeChapter } from "./dynamic-data-form";
import { attachmentRefs, loadDataAttachments, pauseDataForChapter, type AttachmentRef } from "@/lib/services/data-pause";
import { secondaryDataForChapter } from "@/lib/services/secondary-data";
import { usesDataset } from "./secondary-evidence";
import { CHAPTER_REVIEW_TEXT } from "@/lib/chapter-review";
import { chapterTextHash } from "@/lib/quality/chapter-hash";
import { chapterWordTarget, hasOwnLengthTarget, parsePageRequirement } from "@/lib/degree-level";
import { expectedChapters, isPartialChapterOrder } from "@/lib/deliverables";
import { confirmedGuideRules } from "@/lib/services/client-material";
import { guideBriefLines } from "@/lib/client-material/rules";
import {
  PART_SEPARATOR,
  PLAN_TOOL,
  PLAN_TOOL_NAME,
  PlanError,
  buildChapterBrief,
  buildPlan,
  cleanPartText,
  computeProgress,
  countWords,
  missingHeadings,
  nonAnswerReason,
  outlineUserBlocks,
  parsePlanInput,
  partMaxTokens,
  partUnits,
  partUserBlocks,
  splitAgentReport,
  stepEstimateMs,
  unitHeadingNumber,
  writesEndnotes,
  type ChapterPlan,
} from "./chapter-plan";

export const GENERATION_SUBSYSTEM = "chapter_generation";
const CACHE: ClaudeTextBlock["cache_control"] = { type: "ephemeral" };
const OUTLINE_MAX_TOKENS = 16_000;
/** Save the streaming part this often (characters, or seconds when text is slow). */
const DRAFT_SAVE_CHARS = 6000;
const DRAFT_SAVE_MS = 8000;
/**
 * A reply is "structurally empty" when it has fewer output tokens than this,
 * or when its body text is shorter than STRUCTURAL_EMPTY_CHARS. In the D9 test
 * about one in eight part calls came back this way (the model spent tokens on
 * thinking with no text). Such a reply is asked again, at most twice, without
 * counting against the four-in-a-row failure cap.
 */
export const STRUCTURAL_EMPTY_OUTPUT_TOKENS = 50;
export const STRUCTURAL_EMPTY_CHARS = 100;
export const STRUCTURAL_EMPTY_SILENT_RETRIES = 2;

export function isStructuralEmpty(result: ClaudeStreamResult): boolean {
  const chars = (result.text ?? "").trim().length;
  return (result.usage.outputTokens ?? 0) < STRUCTURAL_EMPTY_OUTPUT_TOKENS || chars < STRUCTURAL_EMPTY_CHARS;
}

export const ACTIVE_STATUSES: GenerationStatus[] = ["PENDING", "OUTLINING", "WRITING"];

/**
 * Why a start was refused, for callers that must tell one refusal from another
 * (the orchestrator: a chapter someone else has just started is not a problem,
 * a project whose data was never verified is).
 */
export type GenerationErrorCode =
  | "PROJECT_NOT_FOUND"
  | "NO_OBJECTIVES"
  | "NO_TITLE"
  | "MODE_NOT_APPROVED"
  | "WRONG_MODE"
  | "STALE_INPUT"
  | "PAUSE_NOT_VERIFIED"
  | "DATASET_MISSING"
  | "ALREADY_RUNNING"
  | "ALREADY_EXISTS"
  /** Chapter review: the specialist has uploaded their version; the AI does not write the chapter again. */
  | "HUMAN_VERSION_EXISTS";

/** `fatal`: retrying cannot help (a refusal, a bad request, a broken plan in the prompt). */
export class GenerationError extends Error {
  constructor(
    message: string,
    readonly fatal = false,
    readonly code: GenerationErrorCode | null = null,
  ) {
    super(message);
  }
}

export interface GenerationOptions {
  /** Claude's effort for every call of the run; omitted = the API default (high). */
  effort?: ClaudeEffort;
  /**
   * How long this chapter should be, in words, frozen at start like the effort so every call of the
   * run sees the same figure and the prompt cache holds. Absent for an undergraduate report with no
   * page requirement, where the department's own `Page count:` line still decides.
   */
  wordTarget?: number;
  /** Tests only, ignored in production: throw before writing this part (0-based). "fatal" fails at once; "transient" goes through the retries. */
  simulateFailure?: { atPart: number; kind: "fatal" | "transient" };
}

export interface StepContext {
  /** Epoch ms after which no Claude call of this step may still be running. */
  deadline: number;
  /**
   * True for a slice's first step: it runs even when its estimate is longer
   * than the slice (a slice budget set below the estimate would otherwise hand
   * over for ever); the Claude call still stops at the deadline.
   */
  firstInSlice?: boolean;
}

/**
 * Thrown before a step starts when it would not finish before the slice's
 * deadline. Not a failure: the runner hands the run to a fresh invocation,
 * which has the full time.
 */
export class YieldToNextSlice extends Error {
  constructor() {
    super("Not enough time left in this invocation for the next step");
  }
}

/** Seconds of slack kept after a step's estimate, for its saves and logging. */
const STEP_MARGIN_MS = 10_000;

function yieldIfNoTime(ctx: StepContext, estimateMs: number): void {
  if (ctx.firstInSlice) return;
  if (Date.now() + estimateMs + STEP_MARGIN_MS > ctx.deadline) throw new YieldToNextSlice();
}

/** A few tries for a write that must not be lost (1 s, then 3 s apart); the last error is thrown. */
async function saveWithRetry<T>(write: () => Promise<T>): Promise<T> {
  const waits = [1000, 3000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (attempt >= waits.length) throw error;
      console.warn("[generation] save failed, retrying", error);
      await new Promise((r) => setTimeout(r, waits[attempt]));
    }
  }
}

// ─── Starting a run ─────────────────────────────────────────────────────────

export interface StartChapterInput {
  /** Project.id or its EC-XXXXX code. */
  project: string;
  prompt: ChapterPromptInput;
  requestedById?: string | null;
  options?: GenerationOptions;
  /** Replace an existing run of this chapter (finished, failed or stopped). Refused while one is running. */
  replace?: boolean;
  /** D8: the quality gate's failures in the chapter's previous version, frozen into the new brief. */
  qualityFailures?: string[];
  /** Chapter gate: an automatic rewrite after a failed chapter check (counts towards the chapter's limit). */
  gateRewrite?: boolean;
}

/**
 * Assembles and freezes the chapter's prompt and creates its checkpoint. Does
 * not run anything: the caller schedules the first step (scheduleGenerationStep).
 */
export async function startChapterGeneration(input: StartChapterInput) {
  const project = await db.project.findFirst({
    where: { OR: [{ id: input.project }, { projectId: input.project }] },
    // chapterCount / additionalData / serviceCode: the chapters this order actually has, which the
    // per-chapter word target is a share of.
    select: {
      id: true,
      projectId: true,
      chapterCount: true,
      additionalData: true,
      service: { select: { serviceCode: true } },
    },
  });
  if (!project) throw new GenerationError("Project not found", true, "PROJECT_NOT_FOUND");

  const chapter = input.prompt.chapter;
  const earlier = input.prompt.fromEarlierChapters ?? {};
  const objectives = (earlier.objectives ?? []).map((o) => o.trim()).filter(Boolean);
  // Founder's rule: the objectives come from the approved research step, never invented inside a chapter.
  if (objectives.length === 0) throw new GenerationError("The approved objectives are missing: they come from the research step, and every chapter is written to them.", true, "NO_OBJECTIVES");
  const title = input.prompt.project.projectTitle?.trim();
  if (!title) throw new GenerationError("The project needs a title before chapters are generated.", true, "NO_TITLE");

  const [assembled, effortSetting] = await Promise.all([loadChapterPrompt(input.prompt), generationEffortSetting()]);
  // The length the student is owed. Postgraduate work and any order with a page requirement get a
  // real target here; an undergraduate report without one keeps taking its length from the
  // department's `Page count:` line in the prompt files, exactly as before.
  const level = input.prompt.degreeLevel ?? "UNDERGRADUATE";
  const chapters = expectedChapters({
    serviceCode: project.service?.serviceCode,
    additionalData: project.additionalData,
    chapterCount: project.chapterCount,
  });
  const wordTarget = hasOwnLengthTarget(level, input.prompt.project.minimumPages)
    ? chapterWordTarget(level, chapter, chapters, parsePageRequirement(input.prompt.project.minimumPages), {
        partial: isPartialChapterOrder(project.service?.serviceCode),
      })
    : null;
  // Steps 4 and 5 of "understand the client's material" (2 Dec 2026): the confirmed guide's rules ride in
  // every chapter's brief; a client's own chapter that the COO sends back to be written is reworked from
  // its text, never replaced by a new one.
  const [guideRules, prior] = await Promise.all([
    confirmedGuideRules(project.id),
    input.replace
      ? db.generationCheckpoint.findUnique({ where: { projectId_chapterNumber: { projectId: project.id, chapterNumber: chapter } }, select: { clientFileId: true, fullOutput: true } })
      : Promise.resolve(null),
  ]);
  const reworkBase = prior?.clientFileId ? (prior.fullOutput ?? null) : null;
  const briefText = buildChapterBrief({
    chapter,
    projectTitle: title,
    university: input.prompt.project.university,
    department: assembled.department,
    template: assembled.template,
    thematicTitles: input.prompt.thematicTitles,
    aim: earlier.aim ?? null,
    objectives,
    researchQuestions: earlier.researchQuestions,
    hypotheses: earlier.hypotheses,
    specialInstructions: input.prompt.project.specialInstructions,
    supervisorToc: input.prompt.project.supervisorToc,
    qualityFailures: input.qualityFailures,
    wordTarget,
    degreeLevel: level,
    guideLines: guideBriefLines(guideRules),
    reworkBase,
  });
  const promptMeta = {
    department: assembled.department,
    section: assembled.section,
    mode: input.prompt.mode,
    template: assembled.template,
    referencingStyle: assembled.referencingStyle,
    citationPlacement: assembled.citationPlacement,
    blocksUsed: assembled.blocksUsed,
    fallback: assembled.fallback,
    approxTokens: assembled.approxTokens,
    references: input.prompt.references.length,
    // D9: where the project block ends, so every call can send it as its own cached block.
    projectBlockChars: assembled.projectBlock.length,
    warnings: assembled.warnings,
  };

  try {
    return await db.$transaction(async (tx) => {
      // D3: no chapter without the COO's approved mode, and never in another mode or section.
      // This locks the project row, so a reopen of the mode waits for (or is refused by) this start.
      let approved: ApprovedModeSettings;
      try {
        approved = await lockApprovedMode(tx, project.id);
      } catch (error) {
        if (error instanceof ModeNotApprovedError) throw new GenerationError(error.message, true, "MODE_NOT_APPROVED");
        throw error;
      }
      if (approved.mode !== input.prompt.mode) {
        throw new GenerationError(`This chapter was asked for in Mode ${input.prompt.mode}, but the COO approved Mode ${approved.mode}.`, true, "WRONG_MODE");
      }
      const approvedEntry = matchDepartment(approved.department)?.entry;
      const approvedSection = approvedEntry ? resolveSection(approvedEntry, approved.mode, approved.sectionOverride) : null;
      if (assembled.section !== approvedSection) {
        throw new GenerationError(`This chapter would use the ${assembled.section} section, but the COO approved ${approvedSection ?? "a different department"}.`, true, "WRONG_MODE");
      }
      // D3b: exactly the approved objectives (same words, same order) and exactly the approved cases or archival sources.
      let brief: ApprovedBrief;
      try {
        brief = await getApprovedBrief(tx, project.id);
      } catch (error) {
        if (error instanceof ModeNotApprovedError) throw new GenerationError(error.message, true, "MODE_NOT_APPROVED");
        throw error;
      }
      const given = earlier.objectives ?? [];
      if (given.length !== brief.objectives.length || given.some((o, i) => o !== brief.objectives[i])) {
        throw new GenerationError("These objectives are not the ones the COO approved. Every chapter uses the approved objectives word for word.", true, "STALE_INPUT");
      }
      if ((earlier.aim ?? null) !== brief.aim) {
        throw new GenerationError("This aim is not the one the COO approved. Every chapter uses the approved aim word for word.", true, "STALE_INPUT");
      }
      if (JSON.stringify(input.prompt.primarySources ?? null) !== JSON.stringify(toPromptPrimarySources(brief) ?? null)) {
        throw new GenerationError(`These ${brief.kind === "ARCHIVE" ? "archival sources" : "cases"} are not the ones the COO approved.`, true, "STALE_INPUT");
      }
      // D3c/D4: a chapter after a data pause needs exactly the verified data from there (its ticked PDFs and images ride with every call).
      const needed = pausesBeforeChapter(approved.mode, chapter);
      const stored = await pauseDataForChapter(tx, project.id, approved.mode, chapter);
      if (stored.length < needed.length) {
        const missing = needed.filter((n) => !stored.some((d) => d.afterChapter === n));
        throw new GenerationError(`Chapter ${chapter} needs the client's data from the pause after Chapter ${missing.join(" and ")}, which has not been verified.`, true, "PAUSE_NOT_VERIFIED");
      }
      if (JSON.stringify(input.prompt.workerData ?? []) !== JSON.stringify(stored)) {
        throw new GenerationError("This data is not the verified data from the pause.", true, "STALE_INPUT");
      }
      // D5: Mode 5 Chapters 4 and 5 are written from the fetched dataset, exactly as stored.
      const dataset = await secondaryDataForChapter(tx, project.id, approved.mode, chapter, approved.secondaryEvidence);
      if (usesDataset(approved.mode, approved.secondaryEvidence) && chapter >= 4 && !dataset) {
        throw new GenerationError(`Chapter ${chapter} is written from the published dataset. Fetch it first (it is read from Chapter 3).`, true, "DATASET_MISSING");
      }
      if (JSON.stringify(input.prompt.secondaryData ?? null) !== JSON.stringify(dataset ?? null)) {
        throw new GenerationError("This secondary data is not the project's current dataset.", true, "STALE_INPUT");
      }
      const attachments = await attachmentRefs(tx, project.id, stored);

      const existing = await tx.generationCheckpoint.findUnique({
        where: { projectId_chapterNumber: { projectId: project.id, chapterNumber: chapter } },
        select: { id: true, status: true, lockedUntil: true, gateRewriteNo: true },
      });
      if (existing) {
        const running = ACTIVE_STATUSES.includes(existing.status) && existing.lockedUntil && existing.lockedUntil > new Date();
        if (running) throw new GenerationError(`Chapter ${chapter} is being generated now.`, true, "ALREADY_RUNNING");
        if (!input.replace) {
          throw new GenerationError(
            existing.status === "COMPLETED"
              ? `Chapter ${chapter} has already been generated. Regenerating replaces it.`
              : `Chapter ${chapter} already has a run (${existing.status.toLowerCase()}). Resume it or replace it.`,
            true,
            "ALREADY_EXISTS",
          );
        }
        // Chapter review: once the specialist has uploaded their own version of the chapter, the AI never
        // writes it again (that would discard their work); the COO returns it to them with notes instead.
        const reviewed = await tx.deliverableVersion.count({
          where: { submittedByRole: { not: "SYSTEM" }, file: { deletedAt: null }, deliverable: { projectId: project.id, kind: "CHAPTER", chapter, archivedAt: null } },
        });
        if (reviewed > 0) throw new GenerationError(CHAPTER_REVIEW_TEXT.humanVersionExists(chapter), true, "HUMAN_VERSION_EXISTS");
        await tx.generationCheckpoint.delete({ where: { id: existing.id } });
      }
      return tx.generationCheckpoint.create({
        data: {
          projectId: project.id,
          chapterNumber: chapter,
          promptText: assembled.text,
          briefText,
          promptMeta: promptMeta as Prisma.InputJsonValue,
          // The effort Setting is frozen in at start (a caller's explicit effort wins),
          // so every call of the run sends the same effort and the cache holds.
          options: { ...(input.options ?? {}), ...(effortSetting && !input.options?.effort ? { effort: effortSetting } : {}), ...(wordTarget ? { wordTarget } : {}) } as Prisma.InputJsonValue,
          requestedById: input.requestedById ?? null,
          lastProgressAt: new Date(),
          // Chapter gate: an automatic rewrite counts on from the text it replaces; anything a person asks for starts again at 0.
          gateRewriteNo: input.gateRewrite ? (existing?.gateRewriteNo ?? 0) + 1 : 0,
          // A reworked client chapter stays the client's: never rewritten automatically.
          ...(prior?.clientFileId ? { clientFileId: prior.clientFileId } : {}),
          ...(attachments.length ? { attachments: attachments as unknown as Prisma.InputJsonValue } : {}),
        },
        select: SNAPSHOT_SELECT,
      });
    }, { timeout: 20_000, maxWait: 10_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new GenerationError(`Chapter ${chapter} was started by someone else just now.`, true, "ALREADY_RUNNING");
    }
    throw error;
  }
}

/** The statuses a person restarts from: FAILED (retries ran out) and STALLED (the watchdog, D9). */
export const RESTARTABLE_STATUSES: GenerationStatus[] = ["FAILED", "STALLED"];

/**
 * A FAILED or STALLED run carries on from the part that stopped (parts already
 * written are kept). Returns false if it was neither.
 */
export async function retryChapterGeneration(checkpointId: string): Promise<boolean> {
  const row = await db.generationCheckpoint.findUnique({ where: { id: checkpointId }, select: { status: true, plan: true } });
  if (!row || !RESTARTABLE_STATUSES.includes(row.status)) return false;
  const now = new Date();
  const res = await db.generationCheckpoint.updateMany({
    where: { id: checkpointId, status: row.status },
    data: { status: row.plan ? "WRITING" : "OUTLINING", failedSteps: 0, errorMessage: null, lastError: null, lockedUntil: null, draftText: null, lastStepAt: now, lastProgressAt: now },
  });
  return res.count > 0;
}

// ─── One step ───────────────────────────────────────────────────────────────

/**
 * Does exactly one unit of work (the plan, or one part) and returns. Throws on
 * failure; the runner decides whether to retry. `done` = nothing left for a
 * runner to do (finished, failed, or the row was replaced mid-step).
 */
export async function advanceChapterGeneration(checkpointId: string, ctx: StepContext): Promise<{ done: boolean }> {
  const cp = await db.generationCheckpoint.findUnique({ where: { id: checkpointId } });
  if (!cp) return { done: true };
  switch (cp.status) {
    case "PENDING": {
      const started = await db.generationCheckpoint.updateMany({
        where: { id: cp.id, status: "PENDING" },
        data: { status: "OUTLINING", startedAt: cp.startedAt ?? new Date(), progressPercent: computeProgress({ status: "OUTLINING", previous: cp.progressPercent }) },
      });
      if (started.count === 0) return { done: false };
      return planChapter({ ...cp, status: "OUTLINING" }, ctx);
    }
    case "OUTLINING":
      return planChapter(cp, ctx);
    case "WRITING":
      return writePart(cp, ctx);
    default:
      return { done: true };
  }
}

function options(cp: GenerationCheckpoint): GenerationOptions {
  return (cp.options ?? {}) as GenerationOptions;
}

/** D3c: the worker's PDFs and images frozen on this chapter's checkpoint, read back for the call. */
async function dataAttachments(cp: GenerationCheckpoint) {
  const refs = Array.isArray(cp.attachments) ? (cp.attachments as unknown as AttachmentRef[]) : [];
  return refs.length ? loadDataAttachments(refs) : [];
}

/**
 * The prompt as system blocks, each a cache point: the project block (the same
 * for every chapter of the project), then the chapter block. A prompt frozen
 * before D9 has no split and goes out as one block.
 */
export function systemBlocks(cp: Pick<GenerationCheckpoint, "promptText" | "promptMeta">): ClaudeTextBlock[] {
  const meta = (cp.promptMeta ?? {}) as { projectBlockChars?: unknown };
  const chars = typeof meta.projectBlockChars === "number" ? meta.projectBlockChars : null;
  return splitPromptBlocks(cp.promptText, chars).map((text) => ({ type: "text", text, cache_control: CACHE }));
}

/** Calls Claude and adds the call's tokens and cost (failed attempts too) to the run's totals. */
/**
 * Setting `generation_effort` (3 Nov 2026): Claude's effort for chapter plans
 * and parts. Absent or invalid = the key is omitted and the API default (high)
 * applies — exactly the old behaviour. The founder lowers it to "medium" or
 * "low" after a gate-validated pilot: by EduCraft's own measurement thinking is
 * half to two thirds of a part's output tokens at the default, billed at the
 * output rate and then discarded, so this is the single biggest cost lever on
 * the 65% of spend that is chapter generation. Frozen onto the checkpoint at
 * start (options.effort), so a run never changes effort mid-way — a mid-run
 * change would invalidate the messages cache. No screen yet, like
 * `generation_paused`: set the Setting row directly.
 */
export const GENERATION_EFFORT_SETTING = "generation_effort";
const GENERATION_EFFORTS = new Set(["low", "medium", "high"]);

async function generationEffortSetting(): Promise<ClaudeEffort | null> {
  const row = await db.setting.findUnique({ where: { key: GENERATION_EFFORT_SETTING }, select: { value: true } }).catch(() => null);
  const v = row?.value?.trim().toLowerCase();
  return v && GENERATION_EFFORTS.has(v) ? (v as ClaudeEffort) : null;
}

async function callClaude(cp: GenerationCheckpoint, input: Omit<ClaudeStreamInput, "system" | "tools" | "effort">): Promise<ClaudeStreamResult> {
  try {
    const result = await streamClaude({ ...input, system: systemBlocks(cp), tools: [PLAN_TOOL], effort: options(cp).effort });
    await addTotals(cp.id, result.model, result.usage);
    return result;
  } catch (error) {
    if (error instanceof ClaudeStreamError) await addTotals(cp.id, null, error.info.usage);
    throw error;
  }
}

async function addTotals(id: string, model: string | null, u: ClaudeUsage): Promise<void> {
  const usd = costUsd(model ?? "claude-sonnet-5", u.inputTokens, u.outputTokens, u.webSearchRequests, { writeTokens: u.cacheWriteTokens, readTokens: u.cacheReadTokens });
  await db.generationCheckpoint
    .updateMany({
      where: { id },
      data: {
        inputTokens: { increment: u.inputTokens },
        outputTokens: { increment: u.outputTokens },
        cacheWriteTokens: { increment: u.cacheWriteTokens },
        cacheReadTokens: { increment: u.cacheReadTokens },
        costUsd: { increment: usd },
      },
    })
    .catch((err) => console.error("[generation] could not add usage totals", id, err));
}

async function planChapter(cp: GenerationCheckpoint, ctx: StepContext): Promise<{ done: boolean }> {
  const chapter = cp.chapterNumber;
  yieldIfNoTime(ctx, stepEstimateMs({ kind: "plan" }));
  const result = await callClaude(cp, {
    user: outlineUserBlocks(cp.briefText, chapter, await dataAttachments(cp), options(cp).wordTarget),
    toolChoice: { type: "auto" },
    maxTokens: OUTLINE_MAX_TOKENS,
    deadline: ctx.deadline,
    usage: { projectId: cp.projectId, subsystem: GENERATION_SUBSYSTEM, step: "plan", chapterNumber: chapter },
  });
  if (result.stopReason === "refusal") throw new GenerationError("Claude declined to plan this chapter.", true);
  const call = result.toolCalls.find((c) => c.name === PLAN_TOOL_NAME);
  if (!call || call.input === null) throw new GenerationError("Claude did not return a chapter plan.");
  let plan: ChapterPlan;
  try {
    plan = buildPlan(parsePlanInput(call.input, chapter));
  } catch (error) {
    if (error instanceof PlanError) throw new GenerationError(error.message);
    throw error;
  }

  const res = await saveWithRetry(() => db.generationCheckpoint.updateMany({
    where: { id: cp.id, status: "OUTLINING" },
    data: {
      status: "WRITING",
      plan: plan as unknown as Prisma.InputJsonValue,
      partCount: plan.parts.length,
      partCursor: 0,
      partialOutput: null,
      draftText: null,
      progressPercent: computeProgress({ status: "WRITING", previous: cp.progressPercent, targetWords: plan.targetWords, wordsWritten: 0 }),
      lastStepAt: new Date(),
      lastProgressAt: new Date(),
    },
  }));
  return { done: res.count === 0 };
}

function simulateFailureIfAsked(cp: GenerationCheckpoint, partIndex: number): void {
  const sim = options(cp).simulateFailure;
  if (!sim || sim.atPart !== partIndex || isProductionDeploy()) return;
  throw new GenerationError(`Simulated failure for testing: part ${partIndex + 1} was not written.`, sim.kind === "fatal");
}

async function writePart(cp: GenerationCheckpoint, ctx: StepContext): Promise<{ done: boolean }> {
  const chapter = cp.chapterNumber;
  const plan = cp.plan as unknown as ChapterPlan | null;
  if (!plan?.parts?.length) throw new GenerationError("The chapter has no plan to write from.", true);
  const k = cp.partCursor;
  const part = plan.parts[k];
  if (!part) throw new GenerationError(`Part ${k + 1} is not in the chapter plan.`, true);
  simulateFailureIfAsked(cp, k);
  yieldIfNoTime(ctx, stepEstimateMs({ kind: "part", targetWords: part.targetWords }));
  const headingNumbers = partUnits(plan, part).map((u) => unitHeadingNumber(plan, u));

  const wordsBefore = plan.parts.slice(0, k).reduce((n, p) => n + (p.words ?? 0), 0);
  const notes = writesEndnotes((cp.promptMeta as { citationPlacement?: unknown } | null)?.citationPlacement);
  const attachments = await dataAttachments(cp);
  // Rebuilt per attempt: a silent retry adds GENERATION_TEXT.writeNow to the final
  // instruction block — the one block after the last cache point, so the retry
  // still reads the whole cached prefix. The empty replies it answers were the
  // model spending its tokens on thinking; re-sending the identical prompt paid
  // the same failure again often enough to matter (1 in 8 part calls, D9).
  const userFor = (retry: number) => partUserBlocks({ briefText: cp.briefText, plan, partialOutput: cp.partialOutput, chapter, partIndex: k, attachments, notes, nudge: retry > 0 });

  // Live progress: the streaming text is saved every few thousand characters, one write at a time.
  let draft = "";
  let savedChars = 0;
  let savedAt = Date.now();
  let progress = cp.progressPercent;
  let saving = null as Promise<unknown> | null;
  const saveDraft = () => {
    const text = draft;
    savedChars = text.length;
    savedAt = Date.now();
    progress = computeProgress({ status: "WRITING", previous: progress, targetWords: plan.targetWords, wordsWritten: wordsBefore + countWords(text) });
    saving = db.generationCheckpoint
      .updateMany({ where: { id: cp.id, status: "WRITING", partCursor: k }, data: { draftText: text, progressPercent: progress, lastStepAt: new Date() } })
      .catch((err) => console.warn("[generation] draft save failed", cp.id, err))
      .finally(() => {
        saving = null;
      });
  };

  // A "structural empty" reply is one where the model spent its output tokens on
  // thinking, on a very short refusal-like note, or on nothing at all. In the D9
  // live test about one part call in eight came back this way. Its cost is spent
  // (Anthropic already billed the call, which addTotals wrote down), but there is
  // no chapter text to keep. We ask again, up to STRUCTURAL_EMPTY_SILENT_RETRIES
  // times, without counting the empty call against the four-in-a-row failure cap
  // that makes a chapter FAILED. Each retry checks the slice deadline first, so
  // a run out of time hands over cleanly instead of looping.
  let result: ClaudeStreamResult;
  let silentRetries = 0;
  for (;;) {
    // A retry starts a new save chain, so each attempt's draft is what actually reached us.
    draft = "";
    savedChars = 0;
    savedAt = Date.now();
    try {
      result = await callClaude(cp, {
        user: userFor(silentRetries),
        toolChoice: { type: "none" },
        maxTokens: partMaxTokens(part.targetWords, cp.failedSteps),
        deadline: ctx.deadline,
        onText: (delta) => {
          draft += delta;
          if (!saving && (draft.length - savedChars >= DRAFT_SAVE_CHARS || Date.now() - savedAt >= DRAFT_SAVE_MS)) saveDraft();
        },
        usage: { projectId: cp.projectId, subsystem: GENERATION_SUBSYSTEM, step: `part_${k + 1}${silentRetries ? `_r${silentRetries}` : ""}`, chapterNumber: chapter },
      });
    } finally {
      if (saving) await saving;
    }

    if (result.stopReason === "refusal") throw new GenerationError(`Claude declined to write part ${k + 1}.`, true);
    if (result.stopReason === "max_tokens") break; // handled below

    if (!isStructuralEmpty(result) || silentRetries >= STRUCTURAL_EMPTY_SILENT_RETRIES) break;
    silentRetries++;
    console.warn(
      `[generation] chapter ${chapter} part ${k + 1}: structural empty reply (${result.usage.outputTokens} output tokens, ${result.text.length} chars). Silent retry ${silentRetries} of ${STRUCTURAL_EMPTY_SILENT_RETRIES}; not counted against the failure cap.`,
    );
    yieldIfNoTime({ ...ctx, firstInSlice: false }, stepEstimateMs({ kind: "part", targetWords: part.targetWords }));
  }

  if (result.stopReason === "max_tokens") throw new GenerationError(`Part ${k + 1} was cut off at the length limit.`);
  const { body, report } = splitAgentReport(result.text);
  // The banned transition openers are dropped here, free, so the chapter check never fails on them.
  const text = fixMechanicalVoice(cleanPartText(body, chapter, { first: k === 0 })).text;
  const problem = nonAnswerReason(text, { firstHeading: headingNumbers[0], targetWords: part.targetWords });
  if (problem) {
    // Keep what came back for inspection; it is never appended to the chapter.
    await db.generationCheckpoint.updateMany({ where: { id: cp.id, status: "WRITING", partCursor: k }, data: { draftText: result.text } }).catch(() => {});
    const opening = result.text.replace(/\s+/g, " ").trim().slice(0, 160);
    const carriedOn = silentRetries > 0 ? ` after ${silentRetries} silent retr${silentRetries === 1 ? "y" : "ies"}` : "";
    throw new GenerationError(`Part ${k + 1} was not written${carriedOn}: ${problem} (stop reason ${result.stopReason ?? "none"}; reply began "${opening}").`);
  }
  const words = countWords(text);

  const warnings = missingHeadings(text, headingNumbers).map((n) => `Heading ${n} was not found in the text.`);
  const parts = plan.parts.map((p, i) => (i === k ? { ...p, done: true, words, chars: text.length, outputTokens: result.usage.outputTokens, warnings } : p));
  const partialOutput = cp.partialOutput ? cp.partialOutput + PART_SEPARATOR + text : text;
  const last = k + 1 >= plan.parts.length;
  const now = new Date();
  // A paid-for part must not be lost to one failed write (the shared pooler has had timeouts): retry it before giving up.
  const res = await saveWithRetry(() => db.generationCheckpoint.updateMany({
    where: { id: cp.id, status: "WRITING", partCursor: k },
    data: {
      plan: { ...plan, parts, ...(report ? { agentReport: report } : {}) } as unknown as Prisma.InputJsonValue,
      partCursor: k + 1,
      partialOutput,
      draftText: null,
      lastStepAt: now,
      lastProgressAt: now,
      ...(last
        ? { status: "COMPLETED" as const, fullOutput: partialOutput, outputHash: chapterTextHash(partialOutput), progressPercent: 100, completedAt: now, errorMessage: null, lastError: null }
        : { progressPercent: computeProgress({ status: "WRITING", previous: progress, targetWords: plan.targetWords, wordsWritten: wordsBefore + words }) }),
    },
  }));
  // Chapter review: the finished chapter becomes the AI draft the specialist reviews (a Word file, with the
  // free automated checks). Never fails the chapter: a page load or the orchestrator makes the draft later.
  if (last && res.count > 0) {
    await import("@/lib/services/chapter-review")
      .then((m) => m.ensureChapterDraft(cp.projectId, cp.chapterNumber))
      .catch((error) => console.warn(`[chapter review] draft for chapter ${cp.chapterNumber} not made yet`, error instanceof Error ? error.message : error));
  }
  return { done: res.count === 0 || last };
}

/** Marks a run FAILED. partialOutput (the parts already written) and the failing part's draft are kept. */
export async function failChapterGeneration(checkpointId: string, message: string, failedSteps: number): Promise<boolean> {
  const res = await db.generationCheckpoint.updateMany({
    where: { id: checkpointId, status: { in: ACTIVE_STATUSES } },
    data: { status: "FAILED", errorMessage: message, lastError: message, failedSteps, lockedUntil: null, lastStepAt: new Date() },
  });
  return res.count > 0;
}

/**
 * D9, the watchdog: marks a run STALLED (no plan or part saved for 90 minutes
 * although it was carried on). Everything written is kept. A slice still
 * holding the run loses it: its next save is compare-and-set on the status.
 */
export async function stallChapterGeneration(checkpointId: string, message: string): Promise<boolean> {
  const res = await db.generationCheckpoint.updateMany({
    where: { id: checkpointId, status: { in: ACTIVE_STATUSES } },
    data: { status: "STALLED", errorMessage: message, lastError: message, lockedUntil: null, lastStepAt: new Date() },
  });
  return res.count > 0;
}

// ─── Reading runs ───────────────────────────────────────────────────────────

/** Everything a progress display needs, without the (large) prompt and text columns. */
export const SNAPSHOT_SELECT = {
  id: true,
  projectId: true,
  chapterNumber: true,
  status: true,
  progressPercent: true,
  partCursor: true,
  partCount: true,
  failedSteps: true,
  errorMessage: true,
  lastError: true,
  lockedUntil: true,
  lastStepAt: true,
  lastProgressAt: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  inputTokens: true,
  outputTokens: true,
  cacheWriteTokens: true,
  cacheReadTokens: true,
  costUsd: true,
} satisfies Prisma.GenerationCheckpointSelect;

export type GenerationSnapshot = Prisma.GenerationCheckpointGetPayload<{ select: typeof SNAPSHOT_SELECT }>;

export async function listGenerationSnapshots(projectId: string, chapter?: number): Promise<GenerationSnapshot[]> {
  return db.generationCheckpoint.findMany({
    where: { projectId, ...(chapter ? { chapterNumber: chapter } : {}) },
    orderBy: { chapterNumber: "asc" },
    select: SNAPSHOT_SELECT,
  });
}

/** Status for the API: the snapshot plus totals; with `withOutput`, the plan and the text. Never the prompt. */
export async function getGenerationStatus(projectId: string, opts: { chapter?: number; withOutput?: boolean } = {}) {
  const rows = await db.generationCheckpoint.findMany({
    where: { projectId, ...(opts.chapter ? { chapterNumber: opts.chapter } : {}) },
    orderBy: { chapterNumber: "asc" },
    select: {
      ...SNAPSHOT_SELECT,
      promptMeta: true,
      plan: true,
      ...(opts.withOutput ? { partialOutput: true, draftText: true, fullOutput: true } : {}),
    },
  });
  const rate = await getUsdToNairaRate();
  return rows.map((r) => {
    const plan = r.plan as unknown as ChapterPlan | null;
    return {
      ...r,
      tokensUsed: r.inputTokens + r.cacheWriteTokens + r.cacheReadTokens + r.outputTokens,
      costNaira: Math.round(r.costUsd * rate * 100) / 100,
      plan: plan ? { targetWords: plan.targetWords, sections: plan.sections, parts: plan.parts, agentReport: plan.agentReport ?? null } : null,
    };
  });
}

/** The finished chapter's length, for the completion event (read once per run, not on every poll). */
export async function chapterOutputStats(checkpointId: string): Promise<{ outputLength: number; words: number } | null> {
  return (await chapterOutputStatsMany([checkpointId])).get(checkpointId) ?? null;
}

/** The same for several runs in one query (a stream's first read sends every finished chapter at once). */
export async function chapterOutputStatsMany(checkpointIds: string[]): Promise<Map<string, { outputLength: number; words: number }>> {
  const stats = new Map<string, { outputLength: number; words: number }>();
  if (checkpointIds.length === 0) return stats;
  const rows = await db.generationCheckpoint.findMany({ where: { id: { in: checkpointIds } }, select: { id: true, fullOutput: true } });
  for (const row of rows) {
    if (row.fullOutput) stats.set(row.id, { outputLength: row.fullOutput.length, words: countWords(row.fullOutput) });
  }
  return stats;
}

/** Project.id from an id or EC code, scoped to a worker's own assignments when a workerId is given. */
export async function resolveGenerationProject(idOrCode: string, workerId?: string): Promise<{ id: string; projectId: string } | null> {
  return db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }], ...(workerId ? { workerId } : {}) },
    select: { id: true, projectId: true },
  });
}
