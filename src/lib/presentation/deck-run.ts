/**
 * Plans a defence deck in the background, and builds it as a .pptx on demand.
 *
 *   start   the founder or the COO picks the chapters and a theme on the
 *           Presentation tab and presses Build. The chapters are read now and
 *           frozen on the row (sourceHash), so a later edit to the report never
 *           changes a deck silently.
 *   methods one Claude call lists everything the methodology describes
 *           (method-list.ts); the plan is held to it.
 *   plan    one Claude call chooses the middle slides from the catalogue and
 *           writes their words and speaker notes; validateDeckPlan checks every
 *           number against the report and every picture against its pictures.
 *           A refused plan goes back with its reasons (a fresh invocation each
 *           time, at most three refusals).
 *   photos  a photograph for each slide that asks for one (stock-photos.ts), saved with
 *           the deck. A deck is finished without them when none can be found.
 *   build   on demand, in code: cover and closing from the project's record,
 *           layout, PowerPoint, Morph. A theme change rebuilds with no Claude call.
 *
 * Server only.
 */

import type { RepairLog } from "@/lib/repair/engine";
import { maxHops } from "@/lib/host";
import crypto from "crypto";
import { waitUntil } from "@/lib/background";
import { Prisma, type PresentationRun } from "@prisma/client";
import { db } from "@/lib/db";
import { callClaudeForJson, SUPERVISOR_FACING_MODEL } from "@/lib/anthropic";
import { selfBaseUrl } from "@/lib/self-base-url";
import { includesSlides } from "@/lib/deliverables";
import { degreeLevelLabel } from "@/lib/degree-level";
import { notifyUsers } from "@/lib/services/notifications";
import { projectLinkFor } from "@/lib/services/project-links";
import { scanChapterVoice } from "@/lib/screening/final-practical";
import { AssemblyError } from "@/lib/assembly/errors";
import {
  DECK_PLAN_TOOL,
  DECK_TEXT,
  checkDeckRange,
  deckCap,
  isProgressDefence,
  picturesIn,
  contentsFrom,
  middleBudget,
  rangeLabel,
  spineFor,
  validateDeckPlan,
  type DeckRange,
} from "./deck-plan";
import { METHOD_TEXT, METHOD_TOOL, methodFaults, methodologyOf, readMethodList, type MethodList } from "./method-list";
import { COVER, findPhotos, addPhoto, loadPhotos, settlePhotos, shareOut, pickPhoto, type DeckPhotos, type PhotoOption } from "./stock-photos";
import { buildTemplateDeck, type DeckPicture } from "./template/build";
import { diagramSvg, layDiagram } from "./template/diagram";
import { drawnPng } from "@/lib/diagrams/render";
import { readFileBytes } from "@/lib/files/storage";
import { deckPrint } from "./template/print";
import { DEFAULT_TEMPLATE, templateFor } from "./template/registry";
import { DeckSourceError, deckMedia, deckReportInfo, readDeckSource, type DeckReportInfo } from "./deck-source";
import { clientColourTheme, deckTheme, readsOnWhite, isThemeKey, isThemeTone, recommendTheme, type ThemeKey, type ThemeTone } from "./themes";
import { isStandaloneSlidesOrder } from "./deck-plan";
import { schoolLogoFor } from "./school-logos";
import { siteUrl } from "@/lib/site-url";
import { LOGO_KEY, layoutDeck, outOfBounds, textProblems, type DeckMeta } from "./layout";
import { slideText, type DiagramSlide, type SlideSpec } from "./slide-types";
import { buildDeckPptx, type DeckMedia } from "./build-pptx";
import { morphReport } from "./inject-morph";


const LEASE_MS = 310_000;
const MAX_HOPS = (): number => maxHops(8);
const MAX_FAILURES = 3;
const MAX_REFUSALS = MAX_PLAN_ATTEMPTS;
const QUIET_MS = 90_000;
const ACTIVE: PresentationRun["status"][] = ["PENDING", "PLANNING"];
/** The states a deck is still being planned in (arm-resume.ts carries these on from the tick). */
export const DECK_ACTIVE: readonly string[] = ACTIVE;

/** Linked orders that pay for a deck. */
export { SLIDE_ORDER_CODES } from "./sub-order";
import { MAX_PLAN_ATTEMPTS } from "./slide-types";
import { SLIDE_ORDER_CODES } from "./sub-order";
import { DECK_STAGES, DECK_STAGE_SHARE, type DeckStage } from "./slide-types";
import type { RunTiming } from "@/lib/generation/run-progress";
import { notifyRunStopped } from "@/lib/services/run-stopped";

export class DeckRunError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

export const DECK_RUN_TEXT = {
  noAllowance: "This report has no deck to build yet. Add a presentation for it first: a paid slides order, or free from the CEO.",
  orderUsed: "That slides order already has its deck. Build that deck again instead.",
  orderNotPaid: "That slides order is waiting for its payment.",
  running: "This deck is being planned now.",
  notFound: "Deck not found.",
  notBuilt: "This deck has not been planned yet.",
  photoFailed: "That photograph could not be used. Try another, or upload a JPG or PNG.",
  badTheme: "Pick one of the house themes, or a colour.",
} as const;

// ── Allowances: which decks this report may have ──────────────────────

export interface DeckOrder {
  id: string;
  code: string;
  serviceCode: string;
  paid: boolean;
  proBono: boolean;
  status: string;
  deckNumber: number | null;
}

export interface DeckAllowance {
  /** The report's own order includes one deck (a slides combo). */
  included: boolean;
  includedUsedBy: number | null;
  orders: DeckOrder[];
  /** A standalone slides order: its one deck is its own; it needs its downpayment first. */
  standalone: { paid: boolean } | null;
}

