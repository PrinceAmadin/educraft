/**
 * Instalment plan links and plan switches (6 Dec 2026). Founder + COO make
 * them; the CFO reads them. Rules: src/lib/finance/instalment-rules.ts.
 */

import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { getActiveCashflow, cashflowForProject } from "@/lib/services/cashflow";
import {
  DEFAULT_SHARES,
  INSTALMENT_TEXT,
  legsForPlan,
  minFirstShare,
  planOf,
  planProblems,
  validatePlan,
  PlanRuleError,
} from "@/lib/finance/instalment-rules";
import { siteUrl } from "@/lib/site-url";
import { TRUST_TEXT, trustedLinkProblems } from "@/lib/trust";

export class PaymentPlanError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const PLAN_LINK_DAYS = 14;

export interface PlanActor {
  userId: string;
  /** Needed to make a trusted link (CEO only). */
  role?: string;
}

function planLink(token: string, serviceCode: string | null): string {
  return serviceCode
    ? `${siteUrl()}/intake/${encodeURIComponent(serviceCode)}?plan=${token}`
    : `${siteUrl()}/services?plan=${token}`;
}

function sharesOf(value: Prisma.JsonValue): number[] {
  return Array.isArray(value) ? value.filter((n): n is number => typeof n === "number") : [];
}

// ── Making a link ────────────────────────────────────────────────────────

export async function createPlanOffer(
  input: {
    /** [] = the standard terms (a trusted link only). */
    shares: number[];
    serviceCode: string;
    clientEmail?: string | null;
    note?: string | null;
    days?: number;
    trusted?: boolean;
  },
  actor: PlanActor
) {
  const trusted = input.trusted === true;
  const trustProblems = trustedLinkProblems({
    trusted,
    shares: input.shares,
    clientEmail: input.clientEmail,
    note: input.note,
    role: actor.role ?? "",
  });
  if (trustProblems.length) {
    throw new PaymentPlanError(trustProblems[0], trustProblems[0] === TRUST_TEXT.linkCeoOnly ? 403 : 400);
  }
  if (input.shares.length > 0) {
    const { structure } = await getActiveCashflow();
    try {
      validatePlan(input.shares, structure);
    } catch (error) {
      if (error instanceof PlanRuleError) throw new PaymentPlanError(error.message);
      throw error;
    }
  }
  const service = await db.service.findFirst({
    where: { serviceCode: input.serviceCode, isActive: true },
    select: { serviceCode: true, pricingModel: true },
  });
  if (!service) throw new PaymentPlanError("That service is not on sale.", 404);

  const token = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + (input.days ?? PLAN_LINK_DAYS) * 86_400_000);
  const offer = await db.paymentPlanOffer.create({
    data: {
      token,
      shares: input.shares,
      serviceCode: service.serviceCode,
      clientEmail: input.clientEmail?.trim().toLowerCase() || null,
      note: input.note?.trim() || null,
      trusted,
      createdById: actor.userId,
      expiresAt,
    },
    select: { id: true },
  });
  await db.cashflowAuditLog.create({
    data: {
      actorUserId: actor.userId,
      action: "created_payment_plan",
      entityType: "PaymentPlanOffer",
      entityId: offer.id,
      afterJson: { shares: input.shares, serviceCode: service.serviceCode, trusted } as Prisma.InputJsonValue,
      reason: input.note?.trim() || null,
    },
  });
  return { id: offer.id, token, link: planLink(token, service.serviceCode), expiresAt };
}

export async function revokePlanOffer(id: string, actor: PlanActor) {
  const offer = await db.paymentPlanOffer.findUnique({ where: { id }, select: { usedAt: true, revokedAt: true } });
  if (!offer) throw new PaymentPlanError("That link no longer exists.", 404);
  if (offer.usedAt) throw new PaymentPlanError("That link has already been used for an order.", 409);
  if (!offer.revokedAt) {
    await db.paymentPlanOffer.update({ where: { id }, data: { revokedAt: new Date(), revokedById: actor.userId } });
    await db.cashflowAuditLog.create({
      data: { actorUserId: actor.userId, action: "revoked_payment_plan", entityType: "PaymentPlanOffer", entityId: id },
    });
  }
  return { id };
}

export async function listPlanOffers() {
  const [offers, { structure }] = await Promise.all([
    db.paymentPlanOffer.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
    getActiveCashflow(),
  ]);
  const projectIds = offers.map((o) => o.projectId).filter((x): x is string => !!x);
  const projects = projectIds.length
    ? await db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, projectId: true } })
    : [];
  const codeOf = new Map(projects.map((p) => [p.id, p.projectId]));
  const now = Date.now();
  return {
    minFirstShare: minFirstShare(structure),
    defaultShares: [...DEFAULT_SHARES],
    offers: offers.map((o) => ({
      id: o.id,
      shares: sharesOf(o.shares),
      summary: sharesOf(o.shares).length ? INSTALMENT_TEXT.summary(sharesOf(o.shares)) : "Standard terms",
      trusted: o.trusted,
      serviceCode: o.serviceCode,
      clientEmail: o.clientEmail,
      note: o.note,
      link: planLink(o.token, o.serviceCode),
      createdAt: o.createdAt,
      expiresAt: o.expiresAt,
      state: (o.usedAt ? "used" : o.revokedAt ? "revoked" : o.expiresAt.getTime() < now ? "expired" : "open") as
        | "used"
        | "revoked"
        | "expired"
        | "open",
      projectCode: o.projectId ? (codeOf.get(o.projectId) ?? null) : null,
    })),
  };
}

