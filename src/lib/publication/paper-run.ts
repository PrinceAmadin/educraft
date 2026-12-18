/**
 * Writes a journal paper from a report, in the background, and builds it as a Word file.
 *
 *   start      the founder or the COO presses "Write paper N" on the Papers tab. The report is read
 *              now and frozen on the row (sourceHash), with the founder's template and HQ's notes,
 *              so every call of the run shares one cached prefix.
 *   plan       one call: Claude records the focus, title block, abstract, keywords, five sections
 *              and the works it cites (validatePaperPlan; a refused plan goes back with its reasons).
 *   parts      the sections, a few at a time, each one streamed call.
 *   build      on demand: buildPublicationDocument, then the paper's own checks (the PQ rules, the
 *              73-rule formatting layer, the voice scan), stored for the card.
 *
 * Runs in slices like a chapter: a slice owns the lease it wrote and holds it for longer than a
 * function can live, so no heartbeat is needed and two slices can never run one paper at once. A
 * slice that runs out of time hands over to a fresh invocation; a run whose chain breaks is carried
 * on by the next read of the Papers tab.
 */

import { maxHops, sliceBudgetMs } from "@/lib/host";
import { fixMechanicalVoice } from "@/lib/quality/voice-scan";
import crypto from "crypto";
import mammoth from "mammoth";
import path from "path";
import { Packer } from "docx";
import { waitUntil } from "@/lib/background";
import { Prisma, type PaperRun } from "@prisma/client";
import { db } from "@/lib/db";
import { ClaudeStreamError, streamClaude, type ClaudeContentBlock, type ClaudeStreamResult, type ClaudeTextBlock } from "@/lib/anthropic";
import { selfBaseUrl } from "@/lib/self-base-url";
import { lookupDepartment } from "@/lib/generation/department-map";
import { buildPublicationDocument } from "@/lib/assembly/assemble-publication";
import { finalizeDocx } from "@/lib/assembly/finalize-docx";
import { formatProfileFor } from "@/lib/assembly/format-profile";
import type { AssemblyInput } from "@/lib/assembly/assemble";
import { readDocxParts, runFormattingChecks, FORMATTING_RULES } from "@/lib/quality/formatting-checks";
import { scanChapterVoice } from "@/lib/screening/final-practical";
import { PUBLICATION_SERVICE_CODE, isPublicationService, normalizePaperCount } from "@/lib/publication-pricing";
import { PAPERS_ORDER_TEXT, reportReadyForPapers } from "./papers-order-rules";
import { orderedPapers } from "@/lib/deliverables";
import { notifyUsers } from "@/lib/services/notifications";
import { projectLinkFor } from "@/lib/services/project-links";
import {
  PAPER_PLAN_TOOL,
  PAPER_TEXT,
  limitsFor,
  checkPaper,
  checksSummary,
  alignEquationLabels,
  cleanPartText,
  isTechnicalSection,
  paperPartMaxTokens,
  paperParts,
  paperSectionsFor,
  partProblem,
  blockingProblems,
  reconcileCitations,
  validatePaperPlan,
  wordsIn,
  type PaperCheck,
  type PaperPlan,
} from "./paper-rules";
import {
  GENERAL_MANUSCRIPT,
  JOURNAL_TEXT,
  abstractParts,
  journalHeadingNumbers,
  journalLayout,
  journalNotes,
  journalReferenceStyle,
  missingRules,
  paperReleaseProblems,
  paperStatements,
  readApproval,
  readPaperJournal,
  readRules,
  ruleList,
  saysSimulated,
  type AuthorApproval,
  type PaperJournal,
} from "./journal-rules";
import { PaperSourceError, paperMedia, pdfAttachment, resolvePaperSource } from "./paper-source";
import { DEFAULT_STEP_TIMES, type RunTiming } from "@/lib/generation/run-progress";
import { usualStepTimes } from "@/lib/services/run-timing";
import { notifyRunStopped } from "@/lib/services/run-stopped";
import type { RepairLog } from "@/lib/repair/engine";
import { lookAtPictures, rankFindings } from "./paper-insights";
import { insightsForPlan, type PaperInsights } from "./insight-rules";

const TEMPLATE_PATH = path.join(process.cwd(), "prompts", "publication", "MASTER PUBLICATION PAPER GENERATION TEMPLATE.docx");
/** A lease longer than a function can live (300 s): the slice that holds it cannot be outlived by it. */
const LEASE_MS = 310_000;
const SLICE_DEADLINE_MS = (): number => sliceBudgetMs();
const SAFETY_MS = 10_000;
const MAX_HOPS = (): number => maxHops(5);
const MAX_FAILURES = 4;
const MAX_PLAN_REFUSALS = 3;
/** A run with a lapsed lease and nothing written for this long is carried on by the next read. */
const QUIET_MS = 60_000;
const ACTIVE: PaperRun["status"][] = ["PENDING", "PLANNING", "WRITING"];
/** The states a run is still being written in (arm-resume.ts carries these on from the tick). */
export const PAPER_ACTIVE: readonly string[] = ACTIVE;

