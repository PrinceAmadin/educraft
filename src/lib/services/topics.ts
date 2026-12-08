/**
 * The topic package (7 Dec 2026, founder). A student without an approved topic
 * pays a small, fully credited deposit and gets three researched topics, then
 * the approval page their supervisor signs off. When the supervisor approves,
 * the SAME project upgrades to the project they planned to order, at the price
 * held for them, and the deposit counts toward its downpayment.
 *
 * The money rules live in commission-config (`topicDeposit`): while the flag is
 * on nobody is owed a share and the deposit sits in the Operations Reserve; the
 * upgrade clears it, so the full price pays the normal split exactly once, at
 * the project's real downpayment.
 *
 * Pure rules and every client sentence: src/lib/topics/rules.ts. Claude text:
 * src/lib/topics/drafting.ts. Checked by `npm run check:topics`.
 */

import { waitUntil } from "@vercel/functions";
import { watDateKey } from "@/lib/ambassadors/weeks";
import { Prisma, type IntakeModeAnswer, type TopicStage } from "@prisma/client";
import { db } from "@/lib/db";
import { callClaudeForJson } from "@/lib/anthropic";
import { countWorks } from "@/lib/openalex";
import { classifyMode } from "@/lib/mode-classifier";
import { getDegreeFromDepartment, type ResearchModeNumber } from "@/lib/generation/department-map";
import { draftObjectives } from "@/lib/generation/objectives-drafter";
import { judgeObjectives } from "@/lib/generation/objectives-judge";
import { validateAim, validateObjectives } from "@/lib/generation/objectives-rules";
import { degreeLevelForService } from "@/lib/degree-level";
import { INTAKE_MODE_LABEL } from "@/lib/constants";
import { computeSplit } from "@/lib/pricing";
import { commissionFor } from "@/lib/commission";
import { ratePercentForTier, workersPercent } from "@/lib/finance/commission-config";
import { cashflowForProject } from "@/lib/services/cashflow";
import { lockProjectRow } from "@/lib/generation/generation-state";
import { ensureProjectReferral } from "@/lib/services/ambassador-platform/referrals";
import {
  resolveParentCommission,
  upsertCommissionExpense,
  upsertParentCommissionExpense,
} from "@/lib/services/ambassador-commission";
import { monthKeyOf, projectNetInflow, syncProjectBuckets } from "@/lib/services/finance/buckets";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyOperations, notifyUsers } from "@/lib/services/notifications";
import {
  TOPIC_CANDIDATES,
  TOPIC_TEXT,
  topicTextFor,
  holdExpired,
  newRoundIsFree,
  nextStage,
  reminderDue,
  upgradeLegs,
  type TopicAction,
} from "@/lib/topics/rules";
import {
  TOPIC_SELECT,
  TopicError,
  dataOf,
  getTopicSettings,
  pageOf,
  topicModeOf,
  type BusinessPage,
  type TopicPage,
  type TopicProject,
  type UpgradeQuote,
} from "@/lib/services/topic-view";

// Callers keep one import for the whole topic package.
export {
  TopicError,
  approvalPageFile,
  getTopicSettings,
  getTopicView,
  listTopicClients,
  listTopicUpgradeOptions,
  pageOf,
  resolveTopicIntent,
  topicFunnel,
  upgradeQuote,
} from "@/lib/services/topic-view";
export type { BusinessPage } from "@/lib/services/topic-view";
export type { TopicClientRow, TopicOptionView, TopicPage, TopicUpgradeOption, TopicView, UpgradeQuote } from "@/lib/services/topic-view";
import {
  IDEAS_TOOL_SCHEMA,
  IDEA_DRAFT_TEXT,
  QUESTIONS_TOOL_SCHEMA,
  TOPICS_TOOL_SCHEMA,
  TOPIC_DRAFT_TEXT,
  ideaNote,
  pickTopics,
  questionsSystemFor,
  readCandidates,
  readIdeas,
  readQuestions,
  topicSystemFor,
  type BusinessIdea,
  type CountedCandidate,
} from "@/lib/topics/drafting";
import { approvalPageAsBrief, businessFieldsFrom } from "@/lib/topics/approval-page-docx";

const SUBSYSTEM = "source_stage";

async function writePage(tx: Prisma.TransactionClient, projectDbId: string, current: Prisma.JsonValue | null, page: TopicPage | null) {
  const data = dataOf(current);
  if (page) data.topicPage = page;
  else delete data.topicPage;
  await tx.project.update({ where: { id: projectDbId }, data: { additionalData: data as Prisma.InputJsonValue } });
}

// ── Stage moves ─────────────────────────────────────────────────────────

/** Compare-and-set one stage move; throws a 409 when the package has moved on. */
async function move(
  tx: Prisma.TransactionClient,
  projectDbId: string,
  from: TopicStage | null,
  action: TopicAction,
  extra: Prisma.ProjectUpdateManyMutationInput = {},
): Promise<TopicStage> {
  const to = nextStage(from, action);
  if (!from || !to) throw new TopicError("That can't be done at this stage", 409);
  const moved = await tx.project.updateMany({
    where: { id: projectDbId, topicStage: from },
    data: { ...extra, topicStage: to, topicStageAt: new Date() },
  });
  if (moved.count !== 1) throw new TopicError("This topic package has just changed. Refresh and try again.", 409);
  return to;
}


