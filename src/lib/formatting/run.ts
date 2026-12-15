/**
 * A per-page order in production (12 Dec 2026): HQ formats the client's own Word file, the
 * specialist finishes it in Word, and no file reaches the client until every required rule passes.
 *
 *  - Formatting: the client's words are proved unchanged.
 *  - Editing & Formatting: the words may change (`edit/edit-run.ts` edits them, the specialist
 *    finishes), so what changed against the client's file is shown instead, and the writing and the
 *    references must pass too.
 *  - Nothing in this file calls Claude, so nothing here costs anything. A 150-page file takes seconds.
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
import { formatTierFor, otherTierCode, perPagePrice, type FormatTier } from "./rules";
import { blockingFailures, canWaive, requiredFor, REQUIRED_RULES_KEY, ruleTitle } from "./required-rules";
import { formatDocument } from "./engine/format";
import { checkDocument } from "./engine/checks";
import { compareWords } from "./engine/fidelity";
import { contentIssues, type ContentIssue } from "./engine/content-issues";
import { changeReport, type ChangeReport } from "./edit/changes";
import { asJson, checkEntries, editSpend, emptyEdit, readEdit, startEditJob, type EditNote, type EditState, type EditStatus } from "./edit/edit-run";
import { capFor, MAX_CAP_NAIRA } from "./edit/pass";
import { referenceKeyOf, settled, type ReferenceCheck } from "./edit/references";
import { applyEdits } from "./edit/word-edits";
import { referenceEntries, sourceCheck, writingChecks } from "./edit/writing-checks";
import type { Structure } from "./engine/classify";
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
  /** Editing & Formatting: what is different from the client's file, and the reference list as it stands. */
  changes?: ChangeReport;
  references?: string[];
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
type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }> & { tier: FormatTier };

async function loadProject(projectDbId: string): Promise<ProjectRow> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: projectSelect });
  if (!p) throw new FormattingRunError("Project not found", 404);
  const tier = formatTierFor(p.service.serviceCode);
  if (!tier) throw new FormattingRunError("This is not a Formatting or an Editing & Formatting order.", 404);
  return { ...p, tier };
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

const draftName = (p: ProjectRow) => `${p.projectId} ${p.tier === "FORMAT_ONLY" ? "formatted" : "edited and formatted"}.docx`;

/** The client's file with HQ's edits to its words made (none on a Formatting order), before it is laid out. */
async function editedBytes(p: ProjectRow, bytes: Uint8Array, edit: EditState | null): Promise<Uint8Array> {
  if (p.tier === "FORMAT_ONLY" || !edit?.edits.length) return bytes;
  const r = await applyEdits(bytes, edit.edits);
  if (r.missed) console.error("[editing] edits that no longer fit the client's file", p.projectId, r.missed);
  return r.buffer;
}

/** A finished document against the rules of its tier, and against the client's own file. */
async function judge(p: ProjectRow, original: Uint8Array, finished: Uint8Array, fileName: string): Promise<{ stored: StoredResult; structure: Structure }> {
  const opts = optionsFor(p);
  if (p.tier === "FORMAT_ONLY") {
    const fidelity = await compareWords(original, finished);
    const { checks, structure } = await checkDocument(finished, { ...opts, fidelity });
    return { stored: { checks: lines(checks), issues: contentIssues(structure, checks), words: fidelity.words, fileName }, structure };
  }
  const changes = await changeReport(original, finished);
  const { checks, structure } = await checkDocument(finished, { ...opts, fidelity: null });
  const all = [...checks.filter((c) => c.id !== "W1"), ...writingChecks(structure)];
  return { stored: { checks: lines(all), issues: contentIssues(structure, checks), words: changes.wordsAfter, fileName, changes, references: referenceEntries(structure) }, structure };
}

/** The stored checks with the references judged as they stand now: marking one as checked counts at once. */
const withReferences = (r: StoredResult, edit: EditState | null): RuleLine[] => (r.references ? [...r.checks, ...lines([sourceCheck(r.references, edit?.references ?? null)])] : r.checks);

