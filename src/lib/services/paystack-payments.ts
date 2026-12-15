import { Prisma, type ProjectStatus } from "@prisma/client";
import { isPerPageService } from "@/lib/formatting/rules";
import { countOrderManuscript } from "@/lib/formatting/manuscript";
import { db } from "@/lib/db";
import { startExpressClock } from "@/lib/services/express";
import { expressPriceFields } from "@/lib/express";
import { recordConversion } from "@/lib/services/ambassador-platform/referrals";
import { reconcileProjectPayouts } from "@/lib/services/finance/payouts-engine";
import { nextId } from "@/lib/services/projects";
import { notifyFinance, notifyOperations, notifyRole, notifyUsers } from "@/lib/services/notifications";
import { monthKeyOf, syncProjectBuckets } from "@/lib/services/finance/buckets";
import { emailPendingCommission } from "@/lib/services/ambassador-commission";
import { alertPaidIntakeFailed, alertPaidOrder } from "@/lib/services/team-alerts";
import { IntakeError, submitIntake } from "@/lib/services/intake";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyClient } from "@/lib/services/client-notify";
import { balancePayable } from "@/lib/payment-rules";
import { balanceLegComplete, nextBalanceCharge } from "@/lib/services/finance/instalments";
import { INSTALMENT_TEXT, legsForPlan } from "@/lib/finance/instalment-rules";
import { emailTrustedLink, openTrustedLinkFor, resolvePlanOffer } from "@/lib/services/finance/payment-plans";
import { formatNaira } from "@/lib/utils";
import { processCartIntake } from "@/lib/services/cart-payments";
import { waitingLineHold } from "@/lib/cart";
import { paysOnce } from "@/lib/publication/papers-order-rules";
import { settlePayOnce } from "@/lib/services/publication/settle-pay-once";
import { resolveTemplate } from "@/lib/intake-templates";
import { CouponError, prospectiveLegs, resolveCouponForOrder } from "@/lib/services/finance/coupons";
import { computePrice } from "@/lib/pricing";
import { intakeBasePrice, isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import type { IntakeSubmitInput } from "@/lib/validations/intake";
import { callbackBaseUrl, checkoutReference, initializeTransaction, verifyTransaction } from "@/lib/payment-gateway";
import {
  GatewayError,
  PROVIDER_LABEL,
  gatewayMethod,
  gatewayName,
  providerOfReference,
  type GatewayTransaction,
  type GatewayTransactionListItem,
  type PaymentProvider,
} from "@/lib/payment-types";
import { isValidWebhookSignature, listTransactions } from "@/lib/paystack";
import { listSuccessful } from "@/lib/moneymoves";

/*
 * Client checkouts, and what happens when one is paid, for BOTH providers. The
 * file and its names predate Money Moves (15 Dec 2026): which provider took a
 * payment is read off its reference (payment-types.ts), and Payment.source
 * "PAYSTACK" means "an online checkout", whoever took it.
 */

export class PaystackPaymentError extends Error {}

type Leg = "downpayment" | "balance";

const LEG_PAYMENT_TYPE: Record<Leg, "CLIENT_DOWNPAYMENT" | "CLIENT_BALANCE"> = {
  downpayment: "CLIENT_DOWNPAYMENT",
  balance: "CLIENT_BALANCE",
};

// The status a paid leg moves the project on from. The downpayment is only
// payable at NEW; the balance is payable from any working status once the
// downpayment is in (see src/lib/payment-rules.ts), and only moves the project
// on (APPROVED -> BALANCE_VERIFIED) when it arrives at APPROVED.
const LEG_REQUIRED_STATUS: Record<Leg, ProjectStatus> = {
  downpayment: "NEW",
  balance: "APPROVED",
};

const LEG_ADVANCE_STATUS: Record<Leg, ProjectStatus> = {
  downpayment: "DOWNPAYMENT_VERIFIED",
  balance: "BALANCE_VERIFIED",
};

/** Payment rows nothing here ever moves again: confirmed, held as a duplicate, refunded, or refused. */
const SETTLED_STATUSES = new Set(["Confirmed", "Duplicate", "Reversed", "Rejected"]);

// ─────────────────────────────────────────────────────────────
// B2 — initialize a transaction
// ─────────────────────────────────────────────────────────────

export interface InitializePaystackPaymentResult {
  authorizationUrl: string;
}

/**
 * Starts a Paystack transaction for one payment leg of a project and records
 * a Pending Payment row keyed on the Paystack reference — the webhook later
 * looks the row up by reference rather than creating a new one, which is
 * what makes replayed/duplicate webhook deliveries idempotent.
 */
export async function initializePaystackPayment(
  projectIdOrCode: string,
  leg: Leg,
  /** The signed-in client may pay the balance before QA approval (Chapters 3+ need it). */
  opts: { allowEarlyBalance?: boolean } = {}
): Promise<InitializePaystackPaymentResult> {
  const project = await db.project.findFirst({
    where: { OR: [{ id: projectIdOrCode }, { projectId: projectIdOrCode }] },
    select: {
      id: true,
      projectId: true,
      status: true,
      isProBono: true,
      startedOnTrustAt: true,
      downpaymentStatus: true,
      downpaymentAmount: true,
      balanceStatus: true,
      balanceAmount: true,
      paymentPlan: true,
      ambassadorId: true,
      waitsForParent: true,
      parentProject: { select: { projectId: true, status: true } },
      client: { select: { fullName: true, email: true } },
    },
  });
  if (!project) throw new PaystackPaymentError("Project not found");

  // A cart line that waits for its report (papers from a dissertation) is paid for only once that report is approved.
  const held = leg === "downpayment" ? waitingLineHold({ waitsForParent: project.waitsForParent, parent: project.parentProject }) : null;
  if (held) throw new PaystackPaymentError(held);

  const legStatus = leg === "downpayment" ? project.downpaymentStatus : project.balanceStatus;
  if (legStatus === "Verified") {
    throw new PaystackPaymentError("That payment has already been verified");
  }
  const payableNow =
    leg === "balance" && opts.allowEarlyBalance
      ? balancePayable(project)
      : project.status === LEG_REQUIRED_STATUS[leg] || (leg === "downpayment" && awaitingTrustPayment(project));
  if (!payableNow) {
    throw new PaystackPaymentError(
      leg === "downpayment"
        ? "This project is not awaiting a downpayment"
        : "This project is not awaiting a balance payment"
    );
  }

  // On an instalment plan the balance is charged one part at a time.
  const charge =
    leg === "downpayment"
      ? { amount: project.downpaymentAmount, instalment: null }
      : await nextBalanceCharge(db, project);
  const amount = charge.amount;
  if (!(amount > 0)) throw new PaystackPaymentError("Nothing owed for this leg yet");

  const legTag = leg === "downpayment" ? "DP" : charge.instalment ? `I${charge.instalment.number}` : "BAL";
  const reference = checkoutReference(`${project.projectId}-${legTag}-${Date.now()}`);
  // Paystack requires a syntactically valid email even when the client gave none.
  const email = project.client.email?.trim() || `${project.projectId.toLowerCase()}@no-email.educraft.ng`;

  let authorizationUrl: string;
  try {
    const tx = await initializeTransaction({
      email,
      customerName: project.client.fullName,
      amountNaira: amount,
      reference,
      // Paystack adds &reference=… on the way back; the project page checks it
      // with Paystack at once, so the client never waits on the webhook.
      callbackUrl: `${callbackBaseUrl()}/client/projects/${encodeURIComponent(project.projectId)}?tab=payments&payment=success`,
      metadata: {
        projectDbId: project.id,
        projectCode: project.projectId,
        leg,
        ...(charge.instalment ? { instalmentNo: charge.instalment.number } : {}),
      },
    });
    authorizationUrl = tx.authorizationUrl;
  } catch (error) {
    if (error instanceof GatewayError) throw new PaystackPaymentError(error.message);
    throw error;
  }

  // Earlier Paystack attempts are superseded by this one — clear them out so
  // they don't linger as Pending forever. A bank transfer the admin marked as
  // paid (source MANUAL) is finance's to confirm or refuse, never touched here.
  await db.payment.updateMany({
    where: { projectId: project.id, type: LEG_PAYMENT_TYPE[leg], status: "Pending", source: "PAYSTACK" },
    data: { status: "Failed" },
  });

  await db.payment.create({
    data: {
      paymentId: await nextId("PAYMENT"),
      type: LEG_PAYMENT_TYPE[leg],
      direction: "INFLOW",
      projectId: project.id,
      personName: project.client.fullName,
      personRole: "Client",
      amount,
      paymentMethod: gatewayName(reference),
      reference,
      status: "Pending",
      source: "PAYSTACK",
      ambassadorId: project.ambassadorId,
      isAmbassadorDriven: project.ambassadorId != null,
      date: new Date(),
    },
  });

  return { authorizationUrl };
}

// ─────────────────────────────────────────────────────────────
// Pay-first public intake — payment happens before a Client/Project exists.
// ─────────────────────────────────────────────────────────────

/**
 * Starts a Paystack transaction for a not-yet-submitted intake form. Nothing
 * is written to Client/Project here — the validated payload is staged in
 * PendingIntake and only replayed into submitIntake() once the webhook
 * confirms payment, so an abandoned checkout leaves no project behind.
 */
export async function initializeIntakePayment(
  input: IntakeSubmitInput
): Promise<InitializePaystackPaymentResult> {
  const service = await db.service.findFirst({
    where: { serviceCode: input.serviceCode, isActive: true },
    select: {
      serviceName: true,
      basePrice: true,
      intakeFormTemplate: true,
      estimatedDays: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      variants: { where: { isActive: true }, select: { id: true, priceAddon: true } },
    },
  });
  if (!service) throw new PaystackPaymentError("That service is no longer available");

  let variantAddon = 0;
  if (input.serviceVariantId) {
    const variant = service.variants.find((v) => v.id === input.serviceVariantId);
    if (!variant) throw new PaystackPaymentError("That option is no longer available");
    variantAddon = variant.priceAddon;
  }

  // A registration (11 Dec 2026) is filled on the main ticked project's form.
  const registration = isRegistrationTemplate(service.intakeFormTemplate);
  let template = resolveTemplate(service.intakeFormTemplate);
  if (registration) {
    try {
      template = (await resolveRegistrationPicks(input.registrationServices)).mainTemplate;
    } catch (error) {
      if (error instanceof RegistrationError) throw new PaystackPaymentError(error.message);
      throw error;
    }
    if (input.registrationWithTopics) {
      const problem = registrationTopicsProblem(input.registrationTopics);
      if (problem) throw new PaystackPaymentError(problem);
    }
  }
  if (!template || (!registration && input.registrationServices?.length) || template !== input.template) {
    throw new PaystackPaymentError("This form does not match the selected service");
  }

  const chapters = normalizeChapters(input.chapters, input.serviceCode);
  if (isChapterService(input.serviceCode) && chapters.length === 0) {
    throw new PaystackPaymentError("Choose at least one chapter");
  }
  // Per page (11 Dec 2026): counted from the uploaded file here, never taken from the form.
  let pages: number | null = null;
  if (isPerPageService(input.serviceCode)) {
    const counted = await countOrderManuscript(input.attachments);
    if (!counted.ok) throw new PaystackPaymentError(counted.error);
    pages = counted.pages;
  }
  const basePrice = intakeBasePrice({ serviceCode: input.serviceCode, basePrice: service.basePrice, variantAddon, chapters, papers: input.papers, pages });
  const express = registration
    ? { pick: null, expressSurcharge: 0, isExpressDelivery: false }
    : expressPriceFields(service, basePrice, input, (m) => new PaystackPaymentError(m));
  const priceInputs = {
    basePrice,
    expressSurcharge: express.expressSurcharge,
    isExpressDelivery: express.isExpressDelivery,
    downpaymentPercentage: service.downpaymentPercentage,
  };
  const price = computePrice(priceInputs);
  if (!(price.downpaymentAmount > 0)) {
    throw new PaystackPaymentError("This service doesn't have a fixed price yet — use the regular submit flow");
  }

  // A coupon is priced BEFORE the client is charged and the figure is kept on
  // the PendingIntake row. The webhook builds the project from what is stored
  // here and never resolves the code again, so the project can never be created
  // at a price other than the one Paystack took.
  let couponId: string | null = null;
  let broughtByCouponId: string | null = null;
  let discountAmount = 0;
  // A topic package is a deposit credited in full later, so no code ever discounts it.
  if (input.couponCode?.trim() && !isTopicService(input.serviceCode) && !registration) {
    const typedEmail = input.email?.trim() || "";
    const returning = typedEmail
      ? await db.client.findFirst({
          where: { email: { equals: typedEmail, mode: "insensitive" } },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        })
      : null;
    try {
      const resolved = await resolveCouponForOrder({
        code: input.couponCode,
        serviceCode: input.serviceCode,
        serviceLabel: service.serviceName,
        legs: await prospectiveLegs({ listPrice: price.total, referralCode: input.referralCode }),
        clientId: returning?.id ?? null,
        audience: "client",
      });
      couponId = resolved.discountAmount > 0 ? resolved.couponId : null;
      broughtByCouponId = resolved.broughtByCouponId;
      discountAmount = resolved.discountAmount;
    } catch (error) {
      if (error instanceof CouponError) throw new PaystackPaymentError(error.message);
      throw error;
    }
  }
  const billedStandard = discountAmount > 0 ? computePrice({ ...priceInputs, discountAmount }) : price;
  // An instalment plan link charges only its first part today. The shares are
  // frozen on the PendingIntake row so the project is created on exactly them.
  const planLink = await resolvePlanOffer(input.planToken, { serviceCode: input.serviceCode, email: input.email });
  // A trusted link starts the order with no payment, through the direct submit.
  if (planLink?.ok && planLink.trusted) throw new PaystackPaymentError(INSTALMENT_TEXT.trustedLinkNeedsNoPayment);
  // No trusted link on this attempt, but the CEO made one for this email: the
  // client came back on a plain address. Never charge them; mail them the link.
  if (!(planLink?.ok && planLink.trusted)) {
    const open = await openTrustedLinkFor(input.email, input.serviceCode);
    if (open) {
      const to = input.email.trim().toLowerCase();
      await emailTrustedLink(open, to, service.serviceName, input.preferredName?.trim() || input.firstName?.trim() || "");
      throw new PaystackPaymentError(INSTALMENT_TEXT.trustedLinkOpenForEmail(to));
    }
  }
  const plan = planLink?.ok && planLink.shares.length ? planLink : null;
  const billed = plan ? { ...billedStandard, ...legsForPlan(billedStandard.payable, { shares: plan.shares }) } : billedStandard;
  if (!(billed.downpaymentAmount > 0)) {
    throw new PaystackPaymentError("That code leaves nothing to pay — message us and we'll set the order up for you");
  }

  // A brand-new email must come with a password: hashed now, before Paystack,
  // and kept off the JSON payload, so no plain password is ever stored.
  let passwordHash: string | null;
  try {
    passwordHash = await passwordHashForNewLogin({ email: input.email, password: input.password });
  } catch (error) {
    if (error instanceof IntakeAccountError) throw new PaystackPaymentError(error.message);
    throw error;
  }
  const storedForm: Partial<IntakeSubmitInput> = { ...input };
  delete storedForm.password;
  delete storedForm.passwordConfirm;

  const reference = checkoutReference(`INTAKE-${crypto.randomUUID()}`);
  const pending = await db.pendingIntake.create({
    data: {
      serviceCode: input.serviceCode,
      template: input.template,
      payload: storedForm as unknown as Prisma.InputJsonValue,
      passwordHash,
      reference,
      couponId,
      discountAmount,
      broughtByCouponId,
      planOfferId: plan?.offerId ?? null,
      planShares: plan ? plan.shares : undefined,
    },
    select: { id: true },
  });

  const email = input.email?.trim() || `${pending.id}@no-email.educraft.ng`;

  let authorizationUrl: string;
  try {
    const tx = await initializeTransaction({
      email,
      customerName: [input.firstName, input.surname].filter(Boolean).join(" ") || input.fullName,
      amountNaira: billed.downpaymentAmount,
      reference,
      callbackUrl: `${callbackBaseUrl()}/intake/success?ref=${encodeURIComponent(reference)}`,
      metadata: { pendingIntakeId: pending.id },
    });
    authorizationUrl = tx.authorizationUrl;
  } catch (error) {
    await db.pendingIntake.update({ where: { id: pending.id }, data: { status: "FAILED" } });
    if (error instanceof GatewayError) throw new PaystackPaymentError(error.message);
    throw error;
  }

  return { authorizationUrl };
}

export type PendingIntakeStatus =
  | { state: "pending" }
  | { state: "consumed"; projectCode: string }
  | { state: "failed" }
  | { state: "not_found" };

/** Polled by /intake/success while the webhook is still catching up with the redirect. */
export async function getPendingIntakeStatus(reference: string): Promise<PendingIntakeStatus> {
  const pending = await db.pendingIntake.findUnique({
    where: { reference },
    select: { status: true, resultProjectCode: true },
  });
  if (!pending) return { state: "not_found" };
  if (pending.status === "CONSUMED" && pending.resultProjectCode) {
    return { state: "consumed", projectCode: pending.resultProjectCode };
  }
  if (pending.status === "FAILED") return { state: "failed" };
  return { state: "pending" };
}

// ─────────────────────────────────────────────────────────────
// B3 — webhook handling
// ─────────────────────────────────────────────────────────────

export function verifyPaystackSignature(rawBody: string, signature: string | null): boolean {
  return isValidWebhookSignature(rawBody, signature);
}

export type CreditReferenceResult =
  | { status: "confirmed" }
  | { status: "already_confirmed" }
  | { status: "not_successful"; paystackStatus: string }
  | { status: "no_local_record" }
  | { status: "missing_metadata" };

/**
 * Verifies one Paystack reference server-to-server and, if it actually
 * succeeded, credits the matching record — the same crediting logic whether
 * it's triggered by a webhook delivery or an admin's manual reconciliation
 * "Sync" click. Never trusts a caller-supplied status; always re-checks with
 * Paystack directly. Branches early on metadata shape: a pay-first intake
 * reference has no Project/Payment row yet (the webhook itself creates them),
 * so it can't go through the existing Payment-row lookup below.
 */
async function creditReference(reference: string): Promise<CreditReferenceResult> {
  const verified: GatewayTransaction = await verifyTransaction(reference);
  // Not paid yet, but it still can be (a bank transfer on its way): write nothing.
  if (verified.status === "pending") return { status: "not_successful", paystackStatus: "pending" };
  const metadata = verified.metadata ?? {};

  if (typeof metadata.pendingIntakeId === "string") {
    return creditPendingIntake(reference, metadata.pendingIntakeId, verified);
  }
  return creditProjectPayment(reference, verified);
}

/**
 * Money that arrives for a project the founder deleted as test data (an old
 * checkout paid late) is never credited to anything: finance is told to
 * refund it from the Paystack dashboard.
 */
/** The references of the payments a deletion record lists (`DeletionSummary.payments`). */
function deletedPaymentReferences(summary: unknown): Set<string> {
  const payments = (summary as { payments?: { reference?: string | null }[] } | null)?.payments;
  return new Set((Array.isArray(payments) ? payments : []).map((p) => p?.reference).filter((r): r is string => Boolean(r)));
}

async function alertIfDeletedProject(reference: string, verified: GatewayTransaction): Promise<void> {
  if (verified.status !== "success") return;
  const code = projectCodeFromReference(reference);
  const projectDbId = typeof verified.metadata?.projectDbId === "string" ? verified.metadata.projectDbId : null;
  const match: Prisma.DeletedProjectWhereInput[] = [];
  if (code) match.push({ projectCode: code });
  if (projectDbId) match.push({ projectDbId });
  if (match.length === 0) return;
  const deleted = await db.deletedProject.findFirst({ where: { OR: match }, select: { projectCode: true, summary: true } });
  if (!deleted) return;
  // A payment that was already in the books when the founder deleted the project is known money, not a late one.
  if (deletedPaymentReferences(deleted.summary).has(reference)) return;
  console.warn(`[paystack] ${reference}: paid for ${deleted.projectCode}, a deleted test project; nothing credited`);
  await notifyFinance({
    title: "Payment for a deleted project",
    message: `${gatewayName(reference)} confirmed ${formatNaira(verified.amount / 100)} (${reference}) for ${deleted.projectCode}, which was deleted as a test project. Nothing was credited: refund it from the ${gatewayName(reference)} dashboard.`,
    type: "urgent",
    link: "/admin/finance/reconciliation",
  });
}

async function creditProjectPayment(
  reference: string,
  verified: GatewayTransaction
): Promise<CreditReferenceResult> {
  const payment = await db.payment.findFirst({ where: { reference } });
  if (!payment) {
    await alertIfDeletedProject(reference, verified);
    return { status: "no_local_record" };
  }
  // Already handled, whatever the outcome was: confirmed, held as a duplicate,
  // refunded, or refused. Nothing here ever moves a row out of those.
  if (SETTLED_STATUSES.has(payment.status)) return { status: "already_confirmed" };

  if (verified.status !== "success") {
    await db.payment.update({ where: { id: payment.id }, data: { status: "Failed" } });
    return { status: "not_successful", paystackStatus: verified.status };
  }

  const metadata = verified.metadata ?? {};
  if (metadata.leg === TOPIC_FEE_LEG) return creditTopicFee(payment, verified);
  const leg = metadata.leg as Leg | undefined;
  const projectDbId = (metadata.projectDbId as string | undefined) ?? payment.projectId ?? undefined;
  if (!leg || !projectDbId) return { status: "missing_metadata" };

  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      id: true,
      projectId: true,
      status: true,
      ambassadorId: true,
      ambassador: { select: { userId: true } },
      downpaymentStatus: true,
      balanceStatus: true,
      balanceAmount: true,
      paymentPlan: true,
      isProBono: true,
      trustOpen: true,
      startedOnTrustAt: true,
      downpaymentAmount: true,
    },
  });
  if (!project) return { status: "no_local_record" };
  // An order paid once, when it is ready, has no "downpayment" in the client's eyes.
  const legWord = leg === "downpayment" && paysOnce(project) ? "payment" : leg;
  const instalmentNo = typeof metadata.instalmentNo === "number" ? metadata.instalmentNo : null;
  const instalmentCount = Array.isArray((project.paymentPlan as { shares?: unknown } | null)?.shares)
    ? ((project.paymentPlan as { shares: unknown[] }).shares.length)
    : null;

  const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
  const method = gatewayMethod(reference, verified.channel);

  const legStatus = leg === "downpayment" ? project.downpaymentStatus : project.balanceStatus;
  if (legStatus === "Verified") {
    // Money arrived for a leg finance had already verified (a bank transfer
    // confirmed by hand, then the Paystack checkout went through too). That
    // is a second charge, not revenue: hold it as Duplicate for a refund and
    // never let it into the buckets.
    const held = await db.payment.updateMany({
      where: { id: payment.id, status: { notIn: [...SETTLED_STATUSES] } },
      data: { status: "Duplicate", paymentMethod: method, date: paidOn },
    });
    if (held.count === 1) {
      await notifyFinance({
        title: "Possible double payment",
        message: `${project.projectId}: ${gatewayName(reference)} confirmed ${formatNaira(payment.amount)} for a ${leg} that was already verified. Refund it — it is held as a duplicate in the Revenue Tracker.`,
        type: "urgent",
        link: "/admin/finance/revenue?status=Duplicate",
      });
    }
    return { status: "already_confirmed" };
  }

  // Paystack's confirmed amount includes any fee surcharge added on top when
  // the customer bears the charge, so it's routinely a little higher than
  // what we asked for — only a *shortfall* is a real problem worth flagging.
  const amountNaira = verified.amount / 100;
  if (amountNaira < payment.amount - 1) {
    console.error(
      `[paystack] short payment on ${reference}: expected ${payment.amount}, ${gatewayName(reference)} confirmed ${amountNaira}`
    );
  }
  const advanceIfComplete = project.status === LEG_REQUIRED_STATUS[leg] ? LEG_ADVANCE_STATUS[leg] : null;

  // One transaction, and the Payment row is claimed first: Paystack's webhook,
  // the client's return page and an admin Sync can all arrive at once, and only
  // the one that flips the row to Confirmed goes on to credit the project.
  const outcome = await db.$transaction(
    async (tx) => {
      const claim = await tx.payment.updateMany({
        where: { id: payment.id, status: { notIn: [...SETTLED_STATUSES] } },
        data: {
          status: "Confirmed",
          // amount stays the project's leg amount, not Paystack's gross charge —
          // the customer-borne fee on top is not EduCraft revenue.
          paymentMethod: method,
          ambassadorId: project.ambassadorId,
          isAmbassadorDriven: project.ambassadorId != null,
          date: paidOn,
        },
      });
      if (claim.count !== 1) return null;

      // On an instalment plan a balance piece only closes the leg when the
      // confirmed pieces cover all of it; until then the leg goes back to
      // Unpaid, ready for the next part, and the project stays where it is.
      const complete = leg === "downpayment" ? true : await balanceLegComplete(tx, project);
      const legData: Prisma.ProjectUpdateManyMutationInput =
        leg === "downpayment"
          ? { downpaymentStatus: "Verified", downpaymentDate: paidOn, downpaymentReference: reference }
          : complete
            ? { balanceStatus: "Verified", balanceDate: paidOn, balanceReference: reference }
            : { balanceStatus: "Unpaid", balanceDate: paidOn, balanceReference: reference };
      const wantAdvance = complete ? advanceIfComplete : null;

      // Move the project on only if it is still where we read it.
      let advance: ProjectStatus | null = null;
      if (wantAdvance) {
        const moved = await tx.project.updateMany({
          where: { id: project.id, status: project.status },
          data: { ...legData, status: wantAdvance },
        });
        if (moved.count === 1) advance = wantAdvance;
      }
      if (!advance) await tx.project.updateMany({ where: { id: project.id }, data: legData });
      if (leg === "downpayment") await startExpressClock(tx, project.id, new Date());

      if (advance) {
        await tx.projectStatusLog.create({
          data: {
            projectId: project.id,
            fromStatus: project.status,
            toStatus: advance,
            notes: `${leg === "downpayment" ? "Downpayment" : "Balance"} verified via ${gatewayName(reference)} (${reference})`,
          },
        });
      }
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "PAYMENT",
        title: "Payment received",
        body: instalmentNo && instalmentCount
          ? INSTALMENT_TEXT.paidPart(instalmentNo, instalmentCount, formatNaira(payment.amount))
          : `Your ${legWord} of ${formatNaira(payment.amount)} is confirmed.`,
        dedupeKey: `payment:${payment.id}`,
      });
      // EduCraft's retained share of this money goes into the four buckets.
      await syncProjectBuckets(tx, project.id, { reason: "PAYMENT", paymentId: payment.id, month: monthKeyOf(paidOn) });
      // A confirmed downpayment on a referred job is the ambassador's conversion (Phase 3).
      if (leg === "downpayment") await recordConversion(tx, project.id, { paymentId: payment.id, paidOn });
      // Fire every leg this confirmation makes owed (a direct downpayment, or the balance leg). Idempotent.
      await reconcileProjectPayouts(tx, project.id);
      return { advance, complete };
    },
    { timeout: 60_000, maxWait: 10_000 }
  );
  if (!outcome) return { status: "already_confirmed" };
  const advance = outcome.advance;
  const partLabel = instalmentNo && instalmentCount ? INSTALMENT_TEXT.partLabel(instalmentNo, instalmentCount) : null;

  await notifyRole(["CO_CEO_CFO"], {
    title: leg === "downpayment" ? "Downpayment received" : "Balance received",
    message: `${gatewayName(reference)} confirmed ${formatNaira(payment.amount)} (${partLabel ?? leg}) for ${project.projectId}.`,
    type: "success",
    link: "/admin/finance/revenue",
  });

  // An order submitted first (variable price) is now paid: email the founder
  // and the COO. Queued before anything else can throw, so it is never lost.
  if (leg === "downpayment") {
    alertPaidOrder(project.id, {
      reference,
      paymentMethod: gatewayMethod(reference, verified.channel),
      paidOn,
      newOrder: false,
      advanced: advance !== null,
    });
  }

  await notifyOperations({
    title: leg === "downpayment" ? "Downpayment received" : "Balance received",
    message:
      leg === "downpayment"
        ? `${gatewayName(reference)} confirmed the downpayment for ${project.projectId}.`
        : !outcome.complete
          ? `${gatewayName(reference)} confirmed ${partLabel ?? "a balance instalment"} for ${project.projectId}. More of the balance is still to come.`
          : advance
          ? `${gatewayName(reference)} confirmed the balance for ${project.projectId} — ready for delivery.`
          : `${gatewayName(reference)} confirmed the balance for ${project.projectId} early. Chapters 3+ and the final unlock for the client; delivery still waits for QA.`,
    type: "success",
    link: `/admin/projects/${project.projectId}`,
  });

  await notifyClient(project.id, {
    title: "Payment received",
    message: `Your ${partLabel ? partLabel.toLowerCase() : legWord} for ${project.projectId} is confirmed.`,
    type: "success",
    tab: "payments",
    email: {
      kind: "payment",
      heading: "Payment received",
      lines: [
        instalmentNo && instalmentCount
          ? INSTALMENT_TEXT.paidPart(instalmentNo, instalmentCount, formatNaira(payment.amount))
          : `Your ${legWord} of ${formatNaira(payment.amount)} is confirmed. Thank you.`,
        "Your receipt is in the Payments tab of your dashboard.",
      ],
      ctaLabel: "View your receipt",
    },
  });

  if (leg === "downpayment" && project.ambassador?.userId) {
    await notifyUsers([project.ambassador.userId], {
      title: "A client you referred has paid",
      message: `They paid their downpayment on ${project.projectId}. That is one more paying client toward your next level.`,
      type: "success",
      link: "/ambassador/commissions",
    });
  }
  if (leg === "downpayment") await emailPendingCommission(project.id);
  // Balance in: the balance hold ends, the finished work is released and the project delivered
  // (src/lib/balance-hold.ts). Paystack has no person behind it, so no reviewer is recorded.
  if (advance === "BALANCE_VERIFIED") {
    const { afterBalanceCleared } = await import("@/lib/services/balance-hold");
    await afterBalanceCleared(project.id, null);
  }
  // An order paid once, when it is ready: that was its only payment. The payment stands whatever happens here.
  if (leg === "downpayment") await settlePayOnce(project.id, null).catch((e) => console.error("[papers] settle failed", e));

  return { status: "confirmed" };
}

