/**
 * The appendix writer (10 Dec 2026, founder, EC-00010). What a report's appendices are and where each
 * comes from; the rules are in src/lib/appendices/rules.ts (pure, `check:appendices`).
 *
 *   appendicesForAssembly  what the assembler prints after the references (assemble.ts)
 *   runAppendixWriter      writes the appendices Claude may write, by itself before the quality check
 *                          scores the report (quality-gate.ts, with the preliminary pages), or "Write
 *                          again" on the Report tab. Never throws: a failure leaves the report without
 *                          that appendix and says so on the card.
 *   getAppendicesView      the Report tab's Appendices card
 *   saveAppendixByHand     a written appendix corrected by the founder or the COO (kept by every later
 *                          automatic run)
 *   setAppendixIncluded    an appendix taken out of the report, or put back
 *
 * Carried appendices are read fresh from the files at every build (a file added at a verified data
 * pause shows up at the next build); only the written ones and the "left out" list are stored. When the
 * founder's own supplementary pages are uploaded they ARE the appendices and HQ adds none (founder's
 * decision 4), the questionnaire included.
 */

import crypto from "crypto";
import { callClaudeForJson, AnthropicError } from "@/lib/anthropic";
import { db } from "@/lib/db";
import { readFileBytes } from "@/lib/files/storage";
import { extractDataText } from "@/lib/files/extract-text";
import { expectedChapters } from "@/lib/deliverables";
import { isChapterBasedOrder } from "@/lib/assembly/assemble";
import { lookupDepartment, resolveSection, type SectionKey } from "@/lib/generation/department-map";
import { loadChapterTexts } from "@/lib/services/chapter-texts";
import { getApprovedModeSettings } from "@/lib/services/research-mode";
import { getApprovedBrief } from "@/lib/research/source-stage-actions";
import {
  APPENDIX_PROMPT_VERSION,
  APPENDIX_TEXT,
  KIND_TITLES,
  MAX_PICTURES,
  buildProjectFiles,
  carriedShape,
  checkWritten,
  codeBlock,
  fitPicture,
  imageSize,
  isWrittenKind,
  letterAppendices,
  paragraphsFromText,
  parseAppendixMarkup,
  picturesTitle,
  tablesFromExtractedText,
  titleFromFileName,
  writtenKindsFor,
  type AppendixBlock,
  type AppendixDoc,
  type AppendixKind,
  type WrittenKind,
} from "@/lib/appendices/rules";
import { WRITTEN_APPENDIX_BRIEFS, appendixSystemPrompt, appendixUserPrompt } from "@/lib/appendices/prompts";

const TAG = "[appendices]";
const SUBSYSTEM = "appendices";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const OWN_BACK_CATEGORY = "own_supplementary";

export class AppendicesError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/** One written appendix as stored. `problems` set: Claude's text failed the checks twice and is not printed. */
export interface StoredWritten {
  kind: WrittenKind;
  title: string;
  body: string;
  needsReview: boolean;
  untraced: string[];
  problems?: string[];
}

function readWritten(raw: unknown): StoredWritten[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((w): w is StoredWritten => !!w && typeof w === "object" && isWrittenKind((w as StoredWritten).kind) && typeof (w as StoredWritten).body === "string");
}

function readExcluded(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [];
}

// ─── The report's context ─────────────────────────────────────────────────────

export interface ReportContext {
  projectDbId: string;
  title: string;
  department: string;
  university: string;
  student: string;
  section: SectionKey | null;
  mode: number | null;
  aim: string | null;
  objectives: string[];
  chapters: { number: number; text: string }[];
}

async function readContext(projectDbId: string): Promise<ReportContext | null> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      additionalData: true,
      chapterCount: true,
      service: { select: { serviceCode: true } },
      client: { select: { fullName: true, department: true, university: { select: { name: true } } } },
    },
  });
  if (!project) return null;
  const [mode, brief] = await Promise.all([modeOf(projectDbId), getApprovedBrief(db, projectDbId).catch(() => null)]);
  const expected = expectedChapters({ serviceCode: project.service.serviceCode, additionalData: project.additionalData, chapterCount: project.chapterCount });
  const texts = await loadChapterTexts(projectDbId, expected, "canonical").catch(() => null);
  return {
    projectDbId,
    title: project.projectTitle?.trim() || project.projectId,
    department: mode.department || project.client.department || "",
    university: project.client.university?.name ?? "",
    student: project.client.fullName,
    section: mode.section,
    mode: mode.mode,
    aim: brief?.aim ?? null,
    objectives: brief?.objectives ?? [],
    // Picture lines are not text Claude can use.
    chapters: (texts?.chapters ?? []).map((c) => ({ number: c.number, text: c.text.replace(/^\[IMAGE:[^\]]*\]$/gm, "") })),
  };
}