async function loadTopic(projectDbId: string): Promise<TopicProject> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: TOPIC_SELECT });
  if (!p || !p.topicStage) throw new TopicError("Topic package not found", 404);
  return p;
}

function modeFor(p: TopicProject, title: string | null): ResearchModeNumber {
  const c = classifyMode({ department: p.client.department, topic: title, answer: p.intakeModeAnswer as IntakeModeAnswer | null });
  return c.recommendedMode ?? c.allowedModes[0] ?? 2;
}

function interestOf(p: TopicProject): string {
  const v = dataOf(p.additionalData).topicInterest;
  return typeof v === "string" ? v : "";
}

// ── 1. Drafting the topics ──────────────────────────────────────────────

/** Starts drafting in the background (after a payment, a new round, or Draft again). Never throws. */
/** After payment: an own-topic order goes straight to its page, any other to its three topics. */
export async function kickTopicWork(projectDbId: string): Promise<void> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { topicStage: true } });
  if (p?.topicStage === "TOPIC_CHOSEN") kickPageDrafting(projectDbId);
  else kickTopicDrafting(projectDbId);
}

export function kickTopicDrafting(projectDbId: string): void {
  const job = draftTopicRound(projectDbId).catch(async (error) => {
    console.error(`[topics] drafting failed for ${projectDbId}`, error);
    await notifyOperations({
      title: "Topics could not be drafted",
      message: `HQ could not draft the topics for a topic package (${error instanceof Error ? error.message : "unknown error"}). Open it and press Draft topics again.`,
      type: "urgent",
      link: "/admin/projects?view=topics",
    }).catch(() => undefined);
  });
  try {
    waitUntil(job);
  } catch {
    void job; // outside a request (scripts): it simply runs
  }
}

/** Drafts one round of three topics. Only from TOPICS_DRAFTING; the round number is claimed first. */
export async function draftTopicRound(projectDbId: string): Promise<void> {
  const p = await loadTopic(projectDbId);
  if (p.topicStage !== "TOPICS_DRAFTING") return;
  const round = p.topicRounds + 1;
  const claimed = await db.project.updateMany({
    where: { id: p.id, topicStage: "TOPICS_DRAFTING", topicRounds: p.topicRounds },
    data: { topicRounds: round },
  });
  if (claimed.count !== 1) return; // another drafter has it

  const earlier = await db.topicOption.findMany({ where: { projectId: p.id }, select: { title: true } });
  const avoid = earlier.map((o) => o.title);
  if ((await topicModeOf(p)) === "BUSINESS") return draftIdeaRound(p, round, avoid);
  const answer = p.intakeModeAnswer as IntakeModeAnswer | null;
  const input = {
    department: p.client.department || "General",
    faculty: p.client.faculty || null,
    levelLabel: p.client.level || (p.degreeLevel === "UNDERGRADUATE" ? "Final year undergraduate" : "Postgraduate"),
    university: p.client.university?.name ?? null,
    methodLabel: answer ? INTAKE_MODE_LABEL[answer] : "Not decided yet",
    interest: interestOf(p) || "Not stated: suggest strong topics for this department.",
    supervisorNotes: p.specialInstructions?.trim() || null,
    avoid,
  };

  let candidates = [] as ReturnType<typeof readCandidates>;
  for (let attempt = 1; attempt <= 2 && candidates.length < 3; attempt++) {
    const reply = await callClaudeForJson<unknown>({
      system: topicSystemFor(p.degreeLevel),
      user: TOPIC_DRAFT_TEXT.user(input),
      toolName: TOPIC_DRAFT_TEXT.toolName,
      toolDescription: TOPIC_DRAFT_TEXT.toolDescription,
      inputSchema: TOPICS_TOOL_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 3000,
      usage: { projectId: p.id, subsystem: SUBSYSTEM, step: attempt === 1 ? "topic_options" : "topic_options_retry" },
    });
    candidates = readCandidates(reply, avoid).slice(0, TOPIC_CANDIDATES);
  }
  if (candidates.length === 0) throw new TopicError("The topic draft came back empty twice");

  // Count the published literature for each, three at a time.
  const counted: CountedCandidate[] = [];
  for (let i = 0; i < candidates.length; i += 3) {
    const batch = candidates.slice(i, i + 3);
    const works = await Promise.all(batch.map((c) => countWorks(c.searchPhrase)));
    batch.forEach((c, j) => counted.push({ ...c, works: works[j] }));
  }
  const picked = pickTopics(counted, p.degreeLevel);
  if (picked.length === 0) throw new TopicError("None of the drafted topics has enough published work behind it");

  await db.topicOption.createMany({
    data: picked.map((c, i) => ({
      projectId: p.id,
      round,
      position: i + 1,
      title: c.title,
      rationale: c.reason,
      literatureNote: c.works != null ? TOPIC_TEXT.literatureLine(c.works) : "",
      worksFound: c.works ?? 0,
    })),
    skipDuplicates: true,
  });

  await notifyOperations({
    title: "Topics ready to check",
    message: `${p.projectId}: ${picked.length} topics drafted for ${p.client.fullName}. Check them and send them to the student.`,
    type: "info",
    link: `/admin/projects/${p.projectId}?tab=topic`,
  });
}

