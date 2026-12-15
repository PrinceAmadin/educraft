/**
 * Project registration (11 Dec 2026, founder): a student whose topic is not
 * approved yet (or who has not even been told to bring one) pays a small
 * commitment fee (₦1,500 today, the registration service's own price) so they
 * are in HQ and never lost. The fee is a DEPOSIT exactly like the topic
 * package's: no commission on it, it sits in the Operations Reserve, and it is
 * credited to the downpayment when staff activate the project.
 *
 * Two ways in:
 *  - the ordinary order form (no topic yet): stage AWAITING_TOPIC. If the
 *    supervisor asks for topics, the client buys the topic package from the
 *    Topic tab on the same project;
 *  - the public link `/register/topics` for students who already hold topics
 *    (given by EduCraft before the topic arm existed, or anyone): they list
 *    them, pay only the registration fee, stage TOPICS_UNAPPROVED.
 * Either way the client then tells us the approved topic (TOPIC_SUBMITTED) and
 * the founder or COO presses Activate: one project per ticked service, the
 * fee credited to the main one, and only then does the clock start.
 *
 * Pure: no DB, no imports from services/. Proved by `npm run check:registration`.
 * Every sentence a client reads is in REGISTRATION_TEXT (scanned by check:client-copy).
 */

import type { RegistrationStage } from "@prisma/client";
import { TOPIC_UPGRADE_SERVICE_CODES } from "@/lib/topics/rules";
import { upgradeLegs, type UpgradeLegs } from "@/lib/topics/rules";
import { baseOptionLabel } from "@/lib/variant-label";

/** The intake template a registration service carries (the service code is the founder's choice). */
export const REGISTRATION_TEMPLATE = "project_registration";

export function isRegistrationTemplate(template: string | null | undefined): boolean {
  return (template ?? "").trim() === REGISTRATION_TEMPLATE;
}

/** The public link for students who already hold topics their supervisor has not approved. */
export const REGISTRATION_TOPICS_PATH = "/register/topics";

/**
 * The project services a student may register for: the full, fixed-price
 * projects (undergraduate and postgraduate). Chapter-based orders are left out
 * for the same reason as the topic package: their chapters are picked on the
 * full order form.
 */
export const REGISTRATION_SERVICE_CODES: readonly string[] = TOPIC_UPGRADE_SERVICE_CODES;

export function isRegistrationService(code: string | null | undefined): boolean {
  return !!code && REGISTRATION_SERVICE_CODES.includes(code.trim().toUpperCase());
}

/** The most services one registration may tick. */
export const MAX_REGISTRATION_SERVICES = 4;

/** What the form sends: the ticked services, the first is the main one. */
export interface RegistrationPick {
  serviceCode: string;
  variantId?: string | null;
}

/** One line of the tick list: a project, or one of its options at its own price. */
export interface RegistrationChoice {
  /** "FYP-FULL" or "FYP-FULL:<variantId>". */
  key: string;
  serviceCode: string;
  variantId: string | null;
  label: string;
  price: number;
}

/** "Final Year Project (Full), with data analysis"; a project with no options keeps its plain name. */
export function registrationChoiceName(serviceName: string, variants: { id: string; name: string }[], variantId: string | null): string {
  if (variants.length === 0) return serviceName;
  const chosen = variantId ? variants.find((v) => v.id === variantId)?.name : baseOptionLabel(variants);
  return chosen ? `${serviceName}, ${chosen.toLowerCase()}` : serviceName;
}

/** Every line a project is listed as: the base first, then each option. */
export function registrationChoices(s: {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  variants: { id: string; name: string; priceAddon: number }[];
}): RegistrationChoice[] {
  return [null, ...s.variants].map((v) => ({
    key: v ? `${s.serviceCode}:${v.id}` : s.serviceCode,
    serviceCode: s.serviceCode,
    variantId: v?.id ?? null,
    label: registrationChoiceName(s.serviceName, s.variants, v?.id ?? null),
    price: s.basePrice + (v?.priceAddon ?? 0),
  }));
}

/** Tick or untick a line. The options of one project replace each other, keeping its place in the list. */
export function toggleChoice(picked: RegistrationChoice[], choice: RegistrationChoice): RegistrationChoice[] {
  if (picked.some((p) => p.key === choice.key)) return picked.filter((p) => p.key !== choice.key);
  if (picked.some((p) => p.serviceCode === choice.serviceCode)) return picked.map((p) => (p.serviceCode === choice.serviceCode ? choice : p));
  return picked.length >= MAX_REGISTRATION_SERVICES ? picked : [...picked, choice];
}

