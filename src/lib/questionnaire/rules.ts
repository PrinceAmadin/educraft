/**
 * The questionnaire's rules, pure (npm run check:questionnaire). The
 * validateDataForm idiom: normalise what can be normalised (ids, letters,
 * whitespace, the scale's scores), refuse in plain English what cannot.
 */

import type {
  QuestionnaireContent,
  QuestionnaireItem,
  QuestionnaireScale,
  QuestionnaireSection,
  QuestionnaireSectionKind,
  QuestionnaireStudy,
} from "./types";

export const QUESTIONNAIRE_LIMITS = {
  demographicItems: { min: 3, max: 10 },
  choiceOptions: { min: 2, max: 8 },
  likertItems: { min: 5, max: 15 },
  openItems: { max: 5 },
  scalePoints: [4, 5],
  totalItems: 80,
  itemChars: 400,
  titleChars: 400,
} as const;

/** The two scales a Nigerian undergraduate instrument uses most (Cynthia's report). */
export const AGREEMENT_SCALE: QuestionnaireScale = {
  labels: ["Strongly Agree", "Agree", "Disagree", "Strongly Disagree"],
  scores: [4, 3, 2, 1],
};
export const FREQUENCY_SCALE: QuestionnaireScale = {
  labels: ["Always", "Often", "Sometimes", "Never"],
  scores: [4, 3, 2, 1],
};

export const DEFAULT_INSTRUCTION = "Please tick (✓) the option that applies to you or that you consider most correct. Do not write your name.";
export const DEFAULT_CLOSING = "THANK YOU FOR YOUR TIME AND CO-OPERATION.";

/**
 * The same instructions read on a phone: "tick (✓)" becomes "select", and
 * "Do not write your name" goes (there is nowhere to write it). Printed text
 * is untouched; the content itself is never rewritten, only what is shown.
 */
