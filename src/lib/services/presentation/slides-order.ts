/**
 * The linked slides order (founder, 7 Dec 2026): a report whose order did not
 * include defence slides can be given a deck later, as its own small project.
 *
 *   - A child project (`parentProjectId` = the report), same client, on PPT-FYP
 *     for an undergraduate report and PPT-PG for a master's or PhD. It is an
 *     ordinary order: its own pay link on the client's dashboard, its own
 *     payments, specialist pay and the report's ambassador's commission.
 *   - The CEO may give it free (a reason is required, kept in the audit log);
 *     the COO may only ask him to.
 *   - The deck itself is built on the report's Presentation tab; the child's
 *     payment is what unlocks it (`deckAllowance` in deck-run.ts).
 *
 * Server only.
 */

import { db } from "@/lib/db";
import { createProjectManual } from "@/lib/services/projects";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyRole } from "@/lib/services/notifications";
import { deckEligible } from "@/lib/presentation/deck-plan";
import { SLIDE_ORDER_CODES } from "@/lib/presentation/deck-run";
import type { DegreeLevel } from "@/lib/degree-level";

/** The slides service a report's level is sold on. */
export function slidesServiceFor(level: DegreeLevel | null | undefined): "PPT-FYP" | "PPT-PG" {
  return level === "MASTERS" || level === "PHD" ? "PPT-PG" : "PPT-FYP";
}

/** Every sentence a person reads about the slides order. Client lines never mention how the deck is made. */
export const SLIDES_ORDER_TEXT = {
  notReport: "Defence slides are added to reports. This project is not a report.",
  serviceMissing: (code: string) => `The ${code} service is not in the catalogue yet. Add it on Settings > Services (or apply the catalogue) before adding slides to this report.`,
  serviceOff: (code: string) => `The ${code} service is switched off. Switch it on in Settings > Services first.`,
  waiting: (code: string) => `This report already has a slides order waiting for payment (${code}). Wait for it to be paid, or cancel it first.`,
  freeCeoOnly: "Only the CEO can give slides free. Ask him with Request free.",
  reasonNeeded: "Say why the slides are free.",
  orderTitle: (title: string) => `Defence slides: ${title}`.slice(0, 300),
  client: {
    paidTitle: "Defence slides added to your project",
    paidMessage: (title: string, amount: string) => `We've added presentation slides for your defence of "${title}". Pay ${amount} on the new order to start them.`,
    freeTitle: "Defence slides added at no charge",
    freeMessage: (title: string) => `We've added presentation slides for your defence of "${title}", at no charge. We'll let you know when they're ready.`,
    emailHeading: "Your defence slides",
    emailLines: (title: string, amount: string) => [
      `We've added presentation slides for your defence of "${title}" as a new order on your dashboard.`,
      `Pay ${amount} on that order and we'll start your slides.`,
    ],
    cta: "Open my dashboard",
  },
  requestTitle: (code: string) => `Free slides requested on ${code}`,
  requestMessage: (who: string, code: string, reason: string) => `${who} asks for defence slides at no charge on ${code}: ${reason}`,
} as const;

export class SlidesOrderError extends Error {
  constructor(
    message: string,
    readonly status = 409,
    readonly code = "REFUSED",
  ) {
    super(message);
  }
}

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

function deadlineFor(clientDeadline: Date | null): string {
  if (!clientDeadline || clientDeadline.getTime() < Date.now() + 86_400_000) return "";
  return clientDeadline.toISOString().slice(0, 10);
}

export interface AddSlidesOrderInput {
  reportProjectDbId: string;
  actor: { userId: string; role: string };
  /** Free slides: CEO only, with a reason. */
  free?: { reason: string } | null;
}

export interface AddSlidesOrderResult {
  id: string;
  projectId: string;
  serviceCode: string;
  free: boolean;
}