/** Format the client's file (with its edits) and keep what the checks say about the copy. */
export async function formatOrder(projectDbId: string, fileId?: string | null): Promise<void> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { sourceFileId: true, edit: true, editStatus: true } });
  const file = await chosenSource(p.id, fileId ?? run?.sourceFileId ?? null);
  const other = Boolean(run && run.sourceFileId !== file.id);
  if (other && run!.editStatus === "RUNNING") throw new FormattingRunError("The writing is being edited now. Wait for it to finish, or stop it, before you choose another file.");
  const bytes = await sourceBytes(file);
  const draft = await (async (): Promise<StoredDraft> => {
    const formatted = await formatDocument(await editedBytes(p, bytes, other ? null : readEdit(run?.edit)), optionsFor(p));
    const { stored } = await judge(p, bytes, formatted.buffer, draftName(p));
    return { ...stored, done: formatted.done, todo: formatted.todo };
  })().catch((e) => {
    console.error("[formatting] could not format", p.projectId, e);
    throw readable(e);
  });
  const json = draft as unknown as Prisma.InputJsonValue;
  const now = new Date();
  // Another file from the client starts the order's checks again: the old result and the old edits say nothing about it.
  const fresh = other ? { upload: Prisma.DbNull, uploadAt: null, versionId: null, edit: Prisma.DbNull, editStatus: null, editUntil: null } : {};
  await db.formattingRun.upsert({
    where: { projectId: p.id },
    create: { projectId: p.id, sourceFileId: file.id, draft: json, draftAt: now },
    update: { sourceFileId: file.id, draft: json, draftAt: now, ...fresh },
  });
}

/** The client's file this order is worked from (the editing job reads it). */
export async function sourceFor(projectDbId: string): Promise<Uint8Array> {
  const run = await db.formattingRun.findUnique({ where: { projectId: projectDbId }, select: { sourceFileId: true } });
  return sourceBytes(await chosenSource(projectDbId, run?.sourceFileId));
}

/** HQ's copy, built now from the client's file. */
export async function formattedCopy(projectDbId: string): Promise<{ buffer: Buffer; fileName: string }> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { sourceFileId: true, edit: true } });
  const bytes = await sourceBytes(await chosenSource(p.id, run?.sourceFileId));
  const { buffer } = await (async () => formatDocument(await editedBytes(p, bytes, readEdit(run?.edit)), optionsFor(p)))().catch((e) => {
    throw readable(e);
  });
  return { buffer, fileName: draftName(p) };
}

export async function currentRequired(tier: FormatTier): Promise<Set<string>> {
  return requiredFor(tier, (await getSettings([REQUIRED_RULES_KEY] as const))[REQUIRED_RULES_KEY]);
}

/** The editing job owns the edits while it runs; nothing else writes them then. */
const notRunning = { OR: [{ editStatus: null }, { editStatus: { not: "RUNNING" } }] } satisfies Prisma.FormattingRunWhereInput;

/** A reference the specialist added or corrected is looked up while the upload is being checked. */
const UPLOAD_LOOKUP_MS = 15_000;

/** The order's finished file against every rule. Stores the result and returns what still stops it. */
export async function checkFinishedFormatting(projectDbId: string, finished: Uint8Array, fileName: string): Promise<RuleLine[]> {
  const p = await loadProject(projectDbId);
  let run = await db.formattingRun.findUnique({ where: { projectId: p.id } });
  if (!run) {
    await formatOrder(p.id);
    run = await db.formattingRun.findUniqueOrThrow({ where: { projectId: p.id } });
  }
  const original = await sourceBytes(await chosenSource(p.id, run.sourceFileId));
  const { stored } = await judge(p, original, finished, fileName).catch((e) => {
    throw readable(e);
  });
  let edit = readEdit(run.edit);
  if (stored.references?.length && run.editStatus !== "RUNNING") {
    edit = { ...(edit ?? emptyEdit()), references: await checkEntries(stored.references, edit?.references ?? [], Date.now() + UPLOAD_LOOKUP_MS) };
    await db.formattingRun.updateMany({ where: { id: run.id, ...notRunning }, data: { edit: asJson(edit) } });
  }
  await db.formattingRun.update({ where: { id: run.id }, data: { upload: stored as unknown as Prisma.InputJsonValue, uploadAt: new Date(), versionId: null } });
  return blockingFailures(withReferences(stored, edit), await currentRequired(p.tier), waivedIds(run.waived));
}

