/**
 * Writes the study's questionnaire from the approved objectives, or rewrites
 * it from the supervisor's corrections (9 Dec 2026). Opus 5.5
 * (SUPERVISOR_FACING_MODEL): the supervisor reads the instrument before any
 * chapter, the same reasoning that puts the aim and objectives on Opus. One
 * retry when the reply breaks the rules (validateContent), then it throws.
 */

import { callClaudeForJson, SUPERVISOR_FACING_MODEL } from "@/lib/anthropic";
import type { AiUsageContext } from "@/lib/ai-usage-log";
import { validateContent, QUESTIONNAIRE_LIMITS, DEFAULT_INSTRUCTION, DEFAULT_CLOSING } from "./rules";
import type { QuestionnaireContent, QuestionnaireStudy } from "./types";

export class QuestionnaireDraftError extends Error {}

export interface DraftContext extends QuestionnaireStudy {
  aim: string | null;
  format: "PRINTED" | "ONLINE";
  level: string | null;
  /** The client's own notes on the order (population, place, anything the supervisor said). */
  notes: string | null;
}

export interface ReviseContext extends DraftContext {
  current: QuestionnaireContent;
  /** The supervisor's corrections and the COO's notes, oldest first. */
  corrections: string[];
}

const L = QUESTIONNAIRE_LIMITS;

const ITEM = {
  type: "object",
  properties: {
    id: { type: "string", description: "Short stable id, letters and digits only (e.g. sex, age, k1). Keep an item's id when you keep the item." },
    text: { type: "string" },
    options: { type: "array", items: { type: "string" }, description: "CHOICE only: the boxes to tick. Empty for LIKERT and OPEN." },
  },
  required: ["id", "text", "options"],
};

const SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "QUESTIONNAIRE ON <the study's subject> ... (it is printed in capitals)." },
    note: { type: "string", description: "Abbreviations the items use, e.g. \"IPC stands for infection prevention and control.\" Empty when none." },
    instruction: { type: "string" },
    consent: {
      type: "object",
      properties: {
        address: { type: "array", items: { type: "string" }, description: "The student's address block, one line each, ending with commas and a full stop." },
        salutation: { type: "string" },
        body: { type: "array", items: { type: "string" }, description: "2 or 3 paragraphs." },
        signOff: { type: "string" },
        signatory: { type: "string" },
        consentHeading: { type: "string" },
        consentText: { type: "string" },
      },
      required: ["address", "salutation", "body", "signOff", "signatory", "consentHeading", "consentText"],
    },
    sections: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["CHOICE", "LIKERT", "OPEN"] },
          title: { type: "string" },
          instruction: { type: "string" },
          objectiveIndex: { type: ["integer", "null"], description: "LIKERT: the 0-based index of the objective this section measures. Null otherwise." },
          scale: {
            type: ["object", "null"],
            properties: { labels: { type: "array", items: { type: "string" } }, scores: { type: "array", items: { type: "integer" } } },
            required: ["labels", "scores"],
          },
          items: { type: "array", items: ITEM },
        },
        required: ["kind", "title", "instruction", "objectiveIndex", "scale", "items"],
      },
    },
    closing: { type: "string" },
  },
  required: ["title", "note", "instruction", "consent", "sections", "closing"],
} as const;

export const DRAFTER_TEXT = {
  tool: "Record the complete questionnaire.",
  system: [
    "You write research questionnaires for Nigerian undergraduate and postgraduate students. A supervisor will read this one line by line, so it must be one they approve on first reading.",
    "",
    "The layout is fixed:",
    "- A consent letter from the student to the respondent: the student's address block (department, faculty, university, state), \"Dear Respondent,\", a paragraph naming the student's level and department and the study's topic IN CAPITALS and where it is carried out, stating it is strictly for academic purposes, a paragraph that participation is voluntary, may be withdrawn at any time, and that answers are confidential and no name is required, then \"Thank you for your acceptance and co-operation.\", \"Yours faithfully,\" and the student's name.",
    `- Section A (kind CHOICE): the respondents' background, ${L.demographicItems.min} to ${L.demographicItems.max} tick-box questions relevant to THIS population (sex, age bands, qualification, years of experience, and so on), each with mutually exclusive options that cover every respondent.`,
    `- Then one LIKERT section per specific objective, in the objectives' order, each with objectiveIndex set, ${L.likertItems.min} to ${L.likertItems.max} statements (aim for 8 to 10) and an instruction line. Use the 4-point agreement scale Strongly Agree (4), Agree (3), Disagree (2), Strongly Disagree (1) for knowledge, attitude, perception and factor statements, and Always (4), Often (3), Sometimes (2), Never (1) for practice or frequency statements.`,
    "- Optionally one short OPEN section at the end (at most 3 questions), only if an objective genuinely needs the respondent's own words.",
    "",
    "Statement rules: one idea per statement; plain words the respondents use; no leading or loaded wording; no double negatives; specific to the study's place and population; written as statements the respondent agrees or disagrees with (or a practice they carry out), never as questions; a few knowledge statements may be deliberately false so knowledge can be measured. Every statement must measure its section's objective.",
    "Never name any company, website or service that helped write it. British spelling. No emojis.",
    "",
    "Reply only by calling the record_questionnaire tool.",
  ].join("\n"),
  retry: (problems: string[]) => `Your previous questionnaire broke these rules: ${problems.join(" ")} Write the whole questionnaire again, fixing them.`,
} as const;

