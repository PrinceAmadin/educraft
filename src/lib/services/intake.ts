import { composeAckNote } from "@/lib/generation/acknowledgement-rules";
import { Prisma } from "@prisma/client";
import { isPerPageService, isPostgraduateFormatting } from "@/lib/formatting/rules";
import { countOrderManuscript } from "@/lib/formatting/manuscript";
import { db } from "@/lib/db";
import { loginForEmail } from "@/lib/services/account-links";
import { attachIntakeLogin, IntakeAccountError, passwordHashForNewLogin } from "@/lib/services/intake-account";
import { nextId } from "@/lib/services/projects";
import { ensureProjectReferral } from "@/lib/services/ambassador-platform/referrals";
import type { SubmittedContact } from "@/lib/submitted-contact";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyOperations, notifyRole, notifyUsers } from "@/lib/services/notifications";
import { getActiveCashflow } from "@/lib/services/cashflow";
import { ratePercentForTier, workersPercent } from "@/lib/finance/commission-config";
import {
  resolveParentCommission,
  upsertCommissionExpense,
  upsertParentCommissionExpense,
} from "@/lib/services/ambassador-commission";
import { commissionFor } from "@/lib/commission";
import { computePrice, computeSplit } from "@/lib/pricing";
import { chapterListLabel, intakeBasePrice, isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import { isPublicationService, normalizePaperCount } from "@/lib/publication-pricing";
import { degreeLevelForService } from "@/lib/degree-level";
import { resolveTemplate } from "@/lib/intake-templates";
import { proBonoFinancials } from "@/lib/pro-bono";
import { CouponError, redeemCouponTx, resolveCouponForOrder } from "@/lib/services/finance/coupons";
import { consumePlanOffer, resolvePlanOffer } from "@/lib/services/finance/payment-plans";
import { INSTALMENT_TEXT, legsForPlan } from "@/lib/finance/instalment-rules";
import { TRUST_TEXT } from "@/lib/trust";
import { formatNaira } from "@/lib/utils";
import { recordTrustStart } from "@/lib/services/trust";
import type { IntakeSubmitInput } from "@/lib/validations/intake";
import { isTopicService } from "@/lib/topics/rules";
import { cleanTopics, isRegistrationTemplate, registrationTopicsProblem } from "@/lib/registration/rules";
import { RegistrationError, resolveRegistrationPicks } from "@/lib/services/registration-view";
import { resolveTopicIntent, getTopicSettings, TopicError } from "@/lib/services/topic-view";
import { holdUntilFrom } from "@/lib/topics/rules";
import { expressColumns, expressDueFrom, expressPriceFields } from "@/lib/express";
import { expressWorkerSharePercent } from "@/lib/finance/cashflow-types";

export interface PublicService {
  id: string;
  serviceCode: string;
  serviceName: string;
  category: string;
  basePrice: number;
  pricingModel: string;
  estimatedDays: number;
  intakeFormTemplate: string;
  description: string | null;
  expressDeliverySurcharge: number | null;
  /** Express (8 Dec 2026): the CEO's per-day schedule; null = no express. Read with parseSchedule. */
  expressSchedule: Prisma.JsonValue;
  downpaymentPercentage: number;
  sortOrder: number;
  /** The cart: copies allowed (each its own project). */
  allowsQuantity: boolean;
  maxQuantity: number;
  /** Where it sits on the price list; null = automatic (service-groups.ts). */
  catalogueTabs: Prisma.JsonValue;
  catalogueGroup: string | null;
  variants: { id: string; name: string; priceAddon: number }[];
}

export async function getActiveServices(): Promise<PublicService[]> {
  const services = await db.service.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { serviceName: "asc" }],
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      category: true,
      basePrice: true,
      pricingModel: true,
      estimatedDays: true,
      intakeFormTemplate: true,
      description: true,
      expressDeliverySurcharge: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      sortOrder: true,
      allowsQuantity: true,
      maxQuantity: true,
      catalogueTabs: true,
      catalogueGroup: true,
      variants: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: { id: true, name: true, priceAddon: true },
      },
    },
  });
  return services;
}