const chapterText = (ctx: ReportContext, n: number) => ctx.chapters.find((c) => c.number === n)?.text ?? "";

async function modeOf(projectDbId: string): Promise<{ section: SectionKey | null; mode: number | null; department: string | null }> {
  const settings = await getApprovedModeSettings(projectDbId).catch(() => null);
  if (!settings) return { section: null, mode: null, department: null };
  try {
    const entry = lookupDepartment(settings.department);
    return { section: entry ? resolveSection(entry, settings.mode, settings.sectionOverride) : settings.sectionOverride, mode: settings.mode, department: settings.department };
  } catch {
    return { section: settings.sectionOverride, mode: settings.mode, department: settings.department };
  }
}

// ─── Carried files ────────────────────────────────────────────────────────────

interface FileRow {
  id: string;
  fileName: string;
  category: string;
  extractedText: string | null;
  blobPathname: string | null;
  /** The data pause the file came with (null for the Mode 5 dataset). */
  pause: { afterChapter: number } | null;
}

/** The files a report's appendices may carry: every file of a VERIFIED data pause, and the Mode 5 dataset. */
async function carriedFiles(projectDbId: string): Promise<FileRow[]> {
  return db.projectFile.findMany({
    where: {
      projectId: projectDbId,
      deletedAt: null,
      OR: [{ category: "data_upload", pause: { status: "RESUMED" } }, { category: "secondary_data" }],
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, fileName: true, category: true, extractedText: true, blobPathname: true, pause: { select: { afterChapter: true } } },
  });
}

async function fileText(f: FileRow): Promise<string | null> {
  if (f.extractedText) return f.extractedText;
  if (!f.blobPathname) return null;
  const bytes = await readFileBytes(f.blobPathname, MAX_FILE_BYTES).catch(() => null);
  if (!bytes) return null;
  if (carriedShape(f.fileName) === "CODE") return new TextDecoder().decode(bytes).replace(/^﻿/, "");
  return extractDataText(f.fileName, bytes).catch(() => null);
}

/** Whether the client sent program code at a verified data pause (decides decision 1's fallback). */
function sentCode(files: FileRow[]): boolean {
  return files.some((f) => carriedShape(f.fileName) === "CODE");
}

/**
 * The carried appendices. `withContent` false gives titles and keys only (the card), true reads every
 * file (the build). A file that cannot be read is left out with a note, never a failed build.
 */
