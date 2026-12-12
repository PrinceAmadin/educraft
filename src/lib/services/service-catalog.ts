import { Prisma, type ServiceCategory, type PricingModel } from "@prisma/client";
import { db } from "@/lib/db";
import type { CreateServiceInput, UpdateServiceInput } from "@/lib/validations/settings";
import { serviceDaysProblem } from "@/lib/validations/settings";
import { groupKeyFor, placementToStore, tabsFor, type PlaceableTabKey, type PlacedService } from "@/lib/service-groups";
import { deleteOutcome, deleteProblem, type DeleteOutcome } from "@/lib/service-delete";
import {
  parseExpressGroup,
  parseRule,
  sourcesOf,
  validateRule,
  type ExpressGroup,
  type PriceChange,
  type PricingRule,
} from "@/lib/price-rules";
import { PRICING_TX, loadPricedServices, repriceAll } from "@/lib/services/pricing-engine";

export class ServiceCatalogError extends Error {}

export interface ServiceRow {
  id: string;
  serviceCode: string;
  serviceName: string;
  category: ServiceCategory;
  basePrice: number;
  pricingModel: PricingModel;
  intakeFormTemplate: string;
  estimatedDays: number;
  requiresDownpayment: boolean;
  downpaymentPercentage: number;
  isActive: boolean;
  description: string | null;
  deliverables: string | null;
  expressDeliverySurcharge: number | null;
  sortOrder: number;
  pricingRule: PricingRule | null;
  expressGroup: ExpressGroup | null;
  /** The cart: copies a client may order at once (1 = one only). */
  maxQuantity: number;
  /** Where it sits on the price list today (chosen, or automatic). */
  tabs: PlaceableTabKey[];
  section: string;
  variants: { name: string; priceAddon: number; isActive: boolean }[];
  variantCount: number;
  projectCount: number;
}

export async function listServices(): Promise<ServiceRow[]> {
  const rows = await db.service.findMany({
    where: { deletedAt: null },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { serviceName: "asc" }],
    include: {
      _count: { select: { variants: true, projects: true } },
      variants: { orderBy: { sortOrder: "asc" }, select: { name: true, priceAddon: true, isActive: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    serviceCode: r.serviceCode,
    serviceName: r.serviceName,
    category: r.category,
    basePrice: r.basePrice,
    pricingModel: r.pricingModel,
    intakeFormTemplate: r.intakeFormTemplate,
    estimatedDays: r.estimatedDays,
    requiresDownpayment: r.requiresDownpayment,
    downpaymentPercentage: r.downpaymentPercentage,
    isActive: r.isActive,
    description: r.description,
    deliverables: r.deliverables,
    expressDeliverySurcharge: r.expressDeliverySurcharge,
    sortOrder: r.sortOrder,
    pricingRule: parseRule(r.pricingRule),
    expressGroup: parseExpressGroup(r.expressGroup),
    maxQuantity: r.allowsQuantity ? Math.max(1, r.maxQuantity) : 1,
    tabs: tabsFor(r),
    section: groupKeyFor(r),
    variants: r.variants,
    variantCount: r._count.variants,
    projectCount: r._count.projects,
  }));
}

export interface DeletedServiceRow {
  id: string;
  serviceCode: string;
  serviceName: string;
  projectCount: number;
  deletedAt: string;
}

/** Deleted services that are kept because past projects were priced against them. */
export async function listDeletedServices(): Promise<DeletedServiceRow[]> {
  const rows = await db.service.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    select: { id: true, serviceCode: true, serviceName: true, deletedAt: true, _count: { select: { projects: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    serviceCode: r.serviceCode,
    serviceName: r.serviceName,
    projectCount: r._count.projects,
    deletedAt: r.deletedAt!.toISOString(),
  }));
}

/** The two placement columns for a save that names tabs, a section, or both. */
function placementData(
  service: PlacedService,
  input: { tabs?: PlaceableTabKey[]; section?: string },
): { catalogueTabs?: Prisma.InputJsonValue | typeof Prisma.DbNull; catalogueGroup?: string | null } {
  if (input.tabs === undefined && input.section === undefined) return {};
  const store = placementToStore(service, {
    tabs: input.tabs ?? tabsFor(service),
    group: input.section ?? groupKeyFor(service),
  });
  return { catalogueTabs: store.catalogueTabs ?? Prisma.DbNull, catalogueGroup: store.catalogueGroup };
}

/** Refuse a rule that points at nothing, itself, a switched-off service or a circle. */
async function assertRule(tx: Prisma.TransactionClient, code: string, rule: PricingRule | null | undefined) {
  if (!rule) return;
  const problems = validateRule(code, rule, await loadPricedServices(tx));
  if (problems.length) throw new ServiceCatalogError(problems.join(" "));
}

function ruleJson(rule: PricingRule | null | undefined) {
  if (rule === undefined) return undefined;
  return rule === null ? Prisma.DbNull : (rule as unknown as Prisma.InputJsonValue);
}

export async function createService(
  input: CreateServiceInput,
  actorUserId: string,
): Promise<{ id: string; repriced: PriceChange[] }> {
  try {
    const daysProblem = serviceDaysProblem(input.intakeFormTemplate, input.estimatedDays);
    if (daysProblem) throw new ServiceCatalogError(`Estimated days: ${daysProblem}`);
    return await db.$transaction(async (tx) => {
      const deleted = await tx.service.findFirst({
        where: { serviceCode: input.serviceCode, deletedAt: { not: null } },
        select: { serviceName: true },
      });
      if (deleted)
        throw new ServiceCatalogError(
          `${input.serviceCode} belonged to ${deleted.serviceName}, which you deleted. Restore it under Deleted services, or use another code.`,
        );
      await assertRule(tx, input.serviceCode, input.pricingRule);
      const created = await tx.service.create({
        data: {
          serviceCode: input.serviceCode,
          serviceName: input.serviceName,
          category: input.category,
          basePrice: input.basePrice,
          pricingModel: input.pricingModel,
          intakeFormTemplate: input.intakeFormTemplate,
          estimatedDays: input.estimatedDays,
          requiresDownpayment: input.requiresDownpayment,
          downpaymentPercentage: input.downpaymentPercentage,
          description: input.description || null,
          deliverables: input.deliverables || null,
          expressDeliverySurcharge: input.expressDeliverySurcharge ?? null,
          sortOrder: input.sortOrder ?? 0,
          pricingRule: ruleJson(input.pricingRule),
          expressGroup: input.expressGroup ?? null,
          allowsQuantity: (input.maxQuantity ?? 1) > 1,
          maxQuantity: input.maxQuantity ?? 1,
          ...placementData(input, input),
        },
        select: { id: true },
      });
      const repriced = await repriceAll(tx, actorUserId, `Service ${input.serviceCode} added`);
      return { id: created.id, repriced };
    }, PRICING_TX);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ServiceCatalogError("That service code is already in use");
    }
    throw err;
  }
}