/** Where an ENT business would run, as far as HQ knows it before the report's own form. */
function placeOf(p: TopicProject): string | null {
  const state = p.client.university?.state?.trim();
  return state ? `${state}, Nigeria` : null;
}

/** The ideas drafted for each option, keyed "round:position" (TopicOption has no field for them). */
function storedIdeas(additionalData: Prisma.JsonValue | null): Record<string, BusinessIdea> {
  const v = dataOf(additionalData).topicIdeas;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, BusinessIdea>) : {};
}

/** One round of three ENT business ideas: no literature count, the same stage machine. */
async function draftIdeaRound(p: TopicProject, round: number, avoid: string[]): Promise<void> {
  const input = {
    department: p.client.department || "General",
    faculty: p.client.faculty || null,
    university: p.client.university?.name ?? null,
    place: placeOf(p),
    interest: interestOf(p) || "Not stated: suggest strong businesses for a student in this course.",
    lecturerNotes: p.specialInstructions?.trim() || null,
    avoid,
  };
  let ideas: BusinessIdea[] = [];
  for (let attempt = 1; attempt <= 2 && ideas.length < 3; attempt++) {
    const reply = await callClaudeForJson<unknown>({
      system: IDEA_DRAFT_TEXT.system,
      user: IDEA_DRAFT_TEXT.user(input),
      toolName: IDEA_DRAFT_TEXT.toolName,
      toolDescription: IDEA_DRAFT_TEXT.toolDescription,
      inputSchema: IDEAS_TOOL_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 2500,
      usage: { projectId: p.id, subsystem: SUBSYSTEM, step: attempt === 1 ? "business_ideas" : "business_ideas_retry" },
    });
    ideas = readIdeas(reply, avoid);
  }
  if (ideas.length === 0) throw new TopicError("The business ideas came back empty twice");

  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { additionalData: true } });
    const data = dataOf(fresh?.additionalData ?? null);
    const kept = storedIdeas(fresh?.additionalData ?? null);
    ideas.forEach((idea, i) => {
      kept[`${round}:${i + 1}`] = idea;
    });
    data.topicIdeas = kept;
    await tx.project.update({ where: { id: p.id }, data: { additionalData: data as Prisma.InputJsonValue } });
    await tx.topicOption.createMany({
      data: ideas.map((idea, i) => ({
        projectId: p.id,
        round,
        position: i + 1,
        title: idea.name,
        rationale: idea.why,
        literatureNote: ideaNote(idea),
        worksFound: 0,
      })),
      skipDuplicates: true,
    });
  });

  await notifyOperations({
    title: "Business ideas ready to check",
    message: `${p.projectId}: ${ideas.length} business ideas drafted for ${p.client.fullName}'s ENT report. Check them and send them to the student.`,
    type: "info",
    link: `/admin/projects/${p.projectId}?tab=topic`,
  });
}

/** Staff: send the latest round to the student (titles may be corrected first). */
export async function releaseTopics(projectDbId: string, edits: { optionId: string; title: string }[] = []): Promise<void> {
  const p = await loadTopic(projectDbId);
  const latest = await db.topicOption.findMany({ where: { projectId: p.id, round: p.topicRounds }, orderBy: { position: "asc" } });
  if (latest.length === 0) throw new TopicError("There are no drafted topics to send yet", 409);
  const mode = await topicModeOf(p);
  const text = topicTextFor(mode);
  const readyTitle = mode === "BUSINESS" ? "Your business ideas are ready" : "Your topics are ready";
  await db.$transaction(async (tx) => {
    for (const e of edits) {
      const title = e.title.replace(/\s+/g, " ").trim();
      if (title.length < (mode === "BUSINESS" ? 3 : 10)) throw new TopicError(mode === "BUSINESS" ? "A business name is too short" : "A topic title is too short");
      if (!latest.some((o) => o.id === e.optionId)) continue;
      await tx.topicOption.update({ where: { id: e.optionId }, data: { title } });
    }
    await move(tx, p.id, p.topicStage, "release_topics");
    await tx.topicOption.updateMany({ where: { projectId: p.id, round: p.topicRounds }, data: { releasedAt: new Date() } });
    await recordUpdate(tx, {
      projectId: p.id,
      kind: "STATUS",
      title: readyTitle,
      body: text.stageHeadline.TOPICS_READY,
      dedupeKey: `topics-released:${p.id}:${p.topicRounds}`,
    });
  });
  await notifyClient(p.id, {
    title: readyTitle,
    message: text.stageHeadline.TOPICS_READY,
    type: "success",
    email: {
      kind: "topics-ready",
      heading: mode === "BUSINESS" ? "Your three business ideas are ready" : "Your three topics are ready",
      lines: [text.stageHeadline.TOPICS_READY],
      ctaLabel: mode === "BUSINESS" ? "See your ideas" : "See your topics",
    },
  });
}

