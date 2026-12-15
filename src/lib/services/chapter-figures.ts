/**
 * HQ draws a chapter's structural figures (diagram-rules.ts says which): one Claude
 * call writes each figure as Graphviz DOT from the chapter's own text, Graphviz lays
 * it out, the PNG is kept in the private store, and the figure's placeholder line
 * becomes "[IMAGE: diagram/<file id>.png | WxH]", which the assembly sets as a real
 * picture (loadDiagramMedia). A figure that cannot be drawn keeps its placeholder for
 * the specialist: drawing never fails a chapter.
 *
 * Two ways in:
 *   - generate-chapter.ts draws each part's figures as it is written, before the
 *     chapter is finished, so the chapter check sees the drawn chapter;
 *   - drawCompletedChapterFigures, for a chapter already written (the founder's or
 *     the COO's "Draw the figures"): the text is replaced compare-and-set, so the
 *     orchestrator checks the new text and a new AI draft is made.
 */
import crypto from "node:crypto";
import { callClaudeForJson } from "@/lib/anthropic";
import { db } from "@/lib/db";
import { buildPrivatePath } from "@/lib/files/paths";
import { maxBytesFor } from "@/lib/files/policy";
import { putPrivateFile, readFileBytes } from "@/lib/files/storage";
import type { ImageType } from "@/lib/assembly/read-chapter-docx";
import {
  contextAround,
  DIAGRAM_FILE_CATEGORY,
  DIAGRAM_SCHEMA,
  DIAGRAM_TEXT,
  diagramIdsIn,
  diagramImageLine,
  diagramKey,
  DotRejected,
  isSequenceDiagram,
  SEQUENCE_TEXT,
  chapterDrawsDiagrams,
  figurePlaceholders,
} from "@/lib/diagrams/diagram-rules";
import { SEQUENCE_SCHEMA } from "@/lib/diagrams/sequence";
import { chapterTextHash } from "@/lib/quality/chapter-hash";

/** True when HQ draws no diagram in this chapter of this project (a build project's Chapter Four). */
async function evidenceOnly(projectDbId: string, chapter: number): Promise<boolean> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { researchMode: { select: { modeNumber: true } } } });
  return !chapterDrawsDiagrams(p?.researchMode?.modeNumber ?? null, chapter);
}

export const DIAGRAM_SUBSYSTEM = "chapter_generation";
/** A figure is one short call: about ₦25-40 each. */
const DIAGRAM_MAX_TOKENS = 6000;
const DIAGRAM_TIMEOUT_MS = 90_000;
/** One more try when Graphviz cannot lay the first DOT out (with its message). */
const DIAGRAM_ATTEMPTS = 2;
/** Most figures one chapter part draws at once. */
const PARALLEL = 4;

export interface DrawOutcome {
  text: string;
  drawn: number;
  /** Structural figures that could not be drawn (they keep their placeholder). */
  failed: { description: string; reason: string }[];
  /** Evidence figures (screenshots, charts of results): left for the specialist by design. */
  leftForSpecialist: number;
}

async function drawOne(input: {
  projectDbId: string;
  title: string;
  chapter: number;
  description: string;
  context: string;
  stepTag: string;
}): Promise<{ fileId: string; width: number; height: number }> {
  const { drawDot, drawSequence } = await import("@/lib/diagrams/render");
  const sequence = isSequenceDiagram(input.description);
  const ask = sequence ? SEQUENCE_TEXT : DIAGRAM_TEXT;
  let retryError: string | undefined;
  for (let attempt = 1; attempt <= DIAGRAM_ATTEMPTS; attempt++) {
    const reply = await callClaudeForJson<{ dot?: unknown }>({
      system: ask.system,
      cacheSystem: true,
      user: DIAGRAM_TEXT.user({ title: input.title, chapter: input.chapter, description: input.description, context: input.context, retryError }),
      toolName: ask.toolName,
      toolDescription: ask.toolDescription,
      inputSchema: (sequence ? SEQUENCE_SCHEMA : DIAGRAM_SCHEMA) as unknown as Record<string, unknown>,
      maxTokens: DIAGRAM_MAX_TOKENS,
      effort: "low",
      timeoutMs: DIAGRAM_TIMEOUT_MS,
      usage: { projectId: input.projectDbId, subsystem: DIAGRAM_SUBSYSTEM, step: `figure_${input.stepTag}${attempt > 1 ? `_r${attempt - 1}` : ""}`, chapterNumber: input.chapter },
    });
    try {
      if (!sequence && typeof reply.dot !== "string") throw new DotRejected("No DOT came back.");
      const drawn = sequence ? await drawSequence(reply) : await drawDot(reply.dot as string);
      const pathname = buildPrivatePath({ projectDbId: input.projectDbId, purpose: "source", targetId: "diagrams", random: crypto.randomBytes(12).toString("hex"), ext: "png" });
      const { url } = await putPrivateFile(pathname, drawn.png, "image/png");
      const file = await db.projectFile.create({
        data: {
          projectId: input.projectDbId,
          fileName: `Chapter ${input.chapter} figure.png`,
          fileUrl: url,
          fileSize: drawn.png.byteLength,
          fileType: "image/png",
          category: DIAGRAM_FILE_CATEGORY,
          uploaderRole: "SYSTEM",
          storage: "PRIVATE_BLOB",
          blobPathname: pathname,
          // The DOT is kept, so a figure can be redrawn or edited by hand later.
          extractedText: drawn.dot,
        },
        select: { id: true },
      });
      return { fileId: file.id, width: drawn.width, height: drawn.height };
    } catch (error) {
      if (!(error instanceof DotRejected) || attempt === DIAGRAM_ATTEMPTS) throw error;
      retryError = error.message;
    }
  }
  throw new Error("unreachable");
}