/**
 * Save a service and re-price everything that follows it, in one transaction.
 * A rule-based price is worked out, so a typed price for such a service is
 * overwritten by the rule.
 */
export async function updateService(
  id: string,
  input: UpdateServiceInput,
  actorUserId: string,
): Promise<{ repriced: PriceChange[] }> {
  const data: Prisma.ServiceUpdateInput = {};
  if (input.serviceName !== undefined) data.serviceName = input.serviceName;
  if (input.category !== undefined) data.category = input.category;
  if (input.basePrice !== undefined) data.basePrice = input.basePrice;
  if (input.pricingModel !== undefined) data.pricingModel = input.pricingModel;
  if (input.intakeFormTemplate !== undefined) data.intakeFormTemplate = input.intakeFormTemplate;
  if (input.estimatedDays !== undefined) data.estimatedDays = input.estimatedDays;
  if (input.requiresDownpayment !== undefined) data.requiresDownpayment = input.requiresDownpayment;
  if (input.downpaymentPercentage !== undefined)
    data.downpaymentPercentage = input.downpaymentPercentage;
  if (input.description !== undefined) data.description = input.description || null;
  if (input.deliverables !== undefined) data.deliverables = input.deliverables || null;
  if (input.expressDeliverySurcharge !== undefined)
    data.expressDeliverySurcharge = input.expressDeliverySurcharge ?? null;
  if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.pricingRule !== undefined) data.pricingRule = ruleJson(input.pricingRule);
  if (input.expressGroup !== undefined) data.expressGroup = input.expressGroup;
  if (input.maxQuantity !== undefined) {
    data.allowsQuantity = input.maxQuantity > 1;
    data.maxQuantity = input.maxQuantity;
  }

  if (Object.keys(data).length === 0 && input.tabs === undefined && input.section === undefined) return { repriced: [] };

  try {
    return await db.$transaction(async (tx) => {
      const current = await tx.service.findUnique({
        where: { id },
        select: {
          serviceCode: true,
          category: true,
          intakeFormTemplate: true,
          estimatedDays: true,
          catalogueTabs: true,
          catalogueGroup: true,
          deletedAt: true,
        },
      });
      if (!current || current.deletedAt) throw new ServiceCatalogError("Service not found");
      const daysProblem = serviceDaysProblem(
        input.intakeFormTemplate ?? current.intakeFormTemplate,
        input.estimatedDays ?? current.estimatedDays,
      );
      if (daysProblem) throw new ServiceCatalogError(`Estimated days: ${daysProblem}`);
      await assertRule(tx, current.serviceCode, input.pricingRule);
      Object.assign(
        data,
        placementData(
          {
            ...current,
            category: input.category ?? current.category,
            intakeFormTemplate: input.intakeFormTemplate ?? current.intakeFormTemplate,
          },
          input,
        ),
      );
      await tx.service.update({ where: { id }, data });
      const repriced = await repriceAll(tx, actorUserId, `Service ${current.serviceCode} edited`);
      return { repriced };
    }, PRICING_TX);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new ServiceCatalogError("Service not found");
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new ServiceCatalogError("That service code is already in use");
    }
    throw err;
  }
}