/** Staff: start a new round (a paid re-round, or Draft again before release). */
export async function startNewRound(projectDbId: string): Promise<void> {
  const p = await loadTopic(projectDbId);
  if (p.topicStage === "TOPICS_DRAFTING") {
    // Draft again: the unreleased round is replaced.
    await db.topicOption.deleteMany({ where: { projectId: p.id, releasedAt: null } });
  } else {
    await db.$transaction((tx) => move(tx, p.id, p.topicStage, "new_round"));
  }
  kickTopicDrafting(p.id);
}

// ── 2. The student chooses; the page is drafted ──────────────────────────

export async function chooseTopic(projectDbId: string, optionId: string): Promise<void> {
  const p = await loadTopic(projectDbId);
  const option = await db.topicOption.findFirst({ where: { id: optionId, projectId: p.id, releasedAt: { not: null }, round: p.topicRounds } });
  if (!option) throw new TopicError("That topic is not one of your current choices", 404);
  await db.$transaction(async (tx) => {
    await move(tx, p.id, p.topicStage, "choose_topic", { projectTitle: option.title });
    await tx.topicOption.update({ where: { id: option.id }, data: { chosenAt: new Date() } });
  });
  kickPageDrafting(p.id);
}

export function kickPageDrafting(projectDbId: string): void {
  const job = draftApprovalPage(projectDbId).catch(async (error) => {
    console.error(`[topics] page drafting failed for ${projectDbId}`, error);
    await notifyOperations({
      title: "Topic page could not be drafted",
      message: `HQ could not draft a student's approval page (${error instanceof Error ? error.message : "unknown error"}). Open the topic package and press Draft the page again.`,
      type: "urgent",
      link: "/admin/projects?view=topics",
    }).catch(() => undefined);
  });
  try {
    waitUntil(job);
  } catch {
    void job;
  }
}

/** Aim and objectives by the Opus drafter, one question per objective, the blind check. */
export async function draftApprovalPage(projectDbId: string): Promise<void> {
  const p = await loadTopic(projectDbId);
  if (p.topicStage !== "TOPIC_CHOSEN" && p.topicStage !== "PAGE_READY") return;
  const title = p.projectTitle?.trim();
  if (!title || title === "Topic package") throw new TopicError("No topic has been chosen yet", 409);
  if ((await topicModeOf(p)) === "BUSINESS") return draftBusinessPage(p, title);

  const modeNumber = modeFor(p, title);
  const department = p.client.department || "General";
  const degree = getDegreeFromDepartment(department, { faculty: p.client.faculty, institution: p.client.university?.name, level: p.degreeLevel });
  const ctx = { title, department, degree, modeNumber, degreeLevel: p.degreeLevel };
  const drafted = await draftObjectives(ctx, { projectId: p.id, subsystem: SUBSYSTEM, step: "topic_page_objectives" });

  let questions: string[] = [];
  try {
    const reply = await callClaudeForJson<unknown>({
      system: questionsSystemFor(p.degreeLevel),
      user: TOPIC_DRAFT_TEXT.questionsUser(title, drafted.objectives),
      toolName: TOPIC_DRAFT_TEXT.questionsToolName,
      toolDescription: TOPIC_DRAFT_TEXT.questionsToolDescription,
      inputSchema: QUESTIONS_TOOL_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 1500,
      usage: { projectId: p.id, subsystem: SUBSYSTEM, step: "topic_page_questions" },
    });
    questions = readQuestions(reply, drafted.objectives.length) ?? [];
  } catch (error) {
    console.error(`[topics] questions failed for ${p.projectId}`, error);
  }

  let check: TopicPage["check"] = null;
  try {
    const judged = await judgeObjectives(
      { title, department, degree, modeNumber, aim: drafted.aim, objectives: drafted.objectives, degreeLevel: p.degreeLevel },
      { projectId: p.id, subsystem: SUBSYSTEM, step: "topic_page_check" },
    );
    check = { related: judged.overall.related, strong: judged.overall.strong, achievable: judged.overall.achievable, summary: judged.overall.summary };
  } catch (error) {
    console.error(`[topics] check failed for ${p.projectId}`, error);
  }

  const page: TopicPage = {
    title,
    aim: drafted.aim,
    objectives: drafted.objectives,
    questions,
    modeNumber,
    draftedAt: new Date().toISOString(),
    check,
    changeNote: pageOf(p.additionalData)?.changeNote ?? null,
  };
  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { topicStage: true, additionalData: true } });
    if (!fresh || (fresh.topicStage !== "TOPIC_CHOSEN" && fresh.topicStage !== "PAGE_READY")) return;
    await writePage(tx, p.id, fresh.additionalData, page);
    if (fresh.topicStage === "TOPIC_CHOSEN") await move(tx, p.id, "TOPIC_CHOSEN", "page_drafted");
  });
  await notifyOperations({
    title: "Approval page ready to check",
    message: `${p.projectId}: the page for "${title}" is drafted. Check it and send it to the student.`,
    type: "info",
    link: `/admin/projects/${p.projectId}?tab=topic`,
  });
}

