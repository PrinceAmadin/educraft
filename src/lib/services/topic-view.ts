/**
 * The topic package's read side: settings, the intended project's price, the
 * stored approval page and the views the client and staff screens render.
 * Kept free of Claude and Excel code so client pages stay light; the actions
 * (drafting, the upgrade, reminders) are in topics.ts.
 */

import type { Prisma, TopicStage } from "@prisma/client";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import type { ResearchModeNumber } from "@/lib/generation/department-map";
import { projectNetInflow } from "@/lib/services/finance/buckets";
import {
  TOPIC_DEFAULTS,
  TOPIC_SETTING_KEYS,
  TOPIC_UPGRADE_SERVICE_CODES,
  holdExpired,
  isTopicUpgradeService,
  topicModeForService,
  topicSettingsFrom,
  upgradeLegs,
  type TopicMode,
  type TopicSettings,
} from "@/lib/topics/rules";
import { buildApprovalPageDocx } from "@/lib/topics/approval-page-docx";
import { callName } from "@/lib/call-name";

export class TopicError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// ── Settings and the intended project ───────────────────────────────────

export async function getTopicSettings(): Promise<TopicSettings> {
  try {
    const keys = Object.values(TOPIC_SETTING_KEYS);
    const s = await getSettings(keys);
    return topicSettingsFrom({
      holdDays: s[TOPIC_SETTING_KEYS.holdDays],
      reminderDays: s[TOPIC_SETTING_KEYS.reminderDays],
      cooAlertDays: s[TOPIC_SETTING_KEYS.cooAlertDays],
      freeRounds: s[TOPIC_SETTING_KEYS.freeRounds],
    });
  } catch {
    return TOPIC_DEFAULTS;
  }
}

export interface TopicUpgradeOption {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  variants: { id: string; name: string; priceAddon: number }[];
}

/** The projects a topic student may name, active only, in catalogue order. */
export async function listTopicUpgradeOptions(): Promise<TopicUpgradeOption[]> {
  const rows = await db.service.findMany({
    where: { serviceCode: { in: [...TOPIC_UPGRADE_SERVICE_CODES] }, isActive: true, pricingModel: "FIXED" },
    orderBy: [{ sortOrder: "asc" }],
    select: {
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, priceAddon: true } },
    },
  });
  return rows.filter((r) => r.basePrice > 0);
}

/** The intended project, priced now: this is the price held for the student. */
export async function resolveTopicIntent(
  serviceCode: string | null | undefined,
  variantId: string | null | undefined,
): Promise<{ serviceId: string; serviceCode: string; serviceName: string; variantId: string | null; price: number }> {
  if (!isTopicUpgradeService(serviceCode)) throw new TopicError("Choose the project you plan to order");
  const service = await db.service.findFirst({
    where: { serviceCode: serviceCode as string, isActive: true },
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      variants: { where: { isActive: true }, select: { id: true, priceAddon: true } },
    },
  });
  if (!service || !(service.basePrice > 0)) throw new TopicError("That project is not available to order right now");
  let addon = 0;
  let chosenVariant: string | null = null;
  if (variantId) {
    const v = service.variants.find((x) => x.id === variantId);
    if (!v) throw new TopicError("That option is no longer available");
    addon = v.priceAddon;
    chosenVariant = v.id;
  }
  return {
    serviceId: service.id,
    serviceCode: service.serviceCode,
    serviceName: service.serviceName,
    variantId: chosenVariant,
    price: Math.round(service.basePrice + addon),
  };
}

// ── The stored approval page ────────────────────────────────────────────

export interface TopicPage {
  title: string;
  aim: string;
  objectives: string[];
  questions: string[];
  modeNumber: ResearchModeNumber | null;
  draftedAt: string;
  editedAt?: string | null;
  /** The independent check's overall scores (advisory, staff only). */
  check?: { related: number; strong: number; achievable: number; summary: string } | null;
  /** What the client said their supervisor asked to change. */
  changeNote?: string | null;
  /**
   * An ENT business-idea page (8 Dec 2026): the idea for the lecturer, in place
   * of the aim, objectives and questions (which are then empty).
   */
  business?: BusinessPage | null;
}

