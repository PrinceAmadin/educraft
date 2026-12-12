/**
 * A Formatting order in production (12 Dec 2026): HQ formats the client's own Word file,
 * the specialist finishes it in Word, and no file reaches the client until every required
 * rule passes and the client's words are proved unchanged.
 *
 *  - Nothing here calls Claude, so nothing here costs anything. A 150-page file takes seconds.
 *  - The formatted copy is never stored: it is built again from the client's file each time it
 *    is downloaded. Only the check results are kept (`FormattingRun`).
 *  - The gate sits in `deliverables.ts`: `checkFinishedFormatting` before an upload is taken, and
 *    `requireFormattingPassed` before any version is released, whoever uploaded it.
 */

import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { readFileBytes } from "@/lib/files/storage";
import { getSettings } from "@/lib/settings";
import { matchDepartment } from "@/lib/generation/department-map";
import { fetchManuscript } from "./manuscript";
import { formatTierFor, otherTierCode, perPagePrice } from "./rules";
import { blockingFailures, requiredRules, REQUIRED_RULES_KEY, SWITCHABLE_RULES } from "./required-rules";
import { formatDocument } from "./engine/format";
import { checkDocument } from "./engine/checks";
import { compareWords } from "./engine/fidelity";
import { contentIssues, type ContentIssue } from "./engine/content-issues";
import type { CheckResult } from "@/lib/quality/types";

export class FormattingRunError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_PLACES = 12;

/** One rule's result, as stored and shown. */
export interface RuleLine {
  id: string;
  title: string;
  status: CheckResult["status"];
  summary: string;
  fix: string | null;
  places: { message: string; chapter: number | null; quote: string | null }[];
  count: number;
}

interface StoredResult {
  checks: RuleLine[];
  issues: ContentIssue[];
  words: number;
  fileName: string;
}
interface StoredDraft extends StoredResult {
  done: string[];
  todo: string[];
}
type StoredWaivers = Record<string, { reason: string; by: string; at: string }>;

const lines = (checks: readonly CheckResult[]): RuleLine[] =>
  checks.map((c) => ({
    id: c.id,
    title: c.title,
    status: c.status,
    summary: c.summary,
    fix: c.issues.find((i) => i.fix)?.fix ?? null,
    places: c.status === "FAIL" ? c.issues.slice(0, MAX_PLACES).map((i) => ({ message: i.message, chapter: i.chapter ?? null, quote: i.quote ?? null })) : [],
    count: c.issues.length,
  }));

const projectSelect = {
  id: true,
  projectId: true,
  status: true,
  referencingStyle: true,
  billedPages: true,
  service: { select: { serviceCode: true } },
  client: { select: { department: true } },
} satisfies Prisma.ProjectSelect;
type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;

async function loadProject(projectDbId: string): Promise<ProjectRow> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: projectSelect });
  if (!p) throw new FormattingRunError("Project not found", 404);
  if (formatTierFor(p.service.serviceCode) !== "FORMAT_ONLY") throw new FormattingRunError("This is not a Formatting order.", 404);
  return p;
}

const optionsFor = (p: ProjectRow) => ({
  law: matchDepartment(p.client.department)?.entry.section === "LAW",
  numberedReferences: p.referencingStyle === "IEEE",
});

// ─── The client's file ───────────────────────────────────────────────────────

const fileSelect = { id: true, fileName: true, fileUrl: true, category: true, storage: true, blobPathname: true, createdAt: true } satisfies Prisma.ProjectFileSelect;
type SourceFile = Prisma.ProjectFileGetPayload<{ select: typeof fileSelect }>;

/** The client's Word files on the order, the one they were billed on first. */
async function sourceFiles(projectDbId: string): Promise<SourceFile[]> {
  const files = await db.projectFile.findMany({
    where: {
      projectId: projectDbId,
      deletedAt: null,
      deliverableId: null,
      fileName: { endsWith: ".docx", mode: "insensitive" },
      OR: [{ category: { in: ["manuscript", "from_client", "supervisor_correction", "message_attachment"] } }, { uploaderRole: "CLIENT" }],
    },
    orderBy: { createdAt: "asc" },
    select: fileSelect,
  });
  return [...files.filter((f) => f.category === "manuscript"), ...files.filter((f) => f.category !== "manuscript")];
}