// ── Using a link ─────────────────────────────────────────────────────────

export type PlanLinkState =
  | {
      ok: true;
      offerId: string;
      /** [] = the standard terms (only on a trusted link). */
      shares: number[];
      summary: string;
      /** The CEO trusts this client: the order starts with no payment. */
      trusted: boolean;
      clientEmail: string | null;
      createdById: string;
      note: string | null;
    }
  | { ok: false; reason: "invalid" | "wrong_service" }
  /** An older trusted link the CEO replaced: the client's current one (same email, same service) is `token`. */
  | { ok: false; reason: "replaced"; token: string }
  /** A trusted link that no longer works: never quietly fall back to paying up front. */
  | { ok: false; reason: "trusted_closed" | "trusted_used" };

/**
 * What a ?plan= token gives this order. A bad, used, expired or revoked link,
 * or one locked to another email, falls back to the standard terms — the
 * client is told so, never blocked from ordering.
 */
export async function resolvePlanOffer(
  token: string | null | undefined,
  ctx: { serviceCode: string; email?: string | null }
): Promise<PlanLinkState | null> {
  const t = token?.trim();
  if (!t) return null;
  if (!/^[a-f0-9]{32}$/.test(t)) return { ok: false, reason: "invalid" };
  const offer = await db.paymentPlanOffer.findUnique({ where: { token: t } });
  if (!offer) return { ok: false, reason: "invalid" };
  if (offer.usedAt || offer.revokedAt || offer.expiresAt.getTime() < Date.now()) {
    if (!offer.trusted) return { ok: false, reason: "invalid" };
    if (offer.usedAt) return { ok: false, reason: "trusted_used" };
    // The client may still open the link from an older message: follow it to
    // the open trusted link made for the same email, rather than charging them.
    const current = offer.clientEmail
      ? await db.paymentPlanOffer.findFirst({
          where: {
            trusted: true,
            clientEmail: offer.clientEmail,
            usedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            OR: [{ serviceCode: offer.serviceCode }, { serviceCode: null }],
          },
          orderBy: { createdAt: "desc" },
          select: { token: true },
        })
      : null;
    return current ? { ok: false, reason: "replaced", token: current.token } : { ok: false, reason: "trusted_closed" };
  }
  if (offer.serviceCode && offer.serviceCode !== ctx.serviceCode) return { ok: false, reason: "wrong_service" };
  const email = ctx.email?.trim().toLowerCase();
  if (offer.clientEmail && email && offer.clientEmail !== email) return { ok: false, reason: "invalid" };
  const shares = sharesOf(offer.shares);
  // An empty plan is the standard terms, which only a trusted link carries.
  if (shares.length === 0 ? !offer.trusted : !planOf({ shares })) return { ok: false, reason: "invalid" };
  return {
    ok: true,
    offerId: offer.id,
    shares,
    summary: shares.length ? INSTALMENT_TEXT.summary(shares) : "",
    trusted: offer.trusted,
    clientEmail: offer.clientEmail,
    createdById: offer.createdById,
    note: offer.note,
  };
}

/**
 * The open trusted link made for this email and service, if any (10 Dec 2026).
 * A client who comes back to the form on a plain address must never be sent to
 * pay for an order the CEO trusted: the payment start refuses and the link goes
 * to their inbox. The token itself is never handed to whoever typed the email.
 */
export async function openTrustedLinkFor(
  email: string | null | undefined,
  serviceCode: string
): Promise<{ id: string; token: string; serviceCode: string | null } | null> {
  const e = email?.trim().toLowerCase();
  if (!e) return null;
  return db.paymentPlanOffer.findFirst({
    where: {
      trusted: true,
      clientEmail: e,
      usedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      OR: [{ serviceCode }, { serviceCode: null }],
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, token: true, serviceCode: true },
  });
}

/** One email per link per 10 minutes, however often the button is pressed. */
const trustedLinkMailedAt = new Map<string, number>();