export async function addSlidesOrder(input: AddSlidesOrderInput): Promise<AddSlidesOrderResult> {
  const free = input.free ?? null;
  if (free && input.actor.role !== "SUPER_ADMIN") throw new SlidesOrderError(SLIDES_ORDER_TEXT.freeCeoOnly, 403, "FREE_CEO_ONLY");
  if (free && free.reason.trim().length < 3) throw new SlidesOrderError(SLIDES_ORDER_TEXT.reasonNeeded, 400, "REASON_NEEDED");

  const report = await db.project.findUnique({
    where: { id: input.reportProjectDbId },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      clientId: true,
      matricNumber: true,
      supervisorName: true,
      degreeLevel: true,
      clientDeadline: true,
      ambassadorId: true,
      ambassador: { select: { status: true } },
      service: { select: { serviceCode: true, intakeFormTemplate: true } },
    },
  });
  if (!report || !deckEligible(report.service.serviceCode, report.service.intakeFormTemplate)) throw new SlidesOrderError(SLIDES_ORDER_TEXT.notReport, 404, "NOT_A_REPORT");

  const code = slidesServiceFor(report.degreeLevel);
  const service = await db.service.findUnique({ where: { serviceCode: code }, select: { id: true, isActive: true } });
  if (!service) throw new SlidesOrderError(SLIDES_ORDER_TEXT.serviceMissing(code), 409, "SERVICE_MISSING");
  if (!service.isActive) throw new SlidesOrderError(SLIDES_ORDER_TEXT.serviceOff(code), 409, "SERVICE_OFF");

  // One unpaid slides order at a time: a second pay link for the same thing confuses the client.
  const waiting = await db.project.findFirst({
    where: {
      parentProjectId: report.id,
      service: { serviceCode: { in: [...SLIDE_ORDER_CODES] } },
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      isProBono: false,
      downpaymentStatus: { not: "Verified" },
    },
    select: { projectId: true },
  });
  if (waiting) throw new SlidesOrderError(SLIDES_ORDER_TEXT.waiting(waiting.projectId), 409, "ORDER_WAITING");

  const referrer = report.ambassadorId && report.ambassador && !["Suspended", "Terminated", "Paused"].includes(report.ambassador.status) ? report.ambassadorId : "";

  const created = await createProjectManual(
    {
      clientMode: "existing",
      clientId: report.clientId,
      serviceId: service.id,
      projectTitle: SLIDES_ORDER_TEXT.orderTitle(report.projectTitle ?? report.projectId),
      matricNumber: report.matricNumber ?? "",
      supervisorName: report.supervisorName ?? "",
      degreeLevel: report.degreeLevel,
      clientDeadline: deadlineFor(report.clientDeadline),
      // The report's referrer earns on its slides as on any order of the client's.
      ambassadorId: free ? "" : referrer,
      notifyAmbassador: false,
      isExpressDelivery: false,
      proBono: !!free,
      proBonoReason: free ? `Defence slides for ${report.projectId}: ${free.reason.trim()}` : "",
      specialInstructions: `Defence slides for ${report.projectId}. Built on the report's Presentation tab.`,
    },
    input.actor.userId,
  );

  const child = await db.project.update({
    where: { id: created.id },
    data: { parentProjectId: report.id },
    select: { id: true, projectId: true, downpaymentAmount: true },
  });

  if (free) {
    await db.cashflowAuditLog.create({
      data: {
        actorUserId: input.actor.userId,
        action: "gave_slides_free",
        entityType: "Project",
        entityId: child.id,
        beforeJson: { report: report.projectId },
        afterJson: { order: child.projectId, service: code, reason: free.reason.trim() },
      },
    });
  }

  const title = report.projectTitle ?? report.projectId;
  const amount = naira(child.downpaymentAmount ?? 0);
  await notifyClient(
    child.id,
    free
      ? { title: SLIDES_ORDER_TEXT.client.freeTitle, message: SLIDES_ORDER_TEXT.client.freeMessage(title) }
      : {
          title: SLIDES_ORDER_TEXT.client.paidTitle,
          message: SLIDES_ORDER_TEXT.client.paidMessage(title, amount),
          tab: "payments",
          email: { kind: "slides-order", heading: SLIDES_ORDER_TEXT.client.emailHeading, lines: [...SLIDES_ORDER_TEXT.client.emailLines(title, amount)], ctaLabel: SLIDES_ORDER_TEXT.client.cta },
        },
  );

  return { id: child.id, projectId: child.projectId, serviceCode: code, free: !!free };
}

/** The COO asks the CEO to make a report's slides free. Nothing is created. */
export async function requestSlidesFree(input: { reportProjectDbId: string; actor: { userId: string; name: string }; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new SlidesOrderError(SLIDES_ORDER_TEXT.reasonNeeded, 400, "REASON_NEEDED");
  const report = await db.project.findUnique({ where: { id: input.reportProjectDbId }, select: { projectId: true } });
  if (!report) throw new SlidesOrderError(SLIDES_ORDER_TEXT.notReport, 404, "NOT_A_REPORT");
  await notifyRole("SUPER_ADMIN", {
    title: SLIDES_ORDER_TEXT.requestTitle(report.projectId),
    message: SLIDES_ORDER_TEXT.requestMessage(input.actor.name, report.projectId, reason),
    type: "info",
    link: `/admin/projects/${encodeURIComponent(report.projectId)}?tab=presentation`,
  });
}

export interface SlidesOffer {
  serviceCode: "PPT-FYP" | "PPT-PG";
  /** The catalogue price, or null when the service is missing or switched off (the reason says which). */
  price: number | null;
  unavailable: string | null;
  /** An order already waiting for payment, if any. */
  waiting: string | null;
}

/** What "Add slides" would sell for this report, read for the Presentation tab. */
export async function slidesOffer(reportProjectDbId: string): Promise<SlidesOffer | null> {
  const report = await db.project.findUnique({ where: { id: reportProjectDbId }, select: { degreeLevel: true, service: { select: { serviceCode: true, intakeFormTemplate: true } } } });
  if (!report || !deckEligible(report.service.serviceCode, report.service.intakeFormTemplate)) return null;
  const code = slidesServiceFor(report.degreeLevel);
  const [service, waiting] = await Promise.all([
    db.service.findUnique({ where: { serviceCode: code }, select: { basePrice: true, isActive: true } }),
    db.project.findFirst({
      where: { parentProjectId: reportProjectDbId, service: { serviceCode: { in: [...SLIDE_ORDER_CODES] } }, status: { notIn: ["CANCELLED", "REFUNDED"] }, isProBono: false, downpaymentStatus: { not: "Verified" } },
      select: { projectId: true },
    }),
  ]);
  const unavailable = !service ? SLIDES_ORDER_TEXT.serviceMissing(code) : !service.isActive ? SLIDES_ORDER_TEXT.serviceOff(code) : null;
  return { serviceCode: code, price: unavailable ? null : (service?.basePrice ?? null), unavailable, waiting: waiting?.projectId ?? null };
}
