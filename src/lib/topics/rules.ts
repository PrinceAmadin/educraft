/**
 * The topic package (7 Dec 2026, founder): a student who has no approved topic
 * pays a small, fully credited fee (₦2,500, the TOPIC service's own price) and
 * gets 3 researched topics, then the approval page their supervisor signs off
 * (one aim, 4–5 objectives, research questions). The money is a DEPOSIT: no
 * commission on it, and it counts toward their project's downpayment when they
 * come back within the hold (60 days), at the price of the day they paid.
 *
 * Pure: no DB, no imports from services/. Proved by `npm run check:topics`.
 * Every sentence a client reads is in TOPIC_TEXT (scanned by check:client-copy).
 */

import type { TopicStage } from "@prisma/client";
import type { DegreeLevel } from "@/lib/degree-level";
import { ENT_SERVICE_CODE } from "@/lib/ent-intake";

export const TOPIC_SERVICE_CODE = "TOPIC";

export function isTopicService(serviceCode: string | null | undefined): boolean {
  return serviceCode === TOPIC_SERVICE_CODE;
}

/**
 * The services a topic client may name as the one they intend to order (and
 * upgrade into). A chapter-based order is left out: it needs its chapters
 * picked, which is the full order form's job.
 */
export const TOPIC_UPGRADE_SERVICE_CODES = [
  "FYP-FULL",
  "FYP-PROP",
  "SEM",
  // The one ENT service since 8 Dec 2026 (ENT-PROJ merged into it).
  "BIZ-PROP",
  "THESIS",
  // PhD has a list price since 8 Dec 2026 (₦200,000), so it can be held.
  "PHD-THESIS",
] as const;
// The combos left this list when the cart replaced them (8 Dec 2026): a topic
// already paid for with a combo in mind still upgrades from its stored code.

export function isTopicUpgradeService(code: string | null | undefined): boolean {
  return !!code && (TOPIC_UPGRADE_SERVICE_CODES as readonly string[]).includes(code);
}

/**
 * What the stage drafts (8 Dec 2026, founder). An ENT report is written on a
 * business, not a research topic: its stage drafts three business ideas and
 * the page is the idea for the lecturer, with no aim or objectives.
 */
export type TopicMode = "RESEARCH" | "BUSINESS";

export function topicModeForService(code: string | null | undefined): TopicMode {
  return code === ENT_SERVICE_CODE ? "BUSINESS" : "RESEARCH";
}

// ── Settings ─────────────────────────────────────────────────────────────

export const TOPIC_SETTING_KEYS = {
  holdDays: "topic_hold_days",
  reminderDays: "topic_reminder_days",
  cooAlertDays: "topic_coo_alert_days",
  freeRounds: "topic_free_rounds",
} as const;

export interface TopicSettings {
  /** Days the credit and the price are held from payment. */
  holdDays: number;
  /** Days after payment when the client is reminded. */
  reminderDays: number[];
  /** Of those, the days the COO is told too. */
  cooAlertDays: number[];
  /** Rounds of topics included in the fee: the first, plus one after a rejection. */
  freeRounds: number;
}

export const TOPIC_DEFAULTS: TopicSettings = {
  holdDays: 60,
  reminderDays: [3, 10, 21, 45, 55],
  cooAlertDays: [10, 45],
  freeRounds: 2,
};

/** Topics a client sees per round, and how many are drafted to choose them from. */
export const TOPICS_PER_ROUND = 3;
export const TOPIC_CANDIDATES = 6;
/** Below this many published works, a topic is too thin to write five chapters on. */
export const MIN_WORKS_FOR_TOPIC = 15;
/**
 * The same floor by level: a dissertation or thesis reviews far more work than
 * an undergraduate project (the levels' own reference floors are 40/60/100),
 * so a topic needs more published work behind it before it is offered.
 */
