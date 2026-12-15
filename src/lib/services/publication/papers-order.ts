/**
 * "Add papers" on a report (rules and wording: src/lib/publication/papers-order-rules.ts).
 * One linked publication order for the report's client: its own code, Documents
 * and payments, produced on its own Papers tab. Server only.
 */

import { db } from "@/lib/db";
import { formatNaira } from "@/lib/utils";
import { deckEligible } from "@/lib/presentation/deck-plan";
import { PAPERS_ORDER_TEXT, papersOrderProblems, reportReadyForPapers, type PapersPayment } from "@/lib/publication/papers-order-rules";
import { PUBLICATION_SERVICE_CODE } from "@/lib/publication-pricing";
import { createProjectManual } from "@/lib/services/projects";
import { recordTrustStart } from "@/lib/services/trust";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyOperations } from "@/lib/services/notifications";
import type { Actor } from "@/lib/services/operations/actor";

export class PapersOrderError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

const CLOSED = ["CANCELLED", "REFUNDED"];

/** A linked papers order nobody has paid for yet. */
function unpaidPapersOrder(reportDbId: string) {
  return db.project.findFirst({
    where: {
      parentProjectId: reportDbId,
      service: { serviceCode: PUBLICATION_SERVICE_CODE },
      status: { notIn: ["CANCELLED", "REFUNDED"] },
      isProBono: false,
      downpaymentStatus: { not: "Verified" },
    },
    select: { projectId: true },
  });
}

export interface PapersOffer {
  firstPaperPrice: number | null;
  downpaymentPercentage: number;
  /** Why papers cannot be added now, in words for staff (null = they can). */
  unavailable: string | null;
  reportReady: boolean;
}

/** What "Add papers" would sell for this report. Null when the project is not a report. */
export async function papersOffer(report: { id: string; status: string; serviceCode: string; intakeFormTemplate: string }): Promise<PapersOffer | null> {
  if (!deckEligible(report.serviceCode, report.intakeFormTemplate) || CLOSED.includes(report.status)) return null;
  const [service, waiting] = await Promise.all([
    db.service.findUnique({ where: { serviceCode: PUBLICATION_SERVICE_CODE }, select: { basePrice: true, isActive: true, downpaymentPercentage: true } }),
    unpaidPapersOrder(report.id),
  ]);
  const unavailable = !service
    ? PAPERS_ORDER_TEXT.serviceMissing
    : !service.isActive
      ? PAPERS_ORDER_TEXT.serviceOff
      : waiting
        ? PAPERS_ORDER_TEXT.waiting(waiting.projectId)
        : null;
  return {
    firstPaperPrice: service?.basePrice ?? null,
    downpaymentPercentage: service?.downpaymentPercentage ?? 45,
    unavailable,
    reportReady: reportReadyForPapers(report.status),
  };
}

export interface AddPapersOrderInput {
  reportProjectDbId: string;
  papers: number;
  payment: PapersPayment;
  reason?: string | null;
  actor: Actor;
}

