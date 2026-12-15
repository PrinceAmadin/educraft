/**
 * Plans a defence deck in the background, and builds it as a .pptx on demand.
 *
 *   start   the founder or the COO picks the chapters and a theme on the
 *           Presentation tab and presses Build. The chapters are read now and
 *           frozen on the row (sourceHash), so a later edit to the report never
 *           changes a deck silently.
 *   plan    one Claude call chooses the middle slides from the catalogue and
 *           writes their words and speaker notes; validateDeckPlan checks every
 *           number against the report and every picture against its pictures.
 *           A refused plan goes back with its reasons (a fresh invocation each
 *           time, at most three refusals).
 *   build   on demand, in code: cover and closing from the project's record,
 *           layout, PowerPoint, Morph. A theme change rebuilds with no Claude call.
 *
 * Server only.
 */

import { maxHops } from "@/lib/host";
import crypto from "crypto";
import { waitUntil } from "@/lib/background";
import { Prisma, type PresentationRun } from "@prisma/client";
import { db } from "@/lib/db";
import { callClaudeForJson } from "@/lib/anthropic";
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
  picturesIn,
  contentsFrom,
  middleBudget,
  rangeLabel,
  spineFor,
  validateDeckPlan,
  type DeckRange,
} from "./deck-plan";
import { DeckSourceError, deckMedia, deckReportInfo, readDeckSource, type DeckReportInfo } from "./deck-source";
import { clientColourTheme, deckTheme, isThemeKey, isThemeTone, recommendTheme, type ThemeKey, type ThemeTone } from "./themes";
import { isStandaloneSlidesOrder } from "./deck-plan";
import { schoolLogoFor } from "./school-logos";
import { siteUrl } from "@/lib/site-url";
import { LOGO_KEY, layoutDeck, outOfBounds, textProblems, type DeckMeta, type LaidSlide } from "./layout";
import { slideText, type SlideSpec } from "./slide-types";
import { buildDeckPptx, type DeckMedia } from "./build-pptx";
import { morphReport } from "./inject-morph";


const LEASE_MS = 310_000;
const MAX_HOPS = (): number => maxHops(6);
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
}