/** What is stored on the project (`Project.registrationServices`). */
export interface RegistrationServiceRow {
  serviceId: string;
  serviceCode: string;
  serviceName: string;
  variantId: string | null;
  main: boolean;
  /** The project this service became at activation (EC-XXXXX); null until then. */
  projectCode?: string | null;
}

/** Why a list of picked services cannot be registered, or null. */
export function registrationPicksProblem(picks: RegistrationPick[] | null | undefined): string | null {
  const list = picks ?? [];
  if (list.length === 0) return "Tick the project you are registering for";
  if (list.length > MAX_REGISTRATION_SERVICES) return `Tick at most ${MAX_REGISTRATION_SERVICES} projects`;
  const codes = list.map((p) => p.serviceCode.trim().toUpperCase());
  if (codes.some((c) => !isRegistrationService(c))) return "One of the projects you ticked is no longer available";
  if (new Set(codes).size !== codes.length) return "Each project can be ticked once";
  return null;
}

/** Reads the stored rows back, safely (an old or hand-edited value never throws). */
export function registrationServicesOf(raw: unknown): RegistrationServiceRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: RegistrationServiceRow[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.serviceId !== "string" || typeof o.serviceCode !== "string") continue;
    rows.push({
      serviceId: o.serviceId,
      serviceCode: o.serviceCode,
      serviceName: typeof o.serviceName === "string" ? o.serviceName : o.serviceCode,
      variantId: typeof o.variantId === "string" && o.variantId ? o.variantId : null,
      main: o.main === true,
      projectCode: typeof o.projectCode === "string" && o.projectCode ? o.projectCode : null,
    });
  }
  // Exactly one main: the first marked, else the first row.
  const mainAt = Math.max(0, rows.findIndex((r) => r.main));
  return rows.map((r, i) => ({ ...r, main: i === mainAt }));
}

export function mainRegistrationService(rows: RegistrationServiceRow[]): RegistrationServiceRow | null {
  return rows.find((r) => r.main) ?? rows[0] ?? null;
}

// ── The topics a public-link student already holds ─────────────────────

export const MIN_REGISTRATION_TOPICS = 3;
export const MAX_REGISTRATION_TOPICS = 10;
export const MIN_TOPIC_LENGTH = 10;

