/**
 * Reads the client's own material (intake uploads) and keeps what it settles on
 * the project's dossier (rules: src/lib/client-material/rules.ts).
 *
 *   read      readClientMaterial: the founder's or COO's "Read the client's files"
 *             on the Report tab. Each file is opened (Word as text, footnotes
 *             included; PDF and photos as they are) and read by one Claude call;
 *             the run works in the background and the card polls until it lands.
 *   confirm   confirmClientMaterial: the founder or the COO keeps or sets aside
 *             each file and confirms. Nothing read is used before this.
 *
 * Both follow the mode card's lock: refused once the card is approved or a
 * chapter has been generated (403 MODE_LOCKED), like the brief.
 */

import { waitUntil } from "@vercel/functions";
import mammoth from "mammoth";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { callClaudeForJson, type ClaudeAttachmentBlock } from "@/lib/anthropic";
import { readFileBytes } from "@/lib/files/storage";
import { extensionOf } from "@/lib/files/policy";
import { roughPdfPages } from "@/lib/files/extract-text";
import { readChapterDocx } from "@/lib/assembly/read-chapter-docx";
import { hasGenerationStarted, isReportTemplate, lockProjectRow } from "@/lib/generation/generation-state";
import { ModeLockedError, ModeStateError } from "@/lib/services/mode-errors";
import { writeProjectNote } from "@/lib/services/operations/project-ops";
import type { Actor } from "@/lib/services/operations/actor";
import {
  CITATION_PARSE_BATCH,
  CITATION_PARSE_TEXT,
  CITATION_TOOL_SCHEMA,
  CLIENT_MATERIAL_CATEGORIES,
  CLIENT_MATERIAL_TEXT,
  MATERIAL_TOOL_SCHEMA,
  MAX_MATERIAL_FILES,
  MAX_MATERIAL_PDF_BYTES,
  MAX_MATERIAL_PDF_PAGES,
  applyUseChoices,
  clientChapterFiles,
  combineFacts,
  parsedFromReply,
  readParsedCitations,
  readStoredFiles,
  readingFromReply,
  textForReading,
  unreadFile,
  type DossierFacts,
  type ParsedCitation,
  type MaterialFile,
  type MaterialOrder,
} from "@/lib/client-material/rules";

type Tx = Prisma.TransactionClient;
const TX = { timeout: 20_000, maxWait: 10_000 } as const;
/** The whole read must finish inside one function run (300 s); the lease outlives it a little. */
const READ_LEASE_MS = 5 * 60_000;
const CALL_TIMEOUT_MS = 120_000;
const CONCURRENCY = 3;
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** The AI usage log: the cost is shown with the objectives' on the card. */
const USAGE = { subsystem: "source_stage", step: "client_material" } as const;

export const DOSSIER_SELECT = {
  status: true,
  files: true,
  aim: true,
  objectives: true,
  researchQuestions: true,
  chapterTitles: true,
  citations: true,
  guideRules: true,
  existingChapters: true,
  notes: true,
  lockedUntil: true,
  lastError: true,
  readAt: true,
  confirmedAt: true,
  updatedAt: true,
} satisfies Prisma.ProjectDossierSelect;

/** The client files a read covers (the intake's own uploads, newest last). */
export const CLIENT_FILE_WHERE = { deletedAt: null, category: { in: [...CLIENT_MATERIAL_CATEGORIES] } } satisfies Prisma.ProjectFileWhereInput;

async function projectFor(idOrCode: string) {
  const project = await db.project.findFirst({
    where: { OR: [{ id: idOrCode }, { projectId: idOrCode }] },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      degreeLevel: true,
      service: { select: { serviceName: true, intakeFormTemplate: true } },
      client: { select: { department: true, faculty: true, university: { select: { name: true } } } },
      researchMode: { select: { department: true } },
    },
  });
  if (!project) throw new ModeStateError("Project not found", 404);
  if (!isReportTemplate(project.service.intakeFormTemplate)) throw new ModeStateError("This service is not a written report.");
  return project;
}

