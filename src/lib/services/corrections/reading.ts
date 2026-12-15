/**
 * Correction Arm, Phase 2 (14 Dec 2026): HQ reads a sent submission in the
 * background and turns it into separate corrections (CorrectionItem rows).
 *
 *   read      one input at a time: a Word file through readSupervisorMarkup
 *             (comments, tracked changes) and compareWithOurs (where each mark
 *             sits, edits made without tracking), no Claude; photos (several per
 *             call) and PDF scans through Claude's vision with our version as
 *             context; typed notes as they are; voice notes wait for the
 *             speech-to-text service the founder has not chosen yet (Phase 0).
 *   itemise   one Claude call over everything read: items, checked in code
 *             (items.ts validateItems): every anchor found once in OUR text or
 *             marked "location needed", duplicates merged, each item routed.
 *
 * Runs on the ENT arm's lease and slice pattern (ent-run.ts): a lease on the
 * row, steps while they fit the request budget, a signed hand-over to the next
 * request, and arm-resume.ts carries on a run that went quiet. A cost cap per
 * submission stops it before any Claude step once its own spend reaches it.
 */
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { waitUntil } from "@/lib/background";
import { maxHops, sliceBudgetMs } from "@/lib/host";
import { callClaudeForJson, type ClaudeAttachmentBlock } from "@/lib/anthropic";
import { selfBaseUrl } from "@/lib/self-base-url";
import { readFileBytes } from "@/lib/files/storage";
import { approvedVersion } from "@/lib/chapter-review";
import { chapterReviewItems } from "@/lib/services/chapter-texts";
import { ensureReadback } from "@/lib/services/chapter-readback";
import { notifyRole, notifyUsers } from "@/lib/services/notifications";
import { MarkupError, compareWithOurs, readSupervisorMarkup, MAX_MARKS_PER_FILE, type OurChapter } from "@/lib/corrections/markup";
import { giveUpProposing, proposeStep } from "./proposing";
import {
  CORRECTION_PROMPTS,
  asReading,
  describeMaterial,
  validateItems,
  validateMarks,
  type MarksReading,
  type MaterialInput,
  type Reading,
  type WordReading,
} from "@/lib/corrections/items";

const SUBSYSTEM = "corrections";
const LEASE_MS = 310_000;
const SAFETY_MS = 10_000;
const MAX_FAILURES = 3;
/** Photos read in one call. */
const PHOTOS_PER_CALL = 6;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
/** Claude takes a PDF up to 32 MB per request and 100 pages; keep well inside it. */
const MAX_PDF_BYTES = 18 * 1024 * 1024;
const PHOTO_EDGE_PX = 1800;
const CALL_TIMEOUT_MS = 200_000;
/** The default cap on one submission's reading, in naira (Setting corrections.readCostCapNaira overrides it). */
export const CORRECTIONS_DEFAULT_CAP_NAIRA = 1_500;
const CAP_SETTING = "corrections.readCostCapNaira";

export const READ_ACTIVE: readonly string[] = ["PENDING", "READING", "ITEMISING", "PROPOSING"];

export const READING_TEXT = {
  capReached: (cap: number, spent: number) => `Stopped at the cost cap: ₦${Math.round(spent).toLocaleString("en-NG")} spent of ₦${cap.toLocaleString("en-NG")}. Read it again to try once more.`,
  voiceWaiting: (n: number) => `${n} voice note${n === 1 ? " is" : "s are"} not transcribed yet: listen to ${n === 1 ? "it" : "them"} before you start.`,
  nothingReadable: "Nothing in this submission could be read automatically: open each file and voice note yourself.",
  dropped: (n: number) => `${n} suggested item${n === 1 ? " was" : "s were"} left out because ${n === 1 ? "it" : "they"} cited nothing the client sent.`,
  readyTitle: "Supervisor corrections read",
  ready: (code: string, n: number) => `${code}: the client's corrections are listed as ${n} item${n === 1 ? "" : "s"} on the project page.`,
} as const;

// ─── Starting ────────────────────────────────────────────────────────────────

async function capNaira(): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: CAP_SETTING }, select: { value: true } }).catch(() => null);
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : CORRECTIONS_DEFAULT_CAP_NAIRA;
}

