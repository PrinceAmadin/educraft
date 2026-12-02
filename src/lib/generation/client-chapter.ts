/**
 * Step 4 of "understand the client's material" (2 Dec 2026): a chapter the
 * client already wrote is the chapter's starting text, not something the AI
 * writes again.
 *
 * When the orchestrator reaches a chapter whose confirmed client file exists
 * (one chapter per Word file, clientChapterFiles), it imports it instead of
 * generating: the file is read with the chapter reader (headings, footnotes,
 * tables, equations), pictures become figure placeholders (the specialist puts
 * them back), and the text is saved as the chapter's COMPLETED checkpoint with
 * clientFileId set. From there it is a chapter like any other: the chapter
 * check runs on it, a surgical repair may fix it in place, and its draft goes
 * to the specialist (founder: a passing client chapter still goes to them). It
 * is never rewritten automatically (rewriteBar): only the COO's Rework, which
 * keeps the client's text as its base (GENERATION_TEXT.reworkIntro).
 *
 * The free voice scan's rate of banned constructions per 1,000 words is kept
 * (clientVoiceRate); at REWORK_SUGGEST_RATE or more the card suggests Rework
 * (founder: the scan suggests, the COO decides).
 */

import { db } from "@/lib/db";
import { readChapterDocx } from "@/lib/assembly/read-chapter-docx";
import { chapterTextHash } from "@/lib/quality/chapter-hash";
import { scanChapterVoice } from "@/lib/screening/final-practical";
import { lockProjectRow } from "@/lib/generation/generation-state";
import { clientChapterMap, clientFileBytes } from "@/lib/services/client-material";
import { voiceRate } from "@/lib/client-material/rules";

export class ClientChapterImportError extends Error {}

/** Shorter than this, the file is not a chapter to start from (a cover page, an outline). */
const MIN_WORDS = 300;

/** An [IMAGE: key | WxH] line from the reader becomes a placeholder: the import keeps no picture files. */
export function withoutPictures(markup: string): { text: string; pictures: number } {
  let pictures = 0;
  const text = markup.replace(/^\[IMAGE:[^\]\n]*\]\s*$/gm, () => {
    pictures++;
    return "[FIGURE PLACEHOLDER]";
  });
  return { text, pictures };
}

const wordsOf = (s: string) => s.replace(/\[[^\]\n]*\]/g, " ").split(/\s+/).filter(Boolean).length;

/**
 * Imports the client's own file for this chapter as its COMPLETED text.
 * Refuses (ClientChapterImportError) when there is no confirmed file for the
 * chapter, it cannot be opened or read, it is too short, or the chapter already
 * has a text; the orchestrator then writes the chapter itself.
 */
export async function importClientChapter(projectDbId: string, chapter: number): Promise<{ checkpointId: string; words: number; voiceRate: number; pictures: number }> {
  const map = await clientChapterMap(projectDbId);
  const fileId = map.get(chapter);
  if (!fileId) throw new ClientChapterImportError(`No confirmed client file starts Chapter ${chapter}.`);
  const file = await clientFileBytes(projectDbId, fileId);
  if (!file) throw new ClientChapterImportError(`The client's file for Chapter ${chapter} could not be opened.`);

  let markup: string;
  try {
    markup = (await readChapterDocx(file.bytes, { chapter })).markup;
  } catch (error) {
    throw new ClientChapterImportError(`The client's file for Chapter ${chapter} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { text, pictures } = withoutPictures(markup.trim());
  const words = wordsOf(text);
  if (words < MIN_WORDS) throw new ClientChapterImportError(`The client's file for Chapter ${chapter} has only ${words} words: it is not a chapter to start from.`);
  const voice = scanChapterVoice(text);
  const rate = voiceRate(voice.total, words);
  const now = new Date();

  const row = await db.$transaction(async (tx) => {
    await lockProjectRow(tx, projectDbId);
    const existing = await tx.generationCheckpoint.findUnique({ where: { projectId_chapterNumber: { projectId: projectDbId, chapterNumber: chapter } }, select: { id: true } });
    if (existing) throw new ClientChapterImportError(`Chapter ${chapter} already has a text.`);
    return tx.generationCheckpoint.create({
      data: {
        projectId: projectDbId,
        chapterNumber: chapter,
        status: "COMPLETED",
        progressPercent: 100,
        promptText: "",
        briefText: `Imported from the client's own file: ${file.fileName}.`,
        promptMeta: { source: "client", fileId, fileName: file.fileName, pictures },
        fullOutput: text,
        outputHash: chapterTextHash(text),
        clientFileId: fileId,
        clientVoiceRate: rate,
        startedAt: now,
        completedAt: now,
        lastProgressAt: now,
      },
      select: { id: true },
    });
  });
  return { checkpointId: row.id, words, voiceRate: rate, pictures };
}