const waivedIds = (v: Prisma.JsonValue | null): Set<string> => new Set(Object.keys((v ?? {}) as object));

/** The checked file became this version. */
export async function acceptCheckedVersion(projectDbId: string, versionId: string): Promise<void> {
  await db.formattingRun.updateMany({ where: { projectId: projectDbId }, data: { versionId } });
}

/** Is this project on the formatting arm, either tier? (The gate in deliverables.ts asks by project.) */
export async function formattingApplies(projectDbId: string): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { service: { select: { serviceCode: true } } } });
  return formatTierFor(p?.service.serviceCode) !== null;
}

/** Before a release: the version's own check must have passed. A version never checked (an admin's upload) is checked now. */
export async function blockingForVersion(projectDbId: string, versionId: string): Promise<RuleLine[]> {
  const run = await db.formattingRun.findUnique({ where: { projectId: projectDbId }, select: { versionId: true, upload: true, waived: true, edit: true } });
  if (run?.versionId === versionId && run.upload) {
    const { tier } = await loadProject(projectDbId);
    return blockingFailures(withReferences(run.upload as unknown as StoredResult, readEdit(run.edit)), await currentRequired(tier), waivedIds(run.waived));
  }
  const version = await db.deliverableVersion.findUniqueOrThrow({ where: { id: versionId }, select: { file: { select: { fileName: true, blobPathname: true } } } });
  const bytes = version.file.blobPathname ? await readFileBytes(version.file.blobPathname, MAX_BYTES) : null;
  if (!bytes) throw new FormattingRunError("The uploaded file could not be opened from storage. Try again in a moment.", 502);
  const blocking = await checkFinishedFormatting(projectDbId, bytes, version.file.fileName);
  await acceptCheckedVersion(projectDbId, versionId);
  return blocking;
}

export const refusalLine = (blocking: readonly RuleLine[]) =>
  `${blocking.length === 1 ? "One rule is" : `${blocking.length} rules are`} still not met: ${blocking
    .slice(0, 4)
    .map((b) => b.title)
    .join("; ")}${blocking.length > 4 ? "; and more" : ""}. The formatting tab lists every place to correct.`;

// ─── The founder's exceptions ────────────────────────────────────────────────

/** The founder lets one rule through on one order (a supervisor who insists on something else), with the reason kept. */
export async function waiveRule(projectDbId: string, ruleId: string, reason: string | null, by: { id: string; name: string }): Promise<void> {
  const p = await loadProject(projectDbId);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { waived: true } });
  if (!run) throw new FormattingRunError("Format the client's file first.");
  if (!canWaive(p.tier, ruleId)) throw new FormattingRunError("That is not a rule that can stop this order.", 400);
  const waived = { ...((run.waived ?? {}) as unknown as StoredWaivers) };
  if (reason) waived[ruleId] = { reason, by: by.name, at: new Date().toISOString() };
  else delete waived[ruleId];
  await db.formattingRun.update({ where: { projectId: p.id }, data: { waived: waived as unknown as Prisma.InputJsonValue } });
  const title = ruleTitle(ruleId) ?? ruleId;
  await db.projectNote.create({
    data: { projectId: p.id, kind: "QA", content: reason ? `Rule let through on this order: ${title}. Reason: ${reason}` : `Rule applies again on this order: ${title}.`, authorType: "EXEC", authorId: by.id, authorName: by.name },
  });
}

// ─── The editing of the words (Editing & Formatting) ─────────────────────────

