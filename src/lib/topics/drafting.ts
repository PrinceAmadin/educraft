/**
 * The topic package's two Claude calls, as pure text, schemas and checks:
 *   1. TOPICS: six candidate titles for the student's department and interest,
 *      each with a reason and a short literature query; code then counts the
 *      literature on OpenAlex and keeps the best three (pickTopics).
 *   2. QUESTIONS: one research question per approved objective, for the page.
 * The aim and objectives themselves come from the existing Opus drafter
 * (objectives-drafter.ts), so the page is the same standard a report uses.
 *
 * Every sentence sent to Claude is here, for the founder to review.
 * Pure: no DB, no network. Proved by `npm run check:topics`.
 */

import { MIN_WORKS_FOR_TOPIC, TOPICS_PER_ROUND, TOPIC_CANDIDATES } from "./rules";

export const TOPIC_DRAFT_TEXT = {
  system:
    "You are a senior lecturer at a Nigerian university who helps final year students choose a project topic their supervisor will approve.\n\n" +
    "A good topic:\n" +
    "- is specific: it names what is studied, where (a Nigerian state, city, institution or industry where that fits) and, when it helps, the period;\n" +
    "- can be finished by one undergraduate in one semester with the data or tools a Nigerian student can actually reach;\n" +
    "- fits the student's department and the way they said they will collect their information;\n" +
    "- has published literature to review, so Chapter Two can be written from real sources;\n" +
    "- is phrased the way Nigerian supervisors expect a project title: a noun phrase, not a question, no colon unless a case study follows it.\n\n" +
    "Avoid: topics so broad they need a national survey; topics that need equipment, money or access a student will not have; topics the student said their supervisor turned down; clichés every department has seen many times; anything unethical or unsafe to study.\n\n" +
    `Write ${TOPIC_CANDIDATES} different candidates, best first. Make them genuinely different from each other (different angle, setting or method), not one topic reworded.`,
  user: (input: TopicDraftInput): string =>
    [
      `DEPARTMENT: ${input.department}`,
      input.faculty ? `FACULTY: ${input.faculty}` : null,
      `LEVEL: ${input.levelLabel}`,
      input.university ? `UNIVERSITY: ${input.university}` : null,
      `HOW THEY WILL COLLECT INFORMATION: ${input.methodLabel}`,
      `WHAT THE STUDENT WANTS TO RESEARCH (their own words):\n${input.interest}`,
      input.supervisorNotes ? `WHAT THEIR SUPERVISOR HAS SAID (their own words):\n${input.supervisorNotes}` : null,
      input.avoid.length > 0
        ? `ALREADY OFFERED OR TURNED DOWN — do not repeat these or reword them:\n${input.avoid.map((t) => `- ${t}`).join("\n")}`
        : null,
      "For each candidate give: the title; one sentence (at most 40 words) the student reads, saying why this topic is a good choice for them; and a 2-5 word search phrase that would find the published literature on it (plain words, no quotation marks).",
    ]
      .filter(Boolean)
      .join("\n\n"),
  toolName: "record_topics",
  toolDescription: "Record the candidate project topics, best first.",
  questionsSystem:
    "You write the research questions for a Nigerian final year project's topic approval page. Write exactly one research question for each objective, in the same order. Each question asks what its objective will find out, in plain academic English, begins with a question word (What, How, To what extent, Which, Is there, Does), ends with a question mark, and adds nothing the objective does not cover.",
  questionsUser: (title: string, objectives: string[]): string =>
    `PROJECT TITLE: ${title}\n\nOBJECTIVES:\n${objectives.map((o, i) => `${i + 1}. ${o}`).join("\n")}`,
  questionsToolName: "record_research_questions",
  questionsToolDescription: "Record one research question per objective, in order.",
} as const;

export interface TopicDraftInput {
  department: string;
  faculty: string | null;
  levelLabel: string;
  university: string | null;
  methodLabel: string;
  interest: string;
  supervisorNotes: string | null;
  /** Titles already offered in earlier rounds, or turned down. */
  avoid: string[];
}