async function sourceBytes(file: SourceFile): Promise<Uint8Array> {
  if (file.blobPathname) {
    const bytes = await readFileBytes(file.blobPathname, MAX_BYTES);
    if (!bytes) throw new FormattingRunError("The client's file could not be opened from storage. Try again in a moment.", 502);
    return bytes;
  }
  const got = await fetchManuscript(file.fileUrl);
  if (!got.ok) throw new FormattingRunError(`The client's file could not be opened: ${got.error}`, 502);
  return got.bytes;
}

async function chosenSource(projectDbId: string, fileId?: string | null): Promise<SourceFile> {
  const files = await sourceFiles(projectDbId);
  const file = fileId ? files.find((f) => f.id === fileId) : files[0];
  if (!file) throw new FormattingRunError(fileId ? "That file is not one of the client's Word files on this order." : "There is no Word file (.docx) from the client on this order. Ask them for it.", 404);
  return file;
}

const readable = (error: unknown) => new FormattingRunError(error instanceof Error && /Word document|opened/i.test(error.message) ? error.message : "This file could not be read as a Word document. Open it in Word, save it again as .docx and use that copy.", 422);

// ─── Formatting and checking ─────────────────────────────────────────────────

const draftName = (code: string) => `${code} formatted.docx`;

/** Format the client's file and keep what the checks say about the copy. */
export async function formatOrder(projectDbId: string, fileId?: string | null): Promise<void> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { sourceFileId: true } });
  const file = await chosenSource(p.id, fileId ?? null);
  const opts = optionsFor(p);
  const bytes = await sourceBytes(file);
  const formatted = await formatDocument(bytes, opts).catch((e) => {
    console.error("[formatting] could not format", p.projectId, e);
    throw readable(e);
  });
  const fidelity = await compareWords(bytes, formatted.buffer);
  const { checks, structure } = await checkDocument(formatted.buffer, { ...opts, fidelity });
  const draft: StoredDraft = { checks: lines(checks), issues: contentIssues(structure, checks), words: fidelity.words, fileName: draftName(p.projectId), done: formatted.done, todo: formatted.todo };
  const json = draft as unknown as Prisma.InputJsonValue;
  const now = new Date();
  // Another file from the client starts the order's checks again: the old result says nothing about it.
  const fresh = run && run.sourceFileId !== file.id ? { upload: Prisma.DbNull, uploadAt: null, versionId: null } : {};
  await db.formattingRun.upsert({
    where: { projectId: p.id },
    create: { projectId: p.id, sourceFileId: file.id, draft: json, draftAt: now },
    update: { sourceFileId: file.id, draft: json, draftAt: now, ...fresh },
  });
}

/** HQ's formatted copy, built now from the client's file. */
export async function formattedCopy(projectDbId: string): Promise<{ buffer: Buffer; fileName: string }> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { sourceFileId: true } });
  const file = await chosenSource(p.id, run?.sourceFileId);
  const bytes = await sourceBytes(file);
  const { buffer } = await formatDocument(bytes, optionsFor(p)).catch((e) => {
    throw readable(e);
  });
  return { buffer, fileName: draftName(p.projectId) };
}

export async function currentRequired(): Promise<Set<string>> {
  return requiredRules((await getSettings([REQUIRED_RULES_KEY] as const))[REQUIRED_RULES_KEY]);
}

/** The order's finished file against every rule. Stores the result and returns what still stops it. */
export async function checkFinishedFormatting(projectDbId: string, finished: Uint8Array, fileName: string): Promise<RuleLine[]> {
  const p = await loadProject(projectDbId);
  let run = await db.formattingRun.findUnique({ where: { projectId: p.id } });
  if (!run) {
    await formatOrder(p.id);
    run = await db.formattingRun.findUniqueOrThrow({ where: { projectId: p.id } });
  }
  const opts = optionsFor(p);
  const original = await sourceBytes(await chosenSource(p.id, run.sourceFileId));
  const { fidelity, checked } = await (async () => {
    const words = await compareWords(original, finished);
    return { fidelity: words, checked: await checkDocument(finished, { ...opts, fidelity: words }) };
  })().catch((e) => {
    throw readable(e);
  });
  const upload: StoredResult = { checks: lines(checked.checks), issues: contentIssues(checked.structure, checked.checks), words: fidelity.words, fileName };
  await db.formattingRun.update({ where: { id: run.id }, data: { upload: upload as unknown as Prisma.InputJsonValue, uploadAt: new Date(), versionId: null } });
  return blockingFailures(upload.checks, await currentRequired(), waivedIds(run.waived));
}