export async function addPapersOrder(input: AddPapersOrderInput): Promise<{ id: string; projectId: string; price: number }> {
  const whenReady = input.payment === "when_ready";
  const problems = papersOrderProblems({ ...input, role: input.actor.role });
  if (problems.length) throw new PapersOrderError(problems[0], problems[0] === PAPERS_ORDER_TEXT.ceoOnly ? 403 : 400);

  const report = await db.project.findUnique({
    where: { id: input.reportProjectDbId },
    select: {
      id: true,
      projectId: true,
      projectTitle: true,
      status: true,
      clientId: true,
      matricNumber: true,
      supervisorName: true,
      otherSupervisors: true,
      degreeLevel: true,
      ambassadorId: true,
      ambassador: { select: { status: true } },
      service: { select: { serviceCode: true, intakeFormTemplate: true } },
    },
  });
  if (!report || !deckEligible(report.service.serviceCode, report.service.intakeFormTemplate)) throw new PapersOrderError(PAPERS_ORDER_TEXT.notReport, 404);
  if (CLOSED.includes(report.status)) throw new PapersOrderError(PAPERS_ORDER_TEXT.closed);

  const service = await db.service.findUnique({ where: { serviceCode: PUBLICATION_SERVICE_CODE }, select: { id: true, isActive: true } });
  if (!service) throw new PapersOrderError(PAPERS_ORDER_TEXT.serviceMissing);
  if (!service.isActive) throw new PapersOrderError(PAPERS_ORDER_TEXT.serviceOff);
  // One unpaid papers order at a time: two bills for the same thing confuse the client.
  const waiting = await unpaidPapersOrder(report.id);
  if (waiting) throw new PapersOrderError(PAPERS_ORDER_TEXT.waiting(waiting.projectId));

  const referrer = report.ambassadorId && report.ambassador && !["Suspended", "Terminated", "Paused"].includes(report.ambassador.status) ? report.ambassadorId : "";
  const ready = reportReadyForPapers(report.status);

  const created = await createProjectManual(
    {
      clientMode: "existing",
      clientId: report.clientId,
      serviceId: service.id,
      papers: input.papers,
      projectTitle: PAPERS_ORDER_TEXT.orderTitle(input.papers, report.projectTitle ?? report.projectId),
      matricNumber: report.matricNumber ?? "",
      supervisorName: report.supervisorName ?? "",
      otherSupervisors: report.otherSupervisors ?? "",
      degreeLevel: report.degreeLevel,
      // The report's referrer earns on its papers as on any order of the client's.
      ambassadorId: referrer,
      notifyAmbassador: false,
      isExpressDelivery: false,
      proBono: false,
      specialInstructions: PAPERS_ORDER_TEXT.instructions(input.papers, report.projectId),
    },
    input.actor.userId,
  );

  const now = new Date();
  const reason = (input.reason ?? "").trim().slice(0, 300);
  const order = await db
    .$transaction(
      async (tx) => {
        const priced = await tx.project.findUniqueOrThrow({ where: { id: created.id }, select: { price: true, discountAmount: true } });
        const payable = Math.max(0, priced.price - (priced.discountAmount ?? 0));
        const saved = await tx.project.update({
          where: { id: created.id },
          data: {
            parentProjectId: report.id,
            ...(whenReady
              ? {
                  status: "DOWNPAYMENT_VERIFIED",
                  downpaymentAmount: payable,
                  balanceAmount: 0,
                  startedOnTrustAt: now,
                  startedOnTrustById: input.actor.userId,
                  trustReason: reason,
                  trustOpen: true,
                }
              : // Normal terms: the client is asked to pay once the report they come from is approved.
                { waitsForParent: !ready }),
          },
          select: { id: true, projectId: true, price: true, downpaymentAmount: true },
        });
        if (whenReady) {
          await recordTrustStart(tx, created.id, { userId: input.actor.userId, name: input.actor.name, note: PAPERS_ORDER_TEXT.trustNote(input.actor.name, reason) }, now);
        }
        return saved;
      },
      { timeout: 30_000, maxWait: 10_000 },
    )
    .catch((error) => {
      console.error("[papers] order made but not linked", created.projectId, error);
      throw new PapersOrderError(`${created.projectId} was created but could not be linked to ${report.projectId}. Cancel it and try again.`, 500);
    });

  const amount = formatNaira(order.downpaymentAmount);
  const message = whenReady
    ? PAPERS_ORDER_TEXT.client.whenReady(input.papers, report.projectId, amount)
    : ready
      ? PAPERS_ORDER_TEXT.client.standardNow(input.papers, report.projectId, amount)
      : PAPERS_ORDER_TEXT.client.standardLater(input.papers, report.projectId);
  await notifyClient(order.id, {
    title: PAPERS_ORDER_TEXT.client.title,
    message,
    type: "info",
    tab: "payments",
    email: { kind: "papers-order", heading: PAPERS_ORDER_TEXT.client.title, lines: [message], ctaLabel: PAPERS_ORDER_TEXT.client.cta },
  });
  if (whenReady) {
    await notifyOperations({
      title: PAPERS_ORDER_TEXT.opsTitle,
      message: PAPERS_ORDER_TEXT.opsMessage(order.projectId, report.projectId, input.papers),
      type: "info",
      link: `/admin/projects/${order.projectId}`,
    });
  }
  return { id: order.id, projectId: order.projectId, price: order.price };
}