async function carriedAppendices(
  allFiles: FileRow[],
  ctx: { section: SectionKey | null; mode: number | null },
  withContent: boolean,
): Promise<{ list: (AppendixDoc & { fileNames: string[] })[]; notes: string[] }> {
  const list: (AppendixDoc & { fileNames: string[] })[] = [];
  const notes: string[] = [];
  const pdfs: string[] = [];
  const { files, dropped } = buildProjectFiles(allFiles, ctx.mode);
  if (dropped.length) notes.push(`Not carried (a build project carries its latest screenshots and no Word notes): ${dropped.join(", ")}.`);
  const pictures = files.filter((f) => carriedShape(f.fileName) === "PICTURE").slice(0, MAX_PICTURES);
  const code = files.filter((f) => carriedShape(f.fileName) === "CODE");
  for (const f of files) {
    const shape = carriedShape(f.fileName);
    if (shape === "SKIP") {
      pdfs.push(f.fileName);
      continue;
    }
    if (shape !== "TABLE" && shape !== "TEXT") continue;
    const kind: AppendixKind = f.category === "secondary_data" ? "DATASET" : shape === "TABLE" ? "RAW_DATA" : "DOCUMENT";
    const title = kind === "DATASET" ? KIND_TITLES.DATASET : kind === "RAW_DATA" ? `${KIND_TITLES.RAW_DATA}: ${titleFromFileName(f.fileName)}` : titleFromFileName(f.fileName);
    let blocks: AppendixBlock[] = [];
    if (withContent) {
      const text = await fileText(f);
      if (!text) {
        notes.push(`"${f.fileName}" could not be read, so it is not in the appendices.`);
        continue;
      }
      blocks = shape === "TABLE" ? tablesFromExtractedText(text, titleFromFileName(f.fileName)) : paragraphsFromText(text);
      if (!blocks.length) continue;
    }
    list.push({ key: `${kind}:${f.id}`, kind, title, blocks, fileNames: [f.fileName] });
  }
  if (pictures.length) {
    const blocks: AppendixBlock[] = [];
    if (withContent) {
      for (const f of pictures) {
        const bytes = f.blobPathname ? await readFileBytes(f.blobPathname, MAX_FILE_BYTES).catch(() => null) : null;
        const size = bytes ? imageSize(bytes) : null;
        if (!bytes || !size) {
          notes.push(`The picture "${f.fileName}" could not be read, so it is not in the appendices.`);
          continue;
        }
        blocks.push({ t: "image", caption: titleFromFileName(f.fileName), data: bytes, type: size.type, ...fitPicture(size.width, size.height) });
      }
    }
    if (!withContent || blocks.length) list.push({ key: "PICTURES", kind: "PICTURES", title: picturesTitle(ctx.section, ctx.mode), blocks, fileNames: pictures.map((f) => f.fileName) });
  }
  if (code.length) {
    const blocks: AppendixBlock[] = [];
    if (withContent) {
      for (const f of code) {
        const text = await fileText(f);
        if (text) blocks.push(codeBlock(f.fileName, text));
        else notes.push(`"${f.fileName}" could not be read, so it is not in the appendices.`);
      }
    }
    if (!withContent || blocks.length) list.push({ key: "SOURCE_CODE", kind: "SOURCE_CODE", title: KIND_TITLES.SOURCE_CODE, blocks, fileNames: code.map((f) => f.fileName) });
  }
  if (pdfs.length) notes.push(APPENDIX_TEXT.pdfSkipped(pdfs));
  return { list, notes };
}

async function hasOwnBack(projectDbId: string): Promise<boolean> {
  return (await db.projectFile.count({ where: { projectId: projectDbId, deletedAt: null, category: OWN_BACK_CATEGORY } })) > 0;
}

/** A chapter-based order (some chapters, no preliminary pages) has no appendices. */
export async function isChapterBasedProject(projectDbId: string): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { additionalData: true, service: { select: { serviceCode: true } } } });
  return !p || isChapterBasedOrder(p.service.serviceCode, p.additionalData);
}

// ─── For the assembler ────────────────────────────────────────────────────────

export interface AssemblyAppendices {
  /** Unlettered: the assembler letters them with the questionnaire (letterAppendices). */
  list: AppendixDoc[];
  /** The founder's own supplementary pages are uploaded: they are the appendices, HQ adds none. */
  ownBack: boolean;
  notes: string[];
}

/** What the complete document carries after the references. Never throws: a failure means no appendices. */
export async function appendicesForAssembly(projectDbId: string): Promise<AssemblyAppendices> {
  try {
    if (await hasOwnBack(projectDbId)) return { list: [], ownBack: true, notes: [APPENDIX_TEXT.replacedByOwn] };
    const [row, files, mode] = await Promise.all([db.reportAppendices.findUnique({ where: { projectId: projectDbId } }), carriedFiles(projectDbId), modeOf(projectDbId)]);
    const excluded = new Set(readExcluded(row?.excluded));
    const carried = await carriedAppendices(files, mode, true);
    const codeCarried = carried.list.some((a) => a.kind === "SOURCE_CODE");
    const written: AppendixDoc[] = readWritten(row?.written)
      .filter((w) => !w.problems?.length && !(w.kind === "SOURCE_CODE" && codeCarried))
      .map((w) => ({ key: w.kind, kind: w.kind, title: w.title, blocks: parseAppendixMarkup(w.body), needsReview: w.needsReview }));
    const list = [...carried.list.map(({ fileNames: _f, ...a }) => a), ...written].filter((a) => !excluded.has(a.key) && a.blocks.length > 0);
    return { list, ownBack: false, notes: carried.notes };
  } catch (error) {
    console.error(`${TAG} ${projectDbId}: could not collect the appendices`, error);
    return { list: [], ownBack: false, notes: [] };
  }
}

// ─── The writer ───────────────────────────────────────────────────────────────