async function assertEditable(tx: Tx, projectDbId: string): Promise<void> {
  if (await hasGenerationStarted(projectDbId, tx)) {
    throw new ModeLockedError("GENERATION_STARTED", "Chapters have been generated, so the client's material can no longer change what they are written from.");
  }
  const mode = await tx.researchMode.findUnique({ where: { projectId: projectDbId }, select: { isLocked: true } });
  if (mode?.isLocked) throw new ModeLockedError("APPROVED", "The mode card has been approved. Reopen it before reading or confirming the client's files again.");
}

// ─── Opening a file ──────────────────────────────────────────────────────────

type Opened = { text: string } | { attachment: ClaudeAttachmentBlock } | { skip: string };

function ourStoreUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com") ? url : null;
  } catch {
    return null;
  }
}

async function bytesOf(file: { fileUrl: string; storage: string; blobPathname: string | null }): Promise<Uint8Array | null> {
  if (file.storage === "PRIVATE_BLOB" && file.blobPathname) return readFileBytes(file.blobPathname, MAX_DOWNLOAD_BYTES);
  const url = ourStoreUrl(file.fileUrl);
  if (!url) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  return buf.byteLength > MAX_DOWNLOAD_BYTES ? null : buf;
}

/** Word: the whole text (mammoth) plus the footnotes (our chapter reader), so law citations are not lost. */
async function wordText(bytes: Uint8Array): Promise<string> {
  const body = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  let notes = "";
  try {
    const read = await readChapterDocx(bytes, { chapter: 1 });
    const at = read.markup.indexOf("[ENDNOTES]");
    if (at >= 0) notes = read.markup.slice(at + "[ENDNOTES]".length).trim();
  } catch {
    // mammoth read it; the footnotes are a bonus
  }
  return notes ? `${body}\n\nFOOTNOTES (as numbered in the file):\n${notes}` : body;
}

