/**
 * Project registration, read side (11 Dec 2026): the services a student may
 * tick, the registration service itself, and the view the client and staff
 * screens read. Actions live in `registration.ts`.
 */

import type { Prisma, RegistrationStage, TopicStage } from "@prisma/client";
import { db } from "@/lib/db";
import { resolveTemplate, type FormTemplate } from "@/lib/intake-templates";
import {
  REGISTRATION_SERVICE_CODES,
  REGISTRATION_TEMPLATE,
  canBuyTopics,
  cleanTopics,
  isRegistrationService,
  mainRegistrationService,
  registrationChoiceName,
  registrationPicksProblem,
  registrationServicesOf,
  type RegistrationPick,
  type RegistrationServiceRow,
} from "@/lib/registration/rules";
import { TOPIC_SERVICE_CODE } from "@/lib/topics/rules";
import { dataOf } from "@/lib/services/topic-view";
import { projectNetInflow } from "@/lib/services/finance/buckets";
import { callName } from "@/lib/call-name";

export class RegistrationError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface RegistrationOption {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  template: FormTemplate | null;
  variants: { id: string; name: string; priceAddon: number }[];
}

/** The projects a student may tick, active only, in catalogue order. */
export async function listRegistrationOptions(): Promise<RegistrationOption[]> {
  const rows = await db.service.findMany({
    where: { serviceCode: { in: [...REGISTRATION_SERVICE_CODES] }, isActive: true, pricingModel: "FIXED" },
    orderBy: [{ sortOrder: "asc" }],
    select: {
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      intakeFormTemplate: true,
      variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, priceAddon: true } },
    },
  });
  return rows
    .filter((r) => r.basePrice > 0)
    .map((r) => ({
      serviceCode: r.serviceCode,
      serviceName: r.serviceName,
      basePrice: r.basePrice,
      template: ((t) => (t && t !== "project_registration" ? t : null))(resolveTemplate(r.intakeFormTemplate)),
      variants: r.variants,
    }));
}

/** The active registration service (the first by catalogue order), or null when there is none. */
export async function getRegistrationService() {
  return db.service.findFirst({
    where: { intakeFormTemplate: REGISTRATION_TEMPLATE, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      description: true,
      deliverables: true,
      downpaymentPercentage: true,
      requiresDownpayment: true,
      pricingModel: true,
      intakeFormTemplate: true,
      estimatedDays: true,
      expressDeliverySurcharge: true,
      allowsQuantity: true,
      maxQuantity: true,
      variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, priceAddon: true } },
    },
  });
}

/**
 * The ticked services, checked against the catalogue: active, registrable,
 * options real. The first is the main one; its form is the one the client filled.
 */
export async function resolveRegistrationPicks(
  picks: RegistrationPick[] | null | undefined,
): Promise<{ rows: RegistrationServiceRow[]; mainTemplate: FormTemplate }> {
  const problem = registrationPicksProblem(picks);
  if (problem) throw new RegistrationError(problem);
  const list = picks as RegistrationPick[];
  const codes = list.map((p) => p.serviceCode.trim().toUpperCase());
  const services = await db.service.findMany({
    where: { serviceCode: { in: codes }, isActive: true },
    select: { id: true, serviceCode: true, serviceName: true, intakeFormTemplate: true, variants: { where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } } },
  });
  const rows: RegistrationServiceRow[] = [];
  let mainTemplate: FormTemplate | null = null;
  list.forEach((p, i) => {
    const code = codes[i];
    const s = services.find((x) => x.serviceCode === code);
    if (!s || !isRegistrationService(code)) throw new RegistrationError("One of the projects you ticked is no longer available");
    const variantId = p.variantId?.trim() || null;
    if (variantId && !s.variants.some((v) => v.id === variantId)) throw new RegistrationError("That option is no longer available");
    if (i === 0) {
      const t = resolveTemplate(s.intakeFormTemplate);
      mainTemplate = t && t !== "project_registration" ? t : null;
    }
    rows.push({ serviceId: s.id, serviceCode: s.serviceCode, serviceName: registrationChoiceName(s.serviceName, s.variants, variantId), variantId, main: i === 0 });
  });
  if (!mainTemplate) throw new RegistrationError("That project cannot be registered online. Message us.");
  return { rows, mainTemplate };
}

// ── The view ────────────────────────────────────────────────────────────

