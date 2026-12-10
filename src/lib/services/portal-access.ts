import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { CreateLoginInput } from "@/lib/validations/portal-access";

/**
 * Worker and Ambassador rows carry an optional `userId` (schema always had
 * it), but nothing ever created the User side of that link — so nobody
 * assigned a worker or ambassador role could actually sign in. Found while
 * running the Day 18 "assign worker -> worker sees it in their portal" check
 * against a fresh worker: there was no way to get them a login at all.
 *
 * When the email already belongs to a login — the same person holding another
 * role, including an executive (one Gmail = one login, every role switchable) —
 * we LINK the record onto that login instead of creating a second set of
 * credentials. Email is unique, so a match is always the same person; the
 * existing password and role are left untouched.
 */
export class PortalAccessError extends Error {}

export async function createWorkerLogin(workerId: string, input: CreateLoginInput): Promise<void> {
  const worker = await db.worker.findUnique({ where: { id: workerId }, select: { id: true, userId: true } });
  if (!worker) throw new PortalAccessError("Worker not found");
  if (worker.userId) throw new PortalAccessError("This worker already has a login");

  const existing = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true, workerProfile: { select: { id: true } } },
  });

  if (existing) {
    if (existing.workerProfile) throw new PortalAccessError("That login already has a worker profile");
    await db.worker.update({ where: { id: workerId }, data: { userId: existing.id } });
    return;
  }

  if (!input.password) throw new PortalAccessError("A password is required to create a new login");
  const passwordHash = await bcrypt.hash(input.password, 12);
  try {
    await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: input.email, passwordHash, role: "WORKER" },
        select: { id: true },
      });
      await tx.worker.update({ where: { id: workerId }, data: { userId: user.id } });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new PortalAccessError("That email is already in use");
    }
    throw err;
  }
}

export async function createAmbassadorLogin(
  ambassadorId: string,
  input: CreateLoginInput
): Promise<void> {
  const ambassador = await db.ambassador.findUnique({
    where: { id: ambassadorId },
    select: { id: true, userId: true },
  });
  if (!ambassador) throw new PortalAccessError("Ambassador not found");
  if (ambassador.userId) throw new PortalAccessError("This ambassador already has a login");

  const existing = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true, ambassadorProfile: { select: { id: true } } },
  });

  if (existing) {
    if (existing.ambassadorProfile) throw new PortalAccessError("That login already has an ambassador profile");
    await db.ambassador.update({ where: { id: ambassadorId }, data: { userId: existing.id } });
    return;
  }

  if (!input.password) throw new PortalAccessError("A password is required to create a new login");
  const passwordHash = await bcrypt.hash(input.password, 12);
  try {
    await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: input.email, passwordHash, role: "AMBASSADOR" },
        select: { id: true },
      });
      await tx.ambassador.update({ where: { id: ambassadorId }, data: { userId: user.id } });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new PortalAccessError("That email is already in use");
    }
    throw err;
  }
}

export type ClientLoginOutcome = "created" | "linked" | "password_set";

/**
 * The founder gives a client a sign-in with a password from the client page
 * (10 Dec 2026: a client asked for one, and only workers and ambassadors had
 * this control). The email is the person, as everywhere else:
 *   - nobody has the email: a CLIENT login is made with the typed password, and
 *     every client record with that email joins it;
 *   - a CLIENT login already has the email (made by a sign-in code, so nobody
 *     knows its password): the record joins it and the typed password is set;
 *   - a worker, ambassador or executive login has it: the record joins that one
 *     login and its password is NEVER changed from here.
 * A client record with no email takes the one typed; a different email is
 * refused, so the founder changes it on the page first (that move has its own
 * rules, in updateClientEmail).
 */
export async function createClientLogin(clientDbId: string, input: CreateLoginInput): Promise<ClientLoginOutcome> {
  const client = await db.client.findUnique({
    where: { id: clientDbId },
    select: { id: true, email: true, fullName: true, userId: true },
  });
  if (!client) throw new PortalAccessError("Client not found");

  const email = input.email.trim().toLowerCase();
  const current = client.email?.trim().toLowerCase() || null;
  if (current && current !== email) {
    throw new PortalAccessError(
      `This client's email is ${client.email}. Change it on this page first, or create the login for that address.`
    );
  }

  let existing = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, role: true, email: true, isActive: true },
  });

  // Linked to a login under another address (an old link): never touch it.
  if (client.userId && existing?.id !== client.userId) {
    throw new PortalAccessError("This client is already linked to a different login");
  }

  if (existing && !existing.isActive) {
    throw new PortalAccessError("The login with that email is switched off. Switch it on before linking.");
  }

  let outcome: ClientLoginOutcome;
  if (existing) {
    if (existing.role === "CLIENT" && input.password) {
      await db.user.update({
        where: { id: existing.id },
        data: { passwordHash: await bcrypt.hash(input.password, 12) },
      });
      outcome = "password_set";
    } else {
      outcome = "linked";
    }
  } else {
    if (!input.password) throw new PortalAccessError("A password is required to create a new login");
    try {
      existing = await db.user.create({
        data: {
          email,
          displayName: client.fullName.trim(),
          passwordHash: await bcrypt.hash(input.password, 12),
          role: "CLIENT",
          isActive: true,
        },
        select: { id: true, role: true, email: true, isActive: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new PortalAccessError("That email is already in use. Try again.");
      }
      throw err;
    }
    outcome = "created";
  }

  await db.client.update({
    where: { id: client.id },
    data: { userId: existing.id, ...(current ? {} : { email }) },
  });
  // The person's other client records under the same email join the one login.
  await db.client.updateMany({
    where: { email: { equals: email, mode: "insensitive" }, userId: null },
    data: { userId: existing.id },
  });
  return outcome;
}