export const MIN_WORKS_BY_LEVEL: Record<DegreeLevel, number> = { UNDERGRADUATE: MIN_WORKS_FOR_TOPIC, MASTERS: 30, PHD: 50 };

export function minWorksFor(level: DegreeLevel | null | undefined): number {
  return MIN_WORKS_BY_LEVEL[level ?? "UNDERGRADUATE"] ?? MIN_WORKS_FOR_TOPIC;
}

function parseDays(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  const days = raw
    .split(",")
    .map((d) => Number(d.trim()))
    .filter((d) => Number.isInteger(d) && d > 0 && d <= 365);
  return days.length > 0 ? Array.from(new Set(days)).sort((a, b) => a - b) : null;
}

function parseInt0(raw: string | null | undefined, min: number, max: number): number | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** Reads the Setting rows; anything blank or broken falls back to the default. */
export function topicSettingsFrom(raw: Partial<Record<keyof typeof TOPIC_SETTING_KEYS, string | null>>): TopicSettings {
  const holdDays = parseInt0(raw.holdDays, 7, 365) ?? TOPIC_DEFAULTS.holdDays;
  const reminderDays = (parseDays(raw.reminderDays) ?? TOPIC_DEFAULTS.reminderDays).filter((d) => d < holdDays);
  const cooAlertDays = (parseDays(raw.cooAlertDays) ?? TOPIC_DEFAULTS.cooAlertDays).filter((d) => d < holdDays);
  const freeRounds = parseInt0(raw.freeRounds, 1, 5) ?? TOPIC_DEFAULTS.freeRounds;
  return { holdDays, reminderDays, cooAlertDays, freeRounds };
}

// ── The hold ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

export function holdUntilFrom(paidAt: Date, holdDays: number): Date {
  return new Date(paidAt.getTime() + holdDays * DAY_MS);
}

export function holdExpired(holdUntil: Date | null, now: Date): boolean {
  return !!holdUntil && now.getTime() > holdUntil.getTime();
}

/** Whole days left on the hold (0 on its last day, never negative). */
export function holdDaysLeft(holdUntil: Date | null, now: Date): number {
  if (!holdUntil) return 0;
  return Math.max(0, Math.ceil((holdUntil.getTime() - now.getTime()) / DAY_MS));
}

/** Whole days since the package was paid for. */
export function daysSince(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY_MS));
}

// ── Stages ───────────────────────────────────────────────────────────────

/** Stages that end the package: nothing more happens to them. */
export const CLOSED_STAGES: readonly TopicStage[] = ["UPGRADED", "LAPSED"];

export function isOpenStage(stage: TopicStage | null | undefined): boolean {
  return !!stage && !CLOSED_STAGES.includes(stage);
}

/** Who moves the package from one stage to the next, and how. */
export type TopicAction =
  | "release_topics" // staff: the 3 topics go to the client
  | "choose_topic" // client: picks one
  | "page_drafted" // system: the approval page is written
  | "release_page" // staff: the page goes to the client
  | "supervisor_approved" // client
  | "supervisor_changes" // client
  | "supervisor_rejected" // client
  | "new_round" // staff or system: a fresh set of topics
  | "upgrade" // client: starts the project
  | "lapse"; // system: the hold ran out

const MOVES: Record<TopicAction, { from: readonly TopicStage[]; to: TopicStage }> = {
  release_topics: { from: ["TOPICS_DRAFTING"], to: "TOPICS_READY" },
  choose_topic: { from: ["TOPICS_READY"], to: "TOPIC_CHOSEN" },
  page_drafted: { from: ["TOPIC_CHOSEN"], to: "PAGE_READY" },
  release_page: { from: ["PAGE_READY", "CHANGES_ASKED"], to: "AWAITING_SUPERVISOR" },
  supervisor_approved: { from: ["AWAITING_SUPERVISOR", "CHANGES_ASKED"], to: "APPROVED" },
  supervisor_changes: { from: ["AWAITING_SUPERVISOR"], to: "CHANGES_ASKED" },
  supervisor_rejected: { from: ["AWAITING_SUPERVISOR", "CHANGES_ASKED"], to: "REJECTED" },
  new_round: { from: ["REJECTED"], to: "TOPICS_DRAFTING" },
  upgrade: { from: ["APPROVED"], to: "UPGRADED" },
  lapse: {
    from: ["TOPICS_DRAFTING", "TOPICS_READY", "TOPIC_CHOSEN", "PAGE_READY", "AWAITING_SUPERVISOR", "CHANGES_ASKED", "REJECTED", "APPROVED"],
    to: "LAPSED",
  },
};