export async function getServiceByCode(serviceCode: string): Promise<PublicService | null> {
  const service = await db.service.findFirst({
    where: { serviceCode, isActive: true },
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      category: true,
      basePrice: true,
      pricingModel: true,
      estimatedDays: true,
      intakeFormTemplate: true,
      description: true,
      expressDeliverySurcharge: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      sortOrder: true,
      allowsQuantity: true,
      maxQuantity: true,
      catalogueTabs: true,
      catalogueGroup: true,
      variants: {
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: { id: true, name: true, priceAddon: true },
      },
    },
  });
  return service;
}

export interface IntakeResult {
  projectId: string;
  /** The client's display ID (ECC-0001), the same one for all their orders. */
  clientId: string;
}

export class IntakeError extends Error {}

/**
 * Public intake submission → new Client + new Project at NEW.
 *
 * Always creates a fresh client (no dedupe — an admin merges duplicates
 * later). Links a referring ambassador when the code resolves. Ids are
 * generated before the transaction, which carries an explicit timeout.
 */
export interface SubmitIntakeOptions {
  /** A pro bono submission: no price, no payment, no referral, opens at DOWNPAYMENT_VERIFIED. */
  proBono?: { inviteId: string; reason: string | null };
  /**
   * The bcrypt hash of a new client's password, already worked out when the
   * pay-first payment started (the plain password is never stored). Null = no
   * new login. Left out (direct submit, pro bono): worked out here from
   * `input.password`, which a brand-new email must carry.
   */
  passwordHash?: string | null;
  /**
   * A coupon already resolved and PRICED before the client paid (the pay-first
   * Paystack path). Passed through as it stands and never resolved again, so the
   * project is created at exactly the figure Paystack charged.
   */
  lockedCoupon?: { couponId: string | null; discountAmount: number; broughtByCouponId: string | null };
  /**
   * The instalment plan frozen when the first part was charged (pay-first).
   * Always passed by the webhook (null included) so a replay never re-reads the link.
   */
  lockedPlan?: { offerId: string | null; shares: number[] | null };
  /**
   * The cart (8 Dec 2026): the id every project of one checkout shares, and for
   * a line that waits for a report in the same order, that report's database
   * id (the new project is linked to it and may not be paid until it is approved).
   */
  orderGroupId?: string;
  waitsForParentId?: string | null;
  /**
   * The cart's multi-service saving on this line (naira), worked out when the
   * payment started. Taken off the base price (express is priced on the full
   * base first), so the project is created at exactly the figure charged.
   */
  multiSaving?: number;
}