const waivedIds = (v: Prisma.JsonValue | null): Set<string> => new Set(Object.keys((v ?? {}) as object));

/** The checked file became this version. */
export async function acceptCheckedVersion(projectDbId: string, versionId: string): Promise<void> {
  await db.formattingRun.updateMany({ where: { projectId: projectDbId }, data: { versionId } });
}

export const isFormattingOnly = (serviceCode: string | null | undefined) => formatTierFor(serviceCode) === "FORMAT_ONLY";

/** Is this project a Formatting order? (The gate in deliverables.ts asks by project.) */
export async function formattingApplies(projectDbId: string): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { service: { select: { serviceCode: true } } } });
  return isFormattingOnly(p?.service.serviceCode);
}

/** Before a release: the version's own check must have passed. A version never checked (an admin's upload) is checked now. */
export async function blockingForVersion(projectDbId: string, versionId: string): Promise<RuleLine[]> {
  const run = await db.formattingRun.findUnique({ where: { projectId: projectDbId }, select: { versionId: true, upload: true, waived: true } });
  if (run?.versionId === versionId && run.upload) {
    return blockingFailures((run.upload as unknown as StoredResult).checks, await currentRequired(), waivedIds(run.waived));
  }
  const version = await db.deliverableVersion.findUniqueOrThrow({ where: { id: versionId }, select: { file: { select: { fileName: true, blobPathname: true } } } });
  const bytes = version.file.blobPathname ? await readFileBytes(version.file.blobPathname, MAX_BYTES) : null;
  if (!bytes) throw new FormattingRunError("The uploaded file could not be opened from storage. Try again in a moment.", 502);
  const blocking = await checkFinishedFormatting(projectDbId, bytes, version.file.fileName);
  await acceptCheckedVersion(projectDbId, versionId);
  return blocking;
}

export const refusalLine = (blocking: readonly RuleLine[]) =>
  `${blocking.length === 1 ? "One formatting rule is" : `${blocking.length} formatting rules are`} still not met: ${blocking
    .slice(0, 4)
    .map((b) => b.title)
    .join("; ")}${blocking.length > 4 ? "; and more" : ""}. The Formatting tab lists every place to correct.`;

// ─── The founder's exceptions ────────────────────────────────────────────────

/** The founder lets one rule through on one order (a supervisor who insists on something else), with the reason kept. */
export async function waiveRule(projectDbId: string, ruleId: string, reason: string | null, by: { id: string; name: string }): Promise<void> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { waived: true } });
  if (!run) throw new FormattingRunError("Format the client's file first.");
  if (ruleId !== "W1" && !SWITCHABLE_RULES.some((r) => r.id === ruleId)) throw new FormattingRunError("That is not a rule that can stop this order.", 400);
  const waived = { ...((run.waived ?? {}) as unknown as StoredWaivers) };
  if (reason) waived[ruleId] = { reason, by: by.name, at: new Date().toISOString() };
  else delete waived[ruleId];
  await db.formattingRun.update({ where: { projectId: p.id }, data: { waived: waived as unknown as Prisma.InputJsonValue } });
  const title = ruleId === "W1" ? "The student's words are unchanged" : SWITCHABLE_RULES.find((r) => r.id === ruleId)!.title;
  await db.projectNote.create({
    data: { projectId: p.id, kind: "QA", content: reason ? `Formatting rule let through on this order: ${title}. Reason: ${reason}` : `Formatting rule applies again on this order: ${title}.`, authorType: "EXEC", authorId: by.id, authorName: by.name },
  });
}

// ─── The card ────────────────────────────────────────────────────────────────

export interface ResultView {
  at: string;
  fileName: string;
  words: number;
  passed: number;
  /** Required rules not met. */
  blocking: RuleLine[];
  /** Rules that do not hold the order up: told to the client, or switched off by the founder. */
  advisory: RuleLine[];
  issues: ContentIssue[];
}
export interface FormattingView {
  files: { id: string; fileName: string; at: string; billed: boolean }[];
  sourceFileId: string | null;
  draft: (ResultView & { done: string[]; todo: string[] }) | null;
  upload: (ResultView & { accepted: boolean }) | null;
  waived: { id: string; title: string; reason: string; by: string; at: string }[];
  /** May HQ's own copy go to QA as it is? The reason when it may not. */
  canSubmit: boolean;
  submitClosed: string | null;
}