/** The stage an action leads to, or null when it is not allowed from here. */
export function nextStage(stage: TopicStage | null | undefined, action: TopicAction): TopicStage | null {
  if (!stage) return null;
  const move = MOVES[action];
  return move.from.includes(stage) ? move.to : null;
}

export function allowedFrom(action: TopicAction): readonly TopicStage[] {
  return MOVES[action].from;
}

/** A new round after a rejection is free while the rounds used are under the allowance. */
export function newRoundIsFree(roundsSoFar: number, freeRounds: number): boolean {
  return roundsSoFar < freeRounds;
}

// ── Reminders ────────────────────────────────────────────────────────────

/** Stages in which we are waiting on the student, so a reminder makes sense. */
export const REMIND_STAGES: readonly TopicStage[] = ["TOPICS_READY", "AWAITING_SUPERVISOR", "CHANGES_ASKED", "APPROVED"];

/**
 * The reminder due today, if any: the latest schedule day already reached that
 * has not been sent. Sending only the latest means a missed day never fires
 * three reminders at once.
 */
export function reminderDue(input: {
  paidAt: Date;
  now: Date;
  stage: TopicStage | null;
  reminderDays: number[];
  sentDays: number[];
}): number | null {
  if (!input.stage || !REMIND_STAGES.includes(input.stage)) return null;
  const elapsed = daysSince(input.paidAt, input.now);
  const reached = input.reminderDays.filter((d) => d <= elapsed);
  if (reached.length === 0) return null;
  const latest = reached[reached.length - 1];
  return input.sentDays.includes(latest) ? null : latest;
}

// ── The upgrade's money ─────────────────────────────────────────────────

export interface UpgradeLegs {
  /** What the client still pays to start: the downpayment less the deposit. */
  downpaymentAmount: number;
  balanceAmount: number;
  /** The deposit already covers the whole downpayment (a very cheap service). */
  downpaymentCovered: boolean;
}

/**
 * The project's two legs once the deposit is credited. The downpayment is the
 * service's normal share of the full price, less what is already in; the
 * balance is untouched (it is the rest of the price, as on any order). If the
 * deposit is ever larger than the downpayment, the surplus comes off the balance.
 */
export function upgradeLegs(price: number, depositIn: number, downpaymentPercent: number): UpgradeLegs {
  const p = Math.max(0, Math.round(price));
  const deposit = Math.max(0, Math.round(depositIn));
  const fullDown = Math.round((p * downpaymentPercent) / 100);
  if (deposit >= fullDown) {
    return { downpaymentAmount: 0, balanceAmount: Math.max(0, p - deposit), downpaymentCovered: true };
  }
  return { downpaymentAmount: fullDown - deposit, balanceAmount: p - fullDown, downpaymentCovered: false };
}