export interface BusinessPage {
  name: string;
  /** What it sells. */
  sells: string;
  /** Who buys it, and where. */
  customers: string;
  /** The city or state it runs in. */
  place: string;
  /** Why it fits the student's city and course. */
  why: string;
}

function businessOf(value: unknown): BusinessPage | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Partial<Record<keyof BusinessPage, unknown>>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (typeof b.name !== "string") return null;
  return { name: b.name, sells: str(b.sells), customers: str(b.customers), place: str(b.place), why: str(b.why) };
}

export function dataOf(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

export function pageOf(additionalData: Prisma.JsonValue | null): TopicPage | null {
  const page = dataOf(additionalData).topicPage;
  if (!page || typeof page !== "object") return null;
  const p = page as Partial<TopicPage>;
  if (typeof p.title !== "string" || typeof p.aim !== "string" || !Array.isArray(p.objectives)) return null;
  return {
    title: p.title,
    aim: p.aim,
    objectives: p.objectives.filter((o): o is string => typeof o === "string"),
    questions: Array.isArray(p.questions) ? p.questions.filter((q): q is string => typeof q === "string") : [],
    modeNumber: (p.modeNumber ?? null) as ResearchModeNumber | null,
    draftedAt: typeof p.draftedAt === "string" ? p.draftedAt : new Date(0).toISOString(),
    editedAt: p.editedAt ?? null,
    check: p.check ?? null,
    changeNote: p.changeNote ?? null,
    business: businessOf(p.business),
  };
}

/** Which stage this package runs: research topics, or ENT business ideas. */
export async function topicModeOf(p: { lockedUpgradeServiceId: string | null }): Promise<TopicMode> {
  if (!p.lockedUpgradeServiceId) return "RESEARCH";
  const s = await db.service.findUnique({ where: { id: p.lockedUpgradeServiceId }, select: { serviceCode: true } });
  return topicModeForService(s?.serviceCode);
}

export const TOPIC_SELECT = {
  id: true,
  projectId: true,
  status: true,
  topicDeposit: true,
  topicStage: true,
  registrationStage: true,
  topicStageAt: true,
  topicHoldUntil: true,
  topicRounds: true,
  lockedUpgradeServiceId: true,
  lockedUpgradeVariantId: true,
  lockedUpgradePrice: true,
  projectTitle: true,
  matricNumber: true,
  specialInstructions: true,
  departmentOutline: true,
  intakeModeAnswer: true,
  additionalData: true,
  degreeLevel: true,
  cashflowVersionId: true,
  createdAt: true,
  ambassadorId: true,
  ambassador: { select: { userId: true } },
  client: {
    select: {
      fullName: true,
      department: true,
      faculty: true,
      level: true,
      university: { select: { name: true, state: true } },
    },
  },
} satisfies Prisma.ProjectSelect;

export type TopicProject = Prisma.ProjectGetPayload<{ select: typeof TOPIC_SELECT }>;

export interface UpgradeQuote {
  serviceName: string;
  price: number;
  credit: number;
  toPay: number;
}

export async function upgradeQuote(projectDbId: string): Promise<UpgradeQuote | null> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: { id: true, lockedUpgradeServiceId: true, lockedUpgradePrice: true } });
  if (!p) return null;
  if (!p.lockedUpgradeServiceId || p.lockedUpgradePrice == null) return null;
  const service = await db.service.findUnique({ where: { id: p.lockedUpgradeServiceId }, select: { serviceName: true, downpaymentPercentage: true } });
  if (!service) return null;
  const credit = await projectNetInflow(db, p.id);
  const legs = upgradeLegs(p.lockedUpgradePrice, credit, service.downpaymentPercentage);
  return { serviceName: service.serviceName, price: Math.round(p.lockedUpgradePrice), credit, toPay: legs.downpaymentAmount };
}

