/**
 * The express schedules (founder, 8 Dec 2026): one per service, edited by the
 * CEO only on Settings > Services > Express charges. A schedule is a minimum
 * day and a percentage of the base price for every day up to one day short of
 * the service's standard turnaround. Rules: src/lib/express.ts.
 *
 * Saving never touches an existing project: each project froze the days, the
 * percent and the fee it was sold at.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { parseSchedule, validateSchedule, type ExpressSchedule } from "@/lib/express";

export class ExpressScheduleError extends Error {
  constructor(
    message: string,
    public problems: string[] = [],
  ) {
    super(message);
  }
}

export interface ExpressServiceRow {
  id: string;
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  estimatedDays: number;
  pricingModel: string;
  /** The old flat fee, shown for reference while schedules are filled in. */
  legacyFlatFee: number | null;
  schedule: ExpressSchedule | null;
  /** Problems with the stored schedule against today's standard turnaround (it changed since). */
  problems: string[];
}

export async function listExpressServices(): Promise<ExpressServiceRow[]> {
  const rows = await db.service.findMany({
    where: { isActive: true },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { serviceName: "asc" }],
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      estimatedDays: true,
      pricingModel: true,
      expressDeliverySurcharge: true,
      expressSchedule: true,
    },
  });
  return rows.map((r) => {
    const schedule = parseSchedule(r.expressSchedule);
    return {
      id: r.id,
      serviceCode: r.serviceCode,
      serviceName: r.serviceName,
      basePrice: r.basePrice,
      estimatedDays: r.estimatedDays,
      pricingModel: r.pricingModel,
      legacyFlatFee: r.expressDeliverySurcharge,
      schedule,
      problems: schedule ? validateSchedule(schedule, r.estimatedDays) : [],
    };
  });
}

/** Save (or, with null, switch off) one service's schedule. Founder only: the route checks the role. */
export async function saveExpressSchedule(serviceId: string, schedule: ExpressSchedule | null, actorUserId: string): Promise<void> {
  const service = await db.service.findUnique({
    where: { id: serviceId },
    select: { id: true, serviceCode: true, estimatedDays: true, expressSchedule: true },
  });
  if (!service) throw new ExpressScheduleError("Service not found");
  if (schedule) {
    const problems = validateSchedule(schedule, service.estimatedDays);
    if (problems.length) throw new ExpressScheduleError(problems[0], problems);
  }
  const value = schedule ? ({ minDays: schedule.minDays, percents: schedule.percents } as Prisma.InputJsonValue) : null;
  await db.$transaction(async (tx) => {
    await tx.service.update({ where: { id: service.id }, data: { expressSchedule: value ?? Prisma.DbNull } });
    await tx.cashflowAuditLog.create({
      data: {
        actorUserId,
        action: schedule ? "changed_express_schedule" : "cleared_express_schedule",
        entityType: "Service",
        entityId: service.serviceCode,
        beforeJson: (service.expressSchedule ?? undefined) as Prisma.InputJsonValue | undefined,
        afterJson: value ?? undefined,
        reason: schedule ? `Express schedule for ${service.serviceCode} saved` : `Express switched off for ${service.serviceCode}`,
      },
    });
  });
}