export async function formattingView(projectDbId: string): Promise<FormattingView> {
  const p = await loadProject(projectDbId);
  const [files, run, required] = await Promise.all([sourceFiles(p.id), db.formattingRun.findUnique({ where: { projectId: p.id } }), currentRequired()]);
  const waived = (run?.waived ?? {}) as unknown as StoredWaivers;
  const ids = new Set(Object.keys(waived));
  const view = (r: StoredResult, at: Date): ResultView => {
    const blocking = blockingFailures(r.checks, required, ids);
    const stop = new Set(blocking.map((b) => b.id));
    return { at: at.toISOString(), fileName: r.fileName, words: r.words, passed: r.checks.filter((c) => c.status !== "FAIL").length, blocking, advisory: r.checks.filter((c) => c.status === "FAIL" && !stop.has(c.id)), issues: r.issues };
  };
  const draft = run ? (run.draft as unknown as StoredDraft) : null;
  const draftView = run && draft ? { ...view(draft, run.draftAt), done: draft.done, todo: draft.todo } : null;
  const open = p.status === "IN_PROGRESS" || p.status === "REVISION_NEEDED";
  const blocked = (draftView?.blocking.length ?? 0) > 0;
  return {
    files: files.map((f) => ({ id: f.id, fileName: f.fileName, at: f.createdAt.toISOString(), billed: f.category === "manuscript" })),
    sourceFileId: run?.sourceFileId ?? null,
    draft: draftView,
    upload: run?.upload && run.uploadAt ? { ...view(run.upload as unknown as StoredResult, run.uploadAt), accepted: run.versionId !== null } : null,
    waived: Object.entries(waived).map(([id, w]) => ({ id, title: id === "W1" ? "The student's words are unchanged" : (SWITCHABLE_RULES.find((r) => r.id === id)?.title ?? id), ...w })),
    canSubmit: Boolean(draftView) && open && !blocked,
    submitClosed: !draftView ? null : !open ? "It can be sent to QA once the assignment is accepted and the work is in progress." : blocked ? "Correct the rules below in Word first, then upload your version." : null,
  };
}

/** HQ's copy needs nothing by hand: send it to QA as the finished document. */
export async function submitFormattedCopy(projectDbId: string, actorUserId: string): Promise<void> {
  await formatOrder(projectDbId, (await db.formattingRun.findUnique({ where: { projectId: projectDbId }, select: { sourceFileId: true } }))?.sourceFileId);
  const { buffer, fileName } = await formattedCopy(projectDbId);
  const blocking = await checkFinishedFormatting(projectDbId, buffer, fileName);
  if (blocking.length) throw new FormattingRunError(refusalLine(blocking));
  const { submitGeneratedReport } = await import("@/lib/services/deliverables");
  const { versionId } = await submitGeneratedReport({ projectDbId, buffer, fileName, note: "Formatted copy, every required formatting rule passed.", actorUserId });
  await acceptCheckedVersion(projectDbId, versionId);
}

// ─── What the client reads ───────────────────────────────────────────────────

export interface ClientFormattingReport {
  issues: ContentIssue[];
  /** What moving up to Editing & Formatting adds, in naira; null when the service is not on sale. */
  upgrade: number | null;
}

/** The free list of writing problems, once the finished document is released. */
export async function clientFormattingReport(projectDbId: string): Promise<ClientFormattingReport | null> {
  const run = await db.formattingRun.findUnique({
    where: { projectId: projectDbId },
    select: { upload: true, project: { select: { billedPages: true, service: { select: { serviceCode: true, basePrice: true } } } } },
  });
  if (!run?.upload) return null;
  const released = await db.deliverableVersion.count({ where: { status: "RELEASED", deliverable: { projectId: projectDbId, kind: "FINAL" } } });
  if (!released) return null;
  const code = otherTierCode(run.project.service.serviceCode);
  const other = code ? await db.service.findFirst({ where: { serviceCode: code, isActive: true }, select: { basePrice: true } }) : null;
  const more = other && run.project.billedPages ? perPagePrice(other.basePrice - run.project.service.basePrice, run.project.billedPages) : 0;
  return { issues: (run.upload as unknown as StoredResult).issues, upgrade: more > 0 ? more : null };
}