async function openFile(file: { fileName: string; fileUrl: string; storage: string; blobPathname: string | null }): Promise<Opened> {
  const ext = extensionOf(file.fileName);
  if (ext === "doc") return { skip: "An old Word file (.doc) cannot be read: ask the client for a .docx or a PDF" };
  if (!["docx", "pdf", "png", "jpg", "jpeg", "txt"].includes(ext)) return { skip: `A .${ext || "?"} file is not read` };
  const bytes = await bytesOf(file).catch(() => null);
  if (!bytes) return { skip: "The file could not be opened" };
  if (ext === "docx") {
    const text = await wordText(bytes).catch(() => null);
    return text?.trim() ? { text: textForReading(text) } : { skip: "The Word file has no readable text" };
  }
  if (ext === "txt") return { text: textForReading(new TextDecoder().decode(bytes)) };
  if (ext === "pdf") {
    if (bytes.byteLength > MAX_MATERIAL_PDF_BYTES) return { skip: "The PDF is too large to read (over 18 MB)" };
    const pages = roughPdfPages(bytes);
    if (pages !== null && pages > MAX_MATERIAL_PDF_PAGES) return { skip: `The PDF has ${pages} pages, more than ${MAX_MATERIAL_PDF_PAGES} can be read at once` };
    return { attachment: { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") }, title: file.fileName } };
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) return { skip: "The picture is too large to read (over 5 MB)" };
  return { attachment: { type: "image", source: { type: "base64", media_type: ext === "png" ? "image/png" : "image/jpeg", data: Buffer.from(bytes).toString("base64") } } };
}

async function readOne(
  projectDbId: string,
  order: MaterialOrder,
  file: { id: string; fileName: string; fileUrl: string; storage: string; blobPathname: string | null },
): Promise<MaterialFile> {
  const ref = { fileId: file.id, fileName: file.fileName };
  const opened = await openFile(file);
  if ("skip" in opened) return unreadFile(ref, "skipped", opened.skip);
  const text = "text" in opened ? opened.text : null;
  try {
    const reply = await callClaudeForJson<Record<string, unknown>>({
      system: CLIENT_MATERIAL_TEXT.system,
      user: CLIENT_MATERIAL_TEXT.user(order, file.fileName, text),
      attachments: "attachment" in opened ? [opened.attachment] : undefined,
      toolName: "record_client_material",
      toolDescription: CLIENT_MATERIAL_TEXT.tool,
      inputSchema: MATERIAL_TOOL_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 16_000,
      cacheSystem: true,
      timeoutMs: CALL_TIMEOUT_MS,
      usage: { projectId: projectDbId, ...USAGE },
    });
    return readingFromReply(ref, reply, text);
  } catch (error) {
    console.error("[client material] could not read", file.fileName, error);
    return unreadFile(ref, "failed", "It could not be read this time; press Read again");
  }
}

/** Reads a list of files (three at a time) without saving anything: the run below, and a dry check from a script. */
export async function readClientFiles(
  projectDbId: string,
  order: MaterialOrder,
  files: { id: string; fileName: string; fileUrl: string; storage: string; blobPathname: string | null }[],
): Promise<MaterialFile[]> {
  return inBatches(files, CONCURRENCY, (f) => readOne(projectDbId, order, f));
}

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

/** What the confirmed facts write to the row (kept in step with the files). */
function factColumns(facts: DossierFacts) {
  return {
    aim: facts.aim,
    objectives: facts.objectives,
    researchQuestions: facts.researchQuestions,
    chapterTitles: facts.chapterTitles as unknown as Prisma.InputJsonValue,
    citations: facts.citations as unknown as Prisma.InputJsonValue,
    guideRules: facts.guideRules as unknown as Prisma.InputJsonValue,
    existingChapters: facts.existingChapters,
    notes: facts.notes,
  };
}

// ─── The COO's actions ──────────────────────────────────────────────────────

/**
 * "Read the client's files" (or Read again): takes the run's lease, then reads
 * every client file in the background. A new read replaces the last one and
 * must be confirmed again. 409-style refusal while a read is under way.
 */
export async function readClientMaterial(idOrCode: string, actor: Actor): Promise<void> {
  const project = await projectFor(idOrCode);
  const files = await db.projectFile.findMany({
    where: { projectId: project.id, ...CLIENT_FILE_WHERE },
    orderBy: { createdAt: "asc" },
    take: MAX_MATERIAL_FILES,
    select: { id: true, fileName: true, fileUrl: true, storage: true, blobPathname: true },
  });
  if (!files.length) throw new ModeStateError("The client sent no files with this order.");
  const lease = new Date(Date.now() + READ_LEASE_MS);
  await db.$transaction(async (tx) => {
    await lockProjectRow(tx, project.id);
    await assertEditable(tx, project.id);
    const now = await tx.projectDossier.findUnique({ where: { projectId: project.id }, select: { status: true, lockedUntil: true } });
    if (now?.status === "READING" && now.lockedUntil && now.lockedUntil > new Date()) {
      throw new ModeStateError("The client's files are being read now. The card updates by itself.", 409);
    }
    await tx.projectDossier.upsert({
      where: { projectId: project.id },
      create: { projectId: project.id, status: "READING", lockedUntil: lease, readById: actor.userId },
      update: { status: "READING", lockedUntil: lease, lastError: null, readById: actor.userId, confirmedAt: null, confirmedById: null },
    });
    await writeProjectNote(tx, project.id, { kind: "MODE", actor, content: `Reading the client's ${files.length === 1 ? "file" : `${files.length} files`} before anything is drafted.` });
  }, TX);

  const order: MaterialOrder = {
    title: project.projectTitle,
    department: project.researchMode?.department ?? project.client.department,
    faculty: project.client.faculty,
    university: project.client.university?.name ?? null,
    level: project.degreeLevel === "MASTERS" ? "Master's" : project.degreeLevel === "PHD" ? "PhD" : "Undergraduate (final year)",
    service: project.service.serviceName,
  };
  waitUntil(runRead(project.id, order, files, lease));
}

async function runRead(
  projectDbId: string,
  order: MaterialOrder,
  files: { id: string; fileName: string; fileUrl: string; storage: string; blobPathname: string | null }[],
  lease: Date,
): Promise<void> {
  try {
    const read = await readClientFiles(projectDbId, order, files);
    const facts = combineFacts(read);
    const res = await db.projectDossier.updateMany({
      where: { projectId: projectDbId, status: "READING", lockedUntil: lease },
      data: { status: "READ", files: read as unknown as Prisma.InputJsonValue, ...factColumns(facts), lockedUntil: null, readAt: new Date(), lastError: null },
    });
    if (res.count !== 1) console.warn("[client material] the read finished after another took over; its result was not saved", projectDbId);
  } catch (error) {
    console.error("[client material] the read failed", projectDbId, error);
    await db.projectDossier
      .updateMany({
        where: { projectId: projectDbId, status: "READING", lockedUntil: lease },
        data: { status: "FAILED", lockedUntil: null, lastError: "The files could not be read this time. Press Read again." },
      })
      .catch(() => undefined);
  }
}

/**
 * The founder's or COO's confirmation: which files to keep (by id; the rest as
 * read), then the facts are worked out again from the kept files. Confirming
 * again after a change of ticks is allowed until the card is approved.
 */
export async function confirmClientMaterial(idOrCode: string, use: Record<string, boolean> | undefined, actor: Actor): Promise<void> {
  const project = await projectFor(idOrCode);
  await db.$transaction(async (tx) => {
    await lockProjectRow(tx, project.id);
    await assertEditable(tx, project.id);
    const d = await tx.projectDossier.findUnique({ where: { projectId: project.id }, select: { id: true, status: true, files: true } });
    if (!d || (d.status !== "READ" && d.status !== "CONFIRMED")) throw new ModeStateError("Read the client's files first.");
    const files = applyUseChoices(readStoredFiles(d.files), use);
    const facts = combineFacts(files);
    await tx.projectDossier.update({
      where: { id: d.id },
      data: { status: "CONFIRMED", files: files as unknown as Prisma.InputJsonValue, ...factColumns(facts), confirmedAt: new Date(), confirmedById: actor.userId },
    });
    const kept = files.filter((f) => f.status === "read" && f.use).map((f) => f.fileName);
    const what = [
      facts.objectives.length ? `${facts.objectives.length} objectives${facts.aim ? " and the aim" : ""}` : null,
      facts.researchQuestions.length ? `${facts.researchQuestions.length} research questions` : null,
      Object.keys(facts.chapterTitles).length ? "the chapter plan" : null,
      facts.citations.length ? `${facts.citations.length} works cited` : null,
      facts.guideRules.length ? `${facts.guideRules.length} guide rules` : null,
    ].filter(Boolean);
    await writeProjectNote(tx, project.id, {
      kind: "MODE",
      actor,
      content: kept.length
        ? `Client's material confirmed: ${kept.join(", ")}${what.length ? ` (${what.join(", ")})` : ""}.`
        : "Client's material confirmed: none of the files is used.",
    });
  }, TX);
  // Research that already exists takes the client's works now (a new run seeds them before its search).
  waitUntil(import("@/lib/services/research-client-seed").then((m) => m.seedExistingJob(project.id)));
}

// ─── For the objectives and the card ────────────────────────────────────────

/** The confirmed facts, or null when there is nothing confirmed. */
export async function confirmedClientFacts(projectDbId: string, client: Tx | typeof db = db): Promise<DossierFacts | null> {
  const d = await client.projectDossier.findUnique({ where: { projectId: projectDbId }, select: { status: true, files: true } });
  if (!d || d.status !== "CONFIRMED") return null;
  return combineFacts(readStoredFiles(d.files));
}

/**
 * Drafting waits for the client's files: when the order came with any, they
 * must be read and confirmed first (founder, 2 Dec 2026: understand before
 * writing). An order with no files is never held up.
 */
export async function clientMaterialSettled(tx: Tx | typeof db, projectDbId: string): Promise<boolean> {
  const count = await tx.projectFile.count({ where: { projectId: projectDbId, ...CLIENT_FILE_WHERE } });
  if (!count) return true;
  const d = await tx.projectDossier.findUnique({ where: { projectId: projectDbId }, select: { status: true } });
  return d?.status === "CONFIRMED";
}

// ─── Step 3: the client's citations, parsed once ────────────────────────────

/**
 * The confirmed citations, sorted by kind and parsed (one Sonnet call per 60;
 * cached on the dossier, re-parsed only when the confirmed list changed). A
 * batch that fails falls back to the pure guess, so a citation is never lost.
 */
export async function parsedClientCitations(projectDbId: string): Promise<ParsedCitation[]> {
  const d = await db.projectDossier.findUnique({ where: { projectId: projectDbId }, select: { status: true, files: true, parsedCitations: true } });
  if (!d || d.status !== "CONFIRMED") return [];
  const texts = combineFacts(readStoredFiles(d.files)).citations.map((c) => c.text);
  if (!texts.length) return [];
  const cached = readParsedCitations(d.parsedCitations);
  if (cached.length === texts.length && cached.every((c, i) => c.text === texts[i])) return cached;

  const out: ParsedCitation[] = [];
  for (let i = 0; i < texts.length; i += CITATION_PARSE_BATCH) {
    const batch = texts.slice(i, i + CITATION_PARSE_BATCH);
    let rows: Record<string, unknown>[] = [];
    try {
      const reply = await callClaudeForJson<{ citations?: unknown }>({
        system: CITATION_PARSE_TEXT.system,
        user: CITATION_PARSE_TEXT.user(batch),
        toolName: "record_citations",
        toolDescription: CITATION_PARSE_TEXT.tool,
        inputSchema: CITATION_TOOL_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: 16_000,
        timeoutMs: CALL_TIMEOUT_MS,
        usage: { projectId: projectDbId, subsystem: USAGE.subsystem, step: "client_citations" },
      });
      rows = Array.isArray(reply.citations) ? (reply.citations as Record<string, unknown>[]) : [];
    } catch (error) {
      console.error("[client material] citations could not be sorted; using the plain guess", projectDbId, error);
    }
    const byIndex = new Map(rows.map((r) => [Number(r.index), r]));
    batch.forEach((text, j) => out.push(parsedFromReply(text, byIndex.get(j + 1))));
  }
  await db.projectDossier
    .updateMany({ where: { projectId: projectDbId, status: "CONFIRMED" }, data: { parsedCitations: out as unknown as Prisma.InputJsonValue } })
    .catch(() => undefined);
  return out;
}

// ─── Step 4: the client's chapters ───────────────────────────────────────────

/** Chapter number → the confirmed client file that starts it (one-chapter Word files only). */
export async function clientChapterMap(projectDbId: string, client: Tx | typeof db = db): Promise<Map<number, string>> {
  const d = await client.projectDossier.findUnique({ where: { projectId: projectDbId }, select: { status: true, files: true } });
  if (!d || d.status !== "CONFIRMED") return new Map();
  return clientChapterFiles(readStoredFiles(d.files)).byChapter;
}

/** The bytes of a client file (Word), or null when it cannot be opened. */
export async function clientFileBytes(projectDbId: string, fileId: string): Promise<{ fileName: string; bytes: Uint8Array } | null> {
  const f = await db.projectFile.findFirst({
    where: { id: fileId, projectId: projectDbId, ...CLIENT_FILE_WHERE },
    select: { fileName: true, fileUrl: true, storage: true, blobPathname: true },
  });
  if (!f) return null;
  const bytes = await bytesOf(f).catch(() => null);
  return bytes ? { fileName: f.fileName, bytes } : null;
}

/** The confirmed guide's rules, for the chapter briefs (empty when none). */
export async function confirmedGuideRules(projectDbId: string, client: Tx | typeof db = db): Promise<{ topic: string; rule: string }[]> {
  const facts = await confirmedClientFacts(projectDbId, client);
  return facts?.guideRules.map((r) => ({ topic: r.topic, rule: r.rule })) ?? [];
}