export class PaperRunError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

// ─── The template ────────────────────────────────────────────────────────────

let templateCache: Promise<string> | null = null;

/** The founder's template, read once per process. The file is never edited. */
export function paperTemplate(): Promise<string> {
  templateCache ??= mammoth
    .extractRawText({ path: TEMPLATE_PATH })
    .then((r) => r.value.replace(/\n{3,}/g, "\n\n").trim())
    .catch((e) => {
      templateCache = null;
      throw e;
    });
  return templateCache;
}

// ─── Starting ────────────────────────────────────────────────────────────────

const PROJECT_SELECT = {
  id: true,
  projectId: true,
  projectTitle: true,
  additionalData: true,
  specialInstructions: true,
  service: { select: { serviceCode: true } },
  client: { select: { fullName: true, email: true, department: true, university: { select: { name: true } } } },
} satisfies Prisma.ProjectSelect;

type PaperProject = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;

async function paperProject(projectDbId: string): Promise<PaperProject> {
  const project = await db.project.findUnique({ where: { id: projectDbId }, select: PROJECT_SELECT });
  if (!project) throw new PaperRunError("Project not found", 404, "NOT_FOUND");
  if (!isPublicationService(project.service?.serviceCode)) throw new PaperRunError("This project is not a publication order.", 409, "NOT_A_PUBLICATION");
  return project;
}

function sectionOf(project: Pick<PaperProject, "client">) {
  return lookupDepartment(project.client.department)?.section ?? null;
}