export async function submitIntake(
  input: IntakeSubmitInput,
  options: SubmitIntakeOptions = {}
): Promise<IntakeResult> {
  const proBono = options.proBono ?? null;
  // A brand-new email must come with a password (checked before anything is written).
  let newLoginHash: string | null;
  if (options.passwordHash !== undefined) {
    newLoginHash = options.passwordHash;
  } else {
    try {
      newLoginHash = await passwordHashForNewLogin({ email: input.email, password: input.password });
    } catch (error) {
      if (error instanceof IntakeAccountError) throw new IntakeError(error.message);
      throw error;
    }
  }
  const service = await db.service.findFirst({
    where: { serviceCode: input.serviceCode, isActive: true },
    select: {
      id: true,
      serviceName: true,
      basePrice: true,
      estimatedDays: true,
      intakeFormTemplate: true,
      expressDeliverySurcharge: true,
      expressSchedule: true,
      downpaymentPercentage: true,
      variants: { where: { isActive: true }, select: { id: true, priceAddon: true } },
    },
  });
  if (!service) throw new IntakeError("That service is no longer available");

  // The chosen package adds its own amount; blank means the base option. An id
  // that is not one of this service's active options is refused rather than
  // silently priced at the base.
  let serviceVariantId: string | null = null;
  let variantAddon = 0;
  if (input.serviceVariantId) {
    const variant = service.variants.find((v) => v.id === input.serviceVariantId);
    if (!variant) throw new IntakeError("That option is no longer available");
    serviceVariantId = variant.id;
    variantAddon = variant.priceAddon;
  }

  // A project registration (11 Dec 2026): the client filled their MAIN ticked
  // project's own form, so that is the template to match.
  const registration = isRegistrationTemplate(service.intakeFormTemplate) && !proBono;
  let registrationPicks: Awaited<ReturnType<typeof resolveRegistrationPicks>> | null = null;
  if (registration) {
    try {
      registrationPicks = await resolveRegistrationPicks(input.registrationServices);
    } catch (error) {
      if (error instanceof RegistrationError) throw new IntakeError(error.message);
      throw error;
    }
    if (input.registrationWithTopics) {
      const problem = registrationTopicsProblem(input.registrationTopics);
      if (problem) throw new IntakeError(problem);
    }
  }
  // Only a registration may leave the topic out, so the ticks mean nothing on any other order.
  if (!registration && input.registrationServices?.length) throw new IntakeError("This form does not match the selected service");
  const template = registrationPicks ? registrationPicks.mainTemplate : resolveTemplate(service.intakeFormTemplate);
  if (!template || template !== input.template) {
    throw new IntakeError("This form does not match the selected service");
  }

  const chapters = normalizeChapters(input.chapters, input.serviceCode);
  if (isChapterService(input.serviceCode) && chapters.length === 0) {
    throw new IntakeError("Choose at least one chapter");
  }
  // A topic package is a deposit: the project the student means to order is
  // priced NOW and that price is held for them; nothing about the deposit itself
  // is discounted, expressed or commissioned.
  const topic = isTopicService(input.serviceCode) && !proBono;
  let topicIntent: Awaited<ReturnType<typeof resolveTopicIntent>> | null = null;
  if (topic) {
    try {
      topicIntent = await resolveTopicIntent(input.topicIntendedService, input.topicIntendedVariantId);
    } catch (error) {
      if (error instanceof TopicError) throw new IntakeError(error.message);
      throw error;
    }
  }
  const topicSettings = topic ? await getTopicSettings() : null;
  // Either deposit (a topic package or a registration) is paid in one go, never
  // discounted or expressed, and owes nobody a commission until it becomes a project.
  const deposit = topic || registration;
  const papers = normalizePaperCount(input.papers);
  // Per page (11 Dec 2026): the server counts the client's file itself, every time.
  let manuscript: { words: number; pages: number } | null = null;
  if (isPerPageService(input.serviceCode)) {
    const counted = await countOrderManuscript(input.attachments);
    if (!counted.ok) throw new IntakeError(counted.error);
    manuscript = { words: counted.words, pages: counted.pages };
  }
  const basePrice = intakeBasePrice({ serviceCode: input.serviceCode, basePrice: service.basePrice, variantAddon, chapters, papers, pages: manuscript?.pages ?? null });
  // Express (8 Dec 2026): priced from the days picked under today's schedule, then
  // frozen on the project. A topic deposit and a free job are never express.
  const express = deposit || proBono
    ? { pick: null, expressSurcharge: 0, isExpressDelivery: false }
    : expressPriceFields(service, basePrice, input, (m) => new IntakeError(m));
  const multiSaving = Math.max(0, Math.min(basePrice, Math.round(options.multiSaving ?? 0)));
  const priceInputs = {
    basePrice: basePrice - multiSaving,
    expressSurcharge: express.expressSurcharge,
    isExpressDelivery: express.isExpressDelivery,
    downpaymentPercentage: service.downpaymentPercentage,
  };
  const price = computePrice(priceInputs);
  // The structure in force now is the one this project is computed under for good.
  const cashflow = await getActiveCashflow();
  const structure = cashflow.structure;

  // Referral link
  let ambassadorId: string | null = null;
  let ambassadorCommRate: number | null = null;
  let referralCodeUsed: string | null = null;
  let ambassadorUserId: string | null = null;
  let ambassadorName = "";
  // A free job earns no ambassador commission, whatever code was typed.
  const code = proBono ? "" : input.referralCode?.trim();
  if (code) {
    const ambassador = await db.ambassador.findUnique({
      where: { referralCode: code },
      select: { id: true, tier: true, status: true, userId: true, fullName: true },
    });
    if (ambassador && ambassador.status !== "Suspended" && ambassador.status !== "Terminated") {
      ambassadorId = ambassador.id;
      ambassadorName = ambassador.fullName;
      ambassadorCommRate = ratePercentForTier(ambassador.tier, structure.tiers);
      referralCodeUsed = code;
      ambassadorUserId = ambassador.userId;
    }
  }

  // Every commission is a share of the price WITHOUT the express fee; the fee is split on its own.
  const split = computeSplit(price.commissionBase, ambassadorCommRate, workersPercent(structure));
  const expressCols = expressColumns(express.pick, expressWorkerSharePercent(structure));
  const parentInfo = ambassadorId && !proBono ? await resolveParentCommission(ambassadorId, ambassadorCommRate ?? 0) : null;
  const parentCommission = parentInfo ? commissionFor(price.commissionBase, parentInfo.rate) : null;

  const now = new Date();
  const clientDeadline = input.clientDeadline ? new Date(input.clientDeadline) : null;
  // A topic package is "due" when its hold ends: the topics come in days, but the
  // package itself stays open (and must never read as overdue) until then.
  // A registration has no clock at all: its days start when staff activate it.
  const internalDeadline = registration
    ? null
    : topicSettings
    ? holdUntilFrom(now, topicSettings.holdDays)
    : express.pick
      ? // Provisional: the downpayment restarts it (startExpressClock), so unpaid days never count.
        expressDueFrom(now, express.pick.days)
      : (clientDeadline ?? new Date(now.getTime() + service.estimatedDays * 86_400_000));

  // Service-specific payload that has no dedicated column.
  const additionalData: Record<string, unknown> = {};
  const add = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    if (Array.isArray(value) && value.length === 0) return;
    additionalData[key] = value;
  };

  // ENT business proposal / feasibility report (8 Dec 2026)
  add("entCoverWording", input.entCoverWording);
  add("businessName", input.businessName);
  add("businessIdea", input.businessIdea);
  add("businessOffer", input.businessOffer);
  add("businessCity", input.businessCity);
  add("entCapital", input.entCapital);
  add("entFundingSources", input.entFundingSources);
  add("entPartners", input.entPartners);
  add("entPrices", input.entPrices);

  add("courseTitle", input.courseTitle);
  add("courseCode", input.courseCode);
  add("wordCount", input.wordCount);
  add("lecturerInstructions", input.lecturerInstructions);
  add("proposalNotes", input.proposalNotes);
  if (isChapterService(input.serviceCode)) add("chapters", chapters);
  if (isPublicationService(input.serviceCode)) add("papers", papers);
  if (topic) add("topicInterest", input.topicInterest);
  // Their own topic counts as their first round (a rejection then gets one free set of three).
  const ownTopic = topic && input.topicHaveOwn === "yes" && Boolean(input.projectTitle?.trim());
  if (ownTopic) add("topicOwn", true);
  if (registration && input.registrationWithTopics) add("registrationTopics", cleanTopics(input.registrationTopics));

  // IT report
  add("companyName", input.companyName);
  add("companyAddress", input.companyAddress);
  add("itDuration", input.itDuration);
  add("companyDepartment", input.companyDepartment);
  add("companySupervisor", input.companySupervisor);

  // CV / resume
  add("linkedin", input.linkedin);
  add("address", input.address);
  add(
    "education",
    (input.education ?? []).filter((e) => e.degree || e.school || e.year || e.cgpa)
  );
  add(
    "experience",
    (input.experience ?? []).filter((e) => e.title || e.company || e.dates || e.description)
  );
  add("skills", input.skills);
  add("certifications", input.certifications);
  add("stylePreference", input.stylePreference);

  // Presentation
  add("purpose", input.purpose);
  add("audience", input.audience);
  add("slideCount", input.slideCount);
  add("contentSource", input.contentSource);
  add("colorScheme", input.colorScheme);
  add("designStyle", input.designStyle);

  // Editing
  add("editingType", input.editingType);
  add("pageCount", input.pageCount);

  // Some templates carry no free-text topic — give the project a readable one.
  const projectTitle =
    input.projectTitle?.trim() ||
    (registration
      ? "Project registration"
      : topic
      ? "Topic package"
      : input.template === "career_cv"
      ? `CV / Resume — ${input.fullName.trim()}`
      : input.template === "editing"
        ? `Editing — ${input.fullName.trim()}`
        : input.fullName.trim());

  const dedicationDetails =
    input.dedicationType || input.dedicationDetails
      ? { type: input.dedicationType || null, details: input.dedicationDetails || null }
      : Prisma.JsonNull;
  const ackNote = composeAckNote(input, input.acknowledgmentDetails);
  const acknowledgmentDetails = ackNote ? { details: ackNote } : Prisma.JsonNull;

  // One client ID per person (Sept 2026): a returning client's order joins their
  // existing record, matched by email. The public form never overwrites what is
  // on record; what was typed this time goes on the project instead
  // (see src/lib/submitted-contact.ts).
  const typedEmail = input.email?.trim() || "";
  const returningClient = typedEmail
    ? await db.client.findFirst({
        where: { email: { equals: typedEmail, mode: "insensitive" } },
        orderBy: { createdAt: "asc" },
        select: { id: true, clientId: true, referredById: true },
      })
    : null;
  if (returningClient) {
    const typed: SubmittedContact = {
      fullName: input.fullName.trim(),
      phone: input.phone.trim(),
      email: typedEmail,
      universityId: input.universityId as string,
      faculty: input.faculty || "",
      department: (input.department || "General").trim(),
      level: (input.level || "").trim(),
    };
    additionalData.submittedContact = typed;
  }

  const newClientId = returningClient ? null : await nextId("CLIENT");
  // A person who already has an EduCraft login with this email (worker, ambassador
  // or client) sees this order in the same dashboard straight away.
  const ownerLoginId = returningClient ? null : await loginForEmail(typedEmail);
  // ── The coupon, if any ─────────────────────────────────────────────────
  // It lowers what the client pays and NOTHING else: every leg above is a share
  // of price.total, so EduCraft's own retained share carries the discount. The
  // pay-first path priced it before charging, so that figure is used as it
  // stands — re-resolving could create the project at a different price from the
  // one Paystack took.
  let couponId: string | null = null;
  let broughtByCouponId: string | null = null;
  let discountAmount = 0;
  if (options.lockedCoupon) {
    couponId = options.lockedCoupon.couponId;
    broughtByCouponId = options.lockedCoupon.broughtByCouponId;
    discountAmount = Math.max(0, Math.round(options.lockedCoupon.discountAmount));
  } else if (!proBono && !deposit && input.couponCode?.trim()) {
    try {
      const resolved = await resolveCouponForOrder({
        code: input.couponCode,
        serviceCode: input.serviceCode,
        serviceLabel: service.serviceName,
        legs: {
          price: price.total,
          workerPayout: split.workerPayout,
          workerPayoutRate: workersPercent(structure),
          ambassadorCommission: split.ambassadorCommission,
          parentCommission,
          ambassadorId,
        },
        clientId: returningClient?.id ?? null,
        audience: "client",
      });
      couponId = resolved.discountAmount > 0 ? resolved.couponId : null;
      broughtByCouponId = resolved.broughtByCouponId;
      discountAmount = resolved.discountAmount;
    } catch (error) {
      // The client should read why their code did not work, not a 500.
      if (error instanceof CouponError) throw new IntakeError(error.message);
      throw error;
    }
  }
  // The client's two legs come off the discounted figure; price.total does not move.
  const billedStandard = discountAmount > 0 ? computePrice({ ...priceInputs, discountAmount }) : price;
  // An instalment plan link: the first part becomes the downpayment leg, the
  // rest the balance leg (paid in pieces). Frozen by the pay-first path.
  let plan: { offerId: string | null; shares: number[] } | null = null;
  // The link spent by this order (a plan link, or a trusted link on the standard terms).
  let offerId: string | null = null;
  // A trusted link (8 Dec 2026, CEO only): the order starts with no payment.
  let trust: { byUserId: string; byName: string; reason: string } | null = null;
  if (options.lockedPlan) {
    // The pay-first path: a trusted link never reaches it (initializeIntakePayment refuses it).
    plan = options.lockedPlan.shares ? { offerId: options.lockedPlan.offerId, shares: options.lockedPlan.shares } : null;
    offerId = options.lockedPlan.offerId;
  } else if (!proBono && input.planToken?.trim()) {
    const resolved = await resolvePlanOffer(input.planToken, { serviceCode: input.serviceCode, email: typedEmail });
    if (resolved?.ok) {
      if (resolved.trusted && (!typedEmail || typedEmail.toLowerCase() !== resolved.clientEmail)) {
        throw new IntakeError(INSTALMENT_TEXT.trustedEmailMismatch);
      }
      if (resolved.trusted && deposit) throw new IntakeError(INSTALMENT_TEXT.trustedNotForTopic);
      plan = resolved.shares.length ? { offerId: resolved.offerId, shares: resolved.shares } : null;
      offerId = resolved.offerId;
      if (resolved.trusted) {
        const by = await db.user.findUnique({ where: { id: resolved.createdById }, select: { displayName: true, email: true } });
        trust = { byUserId: resolved.createdById, byName: by?.displayName || by?.email || "the CEO", reason: resolved.note ?? "" };
      }
    } else {
      // A trusted link typed with the wrong email must say so, not quietly create an unpaid order.
      const bare = await resolvePlanOffer(input.planToken, { serviceCode: input.serviceCode });
      if (bare?.ok && bare.trusted) throw new IntakeError(INSTALMENT_TEXT.trustedEmailMismatch);
    }
  }
  const billed = plan ? { ...billedStandard, ...legsForPlan(billedStandard.payable, { shares: plan.shares }) } : billedStandard;
  let couponOverLimit = false;

  const newProjectId = await nextId("PROJECT");

  const created = await db.$transaction(
    async (tx) => {
      const client =
        returningClient ??
        (await tx.client.create({
            data: {
              clientId: newClientId as string,
              fullName: input.fullName.trim(),
              phone: input.phone.trim(),
              email: input.email || null,
              universityId: input.universityId as string,
              faculty: input.faculty || "",
              department: (input.department || "General").trim(),
              level: (input.level || "").trim(),
              referredById: ambassadorId,
              referralCodeUsed,
              status: "Active",
              userId: ownerLoginId,
            },
            select: { id: true, clientId: true, referredById: true },
          }));
      // The first ambassador credited for a returning client becomes their referrer.
      if (returningClient && ambassadorId && !returningClient.referredById) {
        await tx.client.update({ where: { id: returningClient.id }, data: { referredById: ambassadorId, referralCodeUsed } });
      }

      const project = await tx.project.create({
        data: {
          projectId: newProjectId,
          clientId: client.id,
          serviceId: service.id,
          ...(options.orderGroupId ? { orderGroupId: options.orderGroupId } : {}),
          ...(options.waitsForParentId ? { parentProjectId: options.waitsForParentId, waitsForParent: true } : {}),
          serviceVariantId,
          status: proBono || trust ? "DOWNPAYMENT_VERIFIED" : "NEW",
          ...(trust
            ? { startedOnTrustAt: now, startedOnTrustById: trust.byUserId, trustReason: trust.reason.slice(0, 300) || null, trustOpen: true }
            : {}),
          ...expressCols,
          projectTitle,
          matricNumber: input.matricNumber || null,
          supervisorName: input.supervisorName || null,
          otherSupervisors: input.otherSupervisors || null,
          hodName: input.hodName || null,
          projectType: input.projectType ? input.projectType : "NOT_APPLICABLE",
      // The service says what level the work is, so the form asks no extra question.
      degreeLevel: isPostgraduateFormatting(input.serviceCode)
        ? (input.postgradLevel === "PHD" ? "PHD" : "MASTERS")
        : degreeLevelForService(registrationPicks?.rows[0]?.serviceCode ?? topicIntent?.serviceCode ?? input.serviceCode),
      billedWords: manuscript?.words ?? null,
      billedPages: manuscript?.pages ?? null,
      ...(registrationPicks
        ? {
            topicDeposit: true,
            registrationStage: input.registrationWithTopics ? ("TOPICS_UNAPPROVED" as const) : ("AWAITING_TOPIC" as const),
            registrationStageAt: now,
            registrationServices: registrationPicks.rows as unknown as Prisma.InputJsonValue,
            registeredWithTopics: Boolean(input.registrationWithTopics),
          }
        : {}),
          ...(topicIntent && topicSettings
            ? {
                topicDeposit: true,
                // A student with their own topic goes straight to their page; no topics are drafted.
                topicStage: ownTopic ? ("TOPIC_CHOSEN" as const) : ("TOPICS_DRAFTING" as const),
                topicHoldUntil: holdUntilFrom(now, topicSettings.holdDays),
                lockedUpgradeServiceId: topicIntent.serviceId,
                lockedUpgradeVariantId: topicIntent.variantId,
                lockedUpgradePrice: topicIntent.price,
                topicStageAt: now,
              }
            : {}),
          chapterCount: isChapterService(input.serviceCode) ? chapters.length : (input.chapterCount ?? null),
          referencingStyle: input.referencingStyle ? input.referencingStyle : null,
          dataRequirements: input.dataRequirements ? input.dataRequirements : null,
          // "Not sure" is stored as no answer: the COO decides from the topic and department.
          intakeModeAnswer: input.intakeModeAnswer && input.intakeModeAnswer !== "NOT_SURE" ? input.intakeModeAnswer : null,
          minimumPages: input.minimumPages || null,
          departmentOutline: input.departmentOutline || null,
          specialInstructions: isChapterService(input.serviceCode)
            ? [`Chapter-based order: Chapter ${chapterListLabel(chapters)} only, not the full report.`, input.specialInstructions]
                .filter(Boolean)
                .join("\n\n")
            : input.specialInstructions || null,
          dedicationType: input.dedicationType || null,
          dedicationDetails,
          acknowledgmentDetails,
          additionalData:
            Object.keys(additionalData).length > 0
              ? (additionalData as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          clientDeadline,
          internalDeadline,
          expectedDeliveryAt: registration ? null : express.pick ? internalDeadline : (clientDeadline ?? internalDeadline),
          cashflowVersionId: cashflow.id,
          ...(proBono
            ? {
                ...proBonoFinancials(),
                proBonoReason: proBono.reason,
                proBonoInviteId: proBono.inviteId,
              }
            : {
                price: price.total,
                discountAmount,
                couponId,
                broughtByCouponId,
                downpaymentAmount: billed.downpaymentAmount,
                balanceAmount: billed.balanceAmount,
                ...(plan ? { paymentPlan: { shares: plan.shares } } : {}),
                ...(offerId ? { paymentPlanOfferId: offerId } : {}),
                downpaymentStatus: "Unpaid",
                balanceStatus: "Unpaid",
                ambassadorId,
                ambassadorCommRate,
                ambassadorCommission: split.ambassadorCommission,
                ambassadorAllocatedAt: ambassadorId ? now : null,
                parentAmbassadorId: parentInfo?.id ?? null,
                parentCommRate: parentInfo?.rate ?? null,
                parentCommission,
                workerPayoutRate: workersPercent(structure),
                workerPayout: split.workerPayout,
                // EduCraft's part of the express fee (the worker's share leaves with the worker).
                educraftRevenue:
                  split.educraftRevenue - (parentCommission ?? 0) - discountAmount +
                  (expressCols.expressSurcharge ?? 0) - (expressCols.expressWorkerShare ?? 0),
                // A deposit owes nobody anything: the referrer stays on the order
                // (credited when the project starts), but no share is frozen yet.
                ...(deposit
                  ? {
                      // Paid in one go: there is no balance to collect.
                      balanceStatus: "Verified",
                      ambassadorCommission: null,
                      parentAmbassadorId: null,
                      parentCommRate: null,
                      parentCommission: null,
                      workerPayout: 0,
                      educraftRevenue: price.total,
                    }
                  : {}),
              }),
        },
        select: { id: true, projectId: true },
      });

      if (offerId) await consumePlanOffer(tx, offerId, project.id);

      if (couponId || broughtByCouponId) {
        const used = await redeemCouponTx(tx, {
          couponId: (couponId ?? broughtByCouponId) as string,
          projectId: project.id,
          clientId: client.id,
          listPrice: price.total,
          discountAmount,
        });
        couponOverLimit = used.overLimit;
      }

      if (!deposit && ambassadorId && ambassadorCommRate != null && split.ambassadorCommission != null) {
        await upsertCommissionExpense(tx, {
          projectDbId: project.id,
          projectCode: project.projectId,
          ambassadorName,
          rate: ambassadorCommRate,
          commission: split.ambassadorCommission,
          date: now,
        });
      }
      if (!deposit && parentInfo && parentCommission != null) {
        await upsertParentCommissionExpense(tx, {
          projectDbId: project.id,
          projectCode: project.projectId,
          parentName: parentInfo.fullName,
          subName: ambassadorName,
          rate: parentInfo.rate,
          commission: parentCommission,
          date: now,
        });
      }

      // The ambassador's referral row for this order (PENDING until the downpayment is confirmed).
      if (ambassadorId) await ensureProjectReferral(tx, project.id, "INTAKE");

      const attachments = input.attachments ?? [];
      if (attachments.length > 0) {
        await tx.projectFile.createMany({
          data: attachments.map((f) => ({
            projectId: project.id,
            fileName: f.name,
            fileUrl: f.url,
            fileSize: f.size ?? null,
            fileType: f.type ?? null,
            category: f.category,
            uploadedBy: "client (intake form)",
          })),
        });
      }

      if (trust) {
        await recordTrustStart(
          tx,
          project.id,
          { userId: trust.byUserId, name: trust.byName, note: TRUST_TEXT.linkNote(trust.byName, trust.reason) },
          now
        );
      } else await tx.projectStatusLog.create({
        data: {
          projectId: project.id,
          fromStatus: "NEW",
          toStatus: proBono ? "DOWNPAYMENT_VERIFIED" : "NEW",
          notes: proBono
            ? "Submitted through a pro bono link. No payment required"
            : "Submitted through the online intake form",
        },
      });
      await recordUpdate(tx, {
        projectId: project.id,
        kind: "STATUS",
        title: "Order received",
        body: proBono
          ? "Your project is confirmed. No payment needed."
          : trust
            ? INSTALMENT_TEXT.trustedLine(formatNaira(billed.downpaymentAmount))
            : "We have your order.",
        dedupeKey: `created:${project.id}`,
      });

      return { ...project, clientCode: client.clientId, clientDbId: client.id };
    },
    { timeout: 30_000 }
  );

  // A race let a code past its own limit. The client paid what they were billed,
  // so the discount stands and the founder is told instead of it being taken back.
  if (couponOverLimit) {
    await notifyRole("SUPER_ADMIN", {
      title: "A coupon was used past its limit",
      message: `${created.projectId} used a code that had already reached the number of uses you set. The discount stands — the client had paid.`,
      link: "/admin/coupons",
    });
  }

  await notifyOperations({
    title: proBono ? "New pro bono project submitted" : trust ? TRUST_TEXT.opsTitle : "New project submitted",
    message: trust
      ? TRUST_TEXT.linkOpsMessage(created.projectId, input.fullName.trim())
      : `${created.projectId}: ${input.fullName.trim()} submitted ${input.projectTitle?.trim() || "a project"} through ${proBono ? "a pro bono link" : "the intake form"}.`,
    type: "info",
    link: `/admin/projects/${created.projectId}`,
  });

  if (ambassadorUserId) {
    await notifyUsers([ambassadorUserId], {
      title: "Your referral code was used",
      message: `A new client signed up with your code on ${created.projectId}.`,
      type: "info",
      link: "/ambassador/referrals",
    });
  }

  // Their login: made now if the form chose a password, else the order joins the
  // login the email already has. Never fails the order.
  await attachIntakeLogin({
    clientDbId: created.clientDbId,
    email: typedEmail,
    fullName: input.fullName,
    preferredName: input.preferredName,
    nameParts: input,
    passwordHash: newLoginHash,
  });

  // No commission email here: anyone can submit this public form with a
  // referral code. The ambassador is emailed once the downpayment is verified
  // (see verifyPayment → emailPendingCommission).
  return { projectId: created.projectId, clientId: created.clientCode };
}