export async function deckAllowance(reportProjectDbId: string): Promise<DeckAllowance> {
  const [report, children, runs] = await Promise.all([
    db.project.findUnique({
      where: { id: reportProjectDbId },
      select: { parentProjectId: true, isProBono: true, downpaymentStatus: true, service: { select: { serviceCode: true } } },
    }),
    db.project.findMany({
      where: { parentProjectId: reportProjectDbId, service: { serviceCode: { in: [...SLIDE_ORDER_CODES] } }, status: { notIn: ["CANCELLED", "REFUNDED"] } },
      select: { id: true, projectId: true, isProBono: true, downpaymentStatus: true, status: true, service: { select: { serviceCode: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.presentationRun.findMany({ where: { projectId: reportProjectDbId }, select: { deckNumber: true, orderProjectId: true } }),
  ]);
  const byOrder = new Map(runs.filter((r) => r.orderProjectId).map((r) => [r.orderProjectId as string, r.deckNumber]));
  const standalone = report && isStandaloneSlidesOrder(report.service.serviceCode, report.parentProjectId);
  return {
    included: includesSlides(report?.service.serviceCode) || Boolean(standalone),
    standalone: standalone && report ? { paid: report.isProBono || report.downpaymentStatus === "Verified" } : null,
    includedUsedBy: runs.find((r) => !r.orderProjectId)?.deckNumber ?? null,
    orders: children.map((c) => ({
      id: c.id,
      code: c.projectId,
      serviceCode: c.service.serviceCode,
      paid: c.isProBono || c.downpaymentStatus === "Verified",
      proBono: c.isProBono,
      status: c.status,
      deckNumber: byOrder.get(c.id) ?? null,
    })),
  };
}

// ── Starting ──────────────────────────────────────────────────────────

export interface StartDeckInput {
  reportProjectDbId: string;
  from: number;
  to: number;
  themeKey: string;
  themeTone: string;
  /** Show the finished application's screens in a defence of the first chapters (founder and COO). */
  allowAppScreens?: boolean;
  /** Rebuild an existing deck (its order is kept). */
  deckNumber?: number | null;
  /** A new deck paid by this linked order; null/undefined = the report's own included deck. */
  orderProjectId?: string | null;
  actorId: string;
}

export async function startDeck(input: StartDeckInput): Promise<PresentationRun> {
  if (!isThemeKey(input.themeKey) || !isThemeTone(input.themeTone)) throw new DeckRunError(DECK_RUN_TEXT.badTheme, 400, "BAD_THEME");
  let info: DeckReportInfo;
  try {
    info = await deckReportInfo(input.reportProjectDbId);
  } catch (e) {
    if (e instanceof DeckSourceError) throw new DeckRunError(e.message, e.status, e.code);
    throw e;
  }
  const of = info.chapters.length;
  const range = checkDeckRange(info.written, of, input.from, input.to);
  if (!range.ok) throw new DeckRunError(range.error, 409, "BAD_RANGE");

  let existing: PresentationRun | null = null;
  let orderProjectId: string | null = null;
  if (input.deckNumber) {
    existing = await db.presentationRun.findUnique({ where: { projectId_deckNumber: { projectId: info.id, deckNumber: input.deckNumber } } });
    if (!existing) throw new DeckRunError(DECK_RUN_TEXT.notFound, 404, "NOT_FOUND");
    if (ACTIVE.includes(existing.status) && existing.lockedUntil && existing.lockedUntil > new Date()) throw new DeckRunError(DECK_RUN_TEXT.running, 409, "RUNNING");
    orderProjectId = existing.orderProjectId;
  } else {
    const allowance = await deckAllowance(info.id);
    if (input.orderProjectId) {
      const order = allowance.orders.find((o) => o.id === input.orderProjectId);
      if (!order) throw new DeckRunError(DECK_RUN_TEXT.noAllowance, 409, "NO_ALLOWANCE");
      if (order.deckNumber !== null) throw new DeckRunError(DECK_RUN_TEXT.orderUsed, 409, "ORDER_USED");
      if (!order.paid) throw new DeckRunError(DECK_RUN_TEXT.orderNotPaid, 409, "NOT_PAID");
      orderProjectId = order.id;
    } else if (allowance.standalone && !allowance.standalone.paid) {
      throw new DeckRunError(DECK_RUN_TEXT.orderNotPaid, 409, "NOT_PAID");
    } else if (!allowance.included || allowance.includedUsedBy !== null) {
      const free = allowance.orders.find((o) => o.paid && o.deckNumber === null);
      if (!free) throw new DeckRunError(DECK_RUN_TEXT.noAllowance, 409, "NO_ALLOWANCE");
      orderProjectId = free.id;
    }
  }

  let source;
  try {
    source = await readDeckSource(info, { from: input.from, to: input.to });
  } catch (e) {
    if (e instanceof DeckSourceError) throw new DeckRunError(e.message, e.status, e.code);
    if (e instanceof AssemblyError) throw new DeckRunError(e.message, 409, "NOT_WRITTEN");
    throw e;
  }

  const data = {
    fromChapter: input.from,
    toChapter: input.to,
    ofChapters: of,
    themeKey: input.themeKey,
    themeTone: input.themeTone,
    status: "PENDING" as const,
    sourceHash: source.hash,
    sourceText: source.text,
    templateKey: existing?.templateKey ?? DEFAULT_TEMPLATE,
    allowAppScreens: input.allowAppScreens ?? existing?.allowAppScreens ?? false,
    methodList: Prisma.DbNull,
    photos: Prisma.DbNull,
    plan: Prisma.DbNull,
    checks: Prisma.DbNull,
    refusals: 0,
    failedSteps: 0,
    lastError: null,
    lockedUntil: null,
    startedById: input.actorId,
    startedAt: new Date(),
    completedAt: null,
  };
  let run: PresentationRun;
  if (existing) run = await db.presentationRun.update({ where: { id: existing.id }, data });
  else {
    // The next number, taken under a unique constraint: a double click makes one deck, the other is refused.
    const last = await db.presentationRun.aggregate({ where: { projectId: info.id }, _max: { deckNumber: true } });
    try {
      run = await db.presentationRun.create({ data: { ...data, projectId: info.id, deckNumber: (last._max.deckNumber ?? 0) + 1, orderProjectId } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new DeckRunError(DECK_RUN_TEXT.running, 409, "RUNNING");
      throw e;
    }
  }
  waitUntil(runDeckStep(run.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[deck] first step failed", e)));
  return run;
}

// ── The plan call ─────────────────────────────────────────────────────

function rangeOf(run: Pick<PresentationRun, "fromChapter" | "toChapter" | "ofChapters">): DeckRange {
  return { from: run.fromChapter, to: run.toChapter, of: run.ofChapters };
}

interface StoredPlan {
  slides: SlideSpec[];
  soft: string[];
  refused?: string[];
  /** The reply that was sent back, so the next try edits it instead of starting again. */
  last?: string;
  coverPhotos?: string[];
}

/** The stored list; null when it is not read yet, or the report has no methodology in these chapters. */
function methodsOf(run: Pick<PresentationRun, "methodList">): MethodList | null {
  const m = run.methodList as unknown as (MethodList & { none?: boolean }) | null;
  return m && !m.none ? m : null;
}

/** The finished application's screens, when this defence should not show them. */
function screensLeftOut(run: PresentationRun): ReadonlySet<string> {
  return new Set(isProgressDefence(rangeOf(run)) && !run.allowAppScreens ? (methodsOf(run)?.screens ?? []) : []);
}

function usablePictures(run: PresentationRun) {
  const out = screensLeftOut(run);
  return picturesIn(run.sourceText).filter((p) => !out.has(p.key));
}

/** Reads the methodology and lists what the slides must show. */
async function listMethods(run: PresentationRun, info: DeckReportInfo): Promise<MethodList | { none: true }> {
  const m = methodologyOf(run.sourceText, info.kind);
  if (!m) return { none: true };
  const pictures = picturesIn(run.sourceText);
  const raw = await callClaudeForJson<unknown>({
    system: METHOD_TEXT.system,
    user: METHOD_TEXT.user({ title: info.title, text: m.text, pictures }),
    toolName: METHOD_TOOL.name,
    toolDescription: METHOD_TOOL.description,
    inputSchema: METHOD_TOOL.input_schema as unknown as Record<string, unknown>,
    maxTokens: 12_000,
    effort: "medium",
    timeoutMs: 230_000,
    usage: { projectId: run.projectId, subsystem: "presentation", step: `deck${run.deckNumber}_methods` },
  });
  const list = readMethodList(raw, m.text, pictures);
  if ("problem" in list) throw new Error(list.problem);
  return list;
}

/** Finds and saves the photographs the plan asked for. Never stops a deck: without them the slides take layouts that need none. */
async function photographs(run: PresentationRun, plan: StoredPlan): Promise<DeckPhotos> {
  const words = [...new Set(plan.slides.map((s) => ("photo" in s ? s.photo : undefined)).filter((w): w is string => Boolean(w)))].slice(0, 12);
  const cover = plan.coverPhotos?.length ? plan.coverPhotos : words.slice(0, 2);
  if (!cover.length) return {};
  try {
    const found = shareOut(await findPhotos([COVER, ...words], { projectId: run.projectId, step: `deck${run.deckNumber}_photos` }, new Map([[COVER, cover]])), words);
    return await settlePhotos(found, run.projectId, run.deckNumber);
  } catch (e) {
    console.error("[deck] no photographs", e);
    return {};
  }
}

function budgetFor(info: DeckReportInfo, run: PresentationRun) {
  // The length follows the report's figures in the chosen chapters (founder, 7 Dec 2026).
  return middleBudget(info.kind, info.level, rangeOf(run), usablePictures(run).length, methodsOf(run)?.items.length ?? 0);
}

/**
 * The report's best photograph for the cover and the closing: a real photo (JPEG, never a drawn
 * diagram or a chart PNG), landscape, the largest. None when the report has no such picture, and
 * the cover is then the theme's own dark design.
 */
export function coverPhotoKey(pictures: { key: string; width: number; height: number }[]): string | null {
  const photos = pictures.filter((p) => /\.(jpe?g)$/i.test(p.key) && !p.key.startsWith("diagram/") && p.width >= 800 && p.width / Math.max(1, p.height) >= 1.2 && p.width / Math.max(1, p.height) <= 2.4);
  photos.sort((a, b) => b.width * b.height - a.width * a.height);
  return photos[0]?.key ?? null;
}

async function planOnce(run: PresentationRun, info: DeckReportInfo): Promise<{ accepted: StoredPlan } | { refused: string[]; last?: string }> {
  const range = rangeOf(run);
  const pictures = usablePictures(run);
  const budget = budgetFor(info, run);
  const stored = run.plan as StoredPlan | null;
  const prior = stored?.refused ?? [];
  const methods = methodsOf(run);
  const alone = isProgressDefence(range);
  const screens = screensLeftOut(run);
  const user = [
    DECK_TEXT.brief({
      title: info.title,
      department: info.department || "not stated",
      level: degreeLevelLabel(info.level),
      kind: info.kind,
      range: rangeLabel(range),
      spine: spineFor(info.kind, range, Boolean(methods)),
      budget,
      pictures: pictures.map((p) => ({ key: p.key, caption: p.caption })),
      methods,
      alone,
      noScreens: screens.size > 0,
    }),
    ...(prior.length ? ["", DECK_TEXT.refused(prior, stored?.last)] : []),
  ].join("\n");
  const raw = await callClaudeForJson<unknown>({
    // The report goes first and is cached: a plan that is sent back reads it again at a tenth of the price.
    system: `${DECK_TEXT.system}\n\n${DECK_TEXT.sourceHeading(rangeLabel(range))}\n${run.sourceText}`,
    cacheSystem: true,
    user,
    // Slides are what a supervisor reads (founder's rule for those texts); the catalogue has more optional fields than strict mode takes.
    model: SUPERVISOR_FACING_MODEL,
    strict: false,
    toolName: DECK_PLAN_TOOL.name,
    toolDescription: DECK_PLAN_TOOL.description,
    inputSchema: DECK_PLAN_TOOL.input_schema as unknown as Record<string, unknown>,
    // A master's or PhD deck (up to 30 slides with notes) plus thinking ran out at 16,000 and came back with no slide list.
    maxTokens: 32_000,
    effort: "medium",
    timeoutMs: 285_000,
    usage: { projectId: run.projectId, subsystem: "presentation", step: `deck${run.deckNumber}_plan${run.refusals ? `_r${run.refusals}` : ""}` },
  });
  const checked = validateDeckPlan(raw, { sourceText: run.sourceText, pictureKeys: new Set(pictures.map((p) => p.key)), budget, refusalsSoFar: run.refusals, methods, alone, cap: deckCap(info.level), screens });
  if (checked.problems.length) return { refused: checked.problems, last: checked.slides.length ? JSON.stringify(raw) : undefined };
  return { accepted: { slides: checked.slides, soft: checked.soft, coverPhotos: checked.coverPhotos } };
}

// ── The lease and the steps ───────────────────────────────────────────

function tokenSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

export function signDeckToken(runId: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(`deck-step:${runId}`).digest("hex");
}

export function verifyDeckToken(runId: string, token: string | null): boolean {
  if (!token) return false;
  const expected = Buffer.from(signDeckToken(runId));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

async function scheduleStep(runId: string, hop: number): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-deck-token": signDeckToken(runId) };
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const res = await fetch(`${selfBaseUrl()}/api/internal/presentation/step`, { method: "POST", headers, body: JSON.stringify({ runId, hop }), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`The next step was refused (HTTP ${res.status}).`);
}

/**
 * One step: take the lease, make one call (the methods, the plan or the photographs), record the result, release,
 * and hand a refused or failed plan to a fresh invocation. Never throws.
 */
export async function runDeckStep(runId: string, ctx: { invokedAt: number; hop: number }): Promise<void> {
  const until = new Date(ctx.invokedAt + LEASE_MS);
  const took = await db.presentationRun.updateMany({
    where: { id: runId, status: { in: ACTIVE }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
    data: { lockedUntil: until, status: "PLANNING" },
  });
  if (took.count !== 1) return;
  const owned = (data: Prisma.PresentationRunUpdateManyMutationInput) => db.presentationRun.updateMany({ where: { id: runId, lockedUntil: until }, data });
  let again = false;
  try {
    const run = await db.presentationRun.findUniqueOrThrow({ where: { id: runId } });
    const info = await deckReportInfo(run.projectId);
    try {
      const ready = (run.plan as StoredPlan | null)?.slides.length ? (run.plan as unknown as StoredPlan) : null;
      if (!run.methodList && !ready) {
        const list = await listMethods(run, info);
        await owned({ methodList: list as unknown as Prisma.InputJsonValue, lastError: null });
        again = true;
      } else if (ready) {
        const photos = await photographs(run, ready);
        await owned({ photos: photos as unknown as Prisma.InputJsonValue, status: "COMPLETED", completedAt: new Date(), lastError: null, failedSteps: 0 });
        const deckChecked = await refreshDeckChecks(runId).catch((e) => {
          console.error("[deck] checks failed", e);
          return null;
        });
        // Fix only what failed, in place and automatically (18 Dec 2026): words that do not fit are shortened.
        const deckRepair = await import("./deck-repair");
        if (deckRepair.deckHasFixable(deckChecked)) await deckRepair.startDeckRepair(runId, "HQ, automatically").catch((e) => console.error("[deck] the repair did not start", e));
        if (run.startedById) {
          await notifyUsers([run.startedById], {
            type: "info",
            title: `Deck ${run.deckNumber} is ready: ${info.code}`,
            message: `The slides on ${rangeLabel(rangeOf(run))} are ready to check and download on the Presentation tab.`,
            link: await projectLinkFor(run.startedById, info.code, "presentation"),
          }).catch(() => undefined);
        }
        return;
      }
      const result = again ? null : await planOnce(run, info);
      if (!result) {
        // The next step plans.
      } else if ("refused" in result) {
        const refusals = run.refusals + 1;
        await owned({
          refusals,
          plan: { slides: [], soft: [], refused: result.refused, last: result.last } as unknown as Prisma.InputJsonValue,
          lastError: `The plan was refused: ${result.refused.slice(0, 6).join(" ")}`.slice(0, 1000),
          ...(refusals >= MAX_REFUSALS ? { status: "FAILED" as const } : {}),
        });
        again = refusals < MAX_REFUSALS;
      } else {
        await owned({ plan: result.accepted as unknown as Prisma.InputJsonValue, lastError: null, failedSteps: 0 });
        again = true;
      }
    } catch (e) {
      const failures = run.failedSteps + 1;
      await owned({ failedSteps: failures, lastError: (e instanceof Error ? e.message : String(e)).slice(0, 1000), ...(failures >= MAX_FAILURES ? { status: "FAILED" as const } : {}) });
      again = failures < MAX_FAILURES;
    }
  } catch (e) {
    console.error("[deck] step failed", e);
  } finally {
    await db.presentationRun.updateMany({ where: { id: runId, lockedUntil: until }, data: { lockedUntil: null } }).catch(() => undefined);
  }
  const ended = await db.presentationRun.findUnique({ where: { id: runId }, select: { status: true, lastError: true, deckNumber: true, startedById: true, project: { select: { projectId: true } } } }).catch(() => null);
  if (ended?.status === "FAILED") {
    await notifyRunStopped({ projectCode: ended.project.projectId, what: `Deck ${ended.deckNumber}`, reason: ended.lastError, tab: "presentation", startedById: ended.startedById });
  }
  if (again && ctx.hop < MAX_HOPS()) await scheduleStep(runId, ctx.hop + 1).catch((e) => console.error("[deck] could not hand over", e));
}

// ── Building ──────────────────────────────────────────────────────────

function monthYear(d: Date): string {
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Africa/Lagos" });
}

function coverLabel(info: DeckReportInfo, range: DeckRange): string {
  const what =
    info.kind === "SEMINAR" ? "Seminar presentation" : info.kind === "IT" ? "Industrial training presentation" : info.level === "MASTERS" ? "Master's dissertation defence" : info.level === "PHD" ? "Doctoral thesis defence" : "Final year project defence";
  return range.from === 1 && range.to === range.of ? what : `${what} · ${rangeLabel(range)}`;
}

/** The whole deck: cover and closing from the project's record, the plan in between. */
/** "COMPUTER SCIENCE" typed in capitals, as a cover sets it. Anything already mixed is left as typed. */
const calm = (t: string) => (/[a-z]/.test(t) ? t : t.toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()).replace(/\b(And|Of|In|The)\b/g, (w) => w.toLowerCase()));

export function deckSpecs(info: DeckReportInfo, run: Pick<PresentationRun, "fromChapter" | "toChapter" | "ofChapters" | "completedAt">, plan: StoredPlan): SlideSpec[] {
  const range = rangeOf(run);
  const dept = info.department ? `Department of ${calm(info.department.replace(/^department of\s+/i, ""))}` : null;
  const cover: SlideSpec = {
    kind: "cover",
    subtitle: coverLabel(info, range),
    title: info.title.trim().replace(/\.$/, "").replace(/\s+([:;,?])\s*/g, "$1 "),
    presenter: `Presented by ${calm(info.student)}${info.matric ? ` (${info.matric})` : ""}`,
    supervisor: info.supervisor ? `Supervised by ${calm(info.supervisor)}` : undefined,
    institution: [dept, info.university].filter(Boolean).join(", ") || undefined,
    date: monthYear(run.completedAt ?? new Date()),
  };
  const contents = contentsFrom(plan.slides);
  return [cover, ...(contents ? [contents] : []), ...plan.slides, { kind: "closing", title: "Thank you", line: "Questions are welcome" }];
}

export interface BuiltDeck {
  buffer: Buffer;
  /** How many slides the file has. */
  slides: number;
  specs: SlideSpec[];
  missingPictures: string[];
  /** Places where words do not fit or are set too small. */
  fit: string[];
  /** Photographs on the slides that are not from the report. */
  photos: number;
  shown: { key: string; slide: number; title: string }[];
}

/** A logo from public/school-logos, fetched from the live site; null when there is none or it cannot be read. */
async function builtInLogo(university: string | null): Promise<DeckMedia | null> {
  const row = schoolLogoFor(university);
  if (!row) return null;
  try {
    const res = await fetch(`${siteUrl()}${row.file}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return { data: new Uint8Array(await res.arrayBuffer()), mime: "image/png", width: row.width, height: row.height };
  } catch {
    return null;
  }
}

export async function buildDeck(run: PresentationRun, override?: { themeKey: ThemeKey; themeTone: ThemeTone }, extra: { logo?: DeckMedia; photos?: Map<string, DeckPicture[]>; pictures?: Map<string, { data: Uint8Array; type: "png" | "jpg" }> } = {}): Promise<BuiltDeck> {
  const plan = run.plan as StoredPlan | null;
  if (run.status !== "COMPLETED" || !plan?.slides?.length) throw new DeckRunError(DECK_RUN_TEXT.notBuilt, 409, "NOT_BUILT");
  const info = await deckReportInfo(run.projectId);
  const onTemplate = Boolean(run.templateKey);
  const theme = deckTheme(override?.themeKey ?? (run.themeKey as ThemeKey), override?.themeTone ?? (run.themeTone as ThemeTone));
  const specs = deckSpecs(info, run, plan);
  const pictureList = picturesIn(run.sourceText);
  const pictures = new Map(pictureList.map((p) => [p.key, p]));
  const cover = coverPhotoKey(pictureList);
  const keys = [...new Set([...specs.flatMap((s) => (s.kind === "figure" ? [s.imageKey] : s.kind === "figures" ? s.images.map((i) => i.imageKey) : [])), ...(cover ? [cover] : [])])];
  const loaded = extra.pictures ?? (await deckMedia(info, rangeOf(run), run.sourceText, keys));
  const media = new Map<string, DeckMedia>();
  for (const [k, m] of loaded) {
    const p = pictures.get(k);
    if (p) media.set(k, { data: m.data, mime: m.type === "jpg" ? "image/jpeg" : `image/${m.type}`, width: p.width, height: p.height });
  }
  const missing = keys.filter((k) => !media.has(k));
  // A picture that cannot be read is left out rather than shown as an empty frame.
  const usable: SlideSpec[] = [];
  for (const s of specs) {
    if (s.kind === "figure" && !media.has(s.imageKey)) continue;
    if (s.kind === "figures") {
      const images = s.images.filter((i) => media.has(i.imageKey));
      if (images.length >= 2) usable.push({ ...s, images });
      else if (images.length === 1) usable.push({ kind: "figure", kicker: s.kicker, title: s.title, imageKey: images[0].imageKey, caption: images[0].caption, points: s.takeaway ? [s.takeaway] : [], notes: s.notes });
      continue;
    }
    usable.push(s);
  }
  const meta: DeckMeta = {
    footer: [info.student, info.matric].filter(Boolean).join(" · ") || undefined,
    institution: info.university ?? undefined,
    coverImageKey: cover && media.has(cover) ? cover : undefined,
  };
  // The school's logo, small in the top-right corner of every slide (the logo store comes later).
  const logo = extra.logo ?? (await builtInLogo(info.university)) ?? undefined;
  if (logo) {
    media.set(LOGO_KEY, logo);
    meta.hasLogo = true;
  }
  if (onTemplate) {
    const photos = extra.photos ?? (await loadPhotos(run.photos as unknown as DeckPhotos | null));
    // The report's own photograph opens the deck when it has one.
    const own = cover ? media.get(cover) : undefined;
    if (own) photos.set(COVER, [own as DeckPicture, ...(photos.get(COVER) ?? [])]);
    media.delete(LOGO_KEY);
    const deck = await buildTemplateDeck({ template: templateFor(run.templateKey), slides: usable, media, photos, logo, accent: accentFor(override?.themeKey ?? (run.themeKey as ThemeKey)), title: info.title, author: info.student });
    const shown = deck.slides.flatMap((x, i) =>
      x.photos.flatMap((key) => {
        const [, words, at] = key.match(/^photo:(.*):(\d+)$/) ?? [];
        if (words === undefined) return [];
        // The report's own photograph stands first in the cover's row; it is not one of HQ's to swap.
        const slot = Number(at) - (own && words === COVER ? 1 : 0);
        return slot < 0 ? [] : [{ key: `photo:${words}:${slot}`, slide: i + 1, title: x.content.spec.kind === "cover" ? "Cover" : x.title }];
      }),
    );
    return { buffer: deck.buffer, slides: deck.slides.length, specs: usable, missingPictures: missing, fit: deck.notes, photos: shown.length, shown };
  }
  const slides = layoutDeck(usable, theme, new Map([...media].map(([k, m]) => [k, { width: m.width, height: m.height }])), meta);
  const buffer = await buildDeckPptx({ slides, theme, media, title: info.title, author: info.student });
  const fit = slides.flatMap((s) => [...outOfBounds(s).map((b) => `Slide ${s.index}: a ${b.type} leaves the margins`), ...textProblems(s).map((p) => `Slide ${s.index}: ${p}`)]);
  return { buffer, slides: slides.length, specs: usable, missingPictures: missing, fit, photos: 0, shown: [] };
}

// ── Checks ────────────────────────────────────────────────────────────

export type DeckCheckStatus = "PASS" | "WARN" | "FAIL";
export interface DeckCheck {
  id: string;
  title: string;
  status: DeckCheckStatus;
  summary: string;
  details: string[];
}
export interface StoredDeckChecks {
  at: string;
  slides: number;
  items: DeckCheck[];
  /** What the last builds said and showed (template/print.ts): an upload that matches one was not edited. */
  prints?: string[];
  /** Which slide shows which photograph: the key is "photo:<words>:<slot>". */
  shown?: { key: string; slide: number; title: string }[];
}

const chk = (id: string, title: string, status: DeckCheckStatus, summary: string, details: string[] = []): DeckCheck => ({ id, title, status, summary, details });

/** Builds the deck and stores its checks for the tab. */
export async function refreshDeckChecks(runId: string): Promise<StoredDeckChecks | null> {
  const run = await db.presentationRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "COMPLETED") return null;
  const info = await deckReportInfo(run.projectId);
  const built = await buildDeck(run);
  const plan = run.plan as unknown as StoredPlan;
  const budget = budgetFor(info, run);
  const items: DeckCheck[] = [];
  const total = built.slides;
  const methods = methodsOf(run);
  const template = Boolean(run.templateKey);
  const cap = deckCap(info.level);
  const planned = plan.slides.length;
  items.push(
    template && total > cap
      ? chk("DK1", "Slide count", "FAIL", `${total} slides; a deck has at most ${cap}. Merge or remove ${total - cap} in PowerPoint.`)
      : planned > budget.max && !template
      ? chk("DK1", "Slide count", "WARN", `${total} slides: ${planned} planned against the ${budget.min} to ${budget.max} the standard asks for (plus cover, contents and closing). Trim if the panel keeps the defence short.`)
      : chk("DK1", "Slide count", "PASS", `${total} slides.`),
  );
  const numbers = plan.soft.filter((s) => /which the report does not state/.test(s));
  items.push(numbers.length ? chk("DK2", "Every number from the report", "FAIL", `${numbers.length} slide(s) show a number the report does not state. Check each before release.`, numbers) : chk("DK2", "Every number from the report", "PASS", "Every number on the slides is in the report."));
  items.push(built.missingPictures.length ? chk("DK3", "The report's own pictures", "WARN", `${built.missingPictures.length} picture(s) could not be read and were left out.`, built.missingPictures) : chk("DK3", "The report's own pictures", "PASS", `${built.specs.filter((s) => s.kind === "figure").length} figure(s), all from the report.`));
  const fit = built.fit;
  const floor = template ? "18 pt" : "15 pt";
  items.push(fit.length ? chk("DK4", `Nothing clipped, nothing below ${floor}`, "FAIL", `${fit.length} place(s) to fix.`, fit) : chk("DK4", `Nothing clipped, nothing below ${floor}`, "PASS", `Every box fits, body text ${floor} or larger.`));
  const morph = await morphReport(built.buffer);
  items.push(morph.withMorph === morph.slides && morph.withTiming === 0 ? chk("DK5", "Morph on every slide, no animations", "PASS", `${morph.slides} slides.`) : chk("DK5", "Morph on every slide, no animations", "FAIL", `${morph.withMorph} of ${morph.slides} slides have Morph; ${morph.withTiming} carry animations.`));
  // Slides are short by design, so the prose rule about one- and two-sentence paragraphs does not apply.
  const voice = scanChapterVoice(built.specs.flatMap((s) => slideText(s)).join("\n\n")).findings.filter((f) => f.rule !== "thin");
  const major = voice.filter((f) => f.severity === "MAJOR").length;
  items.push(voice.length ? chk("DK6", "The EduCraft voice", major ? "WARN" : "PASS", `${voice.length} phrase(s) to look at.`, voice.slice(0, 10).map((f) => `${f.label}: "${f.quote}"`)) : chk("DK6", "The EduCraft voice", "PASS", "No stock phrasing found."));
  if (methods) {
    const missed = methodFaults(plan.slides, methods, isProgressDefence(rangeOf(run)));
    const other = plan.soft.filter((s) => !numbers.includes(s) && !missed.block.includes(s) && !missed.note.includes(s));
    items.push(
      missed.block.length
        ? chk("DK7", "Every method is explained", "FAIL", "The report describes something these slides leave out.", missed.block)
        : chk("DK7", "Every method is explained", "PASS", `${methods.items.length} methods, models and tools in the report, each on a slide.`, missed.note),
    );
    if (other.length) items.push(chk("DK8", "To finish by hand", "WARN", `${other.length} thing(s) HQ left for you.`, other));
    if (methods.builds !== "none" && !methods.architecturePicture) {
      items.push(chk("DK9", "The report has no architecture diagram", "WARN", `HQ drew one for the slides. Add the same diagram to ${methods.architectureSection ? `section ${methods.architectureSection} of the report` : "the report"}, so the slides and the report agree.`));
    }
  }
  const prints = [...new Set([await deckPrint(built.buffer), ...((run.checks as StoredDeckChecks | null)?.prints ?? [])])].slice(0, 12);
  const stored: StoredDeckChecks = { at: new Date().toISOString(), slides: total, items, prints, shown: built.shown };
  await db.presentationRun.update({ where: { id: runId }, data: { checks: stored as unknown as Prisma.InputJsonValue } });
  return stored;
}

/** True when an uploaded deck is one HQ built for this report, with no word or picture changed. */
export async function isUntouchedDeck(projectDbId: string, pathname: string): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { id: true, parentProjectId: true } });
  const runs = await db.presentationRun.findMany({ where: { projectId: { in: [projectDbId, ...(p?.parentProjectId ? [p.parentProjectId] : [])] } }, select: { checks: true } });
  const prints = new Set(runs.flatMap((r) => (r.checks as StoredDeckChecks | null)?.prints ?? []));
  if (!prints.size) return false;
  const file = await readFileBytes(pathname, 60_000_000);
  return Boolean(file) && prints.has(await deckPrint(file as Uint8Array));
}

/** The architecture HQ drew for the slides, when the report has no such diagram of its own. */
function drawnArchitecture(run: Pick<PresentationRun, "plan" | "methodList">): DiagramSlide | null {
  const list = methodsOf(run);
  if (!list || list.builds === "none" || list.architecturePicture) return null;
  return ((run.plan as StoredPlan | null)?.slides ?? []).find((s): s is DiagramSlide => s.kind === "diagram") ?? null;
}

/** That architecture as a black-and-white picture in the report's typeface, to go into the report. */
export async function architecturePng(run: PresentationRun): Promise<Uint8Array | null> {
  const d = drawnArchitecture(run);
  if (!d) return null;
  const tall = Math.min(7.5, 0.6 + d.layers.length * 1.65);
  return drawnPng(diagramSvg(layDiagram(d, [0.2, 0.2, 11.8, tall]), 12.2, tall + 0.4), 2400);
}

/** Another of the photographs HQ found, or the specialist's own, on a built deck. No Claude call. */
export async function changeDeckPhoto(reportProjectDbId: string, deckNumber: number, change: { subject: string; slot: number } & ({ option: number } | { file: Uint8Array })): Promise<void> {
  const run = await deckRunFor(reportProjectDbId, deckNumber);
  if (run.status !== "COMPLETED") throw new DeckRunError(DECK_RUN_TEXT.notBuilt, 409, "NOT_BUILT");
  const photos = (run.photos ?? {}) as unknown as DeckPhotos;
  let next: DeckPhotos;
  try {
    next = "file" in change ? await addPhoto(photos, change.subject, change.slot, change.file, run.projectId, deckNumber) : await pickPhoto(photos, change.subject, change.slot, change.option, run.projectId, deckNumber);
  } catch (e) {
    throw new DeckRunError(e instanceof Error && /^(This picture|That )/.test(e.message) ? e.message : DECK_RUN_TEXT.photoFailed, 400, "PHOTO");
  }
  await db.presentationRun.update({ where: { id: run.id }, data: { photos: next as unknown as Prisma.InputJsonValue } });
  await refreshDeckChecks(run.id);
}

/** The template's main colour from a theme: deep enough for the white words set on it. */
export function accentFor(key: ThemeKey): string {
  return readsOnWhite(deckTheme(key, "white").tokens.accent);
}

/** A new theme for a built deck: no Claude call, the checks are refreshed. */
export async function setDeckTheme(reportProjectDbId: string, deckNumber: number, themeKey: string, themeTone: string): Promise<void> {
  if (!isThemeKey(themeKey) || !isThemeTone(themeTone)) throw new DeckRunError(DECK_RUN_TEXT.badTheme, 400, "BAD_THEME");
  const run = await deckRunFor(reportProjectDbId, deckNumber);
  await db.presentationRun.update({ where: { id: run.id }, data: { themeKey, themeTone } });
  if (run.status === "COMPLETED") await refreshDeckChecks(run.id);
}

// ── What the Presentation tab reads ───────────────────────────────────

export interface DeckView {
  deckNumber: number;
  status: PresentationRun["status"];
  stopped: boolean;
  from: number;
  to: number;
  rangeLabel: string;
  themeKey: string;
  themeTone: string;
  order: { id: string; code: string; proBono: boolean } | null;
  slideTitles: string[];
  checks: StoredDeckChecks | null;
  /** The shared repair engine: the last fix in place, and whether anything is fixable now. */
  repair?: RepairLog | null;
  fixable?: boolean;
  lastError: string | null;
  startedAt: string;
  completedAt: string | null;
  costNaira: number;
  /** Set in one of EduCraft's templates; false for a deck from before them. */
  onTemplate: boolean;
  /** What a run in progress is doing. */
  stage: DeckStage;
  /** The photographs on the slides that are not the report's, each with the others it can be swapped for. */
  photos: DeckPhotoView[];
  /** HQ drew an architecture diagram the report does not have: where it belongs in the report. */
  diagramFor: string | null;
  /** The finished application's screens in these chapters: how many, and whether they may be shown. Null when the question does not arise. */
  screens: { count: number; allowed: boolean } | null;
  /** Plans sent back so far on this run (each is another attempt, up to MAX_PLAN_ATTEMPTS). */
  refusals: number;
  /** While it is being planned: what the progress bar is worked out from. */
  timing: RunTiming | null;
}

export interface DeckPhotoView {
  subject: string;
  slot: number;
  /** "Slide 5: Aim of the study". */
  where: string;
  chosen: number;
  options: { option: number; credit: string; page: string | null; source: PhotoOption["source"] }[];
}

function photoViews(photos: DeckPhotos | null, shown: StoredDeckChecks["shown"]): DeckPhotoView[] {
  const order = (subject: string, slot: number) => (shown ?? []).find((x) => x.key === `photo:${subject}:${slot}`);
  return Object.entries(photos ?? {})
    .flatMap(([subject, row]) =>
      row.chosen.flatMap((chosen, slot) => {
        // A spare that no slide had room for is not offered for a swap.
        const on = order(subject, slot);
        if (!on) return [];
        return [{ at: on.slide, view: { subject, slot, where: `Slide ${on.slide}: ${on.title}`, chosen, options: row.options.map((o, option) => ({ option, credit: o.credit, page: o.page, source: o.source })) } }];
      }),
    )
    .sort((a, b) => a.at - b.at)
    .map((x) => x.view);
}

export interface PresentationState {
  report: { id: string; code: string; title: string; level: string; chapters: number[]; written: number[]; chapterReport: boolean };
  recommended: { key: ThemeKey; tone: ThemeTone };
  allowance: DeckAllowance;
  /** A new deck can be started now (an unused allowance exists). */
  canStartNew: boolean;
  decks: DeckView[];
  /** How long a deck usually takes, from the finished ones (a starting figure until there are three). */
  estimateSeconds: number;
}

/** Until three decks have finished, a deck is estimated at this (the methods, the plan and the photographs). */
const DEFAULT_DECK_SECONDS = 240;

async function deckEstimateSeconds(): Promise<number> {
  const done = await db.presentationRun.findMany({
    where: { status: "COMPLETED", completedAt: { not: null }, templateKey: { not: null } },
    orderBy: { completedAt: "desc" },
    take: 20,
    select: { startedAt: true, completedAt: true },
  });
  const secs = done.map((d) => ((d.completedAt as Date).getTime() - d.startedAt.getTime()) / 1000).filter((x) => x > 5 && x < 1800);
  if (secs.length < 3) return DEFAULT_DECK_SECONDS;
  secs.sort((a, b) => a - b);
  return Math.round(secs[Math.floor(secs.length / 2)]);
}

export async function presentationState(reportProjectDbId: string, opts: { restartStalled?: boolean } = {}): Promise<PresentationState> {
  const info = await deckReportInfo(reportProjectDbId);
  const [allowance, runs, costs, estimateSeconds] = await Promise.all([
    deckAllowance(info.id),
    db.presentationRun.findMany({
      where: { projectId: info.id },
      orderBy: { deckNumber: "asc" },
      select: { id: true, deckNumber: true, status: true, fromChapter: true, toChapter: true, ofChapters: true, themeKey: true, themeTone: true, orderProjectId: true, plan: true, checks: true, lastError: true, lockedUntil: true, startedAt: true, completedAt: true, updatedAt: true, refusals: true, failedSteps: true, methodList: true, photos: true, allowAppScreens: true, templateKey: true },
    }),
    db.aiUsageLog.groupBy({ by: ["step"], where: { projectId: info.id, subsystem: "presentation" }, _sum: { costNaira: true } }),
    deckEstimateSeconds(),
  ]);
  const now = Date.now();
  const repairMod = await import("./deck-repair");
  const repairLogs = new Map(await Promise.all(runs.map(async (r) => [r.id, await repairMod.deckRepairLog(r.id).catch(() => null)] as const)));
  const decks: DeckView[] = runs.map((r) => {
    const quiet = ACTIVE.includes(r.status) && (!r.lockedUntil || r.lockedUntil.getTime() < now) && now - r.updatedAt.getTime() > QUIET_MS;
    if (quiet && opts.restartStalled) waitUntil(runDeckStep(r.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[deck] carry-on failed", e)));
    const order = r.orderProjectId ? allowance.orders.find((o) => o.id === r.orderProjectId) : null;
    const plan = r.plan as unknown as StoredPlan | null;
    const cost = costs.filter((c) => c.step.startsWith(`deck${r.deckNumber}_`)).reduce((a, c) => a + (c._sum.costNaira ?? 0), 0);
    const stage: DeckStage = !r.methodList ? "methods" : plan?.slides?.length ? "photos" : "plan";
    return {
      deckNumber: r.deckNumber,
      status: r.status,
      stopped: quiet && !opts.restartStalled,
      from: r.fromChapter,
      to: r.toChapter,
      rangeLabel: rangeLabel(rangeOf(r)),
      themeKey: r.themeKey,
      themeTone: r.themeTone,
      order: order ? { id: order.id, code: order.code, proBono: order.proBono } : null,
      slideTitles: r.status === "COMPLETED" ? (plan?.slides ?? []).map((s) => ("title" in s ? s.title : s.kind)) : [],
      checks: (r.checks as StoredDeckChecks | null) ?? null,
      repair: repairLogs.get(r.id) ?? null,
      fixable: repairMod.deckHasFixable(r.checks),
      lastError: r.lastError,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      costNaira: Math.round(cost * 100) / 100,
      refusals: r.refusals,
      onTemplate: Boolean(r.templateKey),
      stage,
      photos: r.status === "COMPLETED" ? photoViews(r.photos as unknown as DeckPhotos | null, (r.checks as unknown as StoredDeckChecks | null)?.shown) : [],
      diagramFor: r.status === "COMPLETED" && drawnArchitecture(r) ? (methodsOf(r)?.architectureSection ?? "") : null,
      screens: isProgressDefence(rangeOf(r)) && methodsOf(r)?.screens.length ? { count: methodsOf(r)!.screens.length, allowed: r.allowAppScreens } : null,
      timing: ACTIVE.includes(r.status)
        ? {
            phase: "PARTS",
            startedAt: r.startedAt.toISOString(),
            stepStartedAt: r.updatedAt.toISOString(),
            serverNow: new Date(now).toISOString(),
            parts: DECK_STAGES.map((k) => DECK_STAGE_SHARE[k]),
            partCursor: DECK_STAGES.indexOf(stage),
            attempt: 1 + r.failedSteps + (stage === "plan" ? r.refusals : 0),
            times: { planMs: 0, partMs: (estimateSeconds * 1000) / DECK_STAGES.length },
            planFirst: false,
          }
        : null,
    };
  });
  const canStartNew =
    (allowance.included && allowance.includedUsedBy === null && (!allowance.standalone || allowance.standalone.paid)) ||
    allowance.orders.some((o) => o.paid && o.deckNumber === null);
  // The client's colour from the order form is HQ's pick when they gave one (an order still
  // waiting for its deck first, then the report's own form, as for a standalone slides order).
  const formsWithColour = await db.project.findMany({
    where: { id: { in: [...allowance.orders.map((o) => o.id), info.id] } },
    select: { id: true, additionalData: true },
  });
  const ranked = [
    ...allowance.orders.filter((o) => o.deckNumber === null).map((o) => o.id),
    ...allowance.orders.filter((o) => o.deckNumber !== null).map((o) => o.id),
    info.id,
  ];
  const clientColour = clientColourTheme(ranked.map((id) => formsWithColour.find((f) => f.id === id)?.additionalData ?? null));
  return {
    report: { id: info.id, code: info.code, title: info.title, level: degreeLevelLabel(info.level), chapters: info.chapters, written: info.written, chapterReport: info.chapterReport },
    recommended: clientColour ? { key: clientColour, tone: "dark" } : recommendTheme(info.section, info.department),
    allowance,
    canStartNew,
    decks,
    estimateSeconds,
  };
}

export async function deckRunFor(reportProjectDbId: string, deckNumber: number): Promise<PresentationRun> {
  const run = await db.presentationRun.findUnique({ where: { projectId_deckNumber: { projectId: reportProjectDbId, deckNumber } } });
  if (!run) throw new DeckRunError(DECK_RUN_TEXT.notFound, 404, "NOT_FOUND");
  return run;
}

/** "EC-00033 Defence slides - Chapters 1 to 3.pptx". */
export function deckFileName(projectCode: string, run: Pick<PresentationRun, "fromChapter" | "toChapter" | "ofChapters">): string {
  const label = rangeLabel(rangeOf(run));
  return `${projectCode} Defence slides - ${label === "the whole report" ? "Whole report" : label}.pptx`;
}