// ─────────────────────────────────────────────────────────────
// The topic fee on a registration (11 Dec 2026)
// ─────────────────────────────────────────────────────────────

/** The `leg` in the Paystack metadata of a topic fee paid on an existing registration. */
const TOPIC_FEE_LEG = "topic";

/**
 * The student registered without a topic and their supervisor now wants three:
 * they pay the topic package's own price on the SAME project. It is a second
 * deposit (no commission, Operations Reserve, credited at activation), so it
 * has its own checkout and never touches the project's downpayment leg.
 */
export async function initializeTopicFeePayment(projectDbId: string): Promise<InitializePaystackPaymentResult> {
  const project = await db.project.findUnique({
    where: { id: projectDbId },
    select: {
      id: true,
      projectId: true,
      registrationStage: true,
      registeredWithTopics: true,
      topicStage: true,
      ambassadorId: true,
      client: { select: { fullName: true, email: true } },
    },
  });
  if (!project || !canBuyTopics(project)) throw new PaystackPaymentError("Topics can't be bought on this project now");
  const fee = await topicFee();
  if (!fee) throw new PaystackPaymentError("Topics are not on sale right now. Message us.");

  const reference = checkoutReference(`${project.projectId}-TOP-${Date.now()}`);
  let authorizationUrl: string;
  try {
    const tx = await initializeTransaction({
      email: project.client.email?.trim() || `${project.projectId.toLowerCase()}@no-email.educraft.ng`,
      customerName: project.client.fullName,
      amountNaira: fee,
      reference,
      callbackUrl: `${callbackBaseUrl()}/client/projects/${encodeURIComponent(project.projectId)}?tab=topic&payment=success`,
      metadata: { projectDbId: project.id, projectCode: project.projectId, leg: TOPIC_FEE_LEG },
    });
    authorizationUrl = tx.authorizationUrl;
  } catch (error) {
    if (error instanceof GatewayError) throw new PaystackPaymentError(error.message);
    throw error;
  }
  await db.payment.updateMany({
    where: { projectId: project.id, type: "CLIENT_DOWNPAYMENT", status: "Pending", source: "PAYSTACK" },
    data: { status: "Failed" },
  });
  await db.payment.create({
    data: {
      paymentId: await nextId("PAYMENT"),
      type: "CLIENT_DOWNPAYMENT",
      direction: "INFLOW",
      projectId: project.id,
      personName: project.client.fullName,
      personRole: "Client",
      amount: fee,
      paymentMethod: gatewayName(reference),
      reference,
      status: "Pending",
      source: "PAYSTACK",
      ambassadorId: project.ambassadorId,
      isAmbassadorDriven: project.ambassadorId != null,
      date: new Date(),
    },
  });
  return { authorizationUrl };
}