export function onlineWording(text: string): string {
  const keepCase = (word: string, repl: string) => (word[0] === word[0].toUpperCase() ? repl[0].toUpperCase() + repl.slice(1) : repl);
  return text
    .replace(/\s*Do not write your name[^.]*\.?/gi, "")
    .replace(/\b(tick)\s*\(\s*✓\s*\)/gi, (_m, w: string) => keepCase(w, "select"))
    .replace(/\b(ticking)\b/gi, (_m, w: string) => keepCase(w, "selecting"))
    .replace(/\b(tick)\b/gi, (_m, w: string) => keepCase(w, "select"))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function wordingFor(text: string, format: "PRINTED" | "ONLINE" | "CLIENT_SUPPLIED"): string {
  return format === "ONLINE" ? onlineWording(text) : text;
}

const KINDS: QuestionnaireSectionKind[] = ["CHOICE", "LIKERT", "OPEN"];

/** Leading or loaded wording a supervisor strikes out at once. */
const LEADING = /\b(don'?t you (agree|think)|wouldn'?t you|isn'?t it true|surely|obviously|everyone knows)\b/i;
/** Never in front of a respondent or a supervisor (Rule 4: no automation shown to clients). */
const HOUSE_NAME = /edu\s*craft/i;

function clean(v: unknown, max = 2000): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanList(v: unknown, max = 400): string[] {
  return Array.isArray(v) ? v.map((x) => clean(x, max)).filter(Boolean) : [];
}

export function sectionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

function normaliseScale(raw: unknown): QuestionnaireScale | null {
  const r = (raw ?? null) as { labels?: unknown; scores?: unknown } | null;
  if (!r) return null;
  const labels = cleanList(r.labels, 60);
  if (labels.length === 0) return null;
  const given = Array.isArray(r.scores) ? r.scores.map((n) => Number(n)) : [];
  // Scores run from the number of points down to 1 unless a whole, distinct set was given.
  const valid = given.length === labels.length && given.every((n) => Number.isInteger(n)) && new Set(given).size === given.length;
  return { labels, scores: valid ? given : labels.map((_, i) => labels.length - i) };
}

/** Turns whatever came in (Claude's reply, the editor's JSON) into the stored shape. Pure. */
export function normaliseContent(raw: unknown): QuestionnaireContent {
  const r = (raw ?? {}) as Record<string, unknown>;
  const c = (r.consent ?? {}) as Record<string, unknown>;
  const rawSections = Array.isArray(r.sections) ? r.sections : [];
  const usedItemIds = new Set<string>();
  const sections: QuestionnaireSection[] = rawSections.map((s, si) => {
    const sec = (s ?? {}) as Record<string, unknown>;
    const kind = KINDS.includes(sec.kind as QuestionnaireSectionKind) ? (sec.kind as QuestionnaireSectionKind) : "LIKERT";
    const letter = sectionLetter(si);
    const rawItems = Array.isArray(sec.items) ? sec.items : [];
    const items: QuestionnaireItem[] = rawItems
      .map((it, ii) => {
        const item = (it ?? {}) as Record<string, unknown>;
        let id = clean(item.id, 40).replace(/[^A-Za-z0-9_-]/g, "");
        if (!id || usedItemIds.has(id)) id = `${letter}${ii + 1}`;
        while (usedItemIds.has(id)) id = `${id}x`;
        usedItemIds.add(id);
        return { id, text: clean(item.text, QUESTIONNAIRE_LIMITS.itemChars), options: kind === "CHOICE" ? cleanList(item.options, 80) : [] };
      })
      .filter((it) => it.text);
    const objectiveIndex = kind === "LIKERT" && Number.isInteger(Number(sec.objectiveIndex)) && sec.objectiveIndex !== null ? Number(sec.objectiveIndex) : null;
    return {
      id: `s${si + 1}`,
      letter,
      // The printed form says "SECTION A:" itself; a title that repeats it would print it twice.
      title: clean(sec.title, 200).replace(/^section\s+[a-z0-9]{1,3}\s*[:.\-\u2013\u2014]\s*/i, ""),
      instruction: clean(sec.instruction, 400),
      kind,
      objectiveIndex,
      scale: kind === "LIKERT" ? normaliseScale(sec.scale) ?? AGREEMENT_SCALE : null,
      items,
    };
  });
  return {
    title: clean(r.title, QUESTIONNAIRE_LIMITS.titleChars),
    note: clean(r.note, 600),
    instruction: clean(r.instruction, 400) || DEFAULT_INSTRUCTION,
    consent: {
      address: cleanList(c.address, 160).slice(0, 6),
      salutation: clean(c.salutation, 80) || "Dear Respondent,",
      body: cleanList(c.body, 1500).slice(0, 6),
      signOff: clean(c.signOff, 80) || "Yours faithfully,",
      signatory: clean(c.signatory, 160),
      consentHeading: clean(c.consentHeading, 120) || "Consent of Respondent",
      consentText: clean(c.consentText, 600) || "I have read the information above and I voluntarily agree to take part in this study.",
    },
    sections,
    closing: clean(r.closing, 200) || DEFAULT_CLOSING,
  };
}

export type ContentCheck = { ok: true; content: QuestionnaireContent } | { ok: false; content: QuestionnaireContent; problems: string[] };

/**
 * Normalises, then checks. `study` gives the objectives every scored section
 * must cover; without it (a hand edit with no approved objectives) the
 * objective rule is skipped. Pure.
 */
export function validateContent(raw: unknown, study: Pick<QuestionnaireStudy, "objectives"> | null): ContentCheck {
  const content = normaliseContent(raw);
  const L = QUESTIONNAIRE_LIMITS;
  const problems: string[] = [];

  if (!content.title) problems.push("Give the questionnaire a title.");
  if (content.consent.body.length === 0) problems.push("Write the consent letter to the respondent.");
  if (!content.consent.signatory) problems.push("Put the student's name under the consent letter.");
  if (content.sections.length === 0) problems.push("Add the questionnaire's sections.");

  const first = content.sections[0];
  if (first && first.kind !== "CHOICE") problems.push("Section A must be the respondents' background (tick-box questions).");

  let total = 0;
  let openSections = 0;
  for (const s of content.sections) {
    const name = `Section ${s.letter}`;
    total += s.items.length;
    if (!s.title) problems.push(`${name} needs a title.`);
    if (s.kind === "CHOICE") {
      const n = s.items.length;
      if (s === first && (n < L.demographicItems.min || n > L.demographicItems.max)) {
        problems.push(`${name} should ask ${L.demographicItems.min} to ${L.demographicItems.max} background questions (it has ${n}).`);
      } else if (n === 0) problems.push(`${name} has no questions.`);
      for (const [i, it] of s.items.entries()) {
        if (it.options.length < L.choiceOptions.min || it.options.length > L.choiceOptions.max) {
          problems.push(`${name}, question ${i + 1}: give ${L.choiceOptions.min} to ${L.choiceOptions.max} options to tick.`);
        }
        if (new Set(it.options.map((o) => o.toLowerCase())).size !== it.options.length) problems.push(`${name}, question ${i + 1}: an option is repeated.`);
      }
    } else if (s.kind === "LIKERT") {
      if (s.items.length < L.likertItems.min || s.items.length > L.likertItems.max) {
        problems.push(`${name} should have ${L.likertItems.min} to ${L.likertItems.max} statements (it has ${s.items.length}).`);
      }
      const points = s.scale?.labels.length ?? 0;
      if (!(L.scalePoints as readonly number[]).includes(points)) problems.push(`${name}: use a 4-point or 5-point scale.`);
      if (!s.instruction) problems.push(`${name} needs an instruction line telling the respondent how to answer.`);
    } else {
      openSections += 1;
      if (s.items.length === 0 || s.items.length > L.openItems.max) problems.push(`${name}: ask 1 to ${L.openItems.max} open questions.`);
    }
    const texts = s.items.map((it) => it.text.toLowerCase());
    if (new Set(texts).size !== texts.length) problems.push(`${name} repeats a question.`);
    for (const [i, it] of s.items.entries()) {
      if (LEADING.test(it.text)) problems.push(`${name}, item ${i + 1} leads the respondent ("${it.text.slice(0, 60)}"); word it neutrally.`);
    }
  }
  if (openSections > 1) problems.push("Keep open questions to one section.");
  if (total > L.totalItems) problems.push(`The questionnaire has ${total} items; keep it under ${L.totalItems} so respondents finish it.`);

  if (study && study.objectives.length > 0) {
    const likert = content.sections.filter((s) => s.kind === "LIKERT");
    for (const s of likert) {
      if (s.objectiveIndex === null || s.objectiveIndex < 0 || s.objectiveIndex >= study.objectives.length) {
        problems.push(`Section ${s.letter} must say which objective it measures.`);
      }
    }
    study.objectives.forEach((_, i) => {
      if (!likert.some((s) => s.objectiveIndex === i)) problems.push(`No section measures objective ${i + 1}.`);
    });
  }

  const everything = JSON.stringify(content);
  if (HOUSE_NAME.test(everything)) problems.push("The questionnaire must not name the company that wrote it.");

  return problems.length ? { ok: false, content, problems } : { ok: true, content };
}

/** Item count by kind, for the card and the chapter text. */
export function itemCounts(content: QuestionnaireContent): { sections: number; items: number; scored: number } {
  let items = 0;
  let scored = 0;
  for (const s of content.sections) {
    items += s.items.length;
    if (s.kind === "LIKERT") scored += s.items.length;
  }
  return { sections: content.sections.length, items, scored };
}
