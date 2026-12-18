import sharp from "sharp";
import { callClaudeForJson, SUPERVISOR_FACING_MODEL, type ClaudeAttachmentBlock } from "@/lib/anthropic";
import type { PaperRun } from "@prisma/client";
import { paperMedia } from "./paper-source";
import {
  FINDINGS_SCHEMA,
  INSIGHTS_TEXT,
  PICTURE_SCHEMA,
  pictureLines,
  readFindings,
  readPictureLabels,
  type PaperInsights,
} from "./insight-rules";

/**
 * HQ's reading of the report before a paper is planned (18 Dec 2026, after EC-00069): the planner had only
 * the captions, so it carried a console printout and an app screen and left the strongest results out.
 *   pictures   each of the report's pictures looked at once (Haiku), labelled by kind and evidence value;
 *   findings   Opus ranks the report's findings by strength, so the plan must carry the strongest.
 * Stored on the run (PaperRun.insights) and frozen there, like the report text.
 */
const LOOK_MODEL = "claude-haiku-5-5";
const BATCH = 6;

const stepOf = (run: PaperRun, s: string) => ({ projectId: run.projectId, subsystem: "publication", step: `paper${run.paperNumber}_${s}` });

/** Step 1: every picture of the report looked at once (Haiku). */
export async function lookAtPictures(run: PaperRun): Promise<PaperInsights["pictures"]> {
  const lines = run.sourceKind === "TEXT" ? pictureLines(run.sourceText) : [];
  const pictures: PaperInsights["pictures"] = [];
  if (!lines.length) return pictures;
  const media = await paperMedia(run.sourceRef, lines.map((l) => l.marker).join("\n")).catch(() => new Map());
  const ready: { line: (typeof lines)[number]; jpeg: Buffer }[] = [];
  for (const line of lines) {
    const m = media.get(line.key);
    if (!m) continue;
    try {
      ready.push({ line, jpeg: await sharp(Buffer.from(m.data)).resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 72 }).toBuffer() });
    } catch {
      // a picture that cannot be read is simply not offered
    }
  }
  for (let i = 0; i < ready.length; i += BATCH) {
    const batch = ready.slice(i, i + BATCH);
    const reply = await callClaudeForJson<unknown>({
      system: INSIGHTS_TEXT.pictureSystem,
      user: INSIGHTS_TEXT.pictureUser(batch.map((b) => b.line.caption)),
      attachments: batch.map((b): ClaudeAttachmentBlock => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b.jpeg.toString("base64") } })),
      toolName: "record_pictures",
      toolDescription: "What each picture is, and how much evidence it carries.",
      inputSchema: PICTURE_SCHEMA as unknown as Record<string, unknown>,
      model: LOOK_MODEL,
      maxTokens: 2500,
      timeoutMs: 90_000,
      usage: stepOf(run, "pictures"),
    });
    pictures.push(...readPictureLabels(reply, batch.map((b) => b.line)));
  }
  return pictures;
}

/** Step 2: Opus reads the report as a reviewer would, with the pictures' labels beside their captions. */
export async function rankFindings(run: PaperRun, pictures: PaperInsights["pictures"]): Promise<Pick<PaperInsights, "contribution" | "findings">> {
  const raw = await callClaudeForJson<unknown>({
    system: INSIGHTS_TEXT.findingsSystem,
    user: INSIGHTS_TEXT.findingsUser(run.sourceText, pictures),
    toolName: "record_findings",
    toolDescription: "The report's contribution and its findings, strongest first.",
    inputSchema: FINDINGS_SCHEMA as unknown as Record<string, unknown>,
    model: SUPERVISOR_FACING_MODEL,
    maxTokens: 6000,
    timeoutMs: 240_000,
    usage: stepOf(run, "findings"),
  });
  return readFindings(raw, pictures);
}
