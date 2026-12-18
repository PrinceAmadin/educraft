/**
 * Writes an ENT business proposal / feasibility report in the background, and builds it as a Word
 * file. Modelled on the publication arm (paper-run.ts): the same lease, slices and hand-over.
 *
 *   start      the founder or the COO presses "Write the report" on the ENT report tab. The brief,
 *              the student's files, the founder's template and HQ's rules are frozen on the row.
 *   inputs     one structured call (callClaudeForJson): Claude proposes the business's INPUTS only.
 *              validateEntInputs refuses what cannot stand; computeEntModel then computes every
 *              table, and the model is frozen on the row.
 *   parts      four streamed calls write the template's sections, with the computed figures given
 *              and the tables marked, never written, by the model.
 *   build      on demand: the tables placed by code, the cover from the brief, the .docx; then the
 *              report's checks (ENT1-7, voice, the formatting rules), stored for the tab.
 *
 * A cost cap (₦, set at start) stops the run before any step once the run's own Claude spend has
 * reached it. Rechecking and downloading never call Claude.
 */

import crypto from "crypto";
import fs from "fs/promises";
import mammoth from "mammoth";
import path from "path";
import { Packer } from "docx";
import { Prisma, type BusinessReportRun } from "@prisma/client";
import { db } from "@/lib/db";
import { waitUntil } from "@/lib/background";
import { maxHops, sliceBudgetMs } from "@/lib/host";
import { ClaudeStreamError, callClaudeForJson, streamClaude, type ClaudeContentBlock, type ClaudeTextBlock } from "@/lib/anthropic";
import { selfBaseUrl } from "@/lib/self-base-url";
import { fixMechanicalVoice } from "@/lib/quality/voice-scan";
import { buildEntDocument } from "@/lib/assembly/assemble-ent";
import type { AssemblyInput } from "@/lib/assembly/assemble";
import { finalizeDocx } from "@/lib/assembly/finalize-docx";
import { ENT_PROFILE } from "@/lib/assembly/format-profile";
import { notifyUsers } from "@/lib/services/notifications";
import { projectLinkFor } from "@/lib/services/project-links";
import {
  ENT_BRIEF_FIELDS,
  ENT_INPUTS_TOOL,
  ENT_TEXT,
  blockingInputProblems,
  checkEntReport,
  cleanPartText,
  entChecksSummary,
  entCoverLines,
  entPartMaxTokens,
  entParts,
  isEntService,
  partProblem,
  placeTables,
  readEntBrief,
  tableLabels,
  validateEntInputs,
  wordsIn,
  proseOf,
  type EntBrief,
  type EntBriefField,
  type EntCheck,
} from "./ent-rules";
import { entFormatChecks, readEntDocx } from "./ent-format";
import { entAttachments, readEntSource } from "./ent-source";
import { entLogoFor, entLogoView } from "./ent-logo";
import { naira, type EntInputs, type EntModel } from "./finance";
import type { RunTiming } from "@/lib/generation/run-progress";
import { usualStepTimes } from "@/lib/services/run-timing";
import { notifyRunStopped } from "@/lib/services/run-stopped";

const TEMPLATE_PATH = path.join(process.cwd(), "prompts", "ent", "FEASIBILITY REPORT TEMPLATE.docx");
const SHARED_RULES = ["voice_rules.md", "anti_ai_rules.md"].map((f) => path.join(process.cwd(), "prompts", "shared", f));
const LEASE_MS = 310_000;
const SAFETY_MS = 10_000;
const MAX_FAILURES = 4;
const MAX_REFUSALS = 3;
const QUIET_MS = 60_000;
/** The default cap on one run's Claude spend. A run measured at about ₦600 to ₦1,200 (see BUILD_LOG). */
export const ENT_DEFAULT_COST_CAP_NAIRA = 3_000;
const SUBSYSTEM = "ent";
import type { RepairLog } from "@/lib/repair/engine";
const ACTIVE: BusinessReportRun["status"][] = ["PENDING", "MODELLING", "WRITING"];
/** The states a run is still being written in (arm-resume.ts carries these on from the tick). */
export const ENT_ACTIVE: readonly string[] = ACTIVE;