/** Trimmed, blank lines dropped, duplicates (any case) dropped. */
export function cleanTopics(list: (string | null | undefined)[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list ?? []) {
    const t = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** Why a public-link student's topic list cannot be accepted, or null. */
export function registrationTopicsProblem(list: (string | null | undefined)[] | null | undefined): string | null {
  const topics = cleanTopics(list);
  if (topics.length < MIN_REGISTRATION_TOPICS) return `Add the ${MIN_REGISTRATION_TOPICS} or more topics you were given`;
  if (topics.length > MAX_REGISTRATION_TOPICS) return `Add at most ${MAX_REGISTRATION_TOPICS} topics`;
  if (topics.some((t) => t.length < MIN_TOPIC_LENGTH)) return "Type each topic in full, as your supervisor will read it";
  return null;
}

/** Why an approved topic the client typed cannot be saved, or null. */
export function approvedTopicProblem(title: string | null | undefined): string | null {
  const t = (title ?? "").trim();
  if (t.length < MIN_TOPIC_LENGTH) return "Type the topic in full, as your supervisor approved it";
  if (t.length > 300) return "That topic is too long";
  return null;
}

// ── The stage machine ───────────────────────────────────────────────────

export type RegistrationAction = "submit_topic" | "reopen" | "activate" | "close";

/** The stages a registration is still open in: it sits on the Registration tab. */
export const OPEN_REGISTRATION_STAGES = ["AWAITING_TOPIC", "TOPICS_UNAPPROVED", "TOPIC_SUBMITTED"] as const satisfies readonly RegistrationStage[];

export function isOpenRegistration(stage: RegistrationStage | null | undefined): boolean {
  return !!stage && (OPEN_REGISTRATION_STAGES as readonly string[]).includes(stage);
}

/**
 * The next stage, or null when the action is not allowed from here.
 * `reopen` sends a submitted topic back (staff found it wrong): to the list if
 * the student came with topics, else to waiting.
 */
export function nextRegistrationStage(
  stage: RegistrationStage | null | undefined,
  action: RegistrationAction,
  opts: { withTopics?: boolean } = {}
): RegistrationStage | null {
  const waiting: RegistrationStage = opts.withTopics ? "TOPICS_UNAPPROVED" : "AWAITING_TOPIC";
  // A closed registration can come back: the student returned after all.
  if (stage === "CLOSED") return action === "reopen" ? waiting : null;
  if (!isOpenRegistration(stage)) return null;
  switch (action) {
    case "submit_topic":
      return "TOPIC_SUBMITTED";
    case "reopen":
      return stage === "TOPIC_SUBMITTED" ? waiting : null;
    case "activate":
      return stage === "TOPIC_SUBMITTED" ? "ACTIVATED" : null;
    case "close":
      return "CLOSED";
  }
}

/**
 * Whether the student may buy the topic package from their Topic tab: a
 * registration with no topics yet, and no topic package already started on it.
 * A public-link student already holds topics (and never pays the topic fee).
 */
export function canBuyTopics(p: { registrationStage: RegistrationStage | null; registeredWithTopics: boolean; topicStage: string | null }): boolean {
  return p.registrationStage === "AWAITING_TOPIC" && !p.registeredWithTopics && p.topicStage == null;
}

// ── Activation's money ──────────────────────────────────────────────────

export interface ActivationLine {
  serviceCode: string;
  /** The service's price today (base + option). */
  price: number;
  downpaymentPercent: number;
}

export interface ActivationOutcome extends UpgradeLegs {
  serviceCode: string;
  price: number;
  /** The deposit credited to this line (only the main one carries it). */
  credit: number;
  main: boolean;
}

/**
 * One project per ticked service: the main one (the first) gets the whole
 * deposit credited to its downpayment; every other one is an ordinary order
 * owing its full downpayment.
 */
export function activationPlan(lines: ActivationLine[], depositIn: number): ActivationOutcome[] {
  return lines.map((l, i) => {
    const credit = i === 0 ? Math.max(0, Math.round(depositIn)) : 0;
    return { serviceCode: l.serviceCode, price: Math.round(l.price), credit, main: i === 0, ...upgradeLegs(l.price, credit, l.downpaymentPercent) };
  });
}

/** Services that study the same topic (a proposal and the report it proposes). */
const SAME_TOPIC_GROUPS: readonly (readonly string[])[] = [
  ["FYP-FULL", "FYP-PROP"],
  ["THESIS", "PHD-THESIS"],
];

/** The title of another ticked project: the approved topic when it is the same study, else its own, still to come. */
export function otherProjectTitle(mainCode: string, other: { serviceCode: string; serviceName: string }, approvedTopic: string): string {
  const same = SAME_TOPIC_GROUPS.some((g) => g.includes(mainCode) && g.includes(other.serviceCode));
  return same ? approvedTopic : `${other.serviceName}: topic to confirm`;
}

/** How long a registration has waited, in whole days. */
export function daysRegistered(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 86_400_000));
}

// ── Wording ─────────────────────────────────────────────────────────────

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;

/** Everything a client reads about their registration. */
export const REGISTRATION_TEXT = {
  formIntro: (fee: number) =>
    `Register your project with EduCraft for ${naira(fee)} and you are first in line once your topic is approved. The ${naira(fee)} comes off your project when it starts.`,
  linkIntro: (fee: number) =>
    `Already have 3 or more topics your supervisor has not approved yet? Register them here for ${naira(fee)}. When your supervisor picks one, tell us on your dashboard and we start. The ${naira(fee)} comes off your project.`,
  tabsLabel: "Do you have topics already?",
  tabNoTopic: "No topic yet",
  tabTopics: "I have topics, not approved",
  servicesHintTopics: "Tick every one you plan to order. The first one you tick is your main project. You type your topics on the next page.",
  continueToTopics: "Next: type my topics",
  servicesQuestion: "Which project are you registering for?",
  servicesHint: "Tick every one you plan to order. The first one you tick is your main project; its form comes next.",
  mainBadge: "Main project",
  topicOptionalLabel: "Topic (if you have one)",
  topicOptionalHint: "Leave it blank if your supervisor has not approved a topic yet.",
  topicsLabel: "The topics you were given",
  topicsHint: `List at least ${MIN_REGISTRATION_TOPICS}, one per box, as you will give them to your supervisor.`,
  addTopic: "Add another topic",
  payNow: "Pay now",
  nextSteps:
    "You'll be taken to a secure page to pay. Once it goes through, you can sign in to your dashboard and tell us your approved topic there. Your project's price and days start only when we start it.",
  terms: (fee: number) =>
    `I agree to EduCraft's terms: ${naira(fee)} registers me and comes off my project when it starts. The project's own price is paid then.`,
  successTitle: "You're registered",
  paidHeading: "Registration paid",
  paidLine: (fee: number) => `Your ${naira(fee)} is confirmed. It comes off your project when it starts.`,
  afterPaid: "When your supervisor approves a topic, open the Topic tab on your dashboard and tell us.",
  stageHeadline: {
    AWAITING_TOPIC: "You're registered. Tell us as soon as your supervisor approves a topic.",
    TOPICS_UNAPPROVED: "You're registered. When your supervisor picks one of your topics, tell us here.",
    TOPIC_SUBMITTED: "Thank you. We're checking your approved topic and will start your project shortly.",
    ACTIVATED: "Your project has started.",
    CLOSED: "This registration has closed.",
  } satisfies Record<RegistrationStage, string>,
  approvedQuestion: "Has your supervisor approved a topic?",
  pickLabel: "Pick the one your supervisor chose",
  modifiedLabel: "Approved with changes? Type the approved wording",
  typeApprovedLabel: "Type the topic your supervisor approved",
  submitApproved: "Send my approved topic",
  openTopic: "Open my topic",
  needTopicsQuestion: "Has your supervisor asked you to bring topics?",
  buyTopics: (fee: number) => `Get 3 researched topics for ${naira(fee)}`,
  buyTopicsHint: (fee: number) =>
    `We draft three topics for your department, then the page your supervisor approves. The ${naira(fee)} also comes off your project.`,
  submittedLine: (title: string) => `You told us your approved topic: "${title}". We'll start your project shortly.`,
  clockLine: "Your days start counting when your project starts.",
  servicesLine: (names: string[]) => `Registered for: ${names.join(", ")}.`,
  creditLine: (credit: number) => `${naira(credit)} paid so far, all of it coming off your project.`,
  activatedLine: "Your project has started. Pay the rest of your downpayment on the Payments tab and we begin writing.",
  startedTitle: "Your project has started",
  submittedTitle: "We have your approved topic",
  topicPaid: (fee: number) => `Your ${naira(fee)} is confirmed. We're preparing your three topics.`,
} as const;