/** The input the written appendices are drawn from: unchanged input is never written twice. */
export function appendixPromptHash(ctx: Pick<ReportContext, "title" | "section" | "mode" | "aim" | "objectives" | "chapters">, kinds: readonly WrittenKind[]): string {
  const material = JSON.stringify({
    v: APPENDIX_PROMPT_VERSION,
    kinds,
    title: ctx.title,
    section: ctx.section,
    mode: ctx.mode,
    aim: ctx.aim,
    objectives: ctx.objectives,
    ch: ctx.chapters.filter((c) => c.number >= 3).map((c) => [c.number, c.text]),
  });
  return crypto.createHash("sha256").update(material).digest("hex").slice(0, 16);
}

async function writeOne(kind: WrittenKind, system: string, ctx: ReportContext, previous: string[] | null): Promise<{ title: string; body: string }> {
  const reply = await callClaudeForJson<{ title?: string; body?: string }>({
    system,
    user: appendixUserPrompt(kind, previous),
    toolName: "record_appendix",
    toolDescription: "Record the appendix: its title and its body in the appendix text format.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" }, body: { type: "string" } },
      required: ["title", "body"],
    },
    maxTokens: kind === "SOURCE_CODE" ? 12000 : 6000,
    cacheSystem: true,
    usage: { subsystem: SUBSYSTEM, step: previous ? `${kind.toLowerCase()}_retry` : kind.toLowerCase(), projectId: ctx.projectDbId },
  });
  return { title: (reply.title ?? "").replace(/^appendix\s+[a-z]{1,2}\s*[:.-]\s*/i, "").trim() || KIND_TITLES[kind], body: (reply.body ?? "").trim() };
}

/** One appendix written and checked, with one more try when the check fails. */
async function writeChecked(kind: WrittenKind, system: string, ctx: ReportContext): Promise<StoredWritten> {
  const source = ctx.chapters.map((c) => c.text).join("\n\n");
  let problems: string[] | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { title, body } = await writeOne(kind, system, ctx, problems);
      const check = checkWritten(kind, body, source);
      if (check.ok) return { kind, title, body, needsReview: kind === "SOURCE_CODE" || check.untraced.length > 0, untraced: check.untraced };
      problems = check.problems;
    } catch (error) {
      problems = [error instanceof AnthropicError ? error.message : "Claude could not be reached."];
    }
  }
  return { kind, title: KIND_TITLES[kind], body: "", needsReview: true, untraced: [], problems: problems ?? ["It could not be written."] };
}

/**
 * Writes the appendices this report gets (writtenKindsFor) and stores them. Unchanged input, or text
 * corrected by hand, is kept without a Claude call unless `force`. Never throws; null on a failure.
 */
export async function runAppendixWriter(projectDbId: string, opts: { force?: boolean } = {}): Promise<StoredWritten[] | null> {
  try {
    const ctx = await readContext(projectDbId);
    if (!ctx || ctx.chapters.length === 0) return null;
    if (await hasOwnBack(projectDbId)) return null;
    const files = await carriedFiles(projectDbId);
    const kinds = writtenKindsFor({ section: ctx.section, mode: ctx.mode, clientSentCode: sentCode(files), signals: { chapter3: chapterText(ctx, 3), chapter4: chapterText(ctx, 4) } });
    const promptHash = appendixPromptHash(ctx, kinds);
    const existing = await db.reportAppendices.findUnique({ where: { projectId: projectDbId } });
    if (existing && !opts.force && (existing.editedByHand || existing.promptHash === promptHash)) return readWritten(existing.written);

    let written: StoredWritten[] = [];
    if (kinds.length) {
      const system = appendixSystemPrompt(ctx);
      // The first call writes the prompt cache (the chapters); the rest read it, side by side.
      const first = await writeChecked(kinds[0], system, ctx);
      const rest = await Promise.all(kinds.slice(1).map((k) => writeChecked(k, system, ctx)));
      written = [first, ...rest];
    }
    const data = { written: written as unknown as object, promptHash, editedByHand: false, editedAt: null, editedById: null, generatedAt: new Date() };
    await db.reportAppendices.upsert({ where: { projectId: projectDbId }, create: { projectId: projectDbId, ...data }, update: data });
    console.info(`${TAG} ${projectDbId}: ${written.filter((w) => !w.problems).length} of ${kinds.length} written (${kinds.join(", ") || "none for this report"})`);
    return written;
  } catch (error) {
    console.error(`${TAG} ${projectDbId}: run failed`, error);
    return null;
  }
}