async function creditTopicFee(
  payment: { id: string; projectId: string | null; amount: number; reference: string | null },
  verified: GatewayTransaction,
): Promise<CreditReferenceResult> {
  if (!payment.projectId) return { status: "missing_metadata" };
  const reference = payment.reference ?? verified.reference;
  const project = await db.project.findUnique({
    where: { id: payment.projectId },
    select: { id: true, projectId: true, registrationServices: true, client: { select: { fullName: true } } },
  });
  if (!project) return { status: "no_local_record" };
  const main = mainRegistrationService(registrationServicesOf(project.registrationServices));
  const service = main
    ? await db.service.findUnique({ where: { id: main.serviceId }, select: { basePrice: true, variants: { select: { id: true, priceAddon: true } } } })
    : null;
  const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
  const method = gatewayMethod(reference, verified.channel);

  // The payment row is claimed first, then the topics are started only if the
  // registration still waits for them; money that comes too late (already
  // bought, activated or closed) is held for a refund, never credited twice.
  const outcome = await db.$transaction(
    async (tx) => {
      const claim = await tx.payment.updateMany({
        where: { id: payment.id, status: { notIn: [...SETTLED_STATUSES] } },
        data: { status: "Confirmed", paymentMethod: method, date: paidOn },
      });
      if (claim.count !== 1) return "already" as const;
      const started = await tx.project.updateMany({
        where: { id: project.id, registrationStage: "AWAITING_TOPIC", registeredWithTopics: false, topicStage: null },
        data: {
          topicStage: "TOPICS_DRAFTING",
          topicStageAt: paidOn,
          // No hold: a registration never lapses, and it is priced on the day it is activated.
          topicHoldUntil: null,
          lockedUpgradeServiceId: main?.serviceId ?? null,
          lockedUpgradeVariantId: main?.variantId ?? null,
          lockedUpgradePrice: service ? Math.round(service.basePrice + (service.variants.find((v) => v.id === main?.variantId)?.priceAddon ?? 0)) : null,
          price: { increment: payment.amount },
          downpaymentAmount: { increment: payment.amount },
          educraftRevenue: { increment: payment.amount },
        },
      });
      if (started.count !== 1) {
        await tx.payment.update({ where: { id: payment.id }, data: { status: "Duplicate" } });
        return "held" as const;
      }
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "PAYMENT",
        title: "Payment received",
        body: REGISTRATION_TEXT.topicPaid(payment.amount),
        dedupeKey: `payment:${payment.id}`,
      });
      await syncProjectBuckets(tx, project.id, { reason: "PAYMENT", paymentId: payment.id, month: monthKeyOf(paidOn) });
      return "started" as const;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  if (outcome === "already") return { status: "already_confirmed" };
  if (outcome === "held") {
    await notifyFinance({
      title: "Topic fee to refund",
      message: `${project.projectId}: ${gatewayName(reference)} confirmed ${formatNaira(payment.amount)} for topics, but this registration no longer needs them. It is held as a duplicate in the Revenue Tracker: refund it.`,
      type: "urgent",
      link: "/admin/finance/revenue?status=Duplicate",
    });
    return { status: "already_confirmed" };
  }

  await notifyOperations({
    title: "Topics bought on a registration",
    message: `${project.projectId}: ${project.client.fullName} paid ${formatNaira(payment.amount)} for three topics. HQ is drafting them for you to check.`,
    type: "success",
    link: `/admin/projects/${project.projectId}?tab=topic`,
  });
  await notifyRole(["CO_CEO_CFO"], {
    title: "Topic package paid",
    message: `${gatewayName(reference)} confirmed ${formatNaira(payment.amount)} for ${project.projectId}, topics on a registration (a deposit credited to their project later).`,
    type: "success",
    link: "/admin/finance/revenue",
  });
  await notifyClient(project.id, {
    title: "Payment received",
    message: REGISTRATION_TEXT.topicPaid(payment.amount),
    type: "success",
    tab: "topic",
    email: {
      kind: "payment",
      heading: "Payment received",
      lines: [REGISTRATION_TEXT.topicPaid(payment.amount), "You'll find them on the Topic tab of your dashboard."],
      ctaLabel: "Open your dashboard",
    },
  });
  await kickTopicWork(project.id);
  return { status: "confirmed" };
}