// ── Views ───────────────────────────────────────────────────────────────

export interface TopicOptionView {
  id: string;
  round: number;
  position: number;
  title: string;
  rationale: string;
  literatureNote: string;
  worksFound: number;
  released: boolean;
  chosen: boolean;
}

export interface TopicView {
  projectDbId: string;
  projectCode: string;
  stage: TopicStage;
  stageAt: string | null;
  holdUntil: string | null;
  expired: boolean;
  credit: number;
  lockedServiceName: string | null;
  lockedPrice: number | null;
  options: TopicOptionView[];
  page: TopicPage | null;
  quote: UpgradeQuote | null;
  roundsReleased: number;
  freeRounds: number;
  /** Bought on a project registration: the project starts with Activate, not from the topic card. */
  onRegistration: boolean;
  /** RESEARCH topics, or BUSINESS ideas for an ENT report. */
  mode: TopicMode;
}

export async function getTopicView(projectDbId: string, audience: "client" | "staff"): Promise<TopicView | null> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: TOPIC_SELECT });
  if (!p || !p.topicStage) return null;
  const [options, service, credit, settings] = await Promise.all([
    db.topicOption.findMany({ where: { projectId: p.id }, orderBy: [{ round: "asc" }, { position: "asc" }] }),
    p.lockedUpgradeServiceId
      ? db.service.findUnique({ where: { id: p.lockedUpgradeServiceId }, select: { serviceName: true, serviceCode: true } })
      : null,
    projectNetInflow(db, p.id),
    getTopicSettings(),
  ]);
  const page = pageOf(p.additionalData);
  const visible = audience === "client" ? options.filter((o) => o.releasedAt && o.round === p.topicRounds) : options;
  const showPage = audience === "staff" || ["AWAITING_SUPERVISOR", "CHANGES_ASKED", "APPROVED", "UPGRADED"].includes(p.topicStage);
  const roundsReleased = new Set(options.filter((o) => o.releasedAt).map((o) => o.round)).size;
  return {
    projectDbId: p.id,
    projectCode: p.projectId,
    stage: p.topicStage,
    stageAt: p.topicStageAt?.toISOString() ?? null,
    holdUntil: p.topicHoldUntil?.toISOString() ?? null,
    expired: holdExpired(p.topicHoldUntil, new Date()),
    credit,
    lockedServiceName: service?.serviceName ?? null,
    lockedPrice: p.lockedUpgradePrice,
    options: visible.map((o) => ({
      id: o.id,
      round: o.round,
      position: o.position,
      title: o.title,
      rationale: o.rationale,
      literatureNote: o.literatureNote,
      worksFound: audience === "staff" ? o.worksFound : 0,
      released: !!o.releasedAt,
      chosen: !!o.chosenAt,
    })),
    page: showPage && page ? (audience === "client" ? { ...page, check: null } : page) : null,
    // A registration starts with staff's Activate, at that day's price: no "Start my project" here.
    quote: p.topicStage === "APPROVED" && !p.registrationStage ? await upgradeQuote(p.id) : null,
    roundsReleased,
    freeRounds: settings.freeRounds,
    onRegistration: p.registrationStage != null,
    mode: topicModeForService(service?.serviceCode),
  };
}

/** The approval page as a Word file, for the student (once sent) or staff. */
export async function approvalPageFile(projectDbId: string): Promise<{ buffer: Buffer; fileName: string } | null> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: TOPIC_SELECT });
  if (!p) return null;
  const page = pageOf(p.additionalData);
  if (!page) return null;
  const buffer = await buildApprovalPageDocx({
    studentName: p.client.fullName,
    matricNumber: p.matricNumber,
    department: p.client.department || "",
    university: p.client.university?.name ?? null,
    title: page.title,
    aim: page.aim,
    objectives: page.objectives,
    questions: page.questions,
    business: page.business ?? null,
  });
  const what = page.business ? "Business idea" : "Project topic";
  return { buffer, fileName: `${what} - ${p.client.fullName}.docx` };
}