export async function startPaper(input: { projectDbId: string; paper: number; focus?: string | null; replace?: boolean; journalId?: string | null; actorId: string }): Promise<PaperRun> {
  const project = await paperProject(input.projectDbId);
  const papers = normalizePaperCount(orderedPapers(project.additionalData));
  if (!Number.isInteger(input.paper) || input.paper < 1 || input.paper > papers) {
    throw new PaperRunError(`This order is for ${papers} paper${papers === 1 ? "" : "s"}.`, 400, "BAD_PAPER");
  }
  const existing = await db.paperRun.findUnique({ where: { projectId_paperNumber: { projectId: project.id, paperNumber: input.paper } } });
  if (existing && ACTIVE.includes(existing.status) && existing.lockedUntil && existing.lockedUntil > new Date()) {
    throw new PaperRunError(`Paper ${input.paper} is being written now.`, 409, "RUNNING");
  }
  if (existing && !input.replace) throw new PaperRunError(`Paper ${input.paper} has already been written. Write it again to replace it.`, 409, "EXISTS");

  // The journal's rules are frozen on the paper now. One with a rule still to confirm is refused before
  // any credit is spent: a paper written to a guess would only have to be written again.
  let journal: PaperJournal = GENERAL_MANUSCRIPT;
  if (input.journalId) {
    const row = await db.journalProfile.findFirst({ where: { id: input.journalId, archivedAt: null }, select: { id: true, name: true, rules: true } });
    if (!row) throw new PaperRunError("That journal is no longer on the Journals page. Choose another.", 409, "NO_JOURNAL");
    journal = { id: row.id, name: row.name, rules: readRules(row.rules) };
    const missing = missingRules(journal.rules);
    if (missing.length) throw new PaperRunError(JOURNAL_TEXT.refusedStart(row.name, missing), 409, "JOURNAL_NOT_READY");
  }

  let source;
  try {
    source = await resolvePaperSource(project.id);
  } catch (e) {
    if (e instanceof PaperSourceError) throw new PaperRunError(e.message, 409, "NO_SOURCE");
    throw e;
  }
  // Drawn from one of our own reports: its chapters must be final, or a paper could report figures the report later changes.
  if (source.ref.startsWith("PROJECT:")) {
    const report = await db.project.findUnique({ where: { id: source.ref.slice("PROJECT:".length) }, select: { projectId: true, status: true } });
    if (report && !reportReadyForPapers(report.status)) throw new PaperRunError(PAPERS_ORDER_TEXT.reportNotApproved(report.projectId), 409, "REPORT_NOT_APPROVED");
  }
  const section = sectionOf(project);
  const own = journalNotes(journal, limitsFor(journal), saysSimulated(source.text));
  const promptText = [await paperTemplate(), PAPER_TEXT.corrections({ sections: paperSectionsFor(section, journal), technical: isTechnicalSection(section), journal: journal.id ? journal.name : null }), PAPER_TEXT.outputFormat, ...(own ? [own] : [])].join("\n\n");

  const data = {
    status: "PENDING" as const,
    requestedFocus: input.focus?.trim() || null,
    sourceRef: source.ref,
    sourceLabel: source.label,
    sourceKind: source.kind,
    sourceHash: source.hash,
    sourceText: source.text,
    promptText,
    plan: Prisma.DbNull,
    partCursor: 0,
    partCount: 0,
    partialOutput: null,
    fullOutput: null,
    checks: Prisma.DbNull,
    insights: Prisma.DbNull,
    journal: journal as unknown as Prisma.InputJsonValue,
    // A new text needs a new approval.
    authorApproval: Prisma.DbNull,
    failedSteps: 0,
    lastError: null,
    lockedUntil: null,
    startedById: input.actorId,
    startedAt: new Date(),
    completedAt: null,
  };
  const run = existing
    ? await db.paperRun.update({ where: { id: existing.id }, data })
    : await db.paperRun.create({ data: { ...data, projectId: project.id, paperNumber: input.paper } });
  waitUntil(runPaperSlice(run.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[paper] first slice failed", e)));
  return run;
}

// ─── The calls ───────────────────────────────────────────────────────────────

function brief(project: PaperProject, run: PaperRun): string {
  return PAPER_TEXT.brief({
    paper: run.paperNumber,
    papers: normalizePaperCount(orderedPapers(project.additionalData)),
    discipline: project.client.department?.trim() || "not stated",
    university: project.client.university?.name ?? null,
    clientName: project.client.fullName,
    clientEmail: project.client.email,
    instructions: project.specialInstructions,
  });
}

async function sourceBlock(run: PaperRun): Promise<ClaudeContentBlock> {
  if (run.sourceKind === "PDF") return pdfAttachment(run.sourceRef);
  return { type: "text", text: `${PAPER_TEXT.sourceHeading(run.sourceLabel)}\n\n${run.sourceText}`, cache_control: { type: "ephemeral" } };
}

function planText(plan: PaperPlan): string {
  const { notes: _notes, ...rest } = plan;
  void _notes;
  return `THE PLAN (recorded with record_paper_plan)\n${JSON.stringify(rest, null, 1)}`;
}

/** Every call carries the plan tool, so the cached prefix (tools, then the system prompt) never changes. */
async function call(run: PaperRun, user: ClaudeContentBlock[], opts: { plan: boolean; maxTokens: number; deadline: number; step: string }): Promise<ClaudeStreamResult> {
  const system: ClaudeTextBlock[] = [{ type: "text", text: run.promptText, cache_control: { type: "ephemeral" } }];
  return streamClaude({
    system,
    user,
    tools: [PAPER_PLAN_TOOL],
    toolChoice: { type: opts.plan ? "auto" : "none" },
    maxTokens: opts.maxTokens,
    // The NALT pilot's lesson: at the API default (high) a long part can spend its whole budget
    // thinking and return nothing; medium wrote the same text first time.
    effort: "medium",
    deadline: opts.deadline,
    usage: { projectId: run.projectId, subsystem: "publication", step: opts.step },
  });
}

/** Every paper this client already has planned, in this order or another one, so no two are the same study. */
async function otherPlans(run: PaperRun): Promise<{ n: number; title: string; focus: string }[]> {
  const own = await db.project.findUniqueOrThrow({ where: { id: run.projectId }, select: { clientId: true } });
  const orders = await db.project.findMany({
    where: { clientId: own.clientId, service: { serviceCode: PUBLICATION_SERVICE_CODE }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
    orderBy: { createdAt: "asc" },
    select: { id: true, projectTitle: true },
  });
  const rows = await db.paperRun.findMany({
    where: { projectId: { in: orders.map((o) => o.id) }, id: { not: run.id } },
    orderBy: [{ projectId: "asc" }, { paperNumber: "asc" }],
    select: { projectId: true, plan: true },
  });
  const planned = rows
    .map((r) => ({ projectId: r.projectId, plan: r.plan as Partial<PaperPlan> | null }))
    .filter((r) => r.plan?.title);
  // An earlier paper finished outside HQ's writer has no plan: its order's own title still says what it covers.
  const untold = orders.filter((o) => o.id !== run.projectId && o.projectTitle?.trim() && !planned.some((r) => r.projectId === o.id));
  return [
    ...planned.map((r) => ({ title: String(r.plan!.title), focus: String(r.plan!.focus ?? "") })),
    ...untold.map((o) => ({ title: o.projectTitle!.trim(), focus: "as its title says" })),
  ].map((p, i) => ({ n: i + 1, ...p }));
}

async function planStep(run: PaperRun, project: PaperProject, lease: Lease, deadline: number): Promise<void> {
  // HQ reads the report first (18 Dec 2026): the pictures, then the findings, each in its own slice.
  const stored = (run.insights as PaperInsights | Pick<PaperInsights, "pictures" | "at"> | null) ?? null;
  if (run.sourceKind === "TEXT" && !stored) {
    const pictures = await lookAtPictures(run);
    await owned(lease, { insights: { at: new Date().toISOString(), pictures } as unknown as Prisma.InputJsonValue, status: "PLANNING" });
    return;
  }
  if (run.sourceKind === "TEXT" && stored && !("findings" in stored)) {
    const ranked = await rankFindings(run, stored.pictures);
    await owned(lease, { insights: { ...stored, ...ranked } as unknown as Prisma.InputJsonValue, status: "PLANNING" });
    return;
  }
  const insights = stored && "findings" in stored ? (stored as PaperInsights) : null;
  const journal = readPaperJournal(run.journal);
  const prior = (run.plan as { refused?: string[]; refusals?: number } | null) ?? null;
  const refused = prior?.refused ?? [];
  const user: ClaudeContentBlock[] = [
    await sourceBlock(run),
    { type: "text", text: brief(project, run) },
    { type: "text", text: [PAPER_TEXT.planInstruction({ focus: run.requestedFocus, previous: await otherPlans(run), target: limitsFor(journal).words.target, limits: limitsFor(journal), sections: paperSectionsFor(sectionOf(project), journal).length }), insightsForPlan(insights), ...(refused.length ? [PAPER_TEXT.planRefused(refused)] : [])].filter(Boolean).join("\n\n") },
  ];
  const result = await call(run, user, { plan: true, maxTokens: 16_000, deadline, step: `paper${run.paperNumber}_plan` });
  const tool = result.toolCalls.find((t) => t.name === PAPER_PLAN_TOOL.name);
  if (!tool) throw new Error("The reply recorded no plan.");
  const checked = validatePaperPlan(tool.input, { sections: paperSectionsFor(sectionOf(project), journal), sourceText: run.sourceKind === "TEXT" ? run.sourceText : null, journal, insights });
  const blocking = blockingProblems(checked, prior?.refusals ?? 0);
  if (blocking.length) {
    const refusals = (prior?.refusals ?? 0) + 1;
    await owned(lease, {
      plan: { refused: blocking, refusals, lastReply: JSON.stringify(tool.input).slice(0, 20_000) } as Prisma.InputJsonValue,
      lastError: `The plan was refused: ${blocking.join(" ")}`,
      ...(refusals >= MAX_PLAN_REFUSALS ? { status: "FAILED" as const } : { status: "PLANNING" as const }),
    });
    return;
  }
  // A soft fault that survived its one refusal is accepted, and the card says so (PQ3 flags it too).
  const plan = { ...checked.plan, notes: [...checked.plan.notes, ...checked.soft.map((x) => `Accepted for the specialist to fix in Word: ${x}`)] };
  const parts = paperParts(plan.sections);
  await owned(lease, { plan: plan as unknown as Prisma.InputJsonValue, status: "WRITING", partCursor: 0, partCount: parts.length, partialOutput: "", failedSteps: 0, lastError: null });
}

async function partStep(run: PaperRun, project: PaperProject, lease: Lease, deadline: number): Promise<void> {
  const plan = run.plan as unknown as PaperPlan;
  const parts = paperParts(plan.sections);
  const index = run.partCursor;
  const sections = parts[index].map((i) => plan.sections[i]);
  const words = sections.reduce((a, s) => a + s.words, 0);
  const written = run.partialOutput?.trim() ?? "";
  const user: ClaudeContentBlock[] = [
    await sourceBlock(run),
    { type: "text", text: brief(project, run) },
    { type: "text", text: planText(plan), cache_control: { type: "ephemeral" } },
    ...(written ? [{ type: "text" as const, text: `THE PAPER SO FAR\n\n${written}`, cache_control: { type: "ephemeral" as const } }] : []),
    {
      type: "text",
      text: PAPER_TEXT.partInstruction({
        part: index + 1,
        parts: parts.length,
        sections,
        figures: (plan.figures ?? []).filter((f) => parts[index].includes(f.section - 1)),
        nudge: run.failedSteps > 0,
      }),
    },
  ];
  const result = await call(run, user, { plan: false, maxTokens: paperPartMaxTokens(words, run.failedSteps), deadline, step: `paper${run.paperNumber}_part${index + 1}` });
  const text = fixMechanicalVoice(cleanPartText(result.text ?? "")).text;
  const problem = result.stopReason === "max_tokens" ? "The reply was cut off before the sections were finished." : partProblem(text, sections[0].title, words);
  if (problem) throw new Error(problem);
  const paper = written ? `${written}\n\n${text}` : text;
  if (index + 1 < parts.length) {
    await owned(lease, { partialOutput: paper, partCursor: index + 1, failedSteps: 0, lastError: null });
    return;
  }
  await owned(lease, { partialOutput: paper, fullOutput: paper, partCursor: parts.length, status: "COMPLETED", completedAt: new Date(), failedSteps: 0, lastError: null });
  // The checks need the built document; a failure here never undoes a written paper.
  const checked = await refreshPaperChecks(run.id).catch((e) => {
    console.error("[paper] checks failed", e);
    return null;
  });
  // Fix only what failed, in place and automatically (17 Dec 2026): never a rewrite.
  const repair = await import("./paper-repair");
  // A reviewer's pass first (Opus, as a journal reviewer), then the checks' repair: both edit in place.
  void checked;
  await repair.startPaperReviewAndRepair(run.id, "HQ, automatically").catch((e) => console.error("[paper] the review did not start", e));
  if (run.startedById) {
    await notifyUsers([run.startedById], {
      type: "info",
      title: `Paper ${run.paperNumber} is written: ${project.projectId}`,
      message: `"${plan.title}" is ready to check and download on the Papers tab.`,
      link: await projectLinkFor(run.startedById, project.projectId, "papers"),
    }).catch(() => undefined);
  }
}

// ─── The lease and the slices ────────────────────────────────────────────────

/** The lease a slice took: the exact lockedUntil it wrote is its token. Passed explicitly, never kept in
 *  a module variable, because one warm instance can run two slices (of two papers) at once. */
interface Lease {
  id: string;
  until: Date;
}

/** A write only the slice holding the lease can make. */
async function owned(lease: Lease, data: Prisma.PaperRunUpdateManyMutationInput): Promise<void> {
  const res = await db.paperRun.updateMany({ where: { id: lease.id, lockedUntil: lease.until }, data });
  if (res.count !== 1) throw new LeaseLost();
}

class LeaseLost extends Error {}

function stepEstimateMs(run: PaperRun): number {
  if (run.status !== "WRITING" || !run.plan) {
    // The reading before the plan: the pictures (Haiku, a few batches), then Opus over the whole report.
    if (run.sourceKind === "TEXT" && !run.insights) return 120_000;
    if (run.sourceKind === "TEXT" && run.insights && !("findings" in (run.insights as object))) return 200_000;
    return 90_000;
  }
  const plan = run.plan as unknown as PaperPlan;
  const part = paperParts(plan.sections)[run.partCursor] ?? [];
  const words = part.reduce((a, i) => a + (plan.sections[i]?.words ?? 0), 0);
  return 40_000 + words * 60;
}

function tokenSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

export function signPaperToken(runId: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(`paper-step:${runId}`).digest("hex");
}

export function verifyPaperToken(runId: string, token: string | null): boolean {
  if (!token) return false;
  const expected = Buffer.from(signPaperToken(runId));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

async function scheduleSlice(runId: string, hop: number): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-paper-token": signPaperToken(runId) };
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const res = await fetch(`${selfBaseUrl()}/api/internal/papers/step`, {
    method: "POST",
    headers,
    body: JSON.stringify({ runId, hop }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`The next slice was refused (HTTP ${res.status}).`);
}

/**
 * One slice: take the lease, run steps while they fit before the deadline, release, hand over.
 * Never throws: a failed step is counted and retried, and the reason kept on the row.
 */
export async function runPaperSlice(runId: string, ctx: { invokedAt: number; hop: number }): Promise<void> {
  const until = new Date(ctx.invokedAt + LEASE_MS);
  const now = new Date();
  const took = await db.paperRun.updateMany({
    where: { id: runId, status: { in: ACTIVE }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: until },
  });
  if (took.count !== 1) return;
  const lease: Lease = { id: runId, until };
  const deadline = ctx.invokedAt + SLICE_DEADLINE_MS();
  let more = false;
  try {
    for (;;) {
      const run = await db.paperRun.findUnique({ where: { id: runId } });
      if (!run || !ACTIVE.includes(run.status) || run.lockedUntil?.getTime() !== until.getTime()) break;
      if (Date.now() + stepEstimateMs(run) > deadline - SAFETY_MS) {
        more = true;
        break;
      }
      const project = await paperProject(run.projectId);
      try {
        if (run.status === "WRITING") await partStep(run, project, lease, deadline);
        else await planStep(run, project, lease, deadline);
      } catch (e) {
        if (e instanceof LeaseLost) break;
        const message = e instanceof ClaudeStreamError ? e.message : e instanceof Error ? e.message : String(e);
        const deadlineHit = e instanceof ClaudeStreamError && e.info.deadline;
        const failures = deadlineHit ? run.failedSteps : run.failedSteps + 1;
        await owned(lease, {
          failedSteps: failures,
          lastError: message.slice(0, 1000),
          ...(failures >= MAX_FAILURES ? { status: "FAILED" as const } : run.status === "PENDING" ? { status: "PLANNING" as const } : {}),
        }).catch(() => undefined);
        if (failures >= MAX_FAILURES) break;
        if (deadlineHit) {
          more = true;
          break;
        }
      }
    }
  } finally {
    await db.paperRun.updateMany({ where: { id: runId, lockedUntil: until }, data: { lockedUntil: null } }).catch(() => undefined);
  }
  const ended = await db.paperRun.findUnique({ where: { id: runId }, select: { status: true, lastError: true, paperNumber: true, startedById: true, project: { select: { projectId: true } } } }).catch(() => null);
  if (ended?.status === "FAILED") {
    await notifyRunStopped({ projectCode: ended.project.projectId, what: `Paper ${ended.paperNumber}`, reason: ended.lastError, tab: "papers", startedById: ended.startedById });
  }
  // Vercel refuses a chain more than five functions deep; past that, the next read of the tab carries on.
  if (more && ctx.hop < MAX_HOPS()) await scheduleSlice(runId, ctx.hop + 1).catch((e) => console.error("[paper] could not hand over", e));
}

// ─── Building and checking ───────────────────────────────────────────────────

const BUILD_SELECT = {
  projectId: true,
  client: { select: { fullName: true, faculty: true, department: true, university: { select: { name: true } } } },
} satisfies Prisma.ProjectSelect;

/** The paper as AssemblyInput: one "chapter" holding all five sections, numbered straight through. */
async function paperInput(run: PaperRun): Promise<AssemblyInput> {
  const plan = run.plan as unknown as PaperPlan;
  const project = await db.project.findUniqueOrThrow({ where: { id: run.projectId }, select: BUILD_SELECT });
  // The banned constructions are fixed at build time too, so a paper written before a rule changed
  // (EC-00035's "remains", 3 Dec 2026) comes out clean the next time it is downloaded, with no Claude call.
  const text = alignEquationLabels(fixMechanicalVoice(run.fullOutput ?? "").text).text;
  const abstract = fixMechanicalVoice(plan.abstract ?? "").text;
  const journal = readPaperJournal(run.journal);
  return {
    projectCode: project.projectId,
    title: plan.title,
    student: { name: project.client.fullName, matric: null },
    university: project.client.university?.name ?? "",
    faculty: project.client.faculty ?? "",
    department: project.client.department ?? "",
    supervisor: null,
    hod: null,
    submission: run.completedAt ?? new Date(),
    dedication: { type: null, details: null },
    acknowledgementNote: null,
    mode: null,
    section: null,
    documentFormat: "PUBLICATION",
    paper: { authors: plan.authors, affiliation: plan.affiliation, correspondingEmail: plan.correspondingEmail, abstract, keywords: plan.keywords, layout: journalLayout(journal), headingNumbers: journalHeadingNumbers(journal), references: journalReferenceStyle(journal), abstractParts: abstractParts(abstract, ruleList(journal, "abstractHeadings")), statements: paperStatements(journal) },
    // Author-date in the text (Pozar, 2012); the reference list is built in the accepted papers' own
    // form by the journal builder (journalReference), whatever style the report used.
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: [{ number: 1, text }],
    media: await paperMedia(run.sourceRef, text),
    references: plan.references.map((r) => ({ title: r.title, proposedTitle: "", authors: r.authors, year: r.year, journal: r.venue, doi: r.doi })),
    includePrelims: false,
  };
}

export async function buildPaperDocx(run: PaperRun): Promise<{ buffer: Buffer; input: AssemblyInput; report: ReturnType<typeof buildPublicationDocument>["report"] }> {
  if (run.status !== "COMPLETED" || !run.fullOutput || !run.plan) throw new PaperRunError("This paper has not been written yet.", 409, "NOT_WRITTEN");
  const input = await paperInput(run);
  const { doc, report } = buildPublicationDocument(input);
  const buffer = await finalizeDocx(await Packer.toBuffer(doc), formatProfileFor(input));
  return { buffer, input, report };
}

export interface StoredPaperChecks {
  at: string;
  items: PaperCheck[];
  words: number;
  notes: string[];
}

/** Builds the paper and stores its checks: the PQ rules, the formatting layer and the voice scan. */
export async function refreshPaperChecks(runId: string): Promise<StoredPaperChecks | null> {
  const run = await db.paperRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "COMPLETED" || !run.plan || !run.fullOutput) return null;
  let plan = run.plan as unknown as PaperPlan;
  const sourceText = run.sourceKind === "TEXT" ? run.sourceText : null;
  // A work the paper cites but the plan did not list is taken from the report's own reference list
  // (never generated), and kept on the plan so the built paper lists it.
  const reconciled = reconcileCitations(plan, run.fullOutput, sourceText);
  if (reconciled.added.length) {
    plan = { ...plan, references: reconciled.references, notes: [...plan.notes, ...reconciled.added.map((a) => `Added to the reference list from the report's own list: ${a}.`)] };
    await db.paperRun.update({ where: { id: run.id }, data: { plan: plan as unknown as Prisma.InputJsonValue } });
  }
  const current = { ...run, plan: plan as unknown as Prisma.JsonValue };
  const items = checkPaper({ plan, body: alignEquationLabels(run.fullOutput).text, sourceText, journal: readPaperJournal(run.journal) });

  const { buffer, input, report } = await buildPaperDocx(current);
  const formatting = runFormattingChecks(await readDocxParts(buffer), { input, report, profile: formatProfileFor(input).id, chapterScope: false });
  const failed = formatting.filter((c) => c.status === "FAIL");
  const titleOf = new Map(FORMATTING_RULES.map((r) => [r.id, r.title]));
  items.push(
    failed.length
      ? { id: "FORMAT", title: "The 73 formatting rules", status: "FAIL", summary: `${failed.length} formatting rule(s) failed on the built paper.`, details: failed.map((c) => `${c.id} ${titleOf.get(c.id) ?? ""}: ${c.issues[0]?.message ?? ""}`.trim()) }
      : { id: "FORMAT", title: "The 73 formatting rules", status: "PASS", summary: `${formatting.filter((c) => c.status !== "NA").length} applicable rules, all passed.`, details: [] },
  );

  const prose = run.fullOutput
    .split("\n")
    .filter((l) => !/^\s*(?:\[|\||Table \d+:|Figure \d+:|Source:)/.test(l))
    .join("\n");
  const voice = scanChapterVoice(`${plan.abstract}\n\n${prose}`);
  items.push(
    voice.total
      ? { id: "VOICE", title: "The EduCraft voice", status: voice.majorCount ? "WARN" : "PASS", summary: `${voice.total} phrase(s) to look at (${voice.majorCount} strong).`, details: voice.findings.slice(0, 12).map((f) => `${f.label}: "${f.quote}"`) }
      : { id: "VOICE", title: "The EduCraft voice", status: "PASS", summary: "No stock phrasing found.", details: [] },
  );

  const stored: StoredPaperChecks = {
    at: new Date().toISOString(),
    items,
    words: wordsIn(run.fullOutput.replace(/\[[^\]]*\]/g, " ")),
    notes: [...plan.notes, ...report.chapters.flatMap((c) => c.warnings), ...report.notes],
  };
  await db.paperRun.update({ where: { id: run.id }, data: { checks: stored as unknown as Prisma.InputJsonValue } });
  return stored;
}

// ─── What the Papers tab reads ───────────────────────────────────────────────

export interface PaperView {
  paper: number;
  status: "NOT_STARTED" | PaperRun["status"];
  stopped: boolean;
  title: string | null;
  focus: string | null;
  requestedFocus: string | null;
  sourceLabel: string | null;
  partCursor: number;
  partCount: number;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  checks: StoredPaperChecks | null;
  summary: { failed: number; warned: number; passed: number } | null;
  costNaira: number;
  /** The journal it was written for; null = written before journals were added. */
  journal: { id: string | null; name: string } | null;
  highlights: string[];
  approval: AuthorApproval | null;
  /** While it is being written: what the progress bar is worked out from. */
  timing: RunTiming | null;
  /** The shared repair engine: how the last "fix in place" went, and whether anything is fixable now. */
  repair: RepairLog | null;
  fixable: boolean;
}

/** The order's papers for the tab. A run whose chain broke is carried on here (never more than once a minute). */
export async function paperViews(projectDbId: string, opts: { restartStalled?: boolean } = {}): Promise<{ papers: PaperView[]; ordered: number; journals: { id: string; name: string; missing: string[] }[] }> {
  const project = await paperProject(projectDbId);
  const ordered = normalizePaperCount(orderedPapers(project.additionalData));
  const [profiles, runs, costs] = await Promise.all([
    db.journalProfile.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, rules: true } }),
    db.paperRun.findMany({
      where: { projectId: projectDbId },
      select: { id: true, paperNumber: true, status: true, requestedFocus: true, sourceLabel: true, plan: true, journal: true, authorApproval: true, partCursor: true, partCount: true, checks: true, lastError: true, lockedUntil: true, startedAt: true, completedAt: true, updatedAt: true, failedSteps: true },
    }),
    db.aiUsageLog.groupBy({ by: ["step"], where: { projectId: projectDbId, subsystem: "publication" }, _sum: { costNaira: true } }),
  ]);
  const now = Date.now();
  const times = runs.some((r) => ACTIVE.includes(r.status)) ? await usualStepTimes("publication", (step) => /^paper\d+_plan$/.test(step)) : DEFAULT_STEP_TIMES;
  const papers: PaperView[] = [];
  const { readRepairLog, paperRepairKey, paperHasFixable: repairable } = await import("./paper-repair");
  const repairs = new Map(await Promise.all(runs.map(async (r) => [r.id, await readRepairLog(paperRepairKey(r.id))] as const)));
  for (let n = 1; n <= Math.max(ordered, ...runs.map((r) => r.paperNumber)); n++) {
    const run = runs.find((r) => r.paperNumber === n);
    const cost = costs.filter((c) => c.step.startsWith(`paper${n}_`)).reduce((a, c) => a + (c._sum.costNaira ?? 0), 0);
    if (!run) {
      papers.push({ paper: n, status: "NOT_STARTED", stopped: false, title: null, focus: null, requestedFocus: null, sourceLabel: null, partCursor: 0, partCount: 0, lastError: null, startedAt: null, completedAt: null, checks: null, summary: null, costNaira: cost, journal: null, highlights: [], approval: null, timing: null, repair: null, fixable: false });
      continue;
    }
    const plan = run.plan as Partial<PaperPlan> | null;
    const quiet = ACTIVE.includes(run.status) && (!run.lockedUntil || run.lockedUntil.getTime() < now) && now - run.updatedAt.getTime() > QUIET_MS;
    if (quiet && opts.restartStalled) waitUntil(runPaperSlice(run.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[paper] carry-on failed", e)));
    const checks = (run.checks as StoredPaperChecks | null) ?? null;
    papers.push({
      paper: n,
      status: run.status,
      stopped: quiet && !opts.restartStalled,
      title: plan?.title ?? null,
      focus: plan?.focus ?? null,
      requestedFocus: run.requestedFocus,
      sourceLabel: run.sourceLabel,
      partCursor: run.partCursor,
      partCount: run.partCount,
      lastError: run.lastError,
      startedAt: run.startedAt.toISOString(),
      completedAt: run.completedAt?.toISOString() ?? null,
      checks,
      summary: checks ? checksSummary(checks.items) : null,
      costNaira: Math.round(cost * 100) / 100,
      journal: readPaperJournal(run.journal),
      highlights: plan?.highlights ?? [],
      approval: readApproval(run.authorApproval),
      repair: repairs.get(run.id) ?? null,
      fixable: repairable(checks),
      timing: ACTIVE.includes(run.status)
        ? {
            phase: run.status === "WRITING" ? "PARTS" : run.status === "PLANNING" || run.lockedUntil ? "PLAN" : "WAITING",
            startedAt: run.startedAt.toISOString(),
            stepStartedAt: run.updatedAt.toISOString(),
            serverNow: new Date(now).toISOString(),
            parts: run.status === "WRITING" && plan?.sections ? paperParts(plan.sections).map((part) => part.reduce((a, i) => a + (plan.sections![i]?.words ?? 0), 0)) : [],
            partCursor: run.partCursor,
            attempt: 1 + run.failedSteps + (run.status === "WRITING" ? 0 : ((run.plan as { refusals?: number } | null)?.refusals ?? 0)),
            times,
            planFirst: true,
          }
        : null,
    });
  }
  return { papers, ordered, journals: profiles.map((j) => ({ id: j.id, name: j.name, missing: missingRules(readRules(j.rules)) })) };
}

/** Records the author's approval of a written paper. Staff record it; the author gives it. */
export async function approvePaper(input: { projectDbId: string; paper: number; author: string; how: string; actor: { id: string; name: string } }): Promise<void> {
  const run = await paperRunFor(input.projectDbId, input.paper);
  if (run.status !== "COMPLETED") throw new PaperRunError("This paper has not been written yet.", 409, "NOT_WRITTEN");
  const approval: AuthorApproval = { author: input.author.trim(), how: input.how.trim(), at: new Date().toISOString(), recordedById: input.actor.id, recordedBy: input.actor.name };
  await db.paperRun.update({ where: { id: run.id }, data: { authorApproval: approval as unknown as Prisma.InputJsonValue } });
}

/** What stops this file from being released as paper N, in words; empty when nothing does. */
export async function paperReleaseRefusals(projectDbId: string, paper: number, file: { name: string; read: () => Promise<Uint8Array | null> }): Promise<string[]> {
  const run = await db.paperRun.findUnique({ where: { projectId_paperNumber: { projectId: projectDbId, paperNumber: paper } }, select: { journal: true, authorApproval: true, sourceText: true } });
  const journal = readPaperJournal(run?.journal);
  // Written outside HQ, or before journals were added: the release rules it had then still stand.
  if (!run || !journal) return [];
  const bytes = /\.docx$/i.test(file.name) ? await file.read() : null;
  const fileText = bytes ? await mammoth.extractRawText({ buffer: Buffer.from(bytes) }).then((r) => r.value, () => null) : null;
  return paperReleaseProblems({ paper, journal, approval: readApproval(run.authorApproval), sourceSimulated: saysSimulated(run.sourceText), fileText });
}

/** The run for one paper, for a download. */
export async function paperRunFor(projectDbId: string, paper: number): Promise<PaperRun> {
  const run = await db.paperRun.findUnique({ where: { projectId_paperNumber: { projectId: projectDbId, paperNumber: paper } } });
  if (!run) throw new PaperRunError(`Paper ${paper} has not been written yet.`, 404, "NOT_WRITTEN");
  return run;
}

/** "EC-00041 Paper 2 - Title.docx", safe for a Content-Disposition header. */
export function paperFileName(projectCode: string, paper: number, title: string | null): string {
  const clean = (title ?? "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${projectCode} Paper ${paper}${clean ? ` - ${clean}` : ""}.docx`;
}