/** A wa.me link to a Nigerian number typed any common way ("0706…", "+234 706…"), with a message ready. */
export function waMeLink(phone: string, message: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const intl = digits.startsWith("234") ? digits : digits.startsWith("0") ? `234${digits.slice(1)}` : `234${digits}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}

// ── Wording ─────────────────────────────────────────────────────────────

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

const dateText = (d: Date) =>
  d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });

/** Everything a client reads about their topic package. */
export const TOPIC_TEXT = {
  serviceLine: (fee: number) =>
    `Three researched topics for your department, then the page your supervisor approves: your aim, objectives and research questions. The ${naira(fee)} comes off your project when you start it.`,
  heldLine: (credit: number, price: number | null, until: Date) =>
    price
      ? `Your ${naira(credit)} credit and today's price of ${naira(price)} are held until ${dateText(until)}.`
      : `Your ${naira(credit)} credit is held until ${dateText(until)}.`,
  expiredLine: "The time to start your project with this credit has passed. Message us and we will see what we can do.",
  haveOwnQuestion: "Do you already have a topic?",
  haveOwnNo: "No, suggest three topics for me",
  haveOwnYes: "Yes, I only need the page for my supervisor",
  haveOwnHint: "Type it the way you will give it to your supervisor. We write your aim, objectives and research questions for it.",
  stageHeadline: {
    TOPICS_DRAFTING: "We're preparing your three topics.",
    TOPICS_READY: "Your three topics are ready. Pick the one you want to take to your supervisor.",
    TOPIC_CHOSEN: "We're writing the page for your supervisor.",
    PAGE_READY: "We're writing the page for your supervisor.",
    AWAITING_SUPERVISOR: "Your page is ready. Take it to your supervisor, then tell us what they said.",
    CHANGES_ASKED: "We're making the changes your supervisor asked for.",
    REJECTED: "We're preparing new topics for you.",
    APPROVED: "Your topic is approved. Start your project whenever you are ready.",
    UPGRADED: "Your project has started.",
    LAPSED: "This topic package has closed.",
  } satisfies Record<TopicStage, string>,
  chooseButton: "Choose this topic",
  chooseConfirm: (title: string) => `Take "${title}" to your supervisor? We will write your page for it.`,
  downloadPage: "Download the page for your supervisor",
  askedWhat: "What did your supervisor say?",
  approvedButton: "Approved",
  changesButton: "Asked for changes",
  rejectedButton: "Rejected it",
  changesPlaceholder: "Tell us what your supervisor asked you to change.",
  rejectedPlaceholder: "What did your supervisor say? (optional)",
  sendButton: "Send",
  rejectedFree: "We'll send you three new topics at no extra cost.",
  rejectedPaid: (fee: number) =>
    `Your included rounds are used up. A new set of three topics is ${naira(fee)}, and it also comes off your project.`,
  startButton: "Start my project",
  startLine: (service: string, price: number, credit: number, toPay: number) =>
    `${service}: ${naira(price)}. Your ${naira(credit)} is already counted, so you pay ${naira(toPay)} to start.`,
  startedLine: "Your project has started. Pay the rest of your downpayment to begin.",
  literatureLine: (works: number) =>
    works >= 1000 ? "Plenty of published work exists on this." : `About ${Math.round(works / 10) * 10 || works} published works exist on this.`,
  // Reminders (bell + email). Day = days since they paid.
  reminder: (day: number, stage: TopicStage, holdUntil: Date | null): { title: string; message: string } => {
    if (stage === "TOPICS_READY") {
      return { title: "Your topics are waiting", message: "Pick one of your three topics and we'll write the page for your supervisor." };
    }
    if (stage === "APPROVED") {
      return {
        title: "Ready to start your project?",
        message: holdUntil
          ? `Your topic is approved. Your credit and price are held until ${dateText(holdUntil)}.`
          : "Your topic is approved. Start your project whenever you are ready.",
      };
    }
    if (holdUntil && day >= 50) {
      return {
        title: "Your credit is about to end",
        message: `Your credit and today's price are held until ${dateText(holdUntil)}. Tell us what your supervisor said so we can start.`,
      };
    }
    return { title: "Has your supervisor seen your topic?", message: "Tell us what they said, and we'll take it from there." };
  },
} as const;

/**
 * The same sentences for an ENT business-idea stage: ideas instead of topics,
 * the lecturer instead of the supervisor. Everything not named here is the
 * research wording, which already fits.
 */