/**
 * An ENT package's page: the chosen idea as drafted (no Claude call; the idea
 * is already written). A student who came with their own idea gets its name
 * and what they wrote, and staff fill in the rest before sending it.
 */
async function draftBusinessPage(p: TopicProject, title: string): Promise<void> {
  const chosen = await db.topicOption.findFirst({
    where: { projectId: p.id, chosenAt: { not: null } },
    orderBy: [{ round: "desc" }, { chosenAt: "desc" }],
  });
  const idea = chosen ? storedIdeas(p.additionalData)[`${chosen.round}:${chosen.position}`] : undefined;
  const business: BusinessPage = {
    name: title,
    sells: idea?.sells ?? interestOf(p),
    customers: idea?.customers ?? "",
    place: placeOf(p) ?? "",
    why: idea?.why ?? chosen?.rationale ?? "",
  };
  const page: TopicPage = {
    title,
    aim: "",
    objectives: [],
    questions: [],
    modeNumber: null,
    draftedAt: new Date().toISOString(),
    check: null,
    changeNote: pageOf(p.additionalData)?.changeNote ?? null,
    business,
  };
  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { topicStage: true, additionalData: true } });
    if (!fresh || (fresh.topicStage !== "TOPIC_CHOSEN" && fresh.topicStage !== "PAGE_READY")) return;
    await writePage(tx, p.id, fresh.additionalData, page);
    if (fresh.topicStage === "TOPIC_CHOSEN") await move(tx, p.id, "TOPIC_CHOSEN", "page_drafted");
  });
  await notifyOperations({
    title: "Business idea page ready to check",
    message: `${p.projectId}: the page for "${title}" is ready. Check it and send it to the student.`,
    type: "info",
    link: `/admin/projects/${p.projectId}?tab=topic`,
  });
}

/** The ENT form's keys filled from an approved idea, keeping whatever the student already gave. */
function withBusinessFields(additionalData: Prisma.JsonValue | null, b: BusinessPage): Prisma.InputJsonValue {
  const data = dataOf(additionalData);
  for (const [key, value] of Object.entries(businessFieldsFrom(b))) {
    const had = data[key];
    if (value && !(typeof had === "string" && had.trim())) data[key] = value;
  }
  return data as Prisma.InputJsonValue;
}

/** Staff: correct an ENT page (the business, what it sells, to whom, where, why). */
export async function saveBusinessPage(projectDbId: string, edit: BusinessPage): Promise<void> {
  const p = await loadTopic(projectDbId);
  if (!["PAGE_READY", "CHANGES_ASKED", "AWAITING_SUPERVISOR"].includes(p.topicStage as string)) {
    throw new TopicError("The page can't be edited at this stage", 409);
  }
  const current = pageOf(p.additionalData);
  if (!current?.business) throw new TopicError("There is no business idea page to edit yet", 409);
  const tidy = (v: string) => v.replace(/\s+/g, " ").trim();
  const business: BusinessPage = {
    name: tidy(edit.name),
    sells: tidy(edit.sells),
    customers: tidy(edit.customers),
    place: tidy(edit.place),
    why: tidy(edit.why),
  };
  if (business.name.length < 3) throw new TopicError("The business name is too short");
  if (business.sells.length < 10) throw new TopicError("Say what the business sells");
  if (business.customers.length < 10) throw new TopicError("Say who the customers are");
  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { additionalData: true } });
    await writePage(tx, p.id, fresh?.additionalData ?? null, {
      ...current,
      title: business.name,
      business,
      editedAt: new Date().toISOString(),
    });
    await tx.project.update({ where: { id: p.id }, data: { projectTitle: business.name } });
  });
}

/** Staff: correct the page (title, aim, objectives, questions). */
export async function savePage(
  projectDbId: string,
  edit: { title: string; aim: string; objectives: string[]; questions: string[] },
): Promise<void> {
  const p = await loadTopic(projectDbId);
  if (!["PAGE_READY", "CHANGES_ASKED", "AWAITING_SUPERVISOR"].includes(p.topicStage as string)) {
    throw new TopicError("The page can't be edited at this stage", 409);
  }
  const current = pageOf(p.additionalData);
  if (!current) throw new TopicError("There is no page to edit yet", 409);
  if (current.business) throw new TopicError("This is a business idea page: edit the business instead", 409);
  const title = edit.title.replace(/\s+/g, " ").trim();
  if (title.length < 10) throw new TopicError("The topic title is too short");
  const aim = validateAim(edit.aim.trim());
  if (!aim.ok) throw new TopicError(aim.problems.join(" "));
  const objectives = validateObjectives(edit.objectives.map((o) => o.trim()).filter(Boolean));
  if (!objectives.ok) throw new TopicError(objectives.problems.join(" "));
  const questions = edit.questions.map((q) => q.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (questions.length > 0 && questions.length !== objectives.objectives.length) {
    throw new TopicError("Give one research question per objective, or none");
  }
  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { additionalData: true } });
    await writePage(tx, p.id, fresh?.additionalData ?? null, {
      ...current,
      title,
      aim: aim.aim,
      objectives: objectives.objectives,
      questions,
      editedAt: new Date().toISOString(),
    });
    await tx.project.update({ where: { id: p.id }, data: { projectTitle: title } });
  });
}