/** Emails the client their own trusted link. Best effort: never throws. */
export async function emailTrustedLink(
  offer: { id: string; token: string; serviceCode: string | null },
  to: string,
  serviceName: string,
  firstName: string
): Promise<boolean> {
  const last = trustedLinkMailedAt.get(offer.id) ?? 0;
  if (Date.now() - last < 10 * 60_000) return true;
  trustedLinkMailedAt.set(offer.id, Date.now());
  try {
    const [{ sendMail }, { clientUpdateEmail }, { getHqContact }] = await Promise.all([
      import("@/lib/mailer"),
      import("@/lib/emails/client-update"),
      import("@/lib/services/hq-contact"),
    ]);
    const hq = await getHqContact();
    const mail = clientUpdateEmail({
      fullName: firstName || "there",
      projectCode: serviceName,
      heading: INSTALMENT_TEXT.trustedLinkEmailHeading,
      lines: INSTALMENT_TEXT.trustedLinkEmailLines,
      ctaLabel: INSTALMENT_TEXT.trustedLinkEmailCta,
      ctaUrl: planLink(offer.token, offer.serviceCode),
      hq,
    });
    const sent = await sendMail({ to, ...mail });
    if (!sent.ok) trustedLinkMailedAt.delete(offer.id);
    return sent.ok;
  } catch (error) {
    trustedLinkMailedAt.delete(offer.id);
    console.error("[payment-plans] trusted link email failed", error);
    return false;
  }
}

/** Inside the transaction that creates the project: the link is spent. A link used twice in a race is honoured (the client already paid). */
export async function consumePlanOffer(tx: Prisma.TransactionClient, offerId: string, projectDbId: string) {
  await tx.paymentPlanOffer.updateMany({
    where: { id: offerId, usedAt: null },
    data: { usedAt: new Date(), projectId: projectDbId },
  });
}

// ── An existing project ──────────────────────────────────────────────────

/**
 * Put an existing order on a plan (or change its shares) while nothing beyond
 * the first part has been paid. Once the downpayment is verified the first part
 * is fixed: only the split of the balance can change.
 */
export async function switchProjectToPlan(projectIdOrCode: string, shares: number[] | null, actor: PlanActor) {
  const project = await db.project.findFirst({
    where: { OR: [{ id: projectIdOrCode }, { projectId: projectIdOrCode }] },
    select: {
      id: true,
      projectId: true,
      isProBono: true,
      price: true,
      discountAmount: true,
      downpaymentAmount: true,
      downpaymentStatus: true,
      balanceAmount: true,
      balanceStatus: true,
      paymentPlan: true,
      cashflowVersionId: true,
      createdAt: true,
      service: { select: { downpaymentPercentage: true } },
    },
  });
  if (!project) throw new PaymentPlanError("Project not found.", 404);
  if (project.isProBono) throw new PaymentPlanError("A pro bono project has nothing to pay.", 409);
  if (project.downpaymentStatus === "Paid" || project.balanceStatus === "Paid") {
    throw new PaymentPlanError("A payment is waiting for finance to confirm. Settle it first.", 409);
  }
  if (project.balanceStatus === "Verified") throw new PaymentPlanError("This order is fully paid.", 409);
  const balancePaid = await db.payment.count({
    where: { projectId: project.id, type: "CLIENT_BALANCE", status: "Confirmed" },
  });
  if (balancePaid > 0) {
    throw new PaymentPlanError("Part of the balance is already paid, so the plan can no longer change.", 409);
  }

  const payable = Math.max(0, Math.round(project.price - project.discountAmount));
  const downVerified = project.downpaymentStatus === "Verified";
  let data: Prisma.ProjectUpdateInput;
  if (shares === null) {
    // Back to the standard terms.
    const pct = project.service.downpaymentPercentage;
    const down = downVerified ? project.downpaymentAmount : Math.round((payable * pct) / 100);
    data = {
      paymentPlan: Prisma.DbNull,
      downpaymentAmount: down,
      balanceAmount: payable - down,
    };
  } else {
    const structure = await cashflowForProject(project);
    const problems = planProblems(shares, structure);
    if (problems.length) throw new PaymentPlanError(problems[0]);
    const legs = legsForPlan(payable, { shares });
    if (downVerified && Math.abs(legs.downpaymentAmount - project.downpaymentAmount) > 1) {
      throw new PaymentPlanError(
        `The first part is already paid (${project.downpaymentAmount.toLocaleString("en-NG")} naira), so it must stay ${Math.round((project.downpaymentAmount / payable) * 100)}% of the order.`,
        409
      );
    }
    data = {
      paymentPlan: { shares } as Prisma.InputJsonValue,
      downpaymentAmount: downVerified ? project.downpaymentAmount : legs.downpaymentAmount,
      balanceAmount: downVerified ? payable - project.downpaymentAmount : legs.balanceAmount,
    };
  }
  await db.project.update({ where: { id: project.id }, data });
  await db.cashflowAuditLog.create({
    data: {
      actorUserId: actor.userId,
      action: shares ? "switched_payment_plan" : "cleared_payment_plan",
      entityType: "Project",
      entityId: project.id,
      beforeJson: { plan: project.paymentPlan ?? null } as Prisma.InputJsonValue,
      afterJson: { plan: shares ? { shares } : null } as Prisma.InputJsonValue,
    },
  });
  return { projectId: project.projectId };
}
