/**
 * The approved questionnaire as the chapters read it, pure
 * (npm run check:questionnaire). Chapter 1 summarises the instrument, Chapter 3
 * describes it, Chapter 4 analyses exactly its items in its order. The prompt
 * .docx files are never edited: this text arrives as its own part of the prompt.
 */

import type { QuestionnaireFormatName } from "./copy";
import { itemCounts } from "./rules";
import type { QuestionnaireContent } from "./types";

export function questionnairePromptText(content: QuestionnaireContent, format: QuestionnaireFormatName, objectives: string[]): string {
  const counts = itemCounts(content);
  const lines: string[] = [
    `Title: ${content.title}`,
    `Administered: ${format === "ONLINE" ? "as an online form the respondents filled in on their phones" : "as a printed questionnaire handed to respondents"}.`,
    `Structure: ${counts.sections} sections, ${counts.items} items, of which ${counts.scored} are scored statements.`,
    `It opens with an informed consent letter (Annexure 1); the questionnaire itself is Annexure 2.`,
    "",
  ];
  for (const s of content.sections) {
    const measures =
      s.kind === "LIKERT" && s.objectiveIndex !== null && objectives[s.objectiveIndex]
        ? ` (measures objective ${s.objectiveIndex + 1}: ${objectives[s.objectiveIndex]})`
        : "";
    lines.push(`SECTION ${s.letter}: ${s.title.toUpperCase()}${measures}`);
    if (s.kind === "LIKERT" && s.scale) {
      lines.push(`Scale: ${s.scale.labels.map((l, i) => `${l} (${s.scale!.scores[i]})`).join(", ")}.`);
    }
    s.items.forEach((it, i) => {
      lines.push(`${s.letter}${i + 1}. ${it.text}${s.kind === "CHOICE" ? ` [${it.options.join(" / ")}]` : ""}`);
    });
    lines.push("");
  }
  return lines.join("\n").trim();
}

/** What each chapter must do with it (a LOADER_TEXT note). */
export const QUESTIONNAIRE_CHAPTER_NOTE: Record<1 | 3 | 4, string> = {
  1: "The study's questionnaire is given below, exactly as the supervisor approved it. Where this chapter outlines the methodology or scope, describe this instrument (its sections and what each measures). Do not invent a different instrument.",
  3: "The study's questionnaire is given below, exactly as the supervisor approved it. The research instrument section must describe THIS questionnaire: its title, its sections in order, the number of items in each, the response scale and its scores, and that it opens with an informed consent letter (Annexure 1) with the questionnaire as Annexure 2. Validity and reliability must refer to this instrument. Never describe items it does not contain.",
  4: "The study's questionnaire is given below, exactly as the supervisor approved it. Present the results section by section in the questionnaire's own order: Section A as the respondents' background, then one table per scored section with each statement as it appears, answering the objective that section measures. Never report an item the questionnaire does not contain.",
};