export const REGISTRATION_SELECT = {
  id: true,
  projectId: true,
  createdAt: true,
  projectTitle: true,
  registrationStage: true,
  registrationStageAt: true,
  registrationServices: true,
  registeredWithTopics: true,
  topicStage: true,
  topicDeposit: true,
  additionalData: true,
  client: { select: { fullName: true, phone: true, email: true } },
} satisfies Prisma.ProjectSelect;

export interface RegistrationView {
  id: string;
  projectId: string;
  stage: RegistrationStage;
  stageAt: string | null;
  createdAt: string;
  services: RegistrationServiceRow[];
  main: RegistrationServiceRow | null;
  withTopics: boolean;
  /** The topics the student came with (public link). */
  topics: string[];
  /** The approved topic they told us, once submitted. */
  approvedTopic: string | null;
  /** The topic package started on this registration, if any. */
  topicStage: TopicStage | null;
  canBuyTopics: boolean;
  /** The topic package fee (the TOPIC service's own price), or null if it is not on sale. */
  topicFee: number | null;
  /** What the client has paid in so far (all of it credited). */
  credit: number;
}

export async function topicFee(): Promise<number | null> {
  const s = await db.service.findFirst({ where: { serviceCode: TOPIC_SERVICE_CODE, isActive: true }, select: { basePrice: true } });
  return s && s.basePrice > 0 ? Math.round(s.basePrice) : null;
}

export function registrationTopicsOf(additionalData: Prisma.JsonValue | null): string[] {
  const raw = dataOf(additionalData).registrationTopics;
  return Array.isArray(raw) ? cleanTopics(raw.map((t) => (typeof t === "string" ? t : ""))) : [];
}

export async function getRegistrationView(projectDbId: string): Promise<RegistrationView | null> {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: REGISTRATION_SELECT });
  if (!p || !p.registrationStage) return null;
  const services = registrationServicesOf(p.registrationServices);
  const [fee, paid] = await Promise.all([
    topicFee(),
    projectNetInflow(db, p.id),
  ]);
  const approved = dataOf(p.additionalData).registrationApprovedTopic;
  return {
    id: p.id,
    projectId: p.projectId,
    stage: p.registrationStage,
    stageAt: p.registrationStageAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    services,
    main: mainRegistrationService(services),
    withTopics: p.registeredWithTopics,
    topics: registrationTopicsOf(p.additionalData),
    approvedTopic: typeof approved === "string" && approved ? approved : null,
    topicStage: p.topicStage,
    canBuyTopics: fee != null && canBuyTopics(p),
    topicFee: fee,
    credit: paid,
  };
}

// ── The Registration tab ────────────────────────────────────────────────

export interface RegistrationRow {
  projectCode: string;
  clientName: string;
  callName: string;
  phone: string;
  stage: RegistrationStage;
  registeredAt: string;
  services: string[];
  topicsHeld: number;
  approvedTopic: string | null;
  topicStage: TopicStage | null;
  ambassadorName: string | null;
}

/** Every registration that has not become a project, oldest first: the ones waiting longest are called first. */
export async function listRegistrations(): Promise<RegistrationRow[]> {
  const rows = await db.project.findMany({
    where: { AND: [{ registrationStage: { not: null } }, { registrationStage: { not: "ACTIVATED" } }] },
    orderBy: { createdAt: "asc" },
    select: {
      projectId: true,
      createdAt: true,
      registrationStage: true,
      registrationServices: true,
      topicStage: true,
      additionalData: true,
      ambassador: { select: { fullName: true } },
      client: { select: { fullName: true, phone: true, user: { select: { preferredName: true } } } },
    },
  });
  return rows.map((r) => {
    const approved = dataOf(r.additionalData).registrationApprovedTopic;
    return {
      projectCode: r.projectId,
      clientName: r.client.fullName,
      callName: callName(r.client.fullName, r.client.user?.preferredName),
      phone: r.client.phone,
      stage: r.registrationStage as RegistrationStage,
      registeredAt: r.createdAt.toISOString(),
      services: registrationServicesOf(r.registrationServices).map((s) => s.serviceName),
      topicsHeld: registrationTopicsOf(r.additionalData).length,
      approvedTopic: typeof approved === "string" && approved ? approved : null,
      topicStage: r.topicStage,
      ambassadorName: r.ambassador?.fullName ?? null,
    };
  });
}