function studyLines(ctx: DraftContext): string[] {
  return [
    `Topic: ${ctx.topic}`,
    ctx.aim ? `Aim: ${ctx.aim}` : "",
    "Specific objectives (0-based index in brackets):",
    ...ctx.objectives.map((o, i) => `[${i}] ${o}`),
    `Department: ${ctx.department}${ctx.faculty ? `, ${ctx.faculty}` : ""}`,
    ctx.university ? `University: ${ctx.university}` : "",
    ctx.level ? `Student's level: ${ctx.level}` : "",
    `Student's name (for the consent letter): ${ctx.studentName}`,
    `How respondents answer: ${ctx.format === "ONLINE" ? "an online form on their phones (keep statements short)" : "a printed questionnaire"}.`,
    ctx.notes ? `Notes from the client's order (population, place, supervisor's wishes):\n${ctx.notes.slice(0, 3000)}` : "",
    `Use "${DEFAULT_INSTRUCTION}" as the instruction and "${DEFAULT_CLOSING}" as the closing line unless the study needs otherwise.`,
  ].filter(Boolean);
}

export function draftUserPrompt(ctx: DraftContext): string {
  return [...studyLines(ctx), "", "Write the questionnaire."].join("\n");
}

export function reviseUserPrompt(ctx: ReviseContext): string {
  return [
    ...studyLines(ctx),
    "",
    "The current questionnaire (JSON):",
    JSON.stringify(ctx.current),
    "",
    "Corrections to make (from the supervisor or the reviewer):",
    ...ctx.corrections.map((c, i) => `${i + 1}. ${c}`),
    "",
    "Rewrite the questionnaire making every correction. Change nothing the corrections do not ask for, and keep each unchanged item's id.",
  ].join("\n");
}

const OPUS_CALL = { model: SUPERVISOR_FACING_MODEL, effort: "medium", maxTokens: 16_000, timeoutMs: 170_000, cacheSystem: true } as const;

async function write(user0: string, ctx: DraftContext, usage: AiUsageContext): Promise<QuestionnaireContent> {
  let user = user0;
  let last: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await callClaudeForJson<unknown>({
      system: DRAFTER_TEXT.system,
      user,
      toolName: "record_questionnaire",
      toolDescription: DRAFTER_TEXT.tool,
      inputSchema: SCHEMA as unknown as Record<string, unknown>,
      ...OPUS_CALL,
      usage: { ...usage, step: attempt === 1 ? usage.step : `${usage.step}_retry` },
    });
    const check = validateContent(reply, { objectives: ctx.objectives });
    if (check.ok) return check.content;
    console.warn(`[questionnaire] attempt ${attempt} broke the rules:`, check.problems.join(" "));
    last = check.problems;
    user = `${user0}\n\n${DRAFTER_TEXT.retry(check.problems)}`;
  }
  throw new QuestionnaireDraftError(`The questionnaire broke the rules twice: ${last.join(" ")}`);
}

export function draftQuestionnaire(ctx: DraftContext, usage: AiUsageContext): Promise<QuestionnaireContent> {
  return write(draftUserPrompt(ctx), ctx, usage);
}

export function reviseQuestionnaire(ctx: ReviseContext, usage: AiUsageContext): Promise<QuestionnaireContent> {
  return write(reviseUserPrompt(ctx), ctx, usage);
}