async function editable(projectDbId: string) {
  const p = await loadProject(projectDbId);
  if (p.tier !== "EDIT_AND_FORMAT") throw new FormattingRunError("The words are never changed on a Formatting order.", 404);
  const run = await db.formattingRun.findUnique({ where: { projectId: p.id }, select: { id: true, edit: true, editStatus: true } });
  if (!run) throw new FormattingRunError("Format the client's file first.");
  return { p, run, edit: readEdit(run.edit) };
}
const busy = () => new FormattingRunError("The writing is being edited now. Wait for it to finish, or stop it.");
const isOpen = (status: string) => status === "IN_PROGRESS" || status === "REVISION_NEEDED";

async function saveEdit(runId: string, edit: EditState): Promise<void> {
  const res = await db.formattingRun.updateMany({ where: { id: runId, ...notRunning }, data: { edit: asJson(edit) } });
  if (res.count !== 1) throw busy();
}

/** Starts the editing, or carries a stopped one on from where it was. `again` throws the old edits away first. */
export async function startEditing(projectDbId: string, again = false): Promise<void> {
  const { p, run, edit } = await editable(projectDbId);
  if (!isOpen(p.status)) throw new FormattingRunError("The writing can be edited once the assignment is accepted and the work is in progress.");
  if (run.editStatus === "RUNNING") throw busy();
  if (run.editStatus === "DONE" && !again) throw new FormattingRunError("The writing has been edited. Choose to edit it again if you want to start over.");
  const cap = capFor(p.billedPages, edit?.cap ?? null);
  if ((await editSpend(p.id)) >= cap) throw new FormattingRunError("This order has reached its limit for editing. The founder can raise it.");
  const carryOn = run.editStatus === "STOPPED" && !again && edit;
  const next: EditState = carryOn ? { ...edit!, failures: 0, error: null, finishedAt: null } : { ...emptyEdit(edit?.cap ?? null), references: edit?.references ?? null };
  const res = await db.formattingRun.updateMany({ where: { id: run.id, ...notRunning }, data: { edit: asJson(next), editStatus: "RUNNING" satisfies EditStatus, editUntil: null } });
  if (res.count !== 1) throw busy();
  startEditJob(run.id);
}

/** Stops the job after the call it is on; every edit already made is kept. */
export async function stopEditing(projectDbId: string): Promise<void> {
  const { run } = await editable(projectDbId);
  const res = await db.formattingRun.updateMany({ where: { id: run.id, editStatus: "RUNNING" }, data: { editStatus: "STOPPED" satisfies EditStatus, editUntil: null } });
  if (res.count) await formatOrder(projectDbId);
}

/** Puts one paragraph back as the client wrote it. */
export async function undoEdit(projectDbId: string, paragraph: number): Promise<void> {
  const { run, edit } = await editable(projectDbId);
  if (!edit?.edits.some((e) => e.i === paragraph)) throw new FormattingRunError("That edit is not there any more.", 404);
  await saveEdit(run.id, { ...edit, edits: edit.edits.filter((e) => e.i !== paragraph) });
  await formatOrder(projectDbId);
}

/** Looks up the references nobody has checked yet. No Claude, no cost; a long list may need a second press. */
export async function lookUpReferences(projectDbId: string): Promise<void> {
  const { run, edit } = await editable(projectDbId);
  const row = await db.formattingRun.findUniqueOrThrow({ where: { id: run.id }, select: { draft: true, upload: true } });
  const entries = [...((row.upload as unknown as StoredResult | null)?.references ?? []), ...((row.draft as unknown as StoredDraft).references ?? [])];
  if (!entries.length) throw new FormattingRunError("The document has no reference list.");
  const references = await checkEntries(entries, edit?.references ?? [], Date.now() + 35_000);
  await saveEdit(run.id, { ...(edit ?? emptyEdit()), references });
}