/** Staff wording (not scanned as client copy, kept here so the panel and card agree). */
export const REGISTRATION_STAFF_TEXT = {
  subTabs: {
    AWAITING_TOPIC: "No topic yet",
    TOPICS_UNAPPROVED: "Topics, not approved",
    TOPIC_SUBMITTED: "Ready to activate",
  } satisfies Record<(typeof OPEN_REGISTRATION_STAGES)[number], string>,
  empty: {
    AWAITING_TOPIC: "Nobody is waiting without a topic.",
    TOPICS_UNAPPROVED: "Nobody is waiting on topics they were given.",
    TOPIC_SUBMITTED: "No approved topics waiting for you.",
    CLOSED: "No closed registrations.",
  } satisfies Record<(typeof OPEN_REGISTRATION_STAGES)[number] | "CLOSED", string>,
  linksTitle: "Links to send",
  linksHint: (fee: string) => `Both cost ${fee}. A student who opens the wrong one can switch at the top of the form.`,
  linkTopicsTitle: "They already have topics, not approved",
  linkTopicsHint: "The form asks them to type 3 to 10 topics first.",
  linkPlainTitle: "They have no topic yet",
  linkPlainHint: "The topic is left blank. They can buy topics later from their Topic tab.",
  copyLink: "Copy link",
  openLink: "Open",
  noService: 'Project registration is not on sale yet. Add it on Settings > Services with the intake form "Project registration".',
  registeredFor: "Registered for",
  paidIn: (credit: string, activated: boolean) => (activated ? `${credit} paid in so far.` : `${credit} paid in. It comes off the downpayment when you activate.`),
  topicsGiven: "Topics they were given",
  approvedTopic: "The approved topic",
  approvedHint: "The student sends it from their dashboard. Type it here if they told you another way.",
  approvedHintReady: "Check it reads as the supervisor approved it, then activate.",
  saveTopic: "Save topic",
  activate: "Activate",
  activateTitle: "Activate this registration?",
  restMissing: (names: string[]) => `Not created yet: ${names.join(", ")}.`,
  closeTitle: "Close this registration?",
  closeConfirm: "Use this when the student will not go ahead. It stays under Closed and you can reopen it. Nothing is refunded.",
  reopenClosed: "Reopen registration",
  activateConfirm: (n: number) =>
    n > 1
      ? `Start ${n} projects now? The registration fee comes off the main one, and every project's days start counting today.`
      : "Start the project now? The registration fee comes off its downpayment and its days start counting today.",
  reopen: "Send back to waiting",
  closedTab: "Closed",
  buildRest: "Create the rest",
  close: "Close registration",
  followUp: (name: string) =>
    `Hello ${name}, this is EduCraft. Has your supervisor approved your project topic yet? Once they do, tell us on your dashboard and we start your project.`,
} as const;
