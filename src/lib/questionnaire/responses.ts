/**
 * The online form's answers, pure (npm run check:questionnaire): checking one
 * respondent's answers, and turning every response into the data sheet the
 * Mode 2 data step reads (one row per respondent, one column per item, a
 * Likert answer as its score, a tick as its label) plus a codebook.
 */

import type { QuestionnaireContent } from "./types";

export type ResponseAnswers = Record<string, string | number>;

export type ResponseCheck = { ok: true; answers: ResponseAnswers } | { ok: false; problems: string[] };

/**
 * Every CHOICE and LIKERT item must be answered with one of its own options or
 * scores; open questions are optional and capped. Unknown keys are dropped. Pure.
 */
export function validateResponse(content: QuestionnaireContent, raw: Record<string, unknown>): ResponseCheck {
  const answers: ResponseAnswers = {};
  const problems: string[] = [];
  for (const s of content.sections) {
    s.items.forEach((it, i) => {
      const v = raw[it.id];
      const label = `Section ${s.letter}, question ${i + 1}`;
      if (s.kind === "OPEN") {
        const text = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 1000) : "";
        if (text) answers[it.id] = text;
        return;
      }
      if (s.kind === "CHOICE") {
        if (typeof v !== "string" || !it.options.includes(v)) problems.push(`${label}: tick one option.`);
        else answers[it.id] = v;
        return;
      }
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!s.scale || !s.scale.scores.includes(n)) problems.push(`${label}: pick one answer.`);
      else answers[it.id] = n;
    });
  }
  return problems.length ? { ok: false, problems } : { ok: true, answers };
}

export interface DataColumn {
  /** Short variable name SPSS accepts: A1, B3 ... */
  code: string;
  itemId: string;
  question: string;
  /** "1 = Strongly Disagree; ... 4 = Strongly Agree", or the options, or "Free text". */
  values: string;
}

export interface DataSheet {
  columns: DataColumn[];
  /** Header row first: "Respondent", "Submitted", then the codes. */
  rows: (string | number)[][];
}

/** Builds the sheet from the version's content and its responses (oldest first). Pure. */
export function buildDataSheet(content: QuestionnaireContent, responses: { answers: unknown; submittedAt: Date }[]): DataSheet {
  const columns: DataColumn[] = [];
  for (const s of content.sections) {
    s.items.forEach((it, i) => {
      const values =
        s.kind === "LIKERT" && s.scale
          ? s.scale.labels.map((l, k) => `${s.scale!.scores[k]} = ${l}`).join("; ")
          : s.kind === "CHOICE"
            ? it.options.join("; ")
            : "Free text";
      columns.push({ code: `${s.letter}${i + 1}`, itemId: it.id, question: it.text, values });
    });
  }
  const header: (string | number)[] = ["Respondent", "Submitted", ...columns.map((c) => c.code)];
  const rows = responses.map((r, i) => {
    const a = (r.answers ?? {}) as Record<string, unknown>;
    return [i + 1, r.submittedAt.toISOString().slice(0, 16).replace("T", " "), ...columns.map((c) => {
      const v = a[c.itemId];
      return typeof v === "number" || typeof v === "string" ? v : "";
    })];
  });
  return { columns, rows: [header, ...rows] };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The sheet as CSV text: what the chapters read as the data's extracted text. Pure. */
export function dataSheetCsv(sheet: DataSheet): string {
  const body = sheet.rows.map((r) => r.map(csvCell).join(",")).join("\n");
  const codebook = [["Code", "Question", "Values"], ...sheet.columns.map((c) => [c.code, c.question, c.values])].map((r) => r.map(csvCell).join(",")).join("\n");
  return `${body}\n\nCODEBOOK\n${codebook}\n`;
}

export interface ItemSummary {
  code: string;
  text: string;
  kind: "CHOICE" | "LIKERT" | "OPEN";
  /** Every option or scale point, in the questionnaire's order, with how many chose it. */
  counts: { label: string; n: number }[];
  /** Likert only: the mean score of those who answered, two decimals. */
  mean: number | null;
  /** Open questions only: the latest answers, newest first (at most five). */
  texts: string[];
  answered: number;
}

export interface ResponseSummary {
  total: number;
  sections: { letter: string; title: string; items: ItemSummary[] }[];
}

/** What the responses so far say, question by question (oldest first in). Pure. */
export function summariseResponses(content: QuestionnaireContent, responses: { answers: unknown }[]): ResponseSummary {
  const all = responses.map((r) => (r.answers ?? {}) as Record<string, unknown>);
  return {
    total: responses.length,
    sections: content.sections.map((s) => ({
      letter: s.letter,
      title: s.title,
      items: s.items.map((it, i) => {
        const given = all.map((a) => a[it.id]).filter((v) => v !== undefined && v !== null && v !== "");
        const base = { code: `${s.letter}${i + 1}`, text: it.text, kind: s.kind, answered: given.length };
        if (s.kind === "LIKERT" && s.scale) {
          const nums = given.filter((v): v is number => typeof v === "number");
          const counts = s.scale.labels.map((label, k) => ({ label, n: nums.filter((v) => v === s.scale!.scores[k]).length }));
          const mean = nums.length ? Math.round((nums.reduce((t, v) => t + v, 0) / nums.length) * 100) / 100 : null;
          return { ...base, counts, mean, texts: [] };
        }
        if (s.kind === "CHOICE") {
          return { ...base, counts: it.options.map((label) => ({ label, n: given.filter((v) => v === label).length })), mean: null, texts: [] };
        }
        const texts = given.filter((v): v is string => typeof v === "string").reverse().slice(0, 5);
        return { ...base, counts: [], mean: null, texts };
      }),
    })),
  };
}