/** Someone opened the source and says the entry is right (or takes that back). */
export async function markReference(projectDbId: string, key: string, ok: boolean, by: string): Promise<void> {
  const { run, edit } = await editable(projectDbId);
  if (!edit?.references?.some((r) => r.key === key)) throw new FormattingRunError("That reference is not on the list any more.", 404);
  const references = edit.references.map((r): ReferenceCheck => {
    if (r.key !== key) return r;
    const { by: _by, at: _at, ...rest } = r;
    return ok ? { ...rest, by, at: new Date().toISOString() } : rest;
  });
  await saveEdit(run.id, { ...edit, references });
}

/** The founder's own limit for this order (null = the usual one). */
export async function setEditCap(projectDbId: string, naira: number | null): Promise<void> {
  const { run, edit } = await editable(projectDbId);
  await saveEdit(run.id, { ...(edit ?? emptyEdit()), cap: naira === null ? null : Math.min(MAX_CAP_NAIRA, Math.max(0, Math.round(naira))) });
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
  changes: ChangeReport | null;
}
export interface EditView {
  status: EditStatus | null;
  stage: EditState["stage"];
  /** 0 to 100, while it runs. */
  percent: number;
  finishedAt: string | null;
  edits: { i: number; before: string; after: string }[];
  notes: EditNote[];
  /** Sentences it could not correct safely. */
  refused: { find: string; reason: string }[];
  /** The reference entries of the latest file, as they were checked; null when they never were. */
  references: ReferenceCheck[] | null;
  referencesOpen: number;
  error: string | null;
  canStart: boolean;
  startClosed: string | null;
  /** Naira spent and the limit: staff only. */
  cost: { spent: number; cap: number; own: boolean } | null;
}
export interface FormattingView {
  tier: FormatTier;
  files: { id: string; fileName: string; at: string; billed: boolean }[];
  sourceFileId: string | null;
  draft: (ResultView & { done: string[]; todo: string[] }) | null;
  upload: (ResultView & { accepted: boolean }) | null;
  waived: { id: string; title: string; reason: string; by: string; at: string }[];
  /** May HQ's own copy go to QA as it is? The reason when it may not. */
  canSubmit: boolean;
  submitClosed: string | null;
  /** Editing & Formatting only. */
  edit: EditView | null;
}

const MAX_SHOWN_EDITS = 400;