/** Staff: send the page to the student (first time, or after their supervisor's changes). */
export async function releasePage(projectDbId: string): Promise<void> {
  const p = await loadTopic(projectDbId);
  const current = pageOf(p.additionalData);
  if (!current) throw new TopicError("There is no page to send yet", 409);
  const text = topicTextFor(current.business ? "BUSINESS" : "RESEARCH");
  await db.$transaction(async (tx) => {
    await move(tx, p.id, p.topicStage, "release_page");
    await recordUpdate(tx, {
      projectId: p.id,
      kind: "STATUS",
      title: "Your page is ready",
      body: text.stageHeadline.AWAITING_SUPERVISOR,
      dedupeKey: `topic-page:${p.id}:${Date.now()}`,
    });
  });
  await notifyClient(p.id, {
    title: "Your page is ready",
    message: text.stageHeadline.AWAITING_SUPERVISOR,
    type: "success",
    email: {
      kind: "topic-page",
      heading: current.business ? "Your page for your lecturer is ready" : "Your page for your supervisor is ready",
      lines: [text.stageHeadline.AWAITING_SUPERVISOR],
      ctaLabel: "Download it",
    },
  });
}

// ── 3. What the supervisor said ─────────────────────────────────────────

export type SupervisorAnswer = "approved" | "changes" | "rejected";