/**
 * Draws every structural figure placeholder in `text`. Never throws: a figure that
 * could not be drawn keeps its placeholder and is listed in `failed`.
 */
export async function drawFiguresInText(input: {
  projectDbId: string;
  title: string;
  chapter: number;
  text: string;
  /** Prefix for the usage-log step names (e.g. "p2" for part 2). */
  stepTag?: string;
}): Promise<DrawOutcome> {
  const all = figurePlaceholders(input.text, { evidenceOnly: await evidenceOnly(input.projectDbId, input.chapter) });
  const toDraw = [...new Map(all.filter((f) => f.kind === "diagram").map((f) => [f.placeholder, f])).values()];
  const outcome: DrawOutcome = { text: input.text, drawn: 0, failed: [], leftForSpecialist: all.filter((f) => f.kind === "evidence").length };
  if (!toDraw.length) return outcome;

  const results: ({ fileId: string; width: number; height: number } | { error: string })[] = [];
  for (let i = 0; i < toDraw.length; i += PARALLEL) {
    const batch = toDraw.slice(i, i + PARALLEL);
    const settled = await Promise.allSettled(
      batch.map((f, k) =>
        drawOne({
          projectDbId: input.projectDbId,
          title: input.title,
          chapter: input.chapter,
          description: f.description,
          context: contextAround(input.text, f.placeholder),
          stepTag: `${input.stepTag ? `${input.stepTag}_` : ""}${i + k + 1}`,
        }),
      ),
    );
    for (const s of settled) results.push(s.status === "fulfilled" ? s.value : { error: s.reason instanceof Error ? s.reason.message : String(s.reason) });
  }

  let text = input.text;
  toDraw.forEach((f, idx) => {
    const r = results[idx];
    if ("error" in r) {
      outcome.failed.push({ description: f.description, reason: r.error });
      return;
    }
    // The placeholder becomes the picture; anything else on its line (an inline caption) moves to the next line.
    text = text
      .split("\n")
      .map((line) => {
        if (!line.includes(f.placeholder)) return line;
        const rest = line.replace(f.placeholder, "").trim();
        return rest ? `${diagramImageLine(r.fileId, r)}\n${rest}` : diagramImageLine(r.fileId, r);
      })
      .join("\n");
    outcome.drawn++;
  });
  if (outcome.failed.length) console.warn(`[figures] chapter ${input.chapter}: ${outcome.failed.length} figure(s) not drawn:`, outcome.failed.map((f) => f.reason).join(" | "));
  outcome.text = text;
  return outcome;
}

/** The drawn diagrams a set of chapter texts names, keyed as their [IMAGE: …] lines name them. */
export async function loadDiagramMedia(texts: readonly string[]): Promise<Map<string, { data: Uint8Array; type: ImageType }>> {
  const ids = [...new Set(texts.flatMap(diagramIdsIn))];
  const media = new Map<string, { data: Uint8Array; type: ImageType }>();
  if (!ids.length) return media;
  const files = await db.projectFile.findMany({ where: { id: { in: ids }, category: DIAGRAM_FILE_CATEGORY }, select: { id: true, blobPathname: true } });
  await Promise.all(
    files.map(async (f) => {
      if (!f.blobPathname) return;
      const bytes = await readFileBytes(f.blobPathname, maxBytesFor("source")).catch(() => null);
      if (bytes) media.set(diagramKey(f.id), { data: bytes, type: "png" });
    }),
  );
  return media;
}

const figuresSecret = () => {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return s;
};
/** Signs a server-side "Draw the figures" request (the internal route; no session). */
export const signChapterFiguresToken = (projectDbId: string, chapter: number) =>
  crypto.createHmac("sha256", figuresSecret()).update(`chapter-figures:${projectDbId}:${chapter}`).digest("hex");