export const IDEA_TEXT = {
  ...TOPIC_TEXT,
  serviceLine: (fee: number) =>
    `Three business ideas that fit your course and your city, then the page your lecturer approves. The ${naira(fee)} comes off your report when you start it.`,
  haveOwnQuestion: "Do you already have a business idea?",
  haveOwnNo: "No, suggest three business ideas for me",
  haveOwnYes: "Yes, I only need the page for my lecturer",
  haveOwnHint: "Name the business and say what it sells. We write the page for your lecturer from it.",
  stageHeadline: {
    ...TOPIC_TEXT.stageHeadline,
    TOPICS_DRAFTING: "We're preparing your three business ideas.",
    TOPICS_READY: "Your three business ideas are ready. Pick the one you want to take to your lecturer.",
    TOPIC_CHOSEN: "We're writing the page for your lecturer.",
    PAGE_READY: "We're writing the page for your lecturer.",
    AWAITING_SUPERVISOR: "Your page is ready. Take it to your lecturer, then tell us what they said.",
    CHANGES_ASKED: "We're making the changes your lecturer asked for.",
    REJECTED: "We're preparing new business ideas for you.",
    APPROVED: "Your business idea is approved. Start your report whenever you are ready.",
    UPGRADED: "Your report has started.",
  } satisfies Record<TopicStage, string>,
  chooseButton: "Choose this idea",
  chooseConfirm: (title: string) => `Take "${title}" to your lecturer? We will write your page for it.`,
  downloadPage: "Download the page for your lecturer",
  askedWhat: "What did your lecturer say?",
  changesPlaceholder: "Tell us what your lecturer asked you to change.",
  rejectedPlaceholder: "What did your lecturer say? (optional)",
  rejectedFree: "We'll send you three new business ideas at no extra cost.",
  rejectedPaid: (fee: number) =>
    `Your included rounds are used up. A new set of three ideas is ${naira(fee)}, and it also comes off your report.`,
  startButton: "Start my report",
  startedLine: "Your report has started. Pay the rest of your downpayment to begin.",
} as const;

/** The client wording for a stage's mode. */
export function topicTextFor(mode: TopicMode): typeof TOPIC_TEXT {
  return mode === "BUSINESS" ? (IDEA_TEXT as unknown as typeof TOPIC_TEXT) : TOPIC_TEXT;
}

/** What staff read about a package's stage (admin screens only). */
export const TOPIC_STAFF_TEXT = {
  stage: {
    TOPICS_DRAFTING: "Drafting topics",
    TOPICS_READY: "Topics sent, waiting for a pick",
    TOPIC_CHOSEN: "Topic chosen, drafting the page",
    PAGE_READY: "Page drafted, check and send it",
    AWAITING_SUPERVISOR: "With the supervisor",
    CHANGES_ASKED: "Supervisor asked for changes",
    REJECTED: "Rejected, new round needed",
    APPROVED: "Approved, not started yet",
    UPGRADED: "Upgraded to a project",
    LAPSED: "Lapsed",
  } satisfies Record<TopicStage, string>,
  /** Stages where the next move is ours. */
  ourMove: ["TOPICS_DRAFTING", "PAGE_READY", "CHANGES_ASKED", "REJECTED"] as readonly TopicStage[],
  /** The COO's follow-up message to a topic client (a starting point; they edit it in WhatsApp). */
  followUp: (first: string, stage: TopicStage): string => {
    if (stage === "TOPICS_READY") return `Hi ${first}, it's EduCraft. Your three topics are on your dashboard. Have you picked one?`;
    if (stage === "APPROVED") return `Hi ${first}, it's EduCraft. Congratulations on your approved topic! Ready to start your project?`;
    return `Hi ${first}, it's EduCraft. Has your supervisor looked at your topic yet?`;
  },
} as const;