// ─── The Report tab's card ────────────────────────────────────────────────────

export interface AppendixCardItem {
  key: string;
  letter: string | null;
  title: string;
  kind: AppendixKind;
  source: "carried" | "written" | "questionnaire";
  included: boolean;
  needsReview: boolean;
  untraced: string[];
  /** Written appendices only: the text, as it can be edited. */
  body: string | null;
  fileNames: string[];
}

export interface AppendicesView {
  applies: boolean;
  chaptersReady: boolean;
  ownBack: boolean;
  items: AppendixCardItem[];
  failed: { kind: WrittenKind; title: string; problems: string[] }[];
  notes: string[];
  written: { at: string; editedByHand: boolean; editedAt: string | null; editedBy: string | null } | null;
  /** The appendices HQ writes for this report (none: a thematic report, a doctrinal law essay). */
  writtenKinds: WrittenKind[];
  briefs: Partial<Record<WrittenKind, string>>;
}

/** Everything the Appendices card shows. Reads only; never calls Claude. */
export async function getAppendicesView(projectDbId: string): Promise<AppendicesView> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: { additionalData: true, chapterCount: true, service: { select: { serviceCode: true } } },
  });
  if (!project) throw new AppendicesError("Project not found", 404, "NOT_FOUND");
  const empty: AppendicesView = { applies: false, chaptersReady: false, ownBack: false, items: [], failed: [], notes: [], written: null, writtenKinds: [], briefs: {} };
  if (isChapterBasedOrder(project.service.serviceCode, project.additionalData)) return empty;
  const expected = expectedChapters({ serviceCode: project.service.serviceCode, additionalData: project.additionalData, chapterCount: project.chapterCount });
  const [done, row, files, ownBack, questionnaire, context] = await Promise.all([
    db.generationCheckpoint.count({ where: { projectId: projectDbId, chapterNumber: { in: expected }, status: "COMPLETED" } }),
    db.reportAppendices.findUnique({ where: { projectId: projectDbId } }),
    carriedFiles(projectDbId),
    hasOwnBack(projectDbId),
    import("@/lib/services/questionnaire").then((m) => m.questionnaireForAnnexures(projectDbId)).catch(() => null),
    readContext(projectDbId),
  ]);
  const base = { ...empty, applies: true, chaptersReady: expected.length > 0 && done === expected.length };
  if (ownBack) return { ...base, ownBack: true, notes: [APPENDIX_TEXT.replacedByOwn] };

  const mode = { section: context?.section ?? null, mode: context?.mode ?? null };
  const excluded = new Set(readExcluded(row?.excluded));
  const carried = await carriedAppendices(files, mode, false);
  const codeCarried = carried.list.some((a) => a.kind === "SOURCE_CODE");
  const stored = readWritten(row?.written);
  const written = stored.filter((w) => !w.problems?.length && !(w.kind === "SOURCE_CODE" && codeCarried));
  type Draft = AppendixDoc & { source: AppendixCardItem["source"]; untraced: string[]; body: string | null; fileNames: string[] };
  const drafts: Draft[] = [
    ...(questionnaire
      ? ([
          { key: "QUESTIONNAIRE_CONSENT", kind: "QUESTIONNAIRE_CONSENT", title: KIND_TITLES.QUESTIONNAIRE_CONSENT, blocks: [], source: "questionnaire", untraced: [], body: null, fileNames: [] },
          { key: "QUESTIONNAIRE", kind: "QUESTIONNAIRE", title: KIND_TITLES.QUESTIONNAIRE, blocks: [], source: "questionnaire", untraced: [], body: null, fileNames: [] },
        ] as Draft[])
      : []),
    ...carried.list.map((a) => ({ ...a, source: "carried" as const, untraced: [], body: null })),
    ...written.map((w) => ({ key: w.kind, kind: w.kind, title: w.title, blocks: [], needsReview: w.needsReview, source: "written" as const, untraced: w.untraced, body: w.body, fileNames: [] })),
  ];
  // Letters as the report prints them: only what is in it (the questionnaire is never left out).
  const included = letterAppendices(drafts.filter((d) => d.source === "questionnaire" || !excluded.has(d.key)));
  const letterOf = new Map(included.map((a) => [a.key, a.letter]));
  const byKey = new Map(drafts.map((d) => [d.key, d]));
  const items: AppendixCardItem[] = letterAppendices(drafts).map((a) => {
    const d = byKey.get(a.key)!;
    return {
      key: d.key,
      letter: letterOf.get(d.key) ?? null,
      title: d.title,
      kind: d.kind,
      source: d.source,
      included: letterOf.has(d.key),
      needsReview: Boolean(d.needsReview),
      untraced: d.untraced,
      body: d.body,
      fileNames: d.fileNames,
    };
  });
  const editor = row?.editedById ? await db.user.findUnique({ where: { id: row.editedById }, select: { displayName: true, email: true, execProfile: { select: { fullName: true } } } }) : null;
  const writtenKinds = context
    ? writtenKindsFor({ section: context.section, mode: context.mode, clientSentCode: sentCode(files), signals: { chapter3: chapterText(context, 3), chapter4: chapterText(context, 4) } })
    : [];
  return {
    ...base,
    items,
    failed: stored.filter((w) => w.problems?.length).map((w) => ({ kind: w.kind, title: KIND_TITLES[w.kind], problems: w.problems ?? [] })),
    notes: items.length ? carried.notes : row ? [...carried.notes, APPENDIX_TEXT.noneForReport] : carried.notes,
    written: row
      ? {
          at: row.updatedAt.toISOString(),
          editedByHand: row.editedByHand,
          editedAt: row.editedAt?.toISOString() ?? null,
          editedBy: editor ? (editor.execProfile?.fullName ?? editor.displayName ?? editor.email) : null,
        }
      : null,
    writtenKinds,
    briefs: Object.fromEntries(writtenKinds.map((k) => [k, WRITTEN_APPENDIX_BRIEFS[k].summary])),
  };
}