export interface TopicClientRow {
  projectCode: string;
  clientName: string;
  callName: string;
  phone: string;
  stage: TopicStage;
  daysSincePaid: number;
  holdDaysLeft: number;
  lockedServiceName: string | null;
  title: string | null;
  ambassadorName: string | null;
}

/** The COO's list: every topic package, open ones first. */
export async function listTopicClients(now = new Date()): Promise<TopicClientRow[]> {
  const rows = await db.project.findMany({
    // Topics bought on a registration are followed up on the Registration tab.
    where: { topicStage: { not: null }, registrationStage: null },
    orderBy: [{ topicHoldUntil: "asc" }],
    select: {
      projectId: true,
      topicStage: true,
      topicHoldUntil: true,
      createdAt: true,
      downpaymentDate: true,
      projectTitle: true,
      lockedUpgradeServiceId: true,
      ambassador: { select: { fullName: true } },
      client: { select: { fullName: true, phone: true, user: { select: { preferredName: true } } } },
    },
  });
  const services = await db.service.findMany({
    where: { id: { in: rows.map((r) => r.lockedUpgradeServiceId).filter((x): x is string => !!x) } },
    select: { id: true, serviceName: true },
  });
  const nameOf = new Map(services.map((s) => [s.id, s.serviceName]));
  const DAY = 86_400_000;
  const order = (s: TopicStage) => (s === "UPGRADED" || s === "LAPSED" ? 1 : 0);
  return rows
    .map((r) => ({
      projectCode: r.projectId,
      clientName: r.client.fullName,
      callName: callName(r.client.fullName, r.client.user?.preferredName),
      phone: r.client.phone,
      stage: r.topicStage as TopicStage,
      daysSincePaid: Math.max(0, Math.floor((now.getTime() - (r.downpaymentDate ?? r.createdAt).getTime()) / DAY)),
      holdDaysLeft: r.topicHoldUntil ? Math.max(0, Math.ceil((r.topicHoldUntil.getTime() - now.getTime()) / DAY)) : 0,
      lockedServiceName: r.lockedUpgradeServiceId ? (nameOf.get(r.lockedUpgradeServiceId) ?? null) : null,
      title: r.projectTitle && r.projectTitle !== "Topic package" ? r.projectTitle : null,
      ambassadorName: r.ambassador?.fullName ?? null,
    }))
    .sort((a, b) => order(a.stage) - order(b.stage));
}

/** The funnel, for measuring the package: how many reach each stage. */
export async function topicFunnel(): Promise<{ paid: number; pageSent: number; approved: number; upgraded: number; lapsed: number; open: number }> {
  const rows = await db.project.groupBy({ by: ["topicStage"], where: { topicStage: { not: null }, registrationStage: null }, _count: { _all: true } });
  const n = (s: TopicStage[]) => rows.filter((r) => r.topicStage && s.includes(r.topicStage)).reduce((sum, r) => sum + r._count._all, 0);
  const paid = n(["TOPICS_DRAFTING", "TOPICS_READY", "TOPIC_CHOSEN", "PAGE_READY", "AWAITING_SUPERVISOR", "CHANGES_ASKED", "REJECTED", "APPROVED", "UPGRADED", "LAPSED"]);
  return {
    paid,
    pageSent: n(["AWAITING_SUPERVISOR", "CHANGES_ASKED", "APPROVED", "UPGRADED"]),
    approved: n(["APPROVED", "UPGRADED"]),
    upgraded: n(["UPGRADED"]),
    lapsed: n(["LAPSED"]),
    open: paid - n(["UPGRADED", "LAPSED"]),
  };
}