/**
 * The pay-first counterpart to creditProjectPayment: no Client/Project exists
 * yet, so a confirmed payment both creates them (via submitIntake, the same
 * path the old direct-submit flow used) and marks the downpayment verified in
 * one go, rather than landing a new project at NEW/Unpaid for someone to
 * chase up.
 */
async function creditPendingIntake(
  reference: string,
  pendingIntakeId: string,
  verified: GatewayTransaction
): Promise<CreditReferenceResult> {
  const pending = await db.pendingIntake.findUnique({ where: { id: pendingIntakeId } });
  if (!pending || pending.reference !== reference) return { status: "no_local_record" };
  if (pending.status === "CONSUMED" || pending.resultProjectCode) return { status: "already_confirmed" };
  if (verified.status !== "success") return processPendingIntake(reference, pendingIntakeId, verified);

  // The success page's poll, Paystack's webhook and an admin Sync can all reach
  // this at once. Exactly one of them wins the claim and creates the project;
  // the rest see it as already handled.
  const claim = await db.pendingIntake.updateMany({
    where: { id: pendingIntakeId, status: "PENDING" },
    data: { status: "PROCESSING" },
  });
  if (claim.count === 0) return { status: "already_confirmed" };

  try {
    return await processPendingIntake(reference, pendingIntakeId, verified);
  } catch (error) {
    // Not finished: hand the claim back so a retry can pick it up.
    await db.pendingIntake.updateMany({ where: { id: pendingIntakeId, status: "PROCESSING" }, data: { status: "PENDING" } });
    throw error;
  }
}

