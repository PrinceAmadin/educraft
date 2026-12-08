import bcrypt from "bcryptjs";
import { waitUntil } from "@vercel/functions";
import { db } from "@/lib/db";
import { sendMail } from "@/lib/mailer";
import { siteUrl } from "@/lib/site-url";
import { linkClientOrders } from "@/lib/services/account-links";
import { namePartsForUser, recordNameParts, recordPreferredName, type TypedNameParts } from "@/lib/services/call-name";
import { clientAccountCreatedEmail } from "@/lib/emails/client-account";
import { INTAKE_PASSWORD_MAX, INTAKE_PASSWORD_MIN, type IntakeAccountKind } from "@/lib/intake-account";

/**
 * The client's login, made on the order form (founder, 4 Dec 2026). The email
 * is the person: one login per email, whatever mix of client orders, worker,
 * ambassador or executive records it holds.
 *
 *   new        nobody has used this email: the client chooses a password on
 *              the form, and the login is created with their order.
 *   login      a login already has this email (a client, a worker, an
 *              ambassador or an executive): the order joins it, no password.
 *   returning  the email has ordered before but never set a password: the form
 *              emails a code to that inbox first, so typing someone else's
 *              email at checkout can never open their history.
 */
export class IntakeAccountError extends Error {}

export async function intakeAccountStatus(emailInput: string): Promise<IntakeAccountKind> {
  const email = emailInput.trim();
  if (!email) return "new";
  const user = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (user) return "login";
  const client = await db.client.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  return client ? "returning" : "new";
}

/**
 * At the point a form is submitted (pay-first initialize, direct submit, pro
 * bono): a brand-new email must come with a password, which is hashed here.
 * Null when no new login is to be made (the email already has one, or has
 * ordered before and is proved by a code instead).
 */
export async function passwordHashForNewLogin(input: {
  email: string;
  password?: string | null;
}): Promise<string | null> {
  const kind = await intakeAccountStatus(input.email);
  if (kind !== "new") return null;
  const password = input.password ?? "";
  if (password.length < INTAKE_PASSWORD_MIN || password.length > INTAKE_PASSWORD_MAX) {
    throw new IntakeAccountError(
      `Create a password of at least ${INTAKE_PASSWORD_MIN} characters. You'll use it with your email to sign in to your dashboard.`
    );
  }
  return bcrypt.hash(password, 10);
}

/**
 * After the order's client record exists: makes the login (when the form made a
 * password) or joins the order to the login the email already has, and records
 * what they asked to be called. Never throws: the order stands even if this
 * fails, and they can still set a password with an emailed code.
 */
export async function attachIntakeLogin(input: {
  clientDbId: string;
  email: string;
  fullName: string;
  preferredName?: string | null;
  /** The three name boxes (absent on an order paid for before the split). */
  nameParts?: TypedNameParts | null;
  passwordHash: string | null;
}): Promise<void> {
  const email = input.email.trim();
  if (!email) return;
  try {
    let user = await db.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, isActive: true, email: true },
    });
    let created = false;
    if (!user && input.passwordHash) {
      try {
        user = await db.user.create({
          data: {
            email: email.toLowerCase(),
            displayName: input.fullName.trim(),
            ...(namePartsForUser(input.nameParts) ?? {}),
            passwordHash: input.passwordHash,
            role: "CLIENT",
            isActive: true,
          },
          select: { id: true, isActive: true, email: true },
        });
        created = true;
      } catch (error) {
        // Two orders racing for the same new email: the other one made it first.
        if ((error as { code?: string }).code !== "P2002") throw error;
        user = await db.user.findFirst({
          where: { email: { equals: email, mode: "insensitive" } },
          select: { id: true, isActive: true, email: true },
        });
      }
    }
    if (!user) return;
    await recordPreferredName(user.id, input.preferredName);
    await recordNameParts(user.id, input.nameParts);
    // Only an active login collects orders; a pending applicant's picks them up
    // when it is approved (linkClientOrders runs at every sign-in).
    if (!user.isActive) return;
    await db.client.updateMany({ where: { id: input.clientDbId, userId: null }, data: { userId: user.id } });
    if (created) {
      await linkClientOrders(user.id, user.email);
      const mail = clientAccountCreatedEmail({
        fullName: input.fullName,
        preferredName: input.preferredName ?? null,
        email: user.email,
        signInUrl: `${siteUrl()}/login?email=${encodeURIComponent(user.email)}`,
        resetUrl: `${siteUrl()}/login/set-password?email=${encodeURIComponent(user.email)}`,
      });
      waitUntil(
        sendMail({ to: user.email, ...mail })
          .then((r) => {
            if (!r.ok) console.error("[intake-account] welcome email failed:", r.error);
          })
          .catch(() => {})
      );
    }
  } catch (error) {
    console.error("[intake-account] could not attach the login:", error);
  }
}
