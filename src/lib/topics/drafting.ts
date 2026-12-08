/**
 * The topic package's two Claude calls, as pure text, schemas and checks:
 *   1. TOPICS: six candidate titles for the student's department and interest,
 *      each with a reason and a short literature query; code then counts the
 *      literature on OpenAlex and keeps the best three (pickTopics).
 *   2. QUESTIONS: one research question per approved objective, for the page.
 * A postgraduate package gets the same prompts with the level's correction
 * appended (postgraduateNote "topics"), so the undergraduate text is unchanged.
 * An ENT package (intended service BIZ-PROP) drafts business ideas instead
 * (IDEA_DRAFT_TEXT): no literature count, and its page has no aim or objectives.
 * The aim and objectives themselves come from the existing Opus drafter
 * (objectives-drafter.ts), so the page is the same standard a report uses.
 *
 * Every sentence sent to Claude is here, for the founder to review.
 * Pure: no DB, no network. Proved by `npm run check:topics`.
 */

import { postgraduateNote, type DegreeLevel } from "@/lib/degree-level";
import { minWorksFor, TOPICS_PER_ROUND, TOPIC_CANDIDATES } from "./rules";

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

/** The topics prompt for a level: undergraduate is TOPIC_DRAFT_TEXT.system byte for byte. */
export function topicSystemFor(level: DegreeLevel): string {
  const note = postgraduateNote(level, "topics");
  return note ? `${TOPIC_DRAFT_TEXT.system}\n\n${note}` : TOPIC_DRAFT_TEXT.system;
}

/** The research-questions prompt for a level: undergraduate unchanged. */
export function questionsSystemFor(level: DegreeLevel): string {
  const note = postgraduateNote(level, "topics");
  return note ? `${TOPIC_DRAFT_TEXT.questionsSystem}\n\n${note}` : TOPIC_DRAFT_TEXT.questionsSystem;
}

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
export function pickTopics(candidates: CountedCandidate[], level: DegreeLevel = "UNDERGRADUATE"): CountedCandidate[] {
  const floor = minWorksFor(level);
  const counted = candidates.filter((c) => c.works != null && c.works >= floor);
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

// ── The ENT business-idea stage ─────────────────────────────────────────

/** Ideas drafted per round; the three best that read cleanly are offered. */
export const IDEA_CANDIDATES = 4;

export const IDEA_DRAFT_TEXT = {
  system:
    "You teach the compulsory entrepreneurship course (ENT) at a Nigerian university and help students choose the business their business proposal or feasibility report is written on.\n\n" +
    "A good business idea for this report:\n" +
    "- can really be started in the student's city with modest capital that savings, family or a small grant could raise;\n" +
    "- sells something specific to customers who are named: who they are and where they are;\n" +
    "- draws on what the student studies where that fits, so they can defend it in front of their lecturer;\n" +
    "- has a market, costs and prices the student can describe from what they see around them;\n" +
    "- is legal, safe and ethical, and needs no licence a student cannot get.\n\n" +
    "Avoid: ideas that need a factory, imported machinery or a national rollout; vague ideas (\"an app for students\") that name no product or customer; ideas every student in the class will pick; anything the student said they do not want.\n\n" +
    `Write ${IDEA_CANDIDATES} different ideas, best first. Make them genuinely different (different product, customer or way of selling), not one idea reworded.`,
  user: (input: IdeaDraftInput): string =>
    [
      `DEPARTMENT: ${input.department}`,
      input.faculty ? `FACULTY: ${input.faculty}` : null,
      input.university ? `UNIVERSITY: ${input.university}` : null,
      `CITY OR STATE WHERE THE BUSINESS WOULD RUN: ${input.place ?? "Not given: use the city of their university"}`,
      `WHAT THE STUDENT IS INTERESTED IN (their own words):\n${input.interest}`,
      input.lecturerNotes ? `WHAT THEIR LECTURER HAS SAID (their own words):\n${input.lecturerNotes}` : null,
      input.avoid.length > 0
        ? `ALREADY OFFERED OR TURNED DOWN — do not repeat these or reword them:\n${input.avoid.map((t) => `- ${t}`).join("\n")}`
        : null,
      "For each idea give: a short business name (two to five words, the kind a student would register); what it sells, in one sentence; who buys it and where, in one sentence; and one sentence (at most 40 words) the student reads, saying why it fits their city and their course.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  toolName: "record_business_ideas",
  toolDescription: "Record the business ideas, best first.",
} as const;

export interface IdeaDraftInput {
  department: string;
  faculty: string | null;
  university: string | null;
  /** The city or state the business would run in, when known. */
  place: string | null;
  interest: string;
  lecturerNotes: string | null;
  /** Business names already offered in earlier rounds, or turned down. */
  avoid: string[];
}

export const IDEAS_TOOL_SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          sells: { type: "string" },
          customers: { type: "string" },
          why: { type: "string" },
        },
        required: ["name", "sells", "customers", "why"],
      },
    },
  },
  required: ["ideas"],
} as const;

export interface BusinessIdea {
  name: string;
  sells: string;
  customers: string;
  why: string;
}

export const IDEA_NAME_MAX = 80;
const IDEA_LINE_MAX = 240;

function oneLine(v: string): string {
  return v.replace(/\s+/g, " ").trim();
}

/** Reads the ideas: tidied, the right size, no repeats of each other or of a name already offered. */
export function readIdeas(raw: unknown, avoid: string[]): BusinessIdea[] {
  const list = Array.isArray((raw as { ideas?: unknown })?.ideas) ? ((raw as { ideas: unknown[] }).ideas as unknown[]) : [];
  const out: BusinessIdea[] = [];
  for (const item of list) {
    const r = item as Partial<BusinessIdea>;
    if (typeof r.name !== "string" || typeof r.sells !== "string" || typeof r.customers !== "string" || typeof r.why !== "string") continue;
    const name = tidyTitle(r.name);
    const sells = oneLine(r.sells);
    const customers = oneLine(r.customers);
    const why = oneLine(r.why);
    if (name.length < 3 || name.length > IDEA_NAME_MAX) continue;
    if (sells.length < 10 || sells.length > IDEA_LINE_MAX) continue;
    if (customers.length < 10 || customers.length > IDEA_LINE_MAX) continue;
    if (why.length < 15 || why.length > TOPIC_REASON_MAX) continue;
    const key = `${name} ${sells}`;
    if (avoid.some((a) => a.trim().toLowerCase() === name.toLowerCase() || sameTopic(a, key))) continue;
    if (out.some((c) => c.name.toLowerCase() === name.toLowerCase() || sameTopic(`${c.name} ${c.sells}`, key))) continue;
    out.push({ name, sells, customers, why });
  }
  return out.slice(0, TOPICS_PER_ROUND);
}

/** The line under an idea on the student's list: what it sells and to whom. */
export function ideaNote(idea: Pick<BusinessIdea, "sells" | "customers">): string {
  const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
  return `${end(idea.sells)} ${end(idea.customers)}`;
}
