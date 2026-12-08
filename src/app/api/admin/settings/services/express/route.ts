import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, requireSuperAdmin, serverError } from "@/lib/api";
import { rateLimited } from "@/lib/rate-limit";
import { EXPRESS_MAX_PERCENT } from "@/lib/express";
import { ExpressScheduleError, listExpressServices, saveExpressSchedule } from "@/lib/services/express-schedules";

/**
 * The express schedules (founder, 8 Dec 2026). The CEO only: the
 * /api/admin/settings/services row in rbac.ts plus requireSuperAdmin here.
 */
const scheduleSchema = z
  .object({
    minDays: z.number().int().min(1).max(365),
    percents: z.record(z.string().regex(/^\d{1,3}$/), z.number().gt(0).max(EXPRESS_MAX_PERCENT)),
  })
  .strict();

const bodySchema = z
  .object({
    serviceId: z.string().min(1),
    /** null switches express off for the service. */
    schedule: scheduleSchema.nullable(),
  })
  .strict();

export async function GET() {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({ services: await listExpressServices() });
  } catch (error) {
    return serverError("GET /api/admin/settings/services/express", error);
  }
}

export async function PUT(req: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Expected a JSON body");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return badRequest("Please check the schedule", parsed.error.flatten());

  try {
    const limited = await rateLimited(guard.session.userId, "services:express", 60);
    if (limited) return limited;
    await saveExpressSchedule(parsed.data.serviceId, parsed.data.schedule, guard.session.userId);
    return NextResponse.json({ ok: true, services: await listExpressServices() });
  } catch (error) {
    if (error instanceof ExpressScheduleError) {
      return NextResponse.json({ error: error.message, problems: error.problems }, { status: 400 });
    }
    return serverError("PUT /api/admin/settings/services/express", error);
  }
}
