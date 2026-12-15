/**
 * Project registration, the actions (11 Dec 2026): the client (or staff) says
 * which topic was approved, the founder or COO activates it, and one project
 * starts per ticked service with the registration money credited to the main
 * one. Reads are in `registration-view.ts`, the rules in `registration/rules.ts`,
 * the topic fee's checkout in `paystack-payments.ts`.
 */

import { Prisma, type RegistrationStage } from "@prisma/client";
import { db } from "@/lib/db";
import { lockProjectRow } from "@/lib/generation/generation-state";
import { recordUpdate } from "@/lib/services/client-updates";
import { notifyClient } from "@/lib/services/client-notify";
import { notifyOperations } from "@/lib/services/notifications";
import { getActiveCashflow } from "@/lib/services/cashflow";
import { applyDepositUpgrade, depositUpgradeTerms } from "@/lib/services/deposit-upgrade";
import { createProjectManual } from "@/lib/services/projects";
import { dataOf, pageOf } from "@/lib/services/topic-view";
import { withBusinessFields } from "@/lib/services/topics";
import { approvalPageAsBrief } from "@/lib/topics/approval-page-docx";
import { RegistrationError } from "@/lib/services/registration-view";
import {
  REGISTRATION_TEXT,
  approvedTopicProblem,
  mainRegistrationService,
  nextRegistrationStage,
  otherProjectTitle,
  registrationServicesOf,
  type RegistrationAction,
  type RegistrationServiceRow,
} from "@/lib/registration/rules";

const ACTION_SELECT = {
  id: true,
  projectId: true,
  status: true,
  clientId: true,
  registrationStage: true,
  registrationServices: true,
  registeredWithTopics: true,
  topicDeposit: true,
  topicStage: true,
  ambassadorId: true,
  departmentOutline: true,
  additionalData: true,
  matricNumber: true,
  supervisorName: true,
  otherSupervisors: true,
  hodName: true,
  client: { select: { fullName: true } },
} satisfies Prisma.ProjectSelect;

async function load(projectDbId: string) {
  const p = await db.project.findUnique({ where: { id: projectDbId }, select: ACTION_SELECT });
  if (!p || !p.registrationStage) throw new RegistrationError("Registration not found", 404);
  return p as typeof p & { registrationStage: RegistrationStage };
}

const CHANGED = "This registration has just changed. Refresh and try again.";

/** Compare-and-set one stage move with whatever else it writes. */
async function move(
  tx: Prisma.TransactionClient,
  p: { id: string; registrationStage: RegistrationStage; registeredWithTopics: boolean },
  action: RegistrationAction,
  extra: Prisma.ProjectUpdateManyMutationInput = {},
): Promise<void> {
  const to = nextRegistrationStage(p.registrationStage, action, { withTopics: p.registeredWithTopics });
  if (!to) throw new RegistrationError("That can't be done at this stage", 409);
  const moved = await tx.project.updateMany({
    where: { id: p.id, registrationStage: p.registrationStage },
    data: { ...extra, registrationStage: to, registrationStageAt: new Date() },
  });
  if (moved.count !== 1) throw new RegistrationError(CHANGED, 409);
}

function note(tx: Prisma.TransactionClient, projectId: string, content: string, by: "Client" | "Staff") {
  return tx.projectNote.create({
    data: { projectId, content, authorType: "SYSTEM", authorName: by, kind: "CLIENT_UPDATE" },
  });
}

/** The approved topic, told by the client from their Topic tab or typed by staff who heard it on WhatsApp. */
export async function submitApprovedTopic(projectDbId: string, rawTitle: string, by: "client" | "staff"): Promise<void> {
  const title = rawTitle.replace(/\s+/g, " ").trim();
  const problem = approvedTopicProblem(title);
  if (problem) throw new RegistrationError(problem);
  const p = await load(projectDbId);
  await db.$transaction(async (tx) => {
    // Read inside the transaction: the topic package writes the same column.
    const fresh = await tx.project.findUniqueOrThrow({ where: { id: p.id }, select: { additionalData: true } });
    await move(tx, p, "submit_topic", {
      projectTitle: title,
      additionalData: { ...dataOf(fresh.additionalData), registrationApprovedTopic: title } as Prisma.InputJsonValue,
    });
    await note(tx, p.id, `Approved topic${by === "client" ? " (from the student)" : ""}: ${title}`, by === "client" ? "Client" : "Staff");
    await recordUpdate(tx, {
      projectId: p.id,
      kind: "STATUS",
      title: REGISTRATION_TEXT.submittedTitle,
      body: REGISTRATION_TEXT.submittedLine(title),
      dedupeKey: `registration-topic:${p.id}:${Date.now()}`,
    });
  });
  if (by === "client") {
    await notifyOperations({
      title: "Registration ready to activate",
      message: `${p.projectId}: ${p.client.fullName}'s supervisor approved "${title}". Check it, then press Activate.`,
      type: "success",
      link: `/admin/projects/${p.projectId}?tab=registration`,
    });
  }
}