/** A written appendix corrected by hand. Kept by every automatic run until Write again. */
export async function saveAppendixByHand(projectDbId: string, actorUserId: string, edit: { kind: string; title: string; body: string }): Promise<AppendicesView> {
  if (!isWrittenKind(edit.kind)) throw new AppendicesError("Only an appendix HQ wrote can be edited here.", 400, "NOT_WRITTEN");
  const row = await db.reportAppendices.findUnique({ where: { projectId: projectDbId } });
  const written = readWritten(row?.written);
  const at = written.findIndex((w) => w.kind === edit.kind && !w.problems?.length);
  if (!row || at === -1) throw new AppendicesError("That appendix is not written yet.", 404, "NOT_FOUND");
  const title = edit.title.replace(/\s+/g, " ").trim();
  const body = edit.body.replace(/\r\n?/g, "\n").trim();
  if (!title) throw new AppendicesError("Give the appendix a title.", 400, "NO_TITLE");
  if (!parseAppendixMarkup(body).length) throw new AppendicesError("The appendix is empty. Take it out of the report instead.", 400, "EMPTY");
  const ctx = await readContext(projectDbId);
  const source = ctx?.chapters.map((c) => c.text).join("\n\n") ?? "";
  const check = checkWritten(edit.kind, body, source);
  // A hand edit is the review: the flag stays only for figures still not in the chapters.
  written[at] = { ...written[at], title, body, untraced: check.untraced, needsReview: check.untraced.length > 0 };
  await db.reportAppendices.update({ where: { projectId: projectDbId }, data: { written: written as unknown as object, editedByHand: true, editedAt: new Date(), editedById: actorUserId } });
  return getAppendicesView(projectDbId);
}

/** Takes an appendix out of the report, or puts it back. The questionnaire stays (it is the study's instrument). */
export async function setAppendixIncluded(projectDbId: string, key: string, included: boolean): Promise<AppendicesView> {
  if (key === "QUESTIONNAIRE" || key === "QUESTIONNAIRE_CONSENT") throw new AppendicesError("The questionnaire is always in a survey report.", 400, "QUESTIONNAIRE");
  const row = await db.reportAppendices.findUnique({ where: { projectId: projectDbId } });
  const excluded = new Set(readExcluded(row?.excluded));
  if (included) excluded.delete(key);
  else excluded.add(key);
  const data = { excluded: [...excluded] };
  await db.reportAppendices.upsert({ where: { projectId: projectDbId }, create: { projectId: projectDbId, ...data }, update: data });
  return getAppendicesView(projectDbId);
}