/**
 * Delete a service. One nobody has ever ordered goes for good. One with
 * projects is switched off and hidden everywhere except "Deleted services",
 * because those projects still need its name and price.
 */
export async function deleteService(id: string, actorUserId: string): Promise<{ outcome: DeleteOutcome }> {
  return db.$transaction(async (tx) => {
    const service = await tx.service.findUnique({
      where: { id },
      include: { variants: true, _count: { select: { projects: true } } },
    });
    if (!service || service.deletedAt) throw new ServiceCatalogError("Service not found");
    const code = service.serviceCode;

    const [others, deposits, atCheckout, invites, plans] = await Promise.all([
      tx.service.findMany({ where: { id: { not: id }, deletedAt: null }, select: { serviceCode: true, serviceName: true, pricingRule: true } }),
      // Registrations and topic packages name the service they will become without a relation.
      tx.project.findMany({
        where: { OR: [{ lockedUpgradeServiceId: id }, { registrationStage: { not: null } }] },
        select: {
          projectId: true,
          status: true,
          topicDeposit: true,
          lockedUpgradeServiceId: true,
          registrationServices: true,
          registrationStage: true,
          topicStage: true,
        },
      }),
      tx.pendingIntake.count({ where: { serviceCode: code, status: "PENDING", createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } }),
      tx.proBonoInvite.count({ where: { serviceCode: code } }),
      tx.paymentPlanOffer.count({ where: { serviceCode: code } }),
    ]);

    const naming = deposits.filter(
      (p) =>
        p.lockedUpgradeServiceId === id ||
        (Array.isArray(p.registrationServices) &&
          p.registrationServices.some((r) => !!r && typeof r === "object" && !Array.isArray(r) && r.serviceId === id)),
    );
    const problem = deleteProblem({
      name: service.serviceName,
      pricedFromIt: others.filter((s) => sourcesOf(parseRule(s.pricingRule)).includes(code)).map((s) => s.serviceName),
      // Still a deposit = not yet turned into its project.
      waitingProjects: naming
        .filter((p) => p.topicDeposit && p.status !== "CANCELLED" && p.status !== "REFUNDED")
        .filter((p) => p.registrationStage !== "CLOSED" && p.topicStage !== "LAPSED")
        .map((p) => p.projectId),
      atCheckout,
    });
    if (problem) throw new ServiceCatalogError(problem);

    const outcome = deleteOutcome({ projects: service._count.projects, links: invites + plans + naming.length });
    if (outcome === "REMOVED") {
      await tx.service.delete({ where: { id } });
    } else {
      // Its price is frozen where it stands, so the service it followed can go too.
      await tx.service.update({ where: { id }, data: { isActive: false, deletedAt: new Date(), pricingRule: Prisma.DbNull } });
    }
    await tx.cashflowAuditLog.create({
      data: {
        actorUserId,
        action: outcome === "REMOVED" ? "deleted_service" : "archived_service",
        entityType: "Service",
        entityId: id,
        beforeJson: {
          serviceCode: code,
          serviceName: service.serviceName,
          basePrice: service.basePrice,
          intakeFormTemplate: service.intakeFormTemplate,
          estimatedDays: service.estimatedDays,
          downpaymentPercentage: service.downpaymentPercentage,
          description: service.description,
          deliverables: service.deliverables,
          isActive: service.isActive,
          variants: service.variants.map((v) => ({ name: v.name, priceAddon: v.priceAddon })),
        },
        reason: `Deleted on Settings > Services (${service._count.projects} projects)`,
      },
    });
    return { outcome };
  }, PRICING_TX);
}

/** Bring a deleted service back, switched off, so nothing goes on sale by surprise. */
export async function restoreService(id: string, actorUserId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { count } = await tx.service.updateMany({ where: { id, deletedAt: { not: null } }, data: { deletedAt: null } });
    if (count === 0) throw new ServiceCatalogError("Service not found");
    await tx.cashflowAuditLog.create({
      data: { actorUserId, action: "restored_service", entityType: "Service", entityId: id, reason: "Restored on Settings > Services" },
    });
  });
}