export async function formattingView(projectDbId: string, staff: boolean): Promise<FormattingView> {
  const p = await loadProject(projectDbId);
  const [files, run, required] = await Promise.all([sourceFiles(p.id), db.formattingRun.findUnique({ where: { projectId: p.id } }), currentRequired(p.tier)]);
  const waived = (run?.waived ?? {}) as unknown as StoredWaivers;
  const ids = new Set(Object.keys(waived));
  const edit = readEdit(run?.edit);
  const view = (r: StoredResult, at: Date): ResultView => {
    const checks = withReferences(r, edit);
    const blocking = blockingFailures(checks, required, ids);
    const stop = new Set(blocking.map((b) => b.id));
    return { at: at.toISOString(), fileName: r.fileName, words: r.words, passed: checks.filter((c) => c.status !== "FAIL").length, blocking, advisory: checks.filter((c) => c.status === "FAIL" && !stop.has(c.id)), issues: r.issues, changes: r.changes ?? null };
  };
  const draft = run ? (run.draft as unknown as StoredDraft) : null;
  const draftView = run && draft ? { ...view(draft, run.draftAt), done: draft.done, todo: draft.todo } : null;
  const open = isOpen(p.status);
  const blocked = (draftView?.blocking.length ?? 0) > 0;
  const running = run?.editStatus === "RUNNING";
  // A job whose process went away is carried on by whoever opens the tab first (the scheduler does it too).
  if (running && (!run!.editUntil || run!.editUntil < new Date()) && Date.now() - run!.updatedAt.getTime() > 60_000) startEditJob(run!.id);
  const editPart = async (): Promise<EditView | null> => {
    if (p.tier !== "EDIT_AND_FORMAT") return null;
    const status = (run?.editStatus ?? null) as EditStatus | null;
    const latest = new Set([...((run?.upload as unknown as StoredResult | null)?.references ?? draft?.references ?? [])].map(referenceKeyOf));
    const references = edit?.references ? edit.references.filter((r) => latest.has(r.key)) : null;
    const startClosed = !run ? "Format the client's file first." : !open ? "The writing can be edited once the assignment is accepted and the work is in progress." : null;
    return {
      status,
      stage: edit?.stage ?? "editing",
      percent: !edit || !edit.chunks ? 0 : edit.stage === "editing" ? Math.round((80 * edit.done.length) / edit.chunks) : edit.stage === "again" ? 85 : edit.stage === "references" ? 93 : 100,
      finishedAt: edit?.finishedAt ?? null,
      edits: (edit?.edits ?? []).slice(0, MAX_SHOWN_EDITS),
      notes: edit?.notes ?? [],
      refused: (edit?.refused ?? []).map(({ find, reason }) => ({ find, reason })),
      references,
      referencesOpen: (references ?? []).filter((r) => !settled(r)).length,
      error: edit?.error ? (staff || /limit/.test(edit.error) ? edit.error.replace(/ of ₦[\d,]+/, (m) => (staff ? m : "")) : "The editing stopped before it finished. Start it again, or tell the COO.") : null,
      canStart: !startClosed && !running,
      startClosed,
      cost: staff ? { spent: await editSpend(p.id), cap: capFor(p.billedPages, edit?.cap ?? null), own: edit?.cap != null } : null,
    };
  };
  return {
    tier: p.tier,
    files: files.map((f) => ({ id: f.id, fileName: f.fileName, at: f.createdAt.toISOString(), billed: f.category === "manuscript" })),
    sourceFileId: run?.sourceFileId ?? null,
    draft: draftView,
    upload: run?.upload && run.uploadAt ? { ...view(run.upload as unknown as StoredResult, run.uploadAt), accepted: run.versionId !== null } : null,
    waived: Object.entries(waived).map(([id, w]) => ({ id, title: ruleTitle(id) ?? id, ...w })),
    canSubmit: Boolean(draftView) && open && !blocked && !running,
    submitClosed: !draftView
      ? null
      : !open
        ? "It can be sent to QA once the assignment is accepted and the work is in progress."
        : running
          ? "The writing is being edited now."
          : blocked
            ? "Correct the rules listed here in Word first, then upload your version."
            : null,
    edit: await editPart(),
  };
}

/** HQ's copy needs nothing by hand: send it to QA as the finished document. */
export async function submitFormattedCopy(projectDbId: string, actorUserId: string): Promise<void> {
  await formatOrder(projectDbId, (await db.formattingRun.findUnique({ where: { projectId: projectDbId }, select: { sourceFileId: true } }))?.sourceFileId);
  const { buffer, fileName } = await formattedCopy(projectDbId);
  const blocking = await checkFinishedFormatting(projectDbId, buffer, fileName);
  if (blocking.length) throw new FormattingRunError(refusalLine(blocking));
  const { submitGeneratedReport } = await import("@/lib/services/deliverables");
  const { versionId } = await submitGeneratedReport({ projectDbId, buffer, fileName, note: "HQ's copy, every required rule passed.", actorUserId });
  await acceptCheckedVersion(projectDbId, versionId);
}

// ─── What the client reads ───────────────────────────────────────────────────

export interface ClientFormattingReport {
  tier: FormatTier;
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
  const tier = formatTierFor(run.project.service.serviceCode);
  if (!tier) return null;
  const { issues } = run.upload as unknown as StoredResult;
  if (tier === "EDIT_AND_FORMAT") return { tier, issues, upgrade: null };
  const code = otherTierCode(run.project.service.serviceCode);
  const other = code ? await db.service.findFirst({ where: { serviceCode: code, isActive: true }, select: { basePrice: true } }) : null;
  const more = other && run.project.billedPages ? perPagePrice(other.basePrice - run.project.service.basePrice, run.project.billedPages) : 0;
  return { tier, issues, upgrade: more > 0 ? more : null };
}

