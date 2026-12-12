import { Prisma, type ServiceCategory, type PricingModel } from "@prisma/client";
import { db } from "@/lib/db";
import type { CreateServiceInput, UpdateServiceInput } from "@/lib/validations/settings";
import { serviceDaysProblem } from "@/lib/validations/settings";
import {
  parseExpressGroup,
  parseRule,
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
  variants: { name: string; priceAddon: number; isActive: boolean }[];
  variantCount: number;
  projectCount: number;
}

export async function listServices(): Promise<ServiceRow[]> {
  const rows = await db.service.findMany({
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
    variants: r.variants,
    variantCount: r._count.variants,
    projectCount: r._count.projects,
  }));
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

  if (Object.keys(data).length === 0) return { repriced: [] };

  try {
    return await db.$transaction(async (tx) => {
      const current = await tx.service.findUnique({ where: { id }, select: { serviceCode: true, intakeFormTemplate: true, estimatedDays: true } });
      if (!current) throw new ServiceCatalogError("Service not found");
      const daysProblem = serviceDaysProblem(
        input.intakeFormTemplate ?? current.intakeFormTemplate,
        input.estimatedDays ?? current.estimatedDays,
      );
      if (daysProblem) throw new ServiceCatalogError(`Estimated days: ${daysProblem}`);
      await assertRule(tx, current.serviceCode, input.pricingRule);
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