export function verifyChapterFiguresToken(projectDbId: string, chapter: number, token: string | null): boolean {
  if (!token) return false;
  const a = Buffer.from(signChapterFiguresToken(projectDbId, chapter));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class ChapterFiguresError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

/**
 * For a chapter already written: draws its remaining structural figures and replaces
 * its text compare-and-set (a chapter rewritten meanwhile is never overwritten). The
 * new text hash makes the orchestrator check the chapter again and the AI draft is
 * rebuilt from it.
 */
export async function drawCompletedChapterFigures(projectDbId: string, chapter: number): Promise<DrawOutcome> {
  const cp = await db.generationCheckpoint.findUnique({
    where: { projectId_chapterNumber: { projectId: projectDbId, chapterNumber: chapter } },
    select: { status: true, fullOutput: true, project: { select: { projectTitle: true } } },
  });
  if (!cp || cp.status !== "COMPLETED" || !cp.fullOutput) throw new ChapterFiguresError(`Chapter ${chapter} is not written yet.`);
  if (!figurePlaceholders(cp.fullOutput, { evidenceOnly: await evidenceOnly(projectDbId, chapter) }).some((f) => f.kind === "diagram")) {
    throw new ChapterFiguresError(`Chapter ${chapter} has no diagram left for HQ to draw. Screenshots and charts of results stay with the specialist.`);
  }
  const outcome = await drawFiguresInText({ projectDbId, title: cp.project.projectTitle ?? "the report", chapter, text: cp.fullOutput, stepTag: "redraw" });
  if (outcome.drawn === 0) return outcome;
  const wrote = await db.generationCheckpoint.updateMany({
    where: { projectId: projectDbId, chapterNumber: chapter, status: "COMPLETED", fullOutput: cp.fullOutput },
    data: { fullOutput: outcome.text, partialOutput: outcome.text, outputHash: chapterTextHash(outcome.text) },
  });
  if (wrote.count === 0) throw new ChapterFiguresError(`Chapter ${chapter} changed while its figures were drawn. Try again.`);
  await import("@/lib/services/chapter-review")
    .then((m) => m.ensureChapterDraft(projectDbId, chapter))
    .catch((error) => console.warn(`[figures] draft for chapter ${chapter} not rebuilt yet`, error instanceof Error ? error.message : error));
  await import("@/lib/generation/orchestrator")
    .then((m) => m.nudge(projectDbId))
    .catch(() => {});
  return outcome;
}

/** Setting key: the chapter text hash whose figures were last tried (so a figure that cannot be drawn is not retried every tick). */
const triedKey = (checkpointId: string) => `chapter_figures_tried:${checkpointId}`;

/**
 * The orchestrator, before a chapter's first check: draws its structural figures once
 * per text, so the check, the AI draft and the report all carry them. Returns true when
 * the text changed. Never throws.
 */
export async function drawFiguresBeforeCheck(projectDbId: string, chapter: number): Promise<boolean> {
  try {
    const cp = await db.generationCheckpoint.findUnique({
      where: { projectId_chapterNumber: { projectId: projectDbId, chapterNumber: chapter } },
      select: { id: true, status: true, fullOutput: true, project: { select: { projectTitle: true } } },
    });
    if (!cp || cp.status !== "COMPLETED" || !cp.fullOutput) return false;
    if (!figurePlaceholders(cp.fullOutput, { evidenceOnly: await evidenceOnly(projectDbId, chapter) }).some((f) => f.kind === "diagram")) return false;
    const hash = chapterTextHash(cp.fullOutput);
    const tried = await db.setting.findUnique({ where: { key: triedKey(cp.id) }, select: { value: true } });
    if (tried?.value === hash) return false;
    const outcome = await drawFiguresInText({ projectDbId, title: cp.project.projectTitle ?? "the report", chapter, text: cp.fullOutput });
    let changed = false;
    if (outcome.drawn > 0) {
      const wrote = await db.generationCheckpoint.updateMany({
        where: { id: cp.id, status: "COMPLETED", fullOutput: cp.fullOutput },
        data: { fullOutput: outcome.text, partialOutput: outcome.text, outputHash: chapterTextHash(outcome.text) },
      });
      changed = wrote.count > 0;
    }
    const after = changed ? chapterTextHash(outcome.text) : hash;
    await db.setting.upsert({ where: { key: triedKey(cp.id) }, create: { key: triedKey(cp.id), value: after }, update: { value: after } });
    return changed;
  } catch (error) {
    console.warn(`[figures] chapter ${chapter}: figures not drawn`, error instanceof Error ? error.message : error);
    return false;
  }
}