function budgetFor(info: DeckReportInfo, run: PresentationRun) {
  // The length follows the report's figures in the chosen chapters (founder, 7 Dec 2026).
  return middleBudget(info.kind, info.level, rangeOf(run), picturesIn(run.sourceText).length);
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

async function planOnce(run: PresentationRun, info: DeckReportInfo): Promise<{ accepted: StoredPlan } | { refused: string[] }> {
  const range = rangeOf(run);
  const pictures = picturesIn(run.sourceText);
  const budget = budgetFor(info, run);
  const prior = (run.plan as StoredPlan | null)?.refused ?? [];
  const user = [
    DECK_TEXT.sourceHeading(rangeLabel(range)),
    run.sourceText,
    "",
    DECK_TEXT.brief({
      title: info.title,
      department: info.department || "not stated",
      level: degreeLevelLabel(info.level),
      kind: info.kind,
      range: rangeLabel(range),
      spine: spineFor(info.kind, range),
      budget,
      pictures: pictures.map((p) => ({ key: p.key, caption: p.caption })),
    }),
    ...(prior.length ? ["", DECK_TEXT.refused(prior)] : []),
  ].join("\n");
  const raw = await callClaudeForJson<unknown>({
    system: DECK_TEXT.system,
    user,
    toolName: DECK_PLAN_TOOL.name,
    toolDescription: DECK_PLAN_TOOL.description,
    inputSchema: DECK_PLAN_TOOL.input_schema as unknown as Record<string, unknown>,
    // A master's or PhD deck (up to 30 slides with notes) plus thinking ran out at 16,000 and came back with no slide list.
    maxTokens: 32_000,
    effort: "medium",
    timeoutMs: 230_000,
    usage: { projectId: run.projectId, subsystem: "presentation", step: `deck${run.deckNumber}_plan${run.refusals ? `_r${run.refusals}` : ""}` },
  });
  const checked = validateDeckPlan(raw, { sourceText: run.sourceText, pictureKeys: new Set(pictures.map((p) => p.key)), budget, refusalsSoFar: run.refusals });
  if (checked.problems.length) return { refused: checked.problems };
  return { accepted: { slides: checked.slides, soft: checked.soft } };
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
 * One step: take the lease, make one plan call, record the result, release,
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
      const result = await planOnce(run, info);
      if ("refused" in result) {
        const refusals = run.refusals + 1;
        await owned({
          refusals,
          plan: { slides: [], soft: [], refused: result.refused } as unknown as Prisma.InputJsonValue,
          lastError: `The plan was refused: ${result.refused.slice(0, 6).join(" ")}`.slice(0, 1000),
          ...(refusals >= MAX_REFUSALS ? { status: "FAILED" as const } : {}),
        });
        again = refusals < MAX_REFUSALS;
      } else {
        await owned({ plan: result.accepted as unknown as Prisma.InputJsonValue, status: "COMPLETED", completedAt: new Date(), lastError: null, failedSteps: 0 });
        await refreshDeckChecks(runId).catch((e) => console.error("[deck] checks failed", e));
        if (run.startedById) {
          await notifyUsers([run.startedById], {
            type: "info",
            title: `Deck ${run.deckNumber} is ready: ${info.code}`,
            message: `The slides on ${rangeLabel(rangeOf(run))} are ready to check and download on the Presentation tab.`,
            link: await projectLinkFor(run.startedById, info.code, "presentation"),
          }).catch(() => undefined);
        }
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
export function deckSpecs(info: DeckReportInfo, run: Pick<PresentationRun, "fromChapter" | "toChapter" | "ofChapters" | "completedAt">, plan: StoredPlan): SlideSpec[] {
  const range = rangeOf(run);
  const dept = info.department ? `Department of ${info.department.replace(/^department of\s+/i, "")}` : null;
  const cover: SlideSpec = {
    kind: "cover",
    subtitle: coverLabel(info, range),
    title: info.title,
    presenter: `Presented by ${info.student}${info.matric ? ` (${info.matric})` : ""}`,
    supervisor: info.supervisor ? `Supervised by ${info.supervisor}` : undefined,
    institution: [dept, info.university].filter(Boolean).join(", ") || undefined,
    date: monthYear(run.completedAt ?? new Date()),
  };
  const contents = contentsFrom(plan.slides);
  return [cover, ...(contents ? [contents] : []), ...plan.slides, { kind: "closing", title: "Thank you", line: "Questions are welcome" }];
}

export interface BuiltDeck {
  buffer: Buffer;
  slides: LaidSlide[];
  specs: SlideSpec[];
  missingPictures: string[];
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

export async function buildDeck(run: PresentationRun, override?: { themeKey: ThemeKey; themeTone: ThemeTone }, extra: { logo?: DeckMedia } = {}): Promise<BuiltDeck> {
  const plan = run.plan as StoredPlan | null;
  if (run.status !== "COMPLETED" || !plan?.slides?.length) throw new DeckRunError(DECK_RUN_TEXT.notBuilt, 409, "NOT_BUILT");
  const info = await deckReportInfo(run.projectId);
  const theme = deckTheme(override?.themeKey ?? (run.themeKey as ThemeKey), override?.themeTone ?? (run.themeTone as ThemeTone));
  const specs = deckSpecs(info, run, plan);
  const pictureList = picturesIn(run.sourceText);
  const pictures = new Map(pictureList.map((p) => [p.key, p]));
  const cover = coverPhotoKey(pictureList);
  const keys = [...new Set([...specs.flatMap((s) => (s.kind === "figure" ? [s.imageKey] : s.kind === "figures" ? s.images.map((i) => i.imageKey) : [])), ...(cover ? [cover] : [])])];
  const loaded = await deckMedia(info, rangeOf(run), run.sourceText, keys);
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
  const logo = extra.logo ?? (await builtInLogo(info.university));
  if (logo) {
    media.set(LOGO_KEY, logo);
    meta.hasLogo = true;
  }
  const slides = layoutDeck(usable, theme, new Map([...media].map(([k, m]) => [k, { width: m.width, height: m.height }])), meta);
  const buffer = await buildDeckPptx({ slides, theme, media, title: info.title, author: info.student });
  return { buffer, slides, specs: usable, missingPictures: missing };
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
  const total = built.slides.length;
  const planned = plan.slides.length;
  items.push(
    planned > budget.max
      ? chk("DK1", "Slide count", "WARN", `${total} slides: ${planned} planned against the ${budget.min} to ${budget.max} the standard asks for (plus cover, contents and closing). Trim if the panel keeps the defence short.`)
      : chk("DK1", "Slide count", "PASS", `${total} slides.`),
  );
  items.push(plan.soft.length ? chk("DK2", "Every number from the report", "FAIL", `${plan.soft.length} slide(s) show a number the report does not state. Check each before release.`, plan.soft) : chk("DK2", "Every number from the report", "PASS", "Every number on the slides is in the report."));
  items.push(built.missingPictures.length ? chk("DK3", "The report's own pictures", "WARN", `${built.missingPictures.length} picture(s) could not be read and were left out.`, built.missingPictures) : chk("DK3", "The report's own pictures", "PASS", `${built.specs.filter((s) => s.kind === "figure").length} figure(s), all from the report.`));
  const fit = built.slides.flatMap((s) => [...outOfBounds(s).map((b) => `Slide ${s.index}: a ${b.type} leaves the margins`), ...textProblems(s).map((p) => `Slide ${s.index}: ${p}`)]);
  items.push(fit.length ? chk("DK4", "Nothing clipped, nothing below 15 pt", "FAIL", `${fit.length} place(s) to fix.`, fit) : chk("DK4", "Nothing clipped, nothing below 15 pt", "PASS", "Every box fits, body text 15 pt or larger."));
  const morph = await morphReport(built.buffer);
  items.push(morph.withMorph === morph.slides && morph.withTiming === 0 ? chk("DK5", "Morph on every slide, no animations", "PASS", `${morph.slides} slides.`) : chk("DK5", "Morph on every slide, no animations", "FAIL", `${morph.withMorph} of ${morph.slides} slides have Morph; ${morph.withTiming} carry animations.`));
  // Slides are short by design, so the prose rule about one- and two-sentence paragraphs does not apply.
  const voice = scanChapterVoice(built.specs.flatMap((s) => slideText(s)).join("\n\n")).findings.filter((f) => f.rule !== "thin");
  const major = voice.filter((f) => f.severity === "MAJOR").length;
  items.push(voice.length ? chk("DK6", "The EduCraft voice", major ? "WARN" : "PASS", `${voice.length} phrase(s) to look at.`, voice.slice(0, 10).map((f) => `${f.label}: "${f.quote}"`)) : chk("DK6", "The EduCraft voice", "PASS", "No stock phrasing found."));
  const stored: StoredDeckChecks = { at: new Date().toISOString(), slides: total, items };
  await db.presentationRun.update({ where: { id: runId }, data: { checks: stored as unknown as Prisma.InputJsonValue } });
  return stored;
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
  lastError: string | null;
  startedAt: string;
  completedAt: string | null;
  costNaira: number;
  /** Plans sent back so far on this run (each is another attempt, up to MAX_PLAN_ATTEMPTS). */
  refusals: number;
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

/** Until three decks have finished, a deck is estimated at this (measured: 63 to 141 s on the pilots). */
const DEFAULT_DECK_SECONDS = 100;

async function deckEstimateSeconds(): Promise<number> {
  const done = await db.presentationRun.findMany({
    where: { status: "COMPLETED", completedAt: { not: null } },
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
      select: { id: true, deckNumber: true, status: true, fromChapter: true, toChapter: true, ofChapters: true, themeKey: true, themeTone: true, orderProjectId: true, plan: true, checks: true, lastError: true, lockedUntil: true, startedAt: true, completedAt: true, updatedAt: true, refusals: true },
    }),
    db.aiUsageLog.groupBy({ by: ["step"], where: { projectId: info.id, subsystem: "presentation" }, _sum: { costNaira: true } }),
    deckEstimateSeconds(),
  ]);
  const now = Date.now();
  const decks: DeckView[] = runs.map((r) => {
    const quiet = ACTIVE.includes(r.status) && (!r.lockedUntil || r.lockedUntil.getTime() < now) && now - r.updatedAt.getTime() > QUIET_MS;
    if (quiet && opts.restartStalled) waitUntil(runDeckStep(r.id, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[deck] carry-on failed", e)));
    const order = r.orderProjectId ? allowance.orders.find((o) => o.id === r.orderProjectId) : null;
    const plan = r.plan as unknown as StoredPlan | null;
    const cost = costs.filter((c) => c.step.startsWith(`deck${r.deckNumber}_`)).reduce((a, c) => a + (c._sum.costNaira ?? 0), 0);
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
      lastError: r.lastError,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      costNaira: Math.round(cost * 100) / 100,
      refusals: r.refusals,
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