async function processPendingIntake(
  reference: string,
  pendingIntakeId: string,
  verified: GatewayTransaction
): Promise<CreditReferenceResult> {
  const pending = await db.pendingIntake.findUnique({ where: { id: pendingIntakeId } });
  if (!pending || pending.reference !== reference) return { status: "no_local_record" };
  if (pending.status === "CONSUMED") return { status: "already_confirmed" };

  if (verified.status !== "success") {
    if (pending.status === "PENDING") {
      await db.pendingIntake.update({ where: { id: pendingIntakeId }, data: { status: "FAILED" } });
    }
    return { status: "not_successful", paystackStatus: verified.status };
  }

  // A cart: several projects from one payment.
  if (pending.items != null) return processCartIntake(reference, pending, verified);

  // A previous delivery may have created the project and then crashed or
  // timed out before the money was recorded. The project code is remembered
  // the moment it exists, so a retry picks that project up and never creates
  // a second one for the same payment.
  let projectCode = pending.resultProjectCode;
  if (!projectCode) {
    let created: { projectId: string };
    try {
      // The coupon figure is ALWAYS passed, even when it is zero: that is what
      // stops the replay resolving a code afresh and creating the project at a
      // price the client was never charged.
      created = await submitIntake(pending.payload as unknown as IntakeSubmitInput, {
        // Always passed (null included), so a replay never asks for a password it was never given.
        passwordHash: pending.passwordHash ?? null,
        lockedCoupon: {
          couponId: pending.couponId,
          discountAmount: pending.discountAmount,
          broughtByCouponId: pending.broughtByCouponId,
        },
        lockedPlan: {
          offerId: pending.planOfferId,
          shares: Array.isArray(pending.planShares) ? (pending.planShares as number[]) : null,
        },
      });
    } catch (error) {
      console.error(`[paystack] submitIntake failed for pending intake ${pendingIntakeId}`, error);
      if (error instanceof IntakeError) {
        await db.pendingIntake.update({ where: { id: pendingIntakeId }, data: { status: "FAILED" } });
        // Paid, but no project: nothing else in HQ shows this money, so say so loudly.
        const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
        alertPaidIntakeFailed(pendingIntakeId, {
          reference,
          amountNaira: verified.amount / 100,
          paidOn,
          reason: error.message,
        });
        const form = (pending.payload ?? {}) as { fullName?: unknown; phone?: unknown };
        const who = [form.fullName, form.phone].filter((v) => typeof v === "string" && v.trim()).join(", ");
        await notifyOperations({
          title: "Payment received, order not created",
          message: `${gatewayName(reference)} confirmed ${reference}${who ? ` from ${who}` : ""}, but the order could not be created (${error.message}). Contact the client, then create the project by hand or refund them in ${gatewayName(reference)}.`,
          type: "urgent",
          link: "/admin/projects/new",
        });
        return { status: "missing_metadata" };
      }
      throw error;
    }
    projectCode = created.projectId;
    await db.pendingIntake.update({ where: { id: pendingIntakeId }, data: { resultProjectCode: projectCode } });
  }

  return settleIntakeProject(reference, pendingIntakeId, verified, projectCode, { consume: true, checkAmount: true });
}