/**
 * Start (or restart) reading a sent submission. A restart clears what was read
 * and the items. Refused quietly when the submission is a draft or a slice is
 * working on it now.
 */
export async function startReading(submissionId: string, opts: { restart?: boolean } = {}): Promise<boolean> {
  const sub = await db.correctionSubmission.findUnique({ where: { id: submissionId }, select: { status: true, readStatus: true, readLockedUntil: true } });
  if (!sub || sub.status === "DRAFT") return false;
  if (sub.readLockedUntil && sub.readLockedUntil > new Date()) return false;
  if (sub.readStatus && !opts.restart) return false;
  const cap = await capNaira();
  await db.$transaction([
    db.correctionItem.deleteMany({ where: { submissionId } }),
    db.correctionInput.updateMany({ where: { submissionId }, data: { extracted: Prisma.DbNull } }),
    db.correctionSubmission.update({
      where: { id: submissionId },
      data: { readStatus: "PENDING", readStartedAt: new Date(), readFinishedAt: null, readFailedSteps: 0, readError: null, readNote: null, readCostCapNaira: cap, readLockedUntil: null },
    }),
  ]);
  waitUntil(runReadingSlice(submissionId, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[corrections] first slice failed", e)));
  return true;
}

// ─── The lease and the hand-over ─────────────────────────────────────────────

class LeaseLost extends Error {}
type Lease = { id: string; until: Date };

async function owned(lease: Lease, data: Prisma.CorrectionSubmissionUpdateManyMutationInput): Promise<void> {
  const res = await db.correctionSubmission.updateMany({ where: { id: lease.id, readLockedUntil: lease.until }, data });
  if (res.count !== 1) throw new LeaseLost();
}

function tokenSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return secret;
}

export function signReadingToken(id: string): string {
  return crypto.createHmac("sha256", tokenSecret()).update(`corrections-step:${id}`).digest("hex");
}

export function verifyReadingToken(id: string, token: string | null): boolean {
  if (!token) return false;
  const expected = Buffer.from(signReadingToken(id));
  const given = Buffer.from(token);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

async function scheduleSlice(id: string, hop: number): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-corrections-token": signReadingToken(id) };
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const res = await fetch(`${selfBaseUrl()}/api/internal/corrections/step`, { method: "POST", headers, body: JSON.stringify({ submissionId: id, hop }), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`The next slice was refused (HTTP ${res.status}).`);
}

async function spentNaira(projectId: string, since: Date): Promise<number> {
  const agg = await db.aiUsageLog.aggregate({ where: { projectId, subsystem: SUBSYSTEM, createdAt: { gte: since } }, _sum: { costNaira: true } });
  return agg._sum.costNaira ?? 0;
}

// ─── What a step needs ───────────────────────────────────────────────────────

const SUB_SELECT = {
  id: true,
  projectId: true,
  readStatus: true,
  readLockedUntil: true,
  readFailedSteps: true,
  readStartedAt: true,
  readFinishedAt: true,
  readNote: true,
  readCostCapNaira: true,
  inputs: {
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      kind: true,
      text: true,
      chapterHint: true,
      transcript: true,
      extracted: true,
      file: { select: { fileName: true, blobPathname: true, deletedAt: true } },
    },
  },
} satisfies Prisma.CorrectionSubmissionSelect;
type Sub = Prisma.CorrectionSubmissionGetPayload<{ select: typeof SUB_SELECT }>;
type SubInput = Sub["inputs"][number];

interface Context {
  project: { code: string; title: string; department: string | null; level: string | null; workerUserId: string | null };
  ours: HeldChapter[];
  system: string;
}

/** A chapter of our version, with the approved version it was read from (a proposal is tied to it). */
export interface HeldChapter extends OurChapter {
  versionId: string;
}

/**
 * Our version: every chapter's released (approved) version, as read back from its Word file
 * (`only`: just these chapters).
 */
export async function ourChapters(projectDbId: string, only?: readonly number[]): Promise<HeldChapter[]> {
  const items = await chapterReviewItems(projectDbId);
  const out: HeldChapter[] = [];
  for (const item of items) {
    if (item.archived || item.chapter == null || out.some((c) => c.number === item.chapter)) continue;
    if (only && !only.includes(item.chapter)) continue;
    const v = approvedVersion(item.versions);
    if (!v) continue;
    const { text } = await ensureReadback(v.id).catch(() => ({ text: null }));
    if (text?.trim()) out.push({ number: item.chapter, text, versionId: v.id });
  }
  return out.sort((a, b) => a.number - b.number);
}

async function loadContext(projectDbId: string): Promise<Context> {
  const project = await db.project.findUniqueOrThrow({
    where: { id: projectDbId },
    select: { projectId: true, projectTitle: true, client: { select: { department: true, level: true } }, worker: { select: { userId: true } } },
  });
  const ours = await ourChapters(projectDbId);
  const info = { title: project.projectTitle ?? "(untitled)", department: project.client.department ?? null, level: project.client.level ?? null };
  return {
    project: { code: project.projectId, ...info, workerUserId: project.worker?.userId ?? null },
    ours,
    system: CORRECTION_PROMPTS.system(info, ours),
  };
}

function usage(projectId: string, step: string) {
  return { projectId, subsystem: SUBSYSTEM, step };
}

async function fileBytes(input: SubInput): Promise<Uint8Array | null> {
  if (!input.file?.blobPathname || input.file.deletedAt) return null;
  return readFileBytes(input.file.blobPathname, MAX_FILE_BYTES);
}

/** A phone photo made small enough to send (long edge 1800 px, upright, JPEG). */
async function photoAttachment(bytes: Uint8Array): Promise<ClaudeAttachmentBlock> {
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp(bytes).rotate().resize(PHOTO_EDGE_PX, PHOTO_EDGE_PX, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  return { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } } as ClaudeAttachmentBlock;
}

// ─── Reading one input (or a batch of photos) ───────────────────────────────

const skipped = (reason: string): Reading => ({ type: "skipped", reason });

async function readWord(input: SubInput, ctx: Context): Promise<Reading> {
  const bytes = await fileBytes(input);
  if (!bytes) return skipped("The file could not be opened");
  try {
    const markup = await readSupervisorMarkup(bytes);
    const cmp = compareWithOurs(markup.paragraphs, ctx.ours);
    const chapterAt = (p: number | null) => (p == null ? null : (cmp.chapterOf[p] ?? null));
    const reading: WordReading = {
      type: "word",
      comments: markup.comments.slice(0, MAX_MARKS_PER_FILE).map((c) => ({ ...c, chapter: chapterAt(c.paragraph) })),
      changes: markup.changes.slice(0, MAX_MARKS_PER_FILE).map((c) => ({ ...c, chapter: chapterAt(c.paragraph) })),
      differences: cmp.differences,
      matchedShare: Math.round(cmp.matchedShare * 100) / 100,
      truncated: cmp.truncated || markup.comments.length > MAX_MARKS_PER_FILE || markup.changes.length > MAX_MARKS_PER_FILE,
    };
    return reading;
  } catch (e) {
    if (e instanceof MarkupError) return skipped(e.message);
    throw e;
  }
}

/** Photos: read together (up to PHOTOS_PER_CALL); each photo's marks are stored on its own input. */
async function readPhotos(batch: SubInput[], sub: Sub, ctx: Context): Promise<Map<string, Reading>> {
  const out = new Map<string, Reading>();
  const sendable: { input: SubInput; attachment: ClaudeAttachmentBlock }[] = [];
  for (const input of batch) {
    const bytes = await fileBytes(input);
    if (!bytes) {
      out.set(input.id, skipped("The photo could not be opened"));
      continue;
    }
    try {
      sendable.push({ input, attachment: await photoAttachment(bytes) });
    } catch {
      out.set(input.id, skipped("The photo could not be read as a picture"));
    }
  }
  if (!sendable.length) return out;
  const reply = await callClaudeForJson<unknown>({
    system: ctx.system,
    user: CORRECTION_PROMPTS.marks("IMAGE", sendable.length),
    attachments: sendable.map((s) => s.attachment),
    toolName: CORRECTION_PROMPTS.marksTool.name,
    toolDescription: CORRECTION_PROMPTS.marksTool.description,
    inputSchema: CORRECTION_PROMPTS.marksTool.schema as unknown as Record<string, unknown>,
    maxTokens: 12_000,
    cacheSystem: true,
    timeoutMs: CALL_TIMEOUT_MS,
    usage: usage(sub.projectId, "read_photos"),
  });
  const all = validateMarks(reply, sendable.length);
  sendable.forEach((s, k) => {
    const marks = all.marks.filter((m) => m.photo === k + 1).map((m, j) => ({ ...m, number: j + 1, photo: 1 }));
    const reading: MarksReading = { type: "marks", marks, unreadable: k === 0 ? all.unreadable : null };
    out.set(s.input.id, reading);
  });
  return out;
}

async function readPdf(input: SubInput, sub: Sub, ctx: Context): Promise<Reading> {
  const bytes = await fileBytes(input);
  if (!bytes) return skipped("The file could not be opened");
  if (bytes.byteLength > MAX_PDF_BYTES) return skipped("The PDF is too large to read (over 18 MB)");
  const reply = await callClaudeForJson<unknown>({
    system: ctx.system,
    user: CORRECTION_PROMPTS.marks("PDF", 1),
    attachments: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") }, title: input.file?.fileName ?? "scan.pdf" } as ClaudeAttachmentBlock],
    toolName: CORRECTION_PROMPTS.marksTool.name,
    toolDescription: CORRECTION_PROMPTS.marksTool.description,
    inputSchema: CORRECTION_PROMPTS.marksTool.schema as unknown as Record<string, unknown>,
    maxTokens: 12_000,
    cacheSystem: true,
    timeoutMs: CALL_TIMEOUT_MS,
    usage: usage(sub.projectId, "read_pdf"),
  });
  return validateMarks(reply, 100);
}

const asJson = (r: Reading) => r as unknown as Prisma.InputJsonValue;

/** Reads the next unread input(s). Returns false when every input has been read. */
async function readStep(sub: Sub, ctx: Context, lease: Lease): Promise<boolean> {
  const unread = sub.inputs.filter((i) => i.extracted == null);
  if (!unread.length) return false;
  const next = unread[0];
  const save = async (id: string, r: Reading) => {
    // Written only while this slice still holds the lease.
    await owned(lease, { readStatus: "READING" });
    await db.correctionInput.update({ where: { id }, data: { extracted: asJson(r) } });
  };
  if (next.kind === "IMAGE") {
    const batch = unread.filter((i) => i.kind === "IMAGE").slice(0, PHOTOS_PER_CALL);
    const readings = await readPhotos(batch, sub, ctx);
    for (const [id, r] of readings) await save(id, r);
    return true;
  }
  let reading: Reading;
  if (next.kind === "DOCUMENT") reading = await readWord(next, ctx);
  else if (next.kind === "PDF") reading = await readPdf(next, sub, ctx);
  else if (next.kind === "VOICE") reading = next.transcript ? { type: "text" } : { type: "voice_waiting" };
  else reading = { type: "text" };
  await save(next.id, reading);
  return true;
}

function transcriptText(value: unknown): string | null {
  if (typeof value === "string") return value;
  const t = (value as { text?: unknown } | null)?.text;
  return typeof t === "string" ? t : null;
}

/** One call over everything read; the items replace any earlier ones. */
async function itemiseStep(sub: Sub, ctx: Context, lease: Lease): Promise<void> {
  const material: MaterialInput[] = sub.inputs.map((i) => ({
    id: i.id,
    kind: i.kind as MaterialInput["kind"],
    fileName: i.file?.fileName ?? null,
    text: i.text,
    chapterHint: i.chapterHint,
    reading: asReading(i.extracted),
    transcript: transcriptText(i.transcript),
  }));
  const waitingVoice = material.filter((m) => m.kind === "VOICE" && !m.transcript).length;
  const notes: string[] = [];
  if (waitingVoice) notes.push(READING_TEXT.voiceWaiting(waitingVoice));
  const described = describeMaterial(material);

  let items: ReturnType<typeof validateItems>["items"] = [];
  if (described.codes.size === 0) {
    notes.push(READING_TEXT.nothingReadable);
  } else {
    await owned(lease, { readStatus: "ITEMISING" });
    const reply = await callClaudeForJson<unknown>({
      system: ctx.system,
      user: CORRECTION_PROMPTS.itemise(described.text),
      toolName: CORRECTION_PROMPTS.itemsTool.name,
      toolDescription: CORRECTION_PROMPTS.itemsTool.description,
      inputSchema: CORRECTION_PROMPTS.itemsTool.schema as unknown as Record<string, unknown>,
      maxTokens: 16_000,
      cacheSystem: true,
      timeoutMs: CALL_TIMEOUT_MS,
      usage: usage(sub.projectId, "itemise"),
    });
    const checked = validateItems(reply, { codes: described.codes, ours: ctx.ours });
    items = checked.items;
    if (checked.dropped) notes.push(READING_TEXT.dropped(checked.dropped));
  }

  await owned(lease, { readStatus: "ITEMISING" });
  await db.$transaction([
    db.correctionItem.deleteMany({ where: { submissionId: sub.id } }),
    db.correctionItem.createMany({
      data: items.map((it, position) => ({
        submissionId: sub.id,
        position,
        chapterNumber: it.chapter,
        anchor: it.anchor,
        anchorFound: it.anchorFound,
        locationNote: it.locationNote,
        supervisorSaid: it.supervisorSaid,
        interpretation: it.interpretation,
        kind: it.kind,
        size: it.size,
        route: it.route,
        flagForCoo: it.flagForCoo,
        confidence: it.confidence,
        sources: it.sources,
      })),
    }),
  ]);
  // Phase 3: a fix is proposed for each item next (the same job), then the team is told.
  await owned(lease, { readStatus: "PROPOSING", readNote: notes.join(" ") || null, readError: null, readFailedSteps: 0 });
}

/** Every item has its proposal (or its reason for none): the reading is done; the team hears once. */
async function finishStep(sub: Sub, lease: Lease, extra: Prisma.CorrectionSubmissionUpdateManyMutationInput = {}): Promise<void> {
  const first = sub.readFinishedAt == null;
  await owned(lease, { readStatus: "DONE", readFinishedAt: sub.readFinishedAt ?? new Date(), readFailedSteps: 0, ...extra });
  if (!first) return;
  const [n, project] = await Promise.all([
    db.correctionItem.count({ where: { submissionId: sub.id } }),
    db.project.findUnique({ where: { id: sub.projectId }, select: { projectId: true, worker: { select: { userId: true } } } }),
  ]);
  if (!project) return;
  const message = READING_TEXT.ready(project.projectId, n);
  await Promise.all([
    notifyUsers([project.worker?.userId], { title: READING_TEXT.readyTitle, message, type: "info", link: `/worker/projects/${project.projectId}` }),
    notifyRole("COO", { title: READING_TEXT.readyTitle, message, type: "info", link: `/admin/projects/${project.projectId}` }),
  ]).catch((e) => console.error("[corrections] ready alerts", e));
}

/** A rough time for the next step, so a slice hands over instead of starting what will not fit. */
function stepEstimateMs(sub: Sub): number {
  if (sub.readStatus === "PROPOSING") return 90_000;
  const next = sub.inputs.find((i) => i.extracted == null);
  if (!next) return 120_000;
  if (next.kind === "DOCUMENT" || next.kind === "TEXT" || next.kind === "VOICE") return 15_000;
  return 100_000;
}

/**
 * One slice: take the lease, read inputs and itemise while the steps fit,
 * release, hand over. Never throws: a failed step is counted and retried.
 */
export async function runReadingSlice(id: string, ctx0: { invokedAt: number; hop: number }): Promise<void> {
  const until = new Date(ctx0.invokedAt + LEASE_MS);
  const now = new Date();
  const took = await db.correctionSubmission.updateMany({
    where: { id, readStatus: { in: [...READ_ACTIVE] }, OR: [{ readLockedUntil: null }, { readLockedUntil: { lt: now } }] },
    data: { readLockedUntil: until },
  });
  if (took.count !== 1) return;
  const lease: Lease = { id, until };
  const deadline = ctx0.invokedAt + sliceBudgetMs();
  let more = false;
  let first = true;
  let ctx: Context | null = null;
  try {
    for (;;) {
      const sub = await db.correctionSubmission.findUnique({ where: { id }, select: SUB_SELECT });
      if (!sub || !sub.readStatus || !READ_ACTIVE.includes(sub.readStatus) || sub.readLockedUntil?.getTime() !== until.getTime()) break;
      if (!first && Date.now() + stepEstimateMs(sub) > deadline - SAFETY_MS) {
        more = true;
        break;
      }
      first = false;
      if (sub.readCostCapNaira && sub.readStartedAt) {
        const spent = await spentNaira(sub.projectId, sub.readStartedAt);
        if (spent >= sub.readCostCapNaira) {
          if (sub.readStatus === "PROPOSING") {
            // The items stand; only the proposals stop. The worker writes the rest.
            await giveUpProposing(sub.id, "capped", () => owned(lease, { readStatus: "PROPOSING" })).catch(() => undefined);
            await finishStep(sub, lease, { readNote: [sub.readNote, READING_TEXT.capReached(sub.readCostCapNaira, spent)].filter(Boolean).join(" ") }).catch(() => undefined);
          } else {
            await owned(lease, { readStatus: "FAILED", readError: READING_TEXT.capReached(sub.readCostCapNaira, spent) }).catch(() => undefined);
          }
          break;
        }
      }
      try {
        ctx ??= await loadContext(sub.projectId);
        if (sub.readStatus === "PROPOSING") {
          const proposed = await proposeStep({ submissionId: sub.id, projectId: sub.projectId, system: ctx.system, ours: ctx.ours, guard: () => owned(lease, { readStatus: "PROPOSING" }) });
          if (!proposed) {
            await finishStep(sub, lease);
            break;
          }
          continue;
        }
        const read = await readStep(sub, ctx, lease);
        if (!read) {
          await itemiseStep(sub, ctx, lease);
          continue;
        }
      } catch (e) {
        if (e instanceof LeaseLost) break;
        const message = e instanceof Error ? e.message : String(e);
        console.error("[corrections] step failed", id, e);
        const failures = sub.readFailedSteps + 1;
        if (sub.readStatus === "PROPOSING" && failures >= MAX_FAILURES) {
          // The items stand: what has no proposal yet is left for the worker to write.
          await giveUpProposing(sub.id, "failed", () => owned(lease, { readStatus: "PROPOSING" })).catch(() => undefined);
          await finishStep(sub, lease, { readError: message.slice(0, 1000) }).catch(() => undefined);
          break;
        }
        await owned(lease, {
          readFailedSteps: failures,
          readError: message.slice(0, 1000),
          ...(failures >= MAX_FAILURES ? { readStatus: "FAILED" } : {}),
        }).catch(() => undefined);
        if (failures >= MAX_FAILURES) break;
      }
    }
  } finally {
    await db.correctionSubmission.updateMany({ where: { id, readLockedUntil: until }, data: { readLockedUntil: null } }).catch(() => undefined);
  }
  if (more && ctx0.hop < maxHops(5)) await scheduleSlice(id, ctx0.hop + 1).catch((e) => console.error("[corrections] could not hand over", e));
}

/**
 * Phase 3: "Propose again" on items the worker reopened. Runs the proposal step of the same job on a
 * submission that has finished reading; a submission still being read or itemised is refused (its
 * items are about to be replaced). An item set back to OPEN is picked up by a proposal step already running.
 */
export async function startProposing(submissionId: string): Promise<boolean> {
  const sub = await db.correctionSubmission.findUnique({ where: { id: submissionId }, select: { readStatus: true } });
  if (!sub) return false;
  if (sub.readStatus === "PROPOSING") return true;
  if (sub.readStatus !== "DONE") return false;
  const moved = await db.correctionSubmission.updateMany({ where: { id: submissionId, readStatus: "DONE" }, data: { readStatus: "PROPOSING", readFailedSteps: 0, readError: null } });
  if (moved.count !== 1) return false;
  waitUntil(runReadingSlice(submissionId, { invokedAt: Date.now(), hop: 1 }).catch((e) => console.error("[corrections] proposal slice failed", e)));
  return true;
}