export async function recordSupervisorAnswer(projectDbId: string, answer: SupervisorAnswer, note: string | null): Promise<{ newRoundFree: boolean | null }> {
  const p = await loadTopic(projectDbId);
  const settings = await getTopicSettings();
  if (holdExpired(p.topicHoldUntil, new Date())) throw new TopicError(TOPIC_TEXT.expiredLine, 409);
  const text = (note ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
  if (answer === "changes" && text.length < 5) throw new TopicError("Tell us what your supervisor asked you to change");

  let newRoundFree: boolean | null = null;
  await db.$transaction(async (tx) => {
    if (answer === "approved") {
      await move(tx, p.id, p.topicStage, "supervisor_approved");
    } else if (answer === "changes") {
      await move(tx, p.id, p.topicStage, "supervisor_changes");
      const page = pageOf(p.additionalData);
      if (page) await writePage(tx, p.id, p.additionalData, { ...page, changeNote: text });
    } else {
      await move(tx, p.id, p.topicStage, "supervisor_rejected");
      const released = await tx.topicOption.findMany({ where: { projectId: p.id, releasedAt: { not: null } }, distinct: ["round"], select: { round: true } });
      // A student who came with their own topic has already used one round on it.
      const ownTopic = dataOf(p.additionalData).topicOwn === true;
      newRoundFree = newRoundIsFree(released.length + (ownTopic ? 1 : 0), settings.freeRounds);
      if (newRoundFree) await move(tx, p.id, "REJECTED", "new_round");
    }
    await tx.projectNote.create({
      data: {
        projectId: p.id,
        content: `Supervisor's answer (from the student): ${answer === "approved" ? "approved" : answer === "changes" ? `asked for changes: ${text}` : `rejected${text ? `: ${text}` : ""}`}.`,
        authorType: "SYSTEM",
        authorName: "Client",
        kind: "CLIENT_UPDATE",
      },
    });
  });

  if (newRoundFree) kickTopicDrafting(p.id);
  await notifyOperations({
    title:
      answer === "approved"
        ? "Topic approved by the supervisor"
        : answer === "changes"
          ? "Supervisor asked for changes to a topic page"
          : newRoundFree
            ? "Topic rejected: new topics are being drafted"
            : "Topic rejected: the free rounds are used",
    message:
      answer === "approved"
        ? `${p.projectId}: ${p.client.fullName}'s topic is approved. Follow them up to start the project.`
        : answer === "changes"
          ? `${p.projectId}: ${text}`
          : newRoundFree
            ? `${p.projectId}: HQ is drafting a fresh set of topics.`
            : `${p.projectId}: the student has used the included rounds. Agree the next step with them.`,
    type: answer === "approved" ? "success" : "info",
    link: `/admin/projects/${p.projectId}?tab=topic`,
  });
  if (answer === "approved" && p.ambassador?.userId) {
    await notifyUsers([p.ambassador.userId], {
      title: "Your student's topic is approved",
      message: `${p.projectId}: encourage them to start the project. Once they pay, they count as a paying client for you.`,
      type: "info",
      link: "/ambassador/referrals",
    });
  }
  return { newRoundFree };
}

// ── 4. The upgrade ──────────────────────────────────────────────────────

/**
 * The student starts their project. The same project row moves to the service
 * and price held for them; the deposit stays as money already in; the
 * downpayment leg becomes what is left of the normal downpayment, unpaid, so
 * the project waits at NEW for it exactly like any new order. Nothing is owed
 * to anyone until that downpayment is confirmed (then the conversion and the
 * downpayment legs fire once, on the full price).
 */
export async function upgradeTopicProject(projectDbId: string, opts: { staffOverride?: boolean } = {}): Promise<UpgradeQuote> {
  const p = await loadTopic(projectDbId);
  if (!p.topicDeposit || p.topicStage !== "APPROVED") {
    if (!(opts.staffOverride && p.topicDeposit && p.topicStage && !["UPGRADED", "LAPSED"].includes(p.topicStage))) {
      throw new TopicError("Your project can be started once your supervisor has approved the topic", 409);
    }
  }
  if (!opts.staffOverride && holdExpired(p.topicHoldUntil, new Date())) throw new TopicError(TOPIC_TEXT.expiredLine, 409);
  if (!p.lockedUpgradeServiceId || p.lockedUpgradePrice == null) throw new TopicError("The project to start is missing. Message us.", 409);

  const service = await db.service.findUnique({
    where: { id: p.lockedUpgradeServiceId },
    select: { id: true, serviceCode: true, serviceName: true, downpaymentPercentage: true, estimatedDays: true },
  });
  if (!service) throw new TopicError("That project is no longer available. Message us.", 409);
  const structure = await cashflowForProject(p);

  const price = Math.round(p.lockedUpgradePrice);
  const page = pageOf(p.additionalData);

  // The referrer earns on this price at their tier today, the same as an order placed now.
  let ambassadorCommRate: number | null = null;
  let ambassadorName = "";
  if (p.ambassadorId) {
    const amb = await db.ambassador.findUnique({ where: { id: p.ambassadorId }, select: { tier: true, status: true, fullName: true } });
    if (amb && amb.status !== "Suspended" && amb.status !== "Terminated") {
      ambassadorCommRate = ratePercentForTier(amb.tier, structure.tiers);
      ambassadorName = amb.fullName;
    }
  }
  const ambassadorId = ambassadorCommRate != null ? p.ambassadorId : null;
  const split = computeSplit(price, ambassadorCommRate, workersPercent(structure));
  const parentInfo = ambassadorId ? await resolveParentCommission(ambassadorId, ambassadorCommRate ?? 0) : null;
  const parentCommission = parentInfo ? commissionFor(price, parentInfo.rate) : null;
  const now = new Date();
  const internalDeadline = new Date(now.getTime() + service.estimatedDays * 86_400_000);

  const result = await db.$transaction(
    async (tx) => {
      await lockProjectRow(tx, p.id);
      const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { topicStage: true, topicDeposit: true, status: true } });
      if (!fresh?.topicDeposit || fresh.topicStage === "UPGRADED" || fresh.topicStage === "LAPSED") {
        throw new TopicError("This project has already been started", 409);
      }
      const credit = await projectNetInflow(tx, p.id);
      const legs = upgradeLegs(price, credit, service.downpaymentPercentage);

      // The approved page becomes the order's own brief, in the lines Chapter One copies word for word.
      const brief = page ? approvalPageAsBrief(page) : null;
      await tx.project.update({
        where: { id: p.id },
        data: {
          topicDeposit: false,
          topicStage: "UPGRADED",
          topicStageAt: now,
          serviceId: service.id,
          serviceVariantId: p.lockedUpgradeVariantId,
          degreeLevel: degreeLevelForService(service.serviceCode),
          status: legs.downpaymentCovered ? "DOWNPAYMENT_VERIFIED" : "NEW",
          price,
          downpaymentAmount: legs.downpaymentAmount,
          downpaymentStatus: legs.downpaymentCovered ? "Verified" : "Unpaid",
          downpaymentDate: legs.downpaymentCovered ? now : null,
          downpaymentReference: null,
          balanceAmount: legs.balanceAmount,
          balanceStatus: legs.balanceAmount > 0 ? "Unpaid" : "Verified",
          balanceDate: null,
          balanceReference: null,
          ambassadorId,
          ambassadorCommRate,
          ambassadorCommission: split.ambassadorCommission,
          ambassadorAllocatedAt: ambassadorId ? now : null,
          parentAmbassadorId: parentInfo?.id ?? null,
          parentCommRate: parentInfo?.rate ?? null,
          parentCommission,
          workerPayoutRate: workersPercent(structure),
          workerPayout: split.workerPayout,
          educraftRevenue: split.educraftRevenue - (parentCommission ?? 0),
          internalDeadline,
          expectedDeliveryAt: internalDeadline,
          clientDeadline: null,
          ...(page ? { projectTitle: page.title } : {}),
          ...(brief ? { departmentOutline: [brief, p.departmentOutline].filter(Boolean).join("\n\n") } : {}),
          // An ENT idea fills the report form's own business fields, so the report is built from it.
          ...(page?.business ? { additionalData: withBusinessFields(p.additionalData, page.business) } : {}),
        },
      });
      await tx.projectStatusLog.create({
        data: {
          projectId: p.id,
          fromStatus: fresh.status,
          toStatus: legs.downpaymentCovered ? "DOWNPAYMENT_VERIFIED" : "NEW",
          notes: `Topic package upgraded to ${service.serviceName} at the held price ${price}. Deposit of ${credit} credited to the downpayment.`,
        },
      });
      if (ambassadorId && ambassadorCommRate != null && split.ambassadorCommission != null) {
        await upsertCommissionExpense(tx, {
          projectDbId: p.id,
          projectCode: p.projectId,
          ambassadorName,
          rate: ambassadorCommRate,
          commission: split.ambassadorCommission,
          date: now,
        });
      }
      if (parentInfo && parentCommission != null) {
        await upsertParentCommissionExpense(tx, {
          projectDbId: p.id,
          projectCode: p.projectId,
          parentName: parentInfo.fullName,
          subName: ambassadorName,
          rate: parentInfo.rate,
          commission: parentCommission,
          date: now,
        });
      }
      // The referral row exists from now on; it converts when the downpayment is confirmed.
      if (ambassadorId) await ensureProjectReferral(tx, p.id, "INTAKE");
      // The deposit leaves the Operations Reserve-only hold and joins the normal split.
      await syncProjectBuckets(tx, p.id, { reason: "REALLOCATION", month: monthKeyOf(now), note: "Topic package upgraded to a project" });
      await reconcileProjectPayouts(tx, p.id);
      await recordUpdate(tx, {
        projectId: p.id,
        kind: "STATUS",
        title: "Your project has started",
        body: TOPIC_TEXT.startedLine,
        dedupeKey: `topic-upgraded:${p.id}`,
      });
      return { credit, legs };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  await notifyOperations({
    title: "A topic client started their project",
    message: `${p.projectId}: ${p.client.fullName} upgraded to ${service.serviceName}. They now pay the rest of the downpayment.`,
    type: "success",
    link: `/admin/projects/${p.projectId}`,
  });
  await notifyClient(p.id, {
    title: "Your project has started",
    message: TOPIC_TEXT.startedLine,
    type: "success",
    tab: "payments",
  });
  return { serviceName: service.serviceName, price, credit: result.credit, toPay: result.legs.downpaymentAmount };
}

// ── 5. Reminders and the end of the hold (a daily duty of the cashflow tick) ─

const REMINDER_PREFIX = "topic_reminder:";

/** The daily duty, run once per WAT day however often the tick calls (the day is claimed first). */
export async function runTopicDailyDutyOnce(now = new Date()): Promise<{ reminded: number; lapsed: number } | null> {
  const key = `topic_duty_ran:${watDateKey(now)}`;
  try {
    await db.setting.create({ data: { key, value: now.toISOString() } });
  } catch {
    return null; // already ran today
  }
  return runTopicDailyDuty(now);
}

export async function runTopicDailyDuty(now = new Date()): Promise<{ reminded: number; lapsed: number }> {
  const settings = await getTopicSettings();
  const open = await db.project.findMany({
    where: { topicDeposit: true, topicStage: { notIn: ["UPGRADED", "LAPSED"] } },
    select: { id: true, projectId: true, topicStage: true, topicHoldUntil: true, createdAt: true, downpaymentDate: true, client: { select: { fullName: true } } },
  });
  let reminded = 0;
  let lapsed = 0;
  for (const p of open) {
    if (holdExpired(p.topicHoldUntil, now)) {
      const moved = await db.project.updateMany({
        where: { id: p.id, topicStage: p.topicStage, topicDeposit: true },
        data: { topicStage: "LAPSED", topicStageAt: now, status: "COMPLETED", finalCompletionDate: now },
      });
      if (moved.count === 1) {
        lapsed += 1;
        await db.projectStatusLog.create({
          data: { projectId: p.id, fromStatus: "DOWNPAYMENT_VERIFIED", toStatus: "COMPLETED", notes: "Topic package closed: the credit hold ended without the project being started." },
        });
      }
      continue;
    }
    const paidAt = p.downpaymentDate ?? p.createdAt;
    // Keys end with the project id (topic_reminder:<day>:<id>) so a test-project delete removes them too.
    const sentKeys = await db.setting.findMany({ where: { key: { startsWith: REMINDER_PREFIX, endsWith: `:${p.id}` } }, select: { key: true } });
    const sentDays = sentKeys.map((k) => Number(k.key.split(":")[1])).filter((n) => Number.isFinite(n));
    const day = reminderDue({ paidAt, now, stage: p.topicStage, reminderDays: settings.reminderDays, sentDays });
    if (day == null) continue;
    // Claim the day before sending, so two ticks never send it twice.
    try {
      await db.setting.create({ data: { key: `${REMINDER_PREFIX}${day}:${p.id}`, value: now.toISOString() } });
    } catch {
      continue;
    }
    const holdUntil = (await db.project.findUnique({ where: { id: p.id }, select: { topicHoldUntil: true } }))?.topicHoldUntil ?? null;
    const words = TOPIC_TEXT.reminder(day, p.topicStage as TopicStage, holdUntil);
    await notifyClient(p.id, {
      title: words.title,
      message: words.message,
      type: "info",
      email: { kind: "topic-reminder", heading: words.title, lines: [words.message], ctaLabel: "Open your dashboard" },
    });
    reminded += 1;
    if (settings.cooAlertDays.includes(day)) {
      await notifyOperations({
        title: "Topic client to follow up",
        message: `${p.projectId}: ${p.client.fullName}, day ${day} of their hold, still "${p.topicStage}". A WhatsApp message may help.`,
        type: "info",
        link: `/admin/projects/${p.projectId}?tab=topic`,
      });
    }
  }
  return { reminded, lapsed };
}