/**
 * Marks one intake project's downpayment verified from a confirmed Paystack
 * payment, and tells everyone. Idempotent: a project already verified is left
 * alone. `consume` closes the staging row (a cart closes it once, after its
 * last line); `checkAmount` compares the charge with this project's
 * downpayment (a cart's one charge covers several).
 */
export async function settleIntakeProject(
  reference: string,
  pendingIntakeId: string,
  verified: GatewayTransaction,
  projectCode: string,
  opts: { consume: boolean; checkAmount: boolean }
): Promise<CreditReferenceResult> {
  const project = await db.project.findUnique({
    where: { projectId: projectCode },
    select: {
      id: true,
      projectId: true,
      downpaymentAmount: true,
      ambassadorId: true,
      ambassador: { select: { userId: true } },
      client: { select: { fullName: true } },
      topicDeposit: true,
      registrationStage: true,
    },
  });
  if (!project) return { status: "no_local_record" };
  // A registration (11 Dec 2026): a deposit like the topic package, but nothing
  // is drafted; it waits on the Registration tab for the approved topic.
  const registration = project.registrationStage != null;
  // A topic package: the whole fee is paid now (no balance), nobody's commission
  // is triggered, and the topics are drafted straight after.
  const topic = project.topicDeposit && !registration;
  const deposit = project.topicDeposit;

  const amountNaira = verified.amount / 100;
  if (opts.checkAmount && amountNaira < project.downpaymentAmount - 1) {
    console.error(
      `[paystack] short payment on ${reference}: expected ${project.downpaymentAmount}, ${gatewayName(reference)} confirmed ${amountNaira}`
    );
  }
  const paidOn = verified.paid_at ? new Date(verified.paid_at) : new Date();
  const paymentId = await nextId("PAYMENT");

  const outcome = await db.$transaction(
    async (tx) => {
      // Claim the leg: a retry after a crash finds it verified and only closes the staging row.
      const claimed = await tx.project.updateMany({
        where: { id: project.id, downpaymentStatus: { not: "Verified" } },
        data: {
          ...(topic ? { balanceStatus: "Verified", topicStageAt: paidOn } : {}),
          ...(registration ? { balanceStatus: "Verified", registrationStageAt: paidOn } : {}),
          downpaymentStatus: "Verified",
          downpaymentDate: paidOn,
          downpaymentReference: reference,
          status: "DOWNPAYMENT_VERIFIED",
        },
      });
      if (claimed.count !== 1) {
        if (opts.consume) {
          await tx.pendingIntake.update({
            where: { id: pendingIntakeId },
            data: { status: "CONSUMED", consumedAt: paidOn, resultProjectCode: project.projectId },
          });
        }
        return null;
      }
      // Express: the days the client paid for start at the payment, not the order.
      await startExpressClock(tx, project.id, new Date());
      const payment = await tx.payment.create({
        data: {
          paymentId,
          type: "CLIENT_DOWNPAYMENT",
          direction: "INFLOW",
          projectId: project.id,
          personName: project.client.fullName,
          personRole: "Client",
          amount: project.downpaymentAmount,
          paymentMethod: gatewayMethod(reference, verified.channel),
          reference,
          status: "Confirmed",
          source: "PAYSTACK",
          ambassadorId: project.ambassadorId,
          isAmbassadorDriven: project.ambassadorId != null,
          date: paidOn,
        },
        select: { id: true },
      });
      await tx.projectStatusLog.create({
        data: {
          projectId: project.id,
          fromStatus: "NEW",
          toStatus: "DOWNPAYMENT_VERIFIED",
          notes: `Downpayment verified via ${gatewayName(reference)} (${reference}) — project created on payment success`,
        },
      });
      if (opts.consume) {
        await tx.pendingIntake.update({
          where: { id: pendingIntakeId },
          data: { status: "CONSUMED", consumedAt: paidOn, resultProjectCode: project.projectId },
        });
      }
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "PAYMENT",
        title: "Payment received",
        body: registration
          ? `Your ${formatNaira(project.downpaymentAmount)} is confirmed. You're registered with EduCraft.`
          : topic
          ? `Your ${formatNaira(project.downpaymentAmount)} is confirmed. We're preparing your topics.`
          : `Your downpayment of ${formatNaira(project.downpaymentAmount)} is confirmed.`,
        dedupeKey: `payment-ref:${reference}`,
      });
      // EduCraft's retained share of this money goes into the four buckets.
      await syncProjectBuckets(tx, project.id, { reason: "PAYMENT", paymentId: payment.id, month: monthKeyOf(paidOn) });
      // A confirmed downpayment on a referred job is the ambassador's conversion (Phase 3).
      await recordConversion(tx, project.id, { paymentId: payment.id, paidOn });
      // Fire every downpayment-triggered leg, referred or direct. Idempotent after the conversion above.
      await reconcileProjectPayouts(tx, project.id);
      return { paymentId: payment.id };
    },
    { timeout: 60_000, maxWait: 10_000 }
  );
  if (!outcome) return { status: "already_confirmed" };

  // A new, paid order: email the founder and the COO.
  // Queued before anything else can throw, so it is never lost.
  alertPaidOrder(project.id, {
    reference,
    paymentMethod: gatewayMethod(reference, verified.channel),
    paidOn,
    newOrder: true,
    advanced: true,
  });

  await notifyOperations({
    title: registration ? "New project registration" : topic ? "Topic package paid" : "Downpayment received",
    message: registration
      ? `${project.projectId}: ${project.client.fullName} paid ${formatNaira(project.downpaymentAmount)} to register a project. It waits on the Registration tab until they bring an approved topic.`
      : topic
      ? `${project.projectId}: a student paid ${formatNaira(project.downpaymentAmount)} for a topic package. HQ is drafting their topics for you to check.`
      : `${gatewayName(reference)} confirmed the downpayment for ${project.projectId} — new project created.`,
    type: "success",
    link: `/admin/projects/${project.projectId}`,
  });
  await notifyRole(["CO_CEO_CFO"], {
    title: registration ? "Project registration paid" : topic ? "Topic package paid" : "Downpayment received",
    message: registration
      ? `${gatewayName(reference)} confirmed ${formatNaira(project.downpaymentAmount)} for ${project.projectId}, a project registration (a deposit credited to their project later).`
      : topic
      ? `${gatewayName(reference)} confirmed ${formatNaira(project.downpaymentAmount)} for ${project.projectId}, a topic package (a deposit credited to their project later).`
      : `${gatewayName(reference)} confirmed ${formatNaira(project.downpaymentAmount)} for ${project.projectId} — a new order.`,
    type: "success",
    link: "/admin/finance/revenue",
  });

  await notifyClient(project.id, {
    title: registration ? "You're registered" : "Payment received",
    message: registration
      ? `Your ${formatNaira(project.downpaymentAmount)} for ${project.projectId} is confirmed. You're registered with EduCraft.`
      : topic
      ? `Your ${formatNaira(project.downpaymentAmount)} for ${project.projectId} is confirmed. We're preparing your three topics.`
      : `Your downpayment for ${project.projectId} is confirmed.`,
    type: "success",
    tab: deposit ? "progress" : "payments",
    email: {
      kind: "payment",
      heading: registration ? "You're registered" : "Payment received",
      lines: registration
        ? [
            `Your ${formatNaira(project.downpaymentAmount)} is confirmed. Thank you.`,
            "When your supervisor approves your topic, tell us on your dashboard and we start your project. The fee comes off your project.",
          ]
        : topic
        ? [
            `Your ${formatNaira(project.downpaymentAmount)} is confirmed. Thank you.`,
            "Your three topics will be on your dashboard soon. It all comes off your project when you start it.",
          ]
        : [
            `Your downpayment of ${formatNaira(project.downpaymentAmount)} is confirmed. Thank you.`,
            "Sign in to follow your project and keep your receipt.",
          ],
      ctaLabel: "Open your dashboard",
    },
  });

  if (registration) {
    // The referrer earns on the project once it is activated; nothing to draft.
    if (project.ambassador?.userId) {
      await notifyUsers([project.ambassador.userId], {
        title: "A student you referred registered a project",
        message: `${project.projectId}: once their topic is approved and the project starts, they count as a paying client for you.`,
        type: "info",
        link: "/ambassador/referrals",
      });
    }
    return { status: "confirmed" };
  }

  if (topic) {
    // The referrer earns on the project, not the deposit: tell them who to follow up, and stop here.
    if (project.ambassador?.userId) {
      await notifyUsers([project.ambassador.userId], {
        title: "A student you referred bought a topic package",
        message: `${project.projectId}: once their supervisor approves the topic and they start the project, they count as a paying client for you.`,
        type: "info",
        link: "/ambassador/referrals",
      });
    }
    await kickTopicWork(project.id);
    return { status: "confirmed" };
  }

  if (project.ambassador?.userId) {
    await notifyUsers([project.ambassador.userId], {
      title: "A client you referred has paid",
      message: `They paid their downpayment on ${project.projectId}. That is one more paying client toward your next level.`,
      type: "success",
      link: "/ambassador/commissions",
    });
  }
  await emailPendingCommission(project.id);

  return { status: "confirmed" };
}