/** Staff: the topic was not really approved (back to waiting), or a closed registration has come back. */
export async function reopenRegistration(projectDbId: string): Promise<void> {
  const p = await load(projectDbId);
  await db.$transaction(async (tx) => {
    const fresh = await tx.project.findUniqueOrThrow({ where: { id: p.id }, select: { additionalData: true } });
    const data = dataOf(fresh.additionalData);
    delete data.registrationApprovedTopic;
    await move(tx, p, "reopen", { projectTitle: "Project registration", additionalData: data as Prisma.InputJsonValue });
    await note(tx, p.id, "Registration sent back to waiting for an approved topic.", "Staff");
  });
}

/** Staff: the student will not go ahead. Kept (never deleted) under Closed, and it can be reopened. */
export async function closeRegistration(projectDbId: string): Promise<void> {
  const p = await load(projectDbId);
  await db.$transaction(async (tx) => {
    await move(tx, p, "close");
    await note(tx, p.id, "Registration closed.", "Staff");
  });
}

export interface ActivationResult {
  projectCode: string;
  serviceName: string;
  price: number;
  credit: number;
  toPay: number;
  /** The other ticked projects that were created. */
  others: string[];
  /** The ones that could not be (press Create the rest). */
  failed: string[];
}

/**
 * Activate: the registration becomes the main project at TODAY's price under
 * the commission structure in force today, its money credited to the
 * downpayment, its days counted from now; then each other ticked service gets
 * its own new order for the same client.
 */