export const TOPICS_TOOL_SCHEMA = {
  type: "object",
  properties: {
    topics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          reason: { type: "string" },
          searchPhrase: { type: "string" },
        },
        required: ["title", "reason", "searchPhrase"],
      },
    },
  },
  required: ["topics"],
} as const;

export const QUESTIONS_TOOL_SCHEMA = {
  type: "object",
  properties: { questions: { type: "array", items: { type: "string" } } },
  required: ["questions"],
} as const;

export interface TopicCandidate {
  title: string;
  reason: string;
  searchPhrase: string;
}

export const TOPIC_TITLE_MAX = 220;
export const TOPIC_REASON_MAX = 320;

/** Tidies one title: one line, no trailing full stop, no surrounding quotes. */
export function tidyTitle(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\.$/, "")
    .trim();
}

/** Lower-case words, for comparing two titles. */
function words(t: string): Set<string> {
  return new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3));
}

/** Two titles say the same thing when 70% of the shorter one's words are in the other. */
export function sameTopic(a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  const small = wa.size <= wb.size ? wa : wb;
  const big = wa.size <= wb.size ? wb : wa;
  if (small.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let shared = 0;
  for (const w of small) if (big.has(w)) shared += 1;
  return shared / small.size >= 0.7;
}

/**
 * Reads the model's reply into usable candidates: tidied, the right size, no
 * repeats of each other or of a title already offered or turned down.
 */
export function readCandidates(raw: unknown, avoid: string[]): TopicCandidate[] {
  const list = Array.isArray((raw as { topics?: unknown })?.topics) ? ((raw as { topics: unknown[] }).topics as unknown[]) : [];
  const out: TopicCandidate[] = [];
  for (const item of list) {
    const r = item as Partial<TopicCandidate>;
    if (typeof r.title !== "string" || typeof r.reason !== "string" || typeof r.searchPhrase !== "string") continue;
    const title = tidyTitle(r.title);
    const reason = r.reason.replace(/\s+/g, " ").trim();
    const searchPhrase = r.searchPhrase.replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
    const wordCount = title.split(" ").length;
    if (wordCount < 5 || title.length > TOPIC_TITLE_MAX) continue;
    if (reason.length < 15 || reason.length > TOPIC_REASON_MAX) continue;
    if (searchPhrase.length < 3 || searchPhrase.length > 80) continue;
    if (avoid.some((a) => sameTopic(a, title))) continue;
    if (out.some((c) => sameTopic(c.title, title))) continue;
    out.push({ title, reason, searchPhrase });
  }
  return out;
}

export interface CountedCandidate extends TopicCandidate {
  /** Published works OpenAlex found; null when the count could not be made. */
  works: number | null;
}

/**
 * The three topics the student is offered: thin topics (under the minimum of
 * published works) are dropped, then the model's own order is kept. A topic
 * whose count failed is kept behind every counted one, so an OpenAlex outage
 * never empties the round. Fewer than three when there are not enough.
 */
export function pickTopics(candidates: CountedCandidate[]): CountedCandidate[] {
  const counted = candidates.filter((c) => c.works != null && c.works >= MIN_WORKS_FOR_TOPIC);
  const unknown = candidates.filter((c) => c.works == null);
  return [...counted, ...unknown].slice(0, TOPICS_PER_ROUND);
}

/** Reads the research questions: exactly one per objective, each a question. */
export function readQuestions(raw: unknown, objectiveCount: number): string[] | null {
  const list = Array.isArray((raw as { questions?: unknown })?.questions) ? ((raw as { questions: unknown[] }).questions as unknown[]) : [];
  const qs = list
    .filter((q): q is string => typeof q === "string")
    .map((q) => q.replace(/\s+/g, " ").trim().replace(/^\d{1,2}[.)]\s*/, ""));
  if (qs.length !== objectiveCount) return null;
  if (!qs.every((q) => q.endsWith("?") && q.length >= 15 && q.length <= 300)) return null;
  return qs;
}