/**
 * Handles one Paystack webhook event. Always re-verifies with Paystack's
 * server-to-server endpoint before crediting anything — the webhook payload
 * alone is not trusted, even once its signature checks out.
 */
export async function handlePaystackWebhookEvent(event: {
  event: string;
  data: { reference: string };
}): Promise<void> {
  if (event.event !== "charge.success") return;

  const reference = event.data?.reference;
  if (!reference) return;

  try {
    await creditReference(reference);
  } catch (error) {
    console.error("[paystack webhook]", reference, error);
  }
}

// ─────────────────────────────────────────────────────────────
// B5 — reconciliation
// ─────────────────────────────────────────────────────────────

export class PaystackResyncError extends Error {}

/** Admin-triggered catch-up for a transaction whose webhook never arrived. */
export async function resyncPaystackReference(reference: string): Promise<CreditReferenceResult> {
  try {
    return await creditReference(reference);
  } catch (error) {
    if (error instanceof GatewayError) throw new PaystackResyncError(error.message);
    throw error;
  }
}

export { isReconciled, RECONCILED_STATUSES, type ReconciliationRow } from "@/lib/paystack-reconciliation";
import { isReconciled, type ReconciliationRow } from "@/lib/paystack-reconciliation";
import { IntakeAccountError, passwordHashForNewLogin } from "@/lib/services/intake-account";
import { isTopicService } from "@/lib/topics/rules";
import {
  REGISTRATION_TEXT,
  canBuyTopics,
  isRegistrationTemplate,
  mainRegistrationService,
  registrationServicesOf,
  registrationTopicsProblem,
} from "@/lib/registration/rules";
import { RegistrationError, resolveRegistrationPicks, topicFee } from "@/lib/services/registration-view";
import { awaitingTrustPayment } from "@/lib/trust";
import { kickTopicWork } from "@/lib/services/topics";