export async function activateRegistration(projectDbId: string, actorId: string): Promise<ActivationResult> {
  const p = await load(projectDbId);
  if (nextRegistrationStage(p.registrationStage, "activate") !== "ACTIVATED") {
    throw new RegistrationError("Add the topic the supervisor approved first", 409);
  }
  const services = registrationServicesOf(p.registrationServices);
  const main = mainRegistrationService(services);
  if (!main) throw new RegistrationError("The project to start is missing from this registration", 409);
  const approved = dataOf(p.additionalData).registrationApprovedTopic;
  if (typeof approved !== "string" || approvedTopicProblem(approved)) throw new RegistrationError("Add the topic the supervisor approved first", 409);

  const service = await db.service.findUnique({
    where: { id: main.serviceId },
    select: {
      id: true,
      serviceCode: true,
      serviceName: true,
      basePrice: true,
      downpaymentPercentage: true,
      estimatedDays: true,
      variants: { select: { id: true, priceAddon: true, isActive: true } },
    },
  });
  if (!service || !(service.basePrice > 0)) throw new RegistrationError(`${main.serviceName} no longer has a price. Check Settings > Services.`, 409);
  const variant = main.variantId ? service.variants.find((v) => v.id === main.variantId && v.isActive) : null;
  if (main.variantId && !variant) throw new RegistrationError(`The option they picked on ${main.serviceName} is no longer sold`, 409);

  const price = Math.round(service.basePrice + (variant?.priceAddon ?? 0));
  const cashflow = await getActiveCashflow();
  const terms = await depositUpgradeTerms(price, p.ambassadorId, cashflow.structure);
  // The page HQ wrote counts only for the topic it was written about.
  const page = pageOf(p.additionalData);
  const ownPage = page && page.title.trim().toLowerCase() === approved.trim().toLowerCase() ? page : null;
  const brief = ownPage ? approvalPageAsBrief(ownPage) : null;
  const now = new Date();

  const result = await db.$transaction(
    async (tx) => {
      await lockProjectRow(tx, p.id);
      const fresh = await tx.project.findUnique({ where: { id: p.id }, select: { registrationStage: true, topicDeposit: true, status: true } });
      if (!fresh?.topicDeposit || fresh.registrationStage !== "TOPIC_SUBMITTED") throw new RegistrationError(CHANGED, 409);
      const done = await applyDepositUpgrade(tx, {
        projectDbId: p.id,
        projectCode: p.projectId,
        fromStatus: fresh.status,
        service,
        variantId: main.variantId,
        terms,
        now,
        extra: {
          registrationStage: "ACTIVATED",
          registrationStageAt: now,
          registrationServices: services.map((s) => (s.main ? { ...s, projectCode: p.projectId } : s)) as unknown as Prisma.InputJsonValue,
          ...(p.topicStage ? { topicStage: "UPGRADED" as const, topicStageAt: now } : {}),
          // Priced today, so it runs under the structure in force today.
          cashflowVersionId: cashflow.id,
          projectTitle: approved,
          ...(brief ? { departmentOutline: [brief, p.departmentOutline].filter(Boolean).join("\n\n") } : {}),
          ...(ownPage?.business ? { additionalData: withBusinessFields(p.additionalData, ownPage.business) } : {}),
        },
        logNote: (credit) => `Registration activated as ${service.serviceName} at ${price}. ${credit} already paid, credited to the downpayment. The days start now.`,
        changedById: actorId,
        bucketNote: "Registration activated as a project",
      });
      await recordUpdate(tx, {
        projectId: p.id,
        kind: "STATUS",
        title: REGISTRATION_TEXT.startedTitle,
        body: REGISTRATION_TEXT.activatedLine,
        dedupeKey: `registration-activated:${p.id}`,
      });
      return done;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  const rest = await createOtherProjects(p.id, actorId);
  await notifyClient(p.id, {
    title: REGISTRATION_TEXT.startedTitle,
    message: REGISTRATION_TEXT.activatedLine,
    type: "success",
    tab: "payments",
    email: {
      kind: "registration-activated",
      heading: REGISTRATION_TEXT.startedTitle,
      lines: [REGISTRATION_TEXT.activatedLine],
      ctaLabel: "Open your project",
    },
  });
  return {
    projectCode: p.projectId,
    serviceName: service.serviceName,
    price,
    credit: result.credit,
    toPay: result.legs.downpaymentAmount,
    ...rest,
  };
}

/**
 * One ordinary new order per other ticked service: today's price, its own
 * downpayment, its own days. Each is claimed before it is made, so pressing
 * twice never makes two; one that fails can be tried again.
 */
export async function createOtherProjects(projectDbId: string, actorId: string): Promise<{ others: string[]; failed: string[] }> {
  const p = await load(projectDbId);
  if (p.registrationStage !== "ACTIVATED") throw new RegistrationError("Activate the registration first", 409);
  const rows = registrationServicesOf(p.registrationServices);
  const main = mainRegistrationService(rows);
  const title = String(dataOf(p.additionalData).registrationApprovedTopic ?? "");
  const others: string[] = [];
  const failed: string[] = [];
  for (const row of rows.filter((r) => !r.main && !r.projectCode)) {
    // Ends with the project id, so a test-project delete clears it with the rest.
    const key = `registration_order:${row.serviceCode}:${p.id}`;
    try {
      await db.setting.create({ data: { key, value: new Date().toISOString() } });
    } catch {
      continue; // being made by another click
    }
    try {
      const made = await createProjectManual(
        {
          clientMode: "existing",
          clientId: p.clientId,
          serviceId: row.serviceId,
          serviceVariantId: row.variantId ?? "",
          projectTitle: otherProjectTitle(main?.serviceCode ?? "", row, title).slice(0, 300),
          ambassadorId: p.ambassadorId ?? "",
          notifyAmbassador: false,
          isExpressDelivery: false,
          proBono: false,
          matricNumber: p.matricNumber ?? "",
          supervisorName: p.supervisorName ?? "",
          otherSupervisors: p.otherSupervisors ?? "",
          hodName: p.hodName ?? "",
          specialInstructions: `Registered together with ${p.projectId}.`,
        },
        actorId,
      );
      await stampRow(p.id, row, made.projectId);
      others.push(made.projectId);
    } catch (error) {
      console.error(`[registration] ${p.projectId}: ${row.serviceCode} not created`, error);
      await db.setting.deleteMany({ where: { key } });
      failed.push(row.serviceName);
    }
  }
  return { others, failed };
}

async function stampRow(projectDbId: string, row: RegistrationServiceRow, code: string): Promise<void> {
  const fresh = await db.project.findUniqueOrThrow({ where: { id: projectDbId }, select: { registrationServices: true } });
  const rows = registrationServicesOf(fresh.registrationServices).map((r) => (r.serviceId === row.serviceId ? { ...r, projectCode: code } : r));
  await db.project.update({ where: { id: projectDbId }, data: { registrationServices: rows as unknown as Prisma.InputJsonValue } });
}