export class EntRunError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** Every sentence the run itself writes (the card's own text is in EntReportCard.tsx). */
export const ENT_RUN_TEXT = {
  notEnt: "This project is not an ENT business proposal or feasibility report.",
  missing: (labels: string[]) => `Fill in what the order is missing first: ${labels.join("; ")}.`,
  running: "The report is being written now.",
  exists: "The report has already been written. Write it again to replace it.",
  notWritten: "The report has not been written yet.",
  capReached: (cap: number, spent: number) => `Stopped at the cost cap: ₦${naira(spent)} spent of the ₦${naira(cap)} allowed. Raise the cap and write it again to finish.`,
  noInputs: "The reply recorded no inputs.",
  refused: (problems: string[]) => `The business's figures were refused: ${problems.join(" ")}`,
  cutOff: "The reply was cut off before the sections were finished.",
  written: (code: string) => `The ENT report is written: ${code}`,
  writtenBody: (name: string) => `${name} is ready to check and download on the ENT report tab.`,
  clientRecord: "The student's name, department and university come from the client's record: ask the founder to complete it.",
} as const;

// ─── The prompt ──────────────────────────────────────────────────────────────

let templateCache: Promise<string> | null = null;

/** The founder's template, read once per process. The file is never edited. */
export function entTemplate(): Promise<string> {
  templateCache ??= mammoth
    .extractRawText({ path: TEMPLATE_PATH })
    .then((r) => r.value.replace(/\n{3,}/g, "\n\n").trim())
    .catch((e) => {
      templateCache = null;
      throw e;
    });
  return templateCache;
}

async function buildPromptText(): Promise<string> {
  const shared = await Promise.all(SHARED_RULES.map((f) => fs.readFile(f, "utf8")));
  return [`THE FOUNDER'S TEMPLATE (follow its headings exactly)\n\n${await entTemplate()}`, ENT_TEXT.rules, ...shared, ENT_TEXT.outputFormat].join("\n\n");
}

// ─── The project and its brief ───────────────────────────────────────────────

const PROJECT_SELECT = {
  id: true,
  projectId: true,
  projectTitle: true,
  specialInstructions: true,
  matricNumber: true,
  additionalData: true,
  service: { select: { serviceCode: true } },
  client: { select: { fullName: true, department: true, faculty: true, university: { select: { name: true } } } },
} satisfies Prisma.ProjectSelect;

type EntProject = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;

async function entProject(projectDbId: string): Promise<EntProject> {
  const project = await db.project.findUnique({ where: { id: projectDbId }, select: PROJECT_SELECT });
  if (!project) throw new EntRunError("Project not found", 404, "NOT_FOUND");
  if (!isEntService(project.service?.serviceCode)) throw new EntRunError(ENT_RUN_TEXT.notEnt, 409, "NOT_ENT");
  return project;
}

/** What the COO may fill in on the tab. The name, department and university are the client record's (founder only). */
export const ENT_FILLABLE: EntBriefField[] = ["coverWording", "businessName", "idea", "matricNumber"];

export interface EntBriefUpdate {
  coverWording?: "PROPOSAL" | "FEASIBILITY";
  businessName?: string;
  idea?: string;
  offer?: string;
  city?: string;
  capital?: number | null;
  matricNumber?: string;
}

/** Saves what the COO filled in, under the same keys the ENT order form uses. */
export async function saveEntBrief(projectDbId: string, update: EntBriefUpdate): Promise<void> {
  const project = await entProject(projectDbId);
  const data = { ...((project.additionalData && typeof project.additionalData === "object" ? project.additionalData : {}) as Record<string, unknown>) };
  const set = (key: string, v: unknown) => {
    if (v === undefined) return;
    if (v === null || v === "") delete data[key];
    else data[key] = typeof v === "string" ? v.trim() : v;
  };
  set("entCoverWording", update.coverWording);
  set("businessName", update.businessName);
  set("businessIdea", update.idea);
  set("businessOffer", update.offer);
  set("businessCity", update.city);
  set("entCapital", update.capital);
  await db.project.update({
    where: { id: project.id },
    data: { additionalData: data as Prisma.InputJsonValue, ...(update.matricNumber !== undefined ? { matricNumber: update.matricNumber.trim() || null } : {}) },
  });
}

// ─── Starting ────────────────────────────────────────────────────────────────

export async function startEntReport(input: { projectDbId: string; replace?: boolean; costCapNaira?: number | null; actorId: string }): Promise<BusinessReportRun> {
  const project = await entProject(input.projectDbId);
  const { brief, missing } = readEntBrief(project);
  if (missing.length) throw new EntRunError(ENT_RUN_TEXT.missing(missing.map((m) => ENT_BRIEF_FIELDS[m])), 409, "MISSING_BRIEF");
  const existing = await db.businessReportRun.findUnique({ where: { projectId: project.id } });
  if (existing && ACTIVE.includes(existing.status) && existing.lockedUntil && existing.lockedUntil > new Date()) throw new EntRunError(ENT_RUN_TEXT.running, 409, "RUNNING");
  if (existing && !input.replace) throw new EntRunError(ENT_RUN_TEXT.exists, 409, "EXISTS");

  const source = await readEntSource(project.id);
  const data = {
    status: "PENDING" as const,
    brief: { ...brief, sourceLabel: source.label, sourceNotes: source.notes } as unknown as Prisma.InputJsonValue,
    sourceText: source.text,
    sourceRefs: source.refs as unknown as Prisma.InputJsonValue,
    sourceHash: source.hash,
    promptText: await buildPromptText(),
    inputs: Prisma.DbNull,
    model: Prisma.DbNull,
    partCursor: 0,
    partCount: 0,
    partialOutput: null,
    fullOutput: null,
    checks: Prisma.DbNull,
    costCapNaira: input.costCapNaira && input.costCapNaira > 0 ? input.costCapNaira : ENT_DEFAULT_COST_CAP_NAIRA,
    failedSteps: 0,
    lastError: null,
    lockedUntil: null,
    startedById: input.actorId,
    startedAt: new Date(),
    completedAt: null,
  };
  const run = existing
    ? await db.businessReportRun.update({ where: { id: existing.id }, data })
    : await db.businessReportRun.create({ data: { ...data, projectId: project.id } });
  waitUntil(runEntSlice(run.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[ent] first slice failed", e)));
  return run;
}

// ─── The calls ───────────────────────────────────────────────────────────────

type StoredBrief = EntBrief & { sourceLabel?: string; sourceNotes?: string[] };
type StoredInputs = { inputs: EntInputs; notes: string[] };
type Refusal = { refused: string[]; refusals: number; lastReply?: string };

const briefOf = (run: BusinessReportRun) => run.brief as unknown as StoredBrief;
const refsOf = (run: BusinessReportRun) => (Array.isArray(run.sourceRefs) ? (run.sourceRefs as string[]) : []);

function materialText(run: BusinessReportRun): string | null {
  return run.sourceText.trim() ? `${ENT_TEXT.materialHeading}\n\n${run.sourceText}` : null;
}

/** The run's own Claude spend so far, in naira. */
async function spentNaira(run: Pick<BusinessReportRun, "projectId" | "startedAt">): Promise<number> {
  const agg = await db.aiUsageLog.aggregate({ where: { projectId: run.projectId, subsystem: SUBSYSTEM, createdAt: { gte: run.startedAt } }, _sum: { costNaira: true } });
  return agg._sum.costNaira ?? 0;
}

async function inputsStep(run: BusinessReportRun, lease: Lease, deadline: number): Promise<void> {
  const brief = briefOf(run);
  const prior = (run.inputs as Refusal | null) ?? null;
  const refusals = prior && "refusals" in prior ? prior.refusals : 0;
  const user = [
    ENT_TEXT.brief(brief),
    materialText(run),
    ENT_TEXT.inputsInstruction,
    ...(prior?.refused?.length ? [ENT_TEXT.inputsRefused(prior.refused)] : []),
  ]
    .filter(Boolean)
    .join("\n\n");
  const raw = await callClaudeForJson<unknown>({
    system: run.promptText,
    cacheSystem: true,
    user,
    toolName: ENT_INPUTS_TOOL.name,
    toolDescription: ENT_INPUTS_TOOL.description,
    inputSchema: ENT_INPUTS_TOOL.input_schema as unknown as Record<string, unknown>,
    maxTokens: 12_000,
    attachments: await entAttachments(refsOf(run)),
    timeoutMs: Math.max(30_000, Math.min(240_000, deadline - Date.now() - 5_000)),
    usage: { projectId: run.projectId, subsystem: SUBSYSTEM, step: refusals ? `ent_inputs_retry${refusals}` : "ent_inputs" },
  });
  const checked = validateEntInputs(raw, { capital: brief.capital, fundingSources: brief.fundingSources });
  const blocking = blockingInputProblems(checked, refusals);
  if (blocking.length || !checked.model) {
    const next = refusals + 1;
    await owned(lease, {
      inputs: { refused: blocking, refusals: next, lastReply: JSON.stringify(raw).slice(0, 20_000) } as Prisma.InputJsonValue,
      lastError: ENT_RUN_TEXT.refused(blocking).slice(0, 1000),
      status: next >= MAX_REFUSALS ? "FAILED" : "MODELLING",
    });
    return;
  }
  const stored: StoredInputs = { inputs: checked.inputs, notes: [...checked.notes, ...checked.soft.map((x) => `Accepted after one refusal: ${x}`)] };
  await owned(lease, {
    inputs: stored as unknown as Prisma.InputJsonValue,
    model: checked.model as unknown as Prisma.InputJsonValue,
    status: "WRITING",
    partCursor: 0,
    partCount: entParts().length,
    partialOutput: "",
    failedSteps: 0,
    lastError: null,
  });
}

async function partStep(run: BusinessReportRun, project: EntProject, lease: Lease, deadline: number): Promise<void> {
  const brief = briefOf(run);
  const { inputs } = run.inputs as unknown as StoredInputs;
  const model = run.model as unknown as EntModel;
  const parts = entParts();
  const index = run.partCursor;
  const sections = parts[index];
  const words = sections.reduce((a, s) => a + s.words, 0);
  const written = run.partialOutput?.trim() ?? "";
  const material = materialText(run);
  const user: ClaudeContentBlock[] = [
    ...(await entAttachments(refsOf(run))),
    { type: "text", text: [ENT_TEXT.brief(brief), material].filter(Boolean).join("\n\n") },
    { type: "text", text: ENT_TEXT.figures(model, inputs, tableLabels()), cache_control: { type: "ephemeral" } },
    ...(written ? [{ type: "text" as const, text: `THE REPORT SO FAR\n\n${written}`, cache_control: { type: "ephemeral" as const } }] : []),
    { type: "text", text: ENT_TEXT.partInstruction({ part: index + 1, parts: parts.length, sections, nudge: run.failedSteps > 0 }) },
  ];
  const system: ClaudeTextBlock[] = [{ type: "text", text: run.promptText, cache_control: { type: "ephemeral" } }];
  const result = await streamClaude({
    system,
    user,
    maxTokens: entPartMaxTokens(words, run.failedSteps),
    // The publication arm's lesson: at the default (high) a long part can spend its budget thinking.
    effort: "medium",
    deadline,
    usage: { projectId: run.projectId, subsystem: SUBSYSTEM, step: `ent_part${index + 1}` },
  });
  const text = fixMechanicalVoice(cleanPartText(result.text ?? "")).text;
  const problem = result.stopReason === "max_tokens" ? ENT_RUN_TEXT.cutOff : partProblem(text, sections);
  if (problem) throw new Error(problem);
  const report = written ? `${written}\n\n${text}` : text;
  if (index + 1 < parts.length) {
    await owned(lease, { partialOutput: report, partCursor: index + 1, failedSteps: 0, lastError: null });
    return;
  }
  await owned(lease, { partialOutput: report, fullOutput: report, partCursor: parts.length, status: "COMPLETED", completedAt: new Date(), failedSteps: 0, lastError: null });
  const entChecked = await refreshEntChecks(run.id).catch((e) => {
    console.error("[ent] checks failed", e);
    return null;
  });
  // Fix only what failed, in place and automatically (18 Dec 2026): never a rewrite.
  const entRepair = await import("./ent-repair");
  if (entRepair.entHasFixable(entChecked)) await entRepair.startEntRepair(run.id, "HQ, automatically").catch((e) => console.error("[ent] the repair did not start", e));
  if (run.startedById) {
    await notifyUsers([run.startedById], {
      type: "info",
      title: ENT_RUN_TEXT.written(project.projectId),
      message: ENT_RUN_TEXT.writtenBody(brief.businessName),
      link: await projectLinkFor(run.startedById, project.projectId, "ent"),
    }).catch(() => undefined);
  }
}

// ─── The lease and the slices (as paper-run.ts) ──────────────────────────────

interface Lease {
  id: string;
  until: Date;
}

class LeaseLost extends Error {}

async function owned(lease: Lease, data: Prisma.BusinessReportRunUpdateManyMutationInput): Promise<void> {
  const res = await db.businessReportRun.updateMany({ where: { id: lease.id, lockedUntil: lease.until }, data });
  if (res.count !== 1) throw new LeaseLost();
}

function stepEstimateMs(run: BusinessReportRun): number {
  if (run.status !== "WRITING") return 90_000;
  const part = entParts()[run.partCursor] ?? [];
  return 40_000 + part.reduce((a, s) => a + s.words, 0) * 50;
}

function tokenSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

export function signEntToken(runId: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(`ent-step:${runId}`).digest("hex");
}

export function verifyEntToken(runId: string, token: string | null): boolean {
  if (!token) return false;
  const expected = Buffer.from(signEntToken(runId));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

async function scheduleSlice(runId: string, hop: number): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-ent-token": signEntToken(runId) };
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const res = await fetch(`${selfBaseUrl()}/api/internal/ent/step`, { method: "POST", headers, body: JSON.stringify({ runId, hop }), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`The next slice was refused (HTTP ${res.status}).`);
}

/**
 * One slice: take the lease, run steps while they fit before the deadline, release, hand over.
 * Never throws: a failed step is counted and retried, and the reason kept on the row.
 */
export async function runEntSlice(runId: string, ctx: { invokedAt: number; hop: number }): Promise<void> {
  const until = new Date(ctx.invokedAt + LEASE_MS);
  const now = new Date();
  const took = await db.businessReportRun.updateMany({
    where: { id: runId, status: { in: ACTIVE }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: until },
  });
  if (took.count !== 1) return;
  const lease: Lease = { id: runId, until };
  const deadline = ctx.invokedAt + sliceBudgetMs();
  let more = false;
  let first = true;
  try {
    for (;;) {
      const run = await db.businessReportRun.findUnique({ where: { id: runId } });
      if (!run || !ACTIVE.includes(run.status) || run.lockedUntil?.getTime() !== until.getTime()) break;
      // A slice always tries its first step (host.ts: off Vercel the budget is a soft target).
      if (!first && Date.now() + stepEstimateMs(run) > deadline - SAFETY_MS) {
        more = true;
        break;
      }
      first = false;
      if (run.costCapNaira) {
        const spent = await spentNaira(run);
        if (spent >= run.costCapNaira) {
          await owned(lease, { status: "FAILED", lastError: ENT_RUN_TEXT.capReached(run.costCapNaira, spent) }).catch(() => undefined);
          break;
        }
      }
      const project = await entProject(run.projectId);
      try {
        if (run.status === "WRITING") await partStep(run, project, lease, deadline);
        else await inputsStep(run, lease, deadline);
      } catch (e) {
        if (e instanceof LeaseLost) break;
        const message = e instanceof Error ? e.message : String(e);
        const deadlineHit = e instanceof ClaudeStreamError && e.info.deadline;
        const failures = deadlineHit ? run.failedSteps : run.failedSteps + 1;
        await owned(lease, {
          failedSteps: failures,
          lastError: message.slice(0, 1000),
          ...(failures >= MAX_FAILURES ? { status: "FAILED" as const } : run.status === "PENDING" ? { status: "MODELLING" as const } : {}),
        }).catch(() => undefined);
        if (failures >= MAX_FAILURES) break;
        if (deadlineHit) {
          more = true;
          break;
        }
      }
    }
  } finally {
    await db.businessReportRun.updateMany({ where: { id: runId, lockedUntil: until }, data: { lockedUntil: null } }).catch(() => undefined);
  }
  const ended = await db.businessReportRun.findUnique({ where: { id: runId }, select: { status: true, lastError: true, startedById: true, project: { select: { projectId: true } } } }).catch(() => null);
  if (ended?.status === "FAILED") {
    await notifyRunStopped({ projectCode: ended.project.projectId, what: "The ENT report", reason: ended.lastError, tab: "ent", startedById: ended.startedById });
  }
  if (more && ctx.hop < maxHops(5)) await scheduleSlice(runId, ctx.hop + 1).catch((e) => console.error("[ent] could not hand over", e));
}

// ─── Building and checking ───────────────────────────────────────────────────

/** The report's text with its tables placed, and the cover, from the frozen row; no Claude call. */
export function entDocumentParts(run: BusinessReportRun): { text: string; cover: string[]; placementNotes: string[]; model: EntModel; inputs: EntInputs } {
  if (run.status !== "COMPLETED" || !run.fullOutput || !run.model || !run.inputs) throw new EntRunError(ENT_RUN_TEXT.notWritten, 409, "NOT_WRITTEN");
  const model = run.model as unknown as EntModel;
  const { inputs } = run.inputs as unknown as StoredInputs;
  // The banned constructions are fixed at build time too, so a rule added later reaches an old report.
  const placed = placeTables(fixMechanicalVoice(run.fullOutput).text, model.tables);
  const cover = entCoverLines(briefOf(run), inputs.subtitle, run.completedAt ?? new Date());
  return { text: placed.text, cover, placementNotes: placed.notes, model, inputs };
}

export async function buildEntDocx(run: BusinessReportRun): Promise<{ buffer: Buffer; cover: string[]; text: string; warnings: string[]; logo: boolean }> {
  const parts = entDocumentParts(run);
  const brief = briefOf(run);
  const project = await db.project.findUniqueOrThrow({ where: { id: run.projectId }, select: { projectId: true } });
  const input: AssemblyInput = {
    projectCode: project.projectId,
    title: brief.businessName,
    student: { name: brief.studentName, matric: brief.matricNumber },
    university: brief.university,
    faculty: brief.faculty ?? "",
    department: brief.department,
    supervisor: null,
    hod: null,
    submission: run.completedAt ?? new Date(),
    dedication: { type: null, details: null },
    acknowledgementNote: null,
    mode: null,
    section: null,
    documentFormat: "ENT",
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: [{ number: 1, text: parts.text }],
    references: [],
    includePrelims: false,
  };
  // The school logo: the one uploaded on the tab, else the built-in one for the university, else none.
  const logo = await entLogoFor(run.projectId, brief.university).catch(() => null);
  const { doc, report } = buildEntDocument(input, parts.cover, logo);
  const buffer = await finalizeDocx(await Packer.toBuffer(doc), ENT_PROFILE);
  return { buffer, cover: parts.cover, text: parts.text, warnings: [...parts.placementNotes, ...report.chapters.flatMap((c) => c.warnings)], logo: Boolean(logo) };
}

export interface StoredEntChecks {
  at: string;
  items: EntCheck[];
  words: number;
  notes: string[];
}

/** Builds the report and stores its checks. No Claude call: "Check again" runs this alone. */
export async function refreshEntChecks(runId: string): Promise<StoredEntChecks | null> {
  const run = await db.businessReportRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "COMPLETED" || !run.fullOutput || !run.model) return null;
  const { buffer, cover, text, warnings, logo } = await buildEntDocx(run);
  const { model, inputs } = entDocumentParts(run);
  const items = checkEntReport({ placedText: text, model, inputs });
  const format = entFormatChecks(await readEntDocx(buffer), cover, { logo });
  const failed = format.filter((c) => c.status === "FAIL");
  items.push(
    failed.length
      ? { id: "FORMAT", title: "The formatting rules", status: "FAIL", summary: `${failed.length} of ${format.length} formatting rules failed on the built file.`, details: failed.flatMap((c) => c.details.map((d) => `${c.id} ${c.title}: ${d}`)) }
      : { id: "FORMAT", title: "The formatting rules", status: "PASS", summary: `All ${format.length} pass: Times New Roman 12pt, A4 and 1 inch margins, 1.5 lines, the template's headings, tables that do not break, page numbers, the cover${logo ? " and its logo" : ""}.`, details: [] },
  );
  const stored: StoredEntChecks = {
    at: new Date().toISOString(),
    items,
    words: wordsIn(proseOf(text)),
    notes: [...(run.inputs as unknown as StoredInputs).notes, ...model.notes, ...warnings, ...(briefOf(run).sourceNotes ?? [])],
  };
  await db.businessReportRun.update({ where: { id: run.id }, data: { checks: stored as unknown as Prisma.InputJsonValue } });
  return stored;
}

// ─── What the tab reads ──────────────────────────────────────────────────────

export interface EntView {
  status: "NOT_STARTED" | BusinessReportRun["status"];
  stopped: boolean;
  brief: EntBrief;
  missing: { field: EntBriefField; label: string; fillable: boolean }[];
  logo: { source: "upload" | "built-in" | null; label: string | null };
  sourceLabel: string | null;
  subtitle: string | null;
  partCursor: number;
  partCount: number;
  lastError: string | null;
  refused: string[];
  startedAt: string | null;
  completedAt: string | null;
  costCapNaira: number | null;
  costNaira: number;
  headline: { capital: number; revenueY1: number; revenueY5: number; netY1: number; netY5: number; breakEvenYear: number | null } | null;
  checks: StoredEntChecks | null;
  /** The shared repair engine: the last fix in place, and whether anything is fixable now. */
  repair?: RepairLog | null;
  fixable?: boolean;
  summary: { failed: number; warned: number; passed: number } | null;
  /** While it is being written: what the progress bar is worked out from. */
  timing: RunTiming | null;
}

/** The order's ENT report for the tab. A run whose chain broke is carried on here (never more than once a minute). */
export async function entView(projectDbId: string, opts: { restartStalled?: boolean } = {}): Promise<EntView> {
  const project = await entProject(projectDbId);
  const { brief, missing } = readEntBrief(project);
  const [run, cost, logo] = await Promise.all([
    db.businessReportRun.findUnique({ where: { projectId: projectDbId } }),
    db.aiUsageLog.aggregate({ where: { projectId: projectDbId, subsystem: SUBSYSTEM }, _sum: { costNaira: true } }),
    entLogoView(projectDbId, brief.university || null),
  ]);
  const missingView = missing.map((field) => ({ field, label: ENT_BRIEF_FIELDS[field], fillable: ENT_FILLABLE.includes(field) }));
  const costNaira = Math.round((cost._sum.costNaira ?? 0) * 100) / 100;
  if (!run) {
    return { status: "NOT_STARTED", stopped: false, brief, missing: missingView, logo, sourceLabel: null, subtitle: null, partCursor: 0, partCount: 0, lastError: null, refused: [], startedAt: null, completedAt: null, costCapNaira: null, costNaira, headline: null, checks: null, summary: null, timing: null };
  }
  const now = Date.now();
  const quiet = ACTIVE.includes(run.status) && (!run.lockedUntil || run.lockedUntil.getTime() < now) && now - run.updatedAt.getTime() > QUIET_MS;
  if (quiet && opts.restartStalled) waitUntil(runEntSlice(run.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[ent] carry-on failed", e)));
  const model = run.model as unknown as EntModel | null;
  const stored = run.inputs as unknown as (StoredInputs & Partial<Refusal>) | null;
  const checks = (run.checks as StoredEntChecks | null) ?? null;
  return {
    status: run.status,
    stopped: quiet && !opts.restartStalled,
    brief: briefOf(run),
    missing: missingView,
    logo,
    sourceLabel: briefOf(run).sourceLabel ?? null,
    subtitle: stored?.inputs?.subtitle ?? null,
    partCursor: run.partCursor,
    partCount: run.partCount,
    lastError: run.lastError,
    refused: stored?.refused ?? [],
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    costCapNaira: run.costCapNaira,
    costNaira,
    headline: model
      ? { capital: model.capitalTotal, revenueY1: model.revenue[0], revenueY5: model.revenue[4], netY1: model.netProfit[0], netY5: model.netProfit[4], breakEvenYear: model.breakEvenYear }
      : null,
    checks,
    summary: checks ? entChecksSummary(checks.items) : null,
    ...(await import("./ent-repair").then(async (m) => ({ repair: (await m.entRepairView(run.id)).log, fixable: m.entHasFixable(checks) })).catch(() => ({ repair: null, fixable: false }))),
    timing: ACTIVE.includes(run.status)
      ? {
          phase: run.status === "WRITING" ? "PARTS" : run.status === "MODELLING" || run.lockedUntil ? "PLAN" : "WAITING",
          startedAt: run.startedAt.toISOString(),
          stepStartedAt: run.updatedAt.toISOString(),
          serverNow: new Date(now).toISOString(),
          parts: entParts().map((part) => part.reduce((a, s) => a + s.words, 0)),
          partCursor: run.partCursor,
          attempt: 1 + run.failedSteps + (run.status === "WRITING" ? 0 : (stored?.refusals ?? 0)),
          times: await usualStepTimes(SUBSYSTEM, (step) => step.startsWith("ent_inputs")),
          planFirst: true,
        }
      : null,
  };
}

export async function entRunFor(projectDbId: string): Promise<BusinessReportRun> {
  const run = await db.businessReportRun.findUnique({ where: { projectId: projectDbId } });
  if (!run) throw new EntRunError(ENT_RUN_TEXT.notWritten, 404, "NOT_WRITTEN");
  return run;
}

/** "EC-00052 AgroRoute - Business Proposal.docx", safe for a Content-Disposition header. */
export function entFileName(projectCode: string, brief: Pick<EntBrief, "businessName" | "coverWording">): string {
  const clean = brief.businessName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${projectCode}${clean ? ` ${clean}` : ""} - ${brief.coverWording === "FEASIBILITY" ? "Feasibility Report" : "Business Proposal"}.docx`;
}

export { briefOf as entBriefOf };