export interface PaystackReconciliation {
  rows: ReconciliationRow[];
  matchedCount: number;
  outOfSyncCount: number;
  /** Providers whose own list could not be read just now. */
  unavailable: string[];
}

/** Reference format is `<projectCode>-<DP | BAL | TOP | I2>-<ts>`, plus `-MM` for Money Moves. */
function projectCodeFromReference(reference: string): string | null {
  const match = reference.match(/^(EC-\d+)-(DP|BAL|TOP|I\d+)-/);
  return match ? match[1] : null;
}

/** Each provider's own successful payments; one that cannot be read never hides the other's. */
async function successfulSince(from: string): Promise<{ data: GatewayTransactionListItem[]; unavailable: PaymentProvider[] }> {
  const sources: { provider: PaymentProvider; read: () => Promise<GatewayTransactionListItem[]> }[] = [];
  if (process.env.PAYSTACK_SECRET_KEY) {
    sources.push({ provider: "PAYSTACK", read: async () => (await listTransactions({ from, status: "success", perPage: 100 })).data });
  }
  if (process.env.MONEYMOVES_SECRET_KEY) sources.push({ provider: "MONEYMOVES", read: () => listSuccessful(from) });
  const results = await Promise.allSettled(sources.map((x) => x.read()));
  const data: GatewayTransactionListItem[] = [];
  const unavailable: PaymentProvider[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") data.push(...r.value);
    else {
      console.error(`[reconciliation] ${sources[i].provider} could not be read`, r.reason);
      unavailable.push(sources[i].provider);
    }
  });
  return { data, unavailable };
}

/**
 * Cross-references the providers' own successful payments against our Payment
 * records for the same window, so a webhook that never arrived (or failed)
 * shows up as an out-of-sync row an admin can manually resync.
 */
export async function getPaystackReconciliation(daysBack = 30): Promise<PaystackReconciliation> {
  const from = new Date(Date.now() - daysBack * 86_400_000).toISOString();
  const { data: allTransactions, unavailable } = await successfulSince(from);

  // An account can carry payments that are not HQ's (a payment link, another
  // integration): only our reference shapes are kept. Money Moves pay-first
  // orders are kept too, so a paid order that never became a project shows here.
  const isPayFirst = (r: string) => r.startsWith("INTAKE-") && providerOfReference(r) === "MONEYMOVES";
  const data = allTransactions.filter((t) => projectCodeFromReference(t.reference) !== null || isPayFirst(t.reference));

  const references = data.map((t) => t.reference);
  const payFirst = references.filter(isPayFirst);
  const [ours, staged] = await Promise.all([
    references.length
      ? db.payment.findMany({
          where: { reference: { in: references } },
          select: { reference: true, status: true, project: { select: { projectId: true } } },
        })
      : [],
    payFirst.length
      ? db.pendingIntake.findMany({ where: { reference: { in: payFirst } }, select: { reference: true, resultProjectCode: true } })
      : [],
  ]);
  const ourByRef = new Map(ours.map((p) => [p.reference, p]));
  const stagedCode = new Map(staged.map((p) => [p.reference, p.resultProjectCode]));
  const codeOf = (r: string) => projectCodeFromReference(r) ?? stagedCode.get(r) ?? null;

  // A payment the founder deleted with its test project is accounted for: nothing to sync.
  const unmatched = references.filter((r) => !ourByRef.has(r));
  const deletedRefs = new Set<string>();
  if (unmatched.length) {
    const codes = [...new Set(unmatched.map(codeOf).filter((c): c is string => Boolean(c)))];
    const tombstones = await db.deletedProject.findMany({ where: { projectCode: { in: codes } }, select: { summary: true } });
    for (const t of tombstones) for (const r of deletedPaymentReferences(t.summary)) deletedRefs.add(r);
  }

  const rows: ReconciliationRow[] = data.map((t) => {
    const our = ourByRef.get(t.reference);
    return {
      reference: t.reference,
      provider: gatewayName(t.reference),
      projectCode: our?.project?.projectId ?? codeOf(t.reference),
      amount: t.amount / 100,
      channel: t.channel?.replace(/_/g, " ") ?? null,
      paidAt: t.paid_at,
      ourStatus: (our?.status as ReconciliationRow["ourStatus"] | undefined) ?? (deletedRefs.has(t.reference) ? "Deleted" : "Missing"),
    };
  });

  rows.sort((a, b) => Number(isReconciled(a.ourStatus)) - Number(isReconciled(b.ourStatus)));

  return {
    rows,
    matchedCount: rows.filter((r) => isReconciled(r.ourStatus)).length,
    outOfSyncCount: rows.filter((r) => !isReconciled(r.ourStatus)).length,
    unavailable: unavailable.map((p) => PROVIDER_LABEL[p]),
  };
}
