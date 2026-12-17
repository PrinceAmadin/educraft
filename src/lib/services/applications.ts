import bcrypt from "bcryptjs";
import { waitUntil } from "@/lib/background";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { nextId } from "@/lib/services/projects";
import { notifyAdmins, notifyGrowth } from "@/lib/services/notifications";
import { getHqContact } from "@/lib/services/hq-contact";
import { generateReferralCode, provisionalDeadline } from "@/lib/ambassador";
import { isLegacyApplication, scoreApplication, type ApplicationScore } from "@/lib/ambassador-score";
import { nextGeneralCode } from "@/lib/services/ambassador-roster";
import { sendMail } from "@/lib/mailer";
import { applicationRejectedEmail } from "@/lib/emails/application-decision";
import { alertAmbassadorApplication } from "@/lib/services/team-alerts";
import { findLoginForApplication, sendApplicationCode, verifyApplicationCode } from "@/lib/services/portal-otp";
import { buildAmbassadorWelcome, sendAmbassadorWelcomeEmail } from "@/lib/services/ambassador-welcome";
import { claimSlotClicks } from "@/lib/click-tracking/record-click";
import { recountAmbassador } from "@/lib/services/ambassador-platform/conversions";
import { creditForApproval, creditFromCard } from "@/lib/services/growth/recruit-credit";
import type { SendFn } from "@/lib/services/client-otp";
import type { AmbassadorApplicationInput, EditApplicationInput, NewUniversityInput } from "@/lib/validations/application";
import { STATE_REGION, findListedUniversity, normaliseUniversity } from "@/lib/universities";
import { namePartsForUser, recordNameParts, recordPreferredName } from "@/lib/services/call-name";

export class ApplicationError extends Error {
  constructor(
    message: string,
    /** VERIFY_EMAIL: the email already has a login and a code was sent. BAD_CODE: the code was wrong. */
    readonly code?: "VERIFY_EMAIL" | "BAD_CODE"
  ) {
    super(message);
  }
}

export interface ApplyContext {
  ip: string;
  send: SendFn;
  defer: (work: Promise<unknown>) => void;
  /**
   * The printed card whose QR brought them, read from the `ecr` cookie by the
   * route handler — like `ip`, and deliberately never part of the submitted
   * form. Nobody can credit a rival, or themselves, by editing what the
   * browser sends.
   */
  recruitCardCode?: string | null;
}

/** The listed school this typed name IS, so a school HQ already has is never left as loose text. */
async function listedUniversityId(typed: string | null | undefined): Promise<string | null> {
  if (!typed?.trim()) return null;
  const list = await db.university.findMany({ select: { id: true, name: true, abbreviation: true } });
  return findListedUniversity(typed, list)?.id ?? null;
}

/** Adds a school to HQ's list, for every picker from then on. One already listed under that name is used instead. */
async function addUniversity(input: NewUniversityInput): Promise<{ id: string; abbreviation: string }> {
  const list = await db.university.findMany({ select: { id: true, name: true, abbreviation: true } });
  const same = list.find((u) => normaliseUniversity(u.name) === normaliseUniversity(input.name));
  if (same) return same;
  const taken = list.find((u) => u.abbreviation.toUpperCase() === input.abbreviation);
  if (taken) {
    throw new ApplicationError(`${input.abbreviation} is already ${taken.name}. Pick that one, or give the new university another short name.`);
  }
  try {
    return await db.university.create({
      data: {
        name: input.name,
        abbreviation: input.abbreviation,
        type: input.type,
        state: input.state,
        region: STATE_REGION[input.state]!,
        status: "Active",
        entryDate: new Date(),
      },
      select: { id: true, abbreviation: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ApplicationError(`${input.abbreviation} was just added by someone else. Reload the page and pick it.`);
    }
    throw error;
  }
}

// ── Public submit ────────────────────────────────────────────

/**
 * Rejects a resubmission from someone already in the system — by phone,
 * email, or bank account — the same checks the original ambassador app made
 * against Redis, now against Postgres. Checked against both pending
 * applications and active ambassadors so nobody doubles up mid-review either.
 */
async function findConflict(input: {
  phone: string;
  email?: string;
  accountNumber: string;
  /** The email login is the applicant's own (a worker applying as an ambassador). */
  ownLogin?: boolean;
}): Promise<string | null> {
  const phone = input.phone.trim();
  const email = input.email?.trim() || null;
  const accountNumber = input.accountNumber.trim();

  const [pendingApp, ambassador, user] = await Promise.all([
    db.ambassadorApplication.findFirst({
      where: {
        status: "PENDING",
        OR: [{ phone }, ...(email ? [{ email }] : []), { accountNumber }],
      },
      select: { id: true },
    }),
    db.ambassador.findFirst({
      where: {
        OR: [{ phone }, ...(email ? [{ email }] : []), { accountNumber }],
      },
      select: { id: true },
    }),
    email && !input.ownLogin ? db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } }) : null,
  ]);

  if (user) return "That email is already in use.";
  if (pendingApp) return "An application with this phone, email, or bank account is already pending review.";
  if (ambassador) return "This phone, email, or bank account already belongs to an ambassador.";
  return null;
}

export async function submitApplication(
  input: AmbassadorApplicationInput,
  ctx: ApplyContext
): Promise<{ id: string; slotCode: string }> {
  // A worker (anyone with an active login and a worker profile) applying as an
  // ambassador keeps their one login: the emailed code proves the inbox, the
  // application attaches to that login, and no new password is created.
  const ownLogin = await findLoginForApplication(input.email, "AMBASSADOR");
  if (ownLogin) {
    if (!input.emailCode) {
      await sendApplicationCode({ email: input.email, fullName: ownLogin.fullName, ...ctx });
      throw new ApplicationError("This email already has an EduCraft login. We sent a 6-digit code to it.", "VERIFY_EMAIL");
    }
    if (!(await verifyApplicationCode(input.email, input.emailCode, ctx.ip))) {
      throw new ApplicationError("That code did not work. Check it, or ask for a new one.", "BAD_CODE");
    }
  }

  const conflict = await findConflict({ ...input, ownLogin: Boolean(ownLogin) });
  if (conflict) throw new ApplicationError(conflict);

  let universityId: string | null = null;
  if (input.universityId) {
    const uni = await db.university.findUnique({
      where: { id: input.universityId },
      select: { id: true },
    });
    universityId = uni?.id ?? null;
  }
  universityId ??= await listedUniversityId(input.otherUniversity);

  // The slot is picked here, not trusted from the browser: the first vacant
  // slot (or the next number), held for this application until it is decided.
  const { code: slotCode } = await nextGeneralCode();
  // Who gets credit, as it stands today: the card can be retired or handed on
  // before this is approved, and the credit belongs to whoever held it when
  // the scan happened.
  const credit = await creditFromCard(ctx.recruitCardCode ?? null);
  const email = input.email.trim().toLowerCase();
  const passwordHash = ownLogin ? "" : await bcrypt.hash(input.password, 12);

  // Like worker applications: the login exists from the start but stays
  // inactive (isActive: false blocks sign-in) until an admin approves. An
  // existing login is reused as it is (already active, password untouched).
  // Someone already on EduCraft keeps the name they chose; a first answer is kept.
  if (ownLogin) {
    await recordPreferredName(ownLogin.userId, input.preferredName).catch(() => {});
    await recordNameParts(ownLogin.userId, input).catch(() => {});
  }
  const application = await db.$transaction(async (tx) => {
    const user = ownLogin
      ? { id: ownLogin.userId }
      : await tx.user.create({
          data: {
            email,
            displayName: input.fullName.trim(),
            preferredName: input.preferredName?.trim() || null,
            ...(namePartsForUser(input) ?? {}),
            passwordHash,
            role: "AMBASSADOR",
            isActive: false,
          },
          select: { id: true },
        });
    return tx.ambassadorApplication.create({
      data: {
        fullName: input.fullName.trim(),
        phone: input.phone.trim(),
        email,
        universityId,
        otherUniversity: universityId ? null : input.otherUniversity || null,
        department: input.department || null,
        level: input.level || null,
        // The reach/strategy questions were removed Oct 2026 — those columns are
        // left null (and the admin review treats such rows as it does legacy ones).
        bankName: input.bankName.trim(),
        accountNumber: input.accountNumber.trim(),
        accountName: input.accountName.trim(),
        slotCode,
        userId: user.id,
        recruitCardCode: credit.recruitCardCode,
        recruitedByType: credit.recruitedByType,
        recruitedBy: credit.recruitedBy,
        status: "PENDING",
      },
      select: { id: true },
    });
  });

  // Gmail to the founder and the Head of Growth, sent after the response. Queued
  // before anything else can throw, so a saved application is always emailed.
  alertAmbassadorApplication(application.id, { existingLogin: Boolean(ownLogin) });
  await notifyGrowth({
    title: "New ambassador application",
    message: `${input.fullName.trim()} applied for slot ${slotCode}.`,
    type: "info",
    link: "/admin/ambassadors/applications",
  });

  return { id: application.id, slotCode };
}

// ── Admin list ───────────────────────────────────────────────

export interface ApplicationRow {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  university: string | null;
  department: string | null;
  level: string | null;
  /** Only ever set on applications made before the screening questions. */
  motivation: string | null;
  reachRoles: string[];
  reachSize: string | null;
  reachGroups: string | null;
  expectedReferrals: number | null;
  firstWeekPlan: string | null;
  /**
   * Retired Sept 2026 — the form stopped asking these. Kept on the row so an
   * application submitted while they were live is still readable in full.
   */
  serviceCheck: string | null;
  pitchMessage: string | null;
  objectionReply: string | null;
  clientUpsetReply: string | null;
  /** Triage only — sorts the pile, never decides it. Null for legacy rows. */
  score: ApplicationScore | null;
  bankName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  reviewNote: string | null;
  ambassadorId: string | null;
  /** True when approving needs the admin to pick a university. */
  needsUniversity: boolean;
  /** The general slot held for this applicant ("059"). */
  slotCode: string | null;
  universityId: string | null;
  otherUniversity: string | null;
  /**
   * True when the application sits on a login the person already uses (a
   * worker applying as an ambassador): that email is their sign-in, so it
   * can't be edited from the application.
   */
  emailLocked: boolean;
}

export async function listApplications(
  status: "PENDING" | "APPROVED" | "REJECTED" | "all" = "PENDING"
): Promise<ApplicationRow[]> {
  const rows = await db.ambassadorApplication.findMany({
    where: status === "all" ? {} : { status },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      fullName: true,
      phone: true,
      email: true,
      otherUniversity: true,
      department: true,
      level: true,
      motivation: true,
      reachRoles: true,
      reachSize: true,
      reachGroups: true,
      serviceCheck: true,
      pitchMessage: true,
      objectionReply: true,
      clientUpsetReply: true,
      expectedReferrals: true,
      firstWeekPlan: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
      status: true,
      reviewNote: true,
      ambassadorId: true,
      slotCode: true,
      createdAt: true,
      universityId: true,
      university: { select: { abbreviation: true, name: true } },
      userId: true,
    },
  });

  const userIds = rows.map((r) => r.userId).filter((id): id is string => Boolean(id));
  const activeLogins = new Set(
    userIds.length
      ? (
          await db.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true } })
        ).map((u) => u.id)
      : []
  );

  const mapped = rows.map((r) => {
    const answers = {
      reachRoles: r.reachRoles,
      reachSize: r.reachSize,
      reachGroups: r.reachGroups,
      expectedReferrals: r.expectedReferrals,
      firstWeekPlan: r.firstWeekPlan,
    };
    return {
    id: r.id,
    fullName: r.fullName,
    phone: r.phone,
    email: r.email,
    university: r.university?.name ?? r.otherUniversity ?? null,
    department: r.department,
    level: r.level,
    motivation: r.motivation,
    serviceCheck: r.serviceCheck,
    pitchMessage: r.pitchMessage,
    objectionReply: r.objectionReply,
    clientUpsetReply: r.clientUpsetReply,
    ...answers,
    score: isLegacyApplication(answers) ? null : scoreApplication(answers),
    bankName: r.bankName,
    accountNumber: r.accountNumber,
    accountName: r.accountName,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    reviewNote: r.reviewNote,
    ambassadorId: r.ambassadorId,
    needsUniversity: !r.universityId,
    slotCode: r.slotCode,
    universityId: r.universityId,
    otherUniversity: r.otherUniversity,
    emailLocked: r.status === "PENDING" && Boolean(r.userId && activeLogins.has(r.userId)),
    };
  });

  // Pending applications lead with the ones worth reading first; decided ones
  // stay in the order they were decided. Volumes are small, so this sorts here
  // rather than in the query.
  if (status === "PENDING") {
    mapped.sort((a, b) => (b.score?.total ?? -1) - (a.score?.total ?? -1) || a.createdAt.localeCompare(b.createdAt));
  }
  return mapped;
}

// ── Admin edit ───────────────────────────────────────────────

const padSlot = (code: string) => String(parseInt(code, 10)).padStart(3, "0");

/**
 * Admin correcting a pending application before approving or rejecting it:
 * any detail the applicant typed, and the general slot held for them.
 *
 * The login is not the admin's to change: the password is never touched.
 * When the login was created by this application (still inactive), its email
 * and display name follow the correction, so the applicant signs in with the
 * corrected email once approved. When the application sits on a login the
 * person already uses (a worker applying as an ambassador), the email is
 * their sign-in and is refused here.
 */
export async function editApplication(applicationId: string, input: EditApplicationInput): Promise<void> {
  const application = await db.ambassadorApplication.findUnique({
    where: { id: applicationId },
    select: { status: true, userId: true, email: true, phone: true, accountNumber: true, slotCode: true },
  });
  if (!application) throw new ApplicationError("Application not found");
  if (application.status !== "PENDING") {
    throw new ApplicationError("This application has already been reviewed");
  }

  const login = application.userId
    ? await db.user.findUnique({ where: { id: application.userId }, select: { id: true, isActive: true } })
    : null;

  const data: Prisma.AmbassadorApplicationUpdateInput = {};
  const loginData: Prisma.UserUpdateInput = {};

  if (input.fullName !== undefined) {
    data.fullName = input.fullName;
    loginData.displayName = input.fullName;
  }

  // Duplicate checks mirror the public form, excluding this application.
  const others = { status: "PENDING" as const, id: { not: applicationId } };

  if (input.phone !== undefined && input.phone !== application.phone) {
    const [app, amb] = await Promise.all([
      db.ambassadorApplication.findFirst({ where: { ...others, phone: input.phone }, select: { fullName: true } }),
      db.ambassador.findFirst({ where: { phone: input.phone }, select: { fullName: true } }),
    ]);
    if (app) throw new ApplicationError(`That phone number is on ${app.fullName}'s pending application.`);
    if (amb) throw new ApplicationError(`That phone number already belongs to ambassador ${amb.fullName}.`);
    data.phone = input.phone;
  }

  if (input.email !== undefined) {
    const email = input.email.trim().toLowerCase();
    if (email !== (application.email ?? "").toLowerCase()) {
      if (!email) throw new ApplicationError("Enter an email: it is the email they sign in with.");
      if (login?.isActive) {
        throw new ApplicationError(
          "This person applied with the login they already use, so that email is their sign-in and can't be changed here."
        );
      }
      const [user, app, amb] = await Promise.all([
        db.user.findUnique({ where: { email }, select: { id: true } }),
        db.ambassadorApplication.findFirst({ where: { ...others, email }, select: { fullName: true } }),
        db.ambassador.findFirst({ where: { email }, select: { fullName: true } }),
      ]);
      if (user && user.id !== login?.id) throw new ApplicationError("That email already belongs to another login.");
      if (app) throw new ApplicationError(`That email is on ${app.fullName}'s pending application.`);
      if (amb) throw new ApplicationError(`That email already belongs to ambassador ${amb.fullName}.`);
      data.email = email;
      loginData.email = email;
    }
  }

  if (input.universityId !== undefined || input.otherUniversity !== undefined) {
    let universityId: string | null = null;
    if (input.universityId) {
      const uni = await db.university.findUnique({ where: { id: input.universityId }, select: { id: true } });
      if (!uni) throw new ApplicationError("That university does not exist");
      universityId = uni.id;
    }
    const other = input.otherUniversity?.trim() || null;
    universityId ??= await listedUniversityId(other);
    if (!universityId && !other) throw new ApplicationError("Pick a university, or type the one that isn't listed");
    data.university = universityId ? { connect: { id: universityId } } : { disconnect: true };
    data.otherUniversity = universityId ? null : other;
  }

  if (input.department !== undefined) data.department = input.department || null;
  if (input.level !== undefined) data.level = input.level || null;
  if (input.motivation !== undefined) data.motivation = input.motivation || null;
  if (input.bankName !== undefined) data.bankName = input.bankName || null;
  if (input.accountName !== undefined) data.accountName = input.accountName || null;

  if (input.accountNumber !== undefined && input.accountNumber !== (application.accountNumber ?? "")) {
    if (!input.accountNumber) throw new ApplicationError("Enter a 10-digit account number: commission is paid into it.");
    const [app, amb] = await Promise.all([
      db.ambassadorApplication.findFirst({
        where: { ...others, accountNumber: input.accountNumber },
        select: { fullName: true },
      }),
      db.ambassador.findFirst({ where: { accountNumber: input.accountNumber }, select: { fullName: true } }),
    ]);
    if (app) throw new ApplicationError(`That account number is on ${app.fullName}'s pending application.`);
    if (amb) throw new ApplicationError(`That account number already belongs to ambassador ${amb.fullName}.`);
    data.accountNumber = input.accountNumber;
  }

  if (input.slotCode) {
    const code = padSlot(input.slotCode);
    if (code === "000") throw new ApplicationError("Slot IDs start at 001");
    if (code !== application.slotCode) {
      const [slot, holder, app] = await Promise.all([
        db.ambassadorSlot.findUnique({ where: { code }, select: { vacant: true, name: true } }),
        db.ambassador.findUnique({ where: { legacySlotId: code }, select: { fullName: true } }),
        db.ambassadorApplication.findFirst({ where: { ...others, slotCode: code }, select: { fullName: true } }),
      ]);
      if (holder) throw new ApplicationError(`Slot ${code} belongs to ${holder.fullName}.`);
      if (slot && !slot.vacant) throw new ApplicationError(`Slot ${code} is taken${slot.name ? ` by ${slot.name}` : ""}.`);
      if (app) throw new ApplicationError(`Slot ${code} is held for ${app.fullName}'s pending application.`);
      data.slotCode = code;
    }
  }

  // Only a login this application created (still inactive) follows the edit.
  const editsLogin = Boolean(login && !login.isActive && Object.keys(loginData).length > 0);

  try {
    await db.$transaction(async (tx) => {
      await tx.ambassadorApplication.update({ where: { id: applicationId }, data });
      if (editsLogin && login) await tx.user.update({ where: { id: login.id }, data: loginData });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ApplicationError("That email already belongs to another login.");
    }
    throw error;
  }
}

// ── Approve / reject ─────────────────────────────────────────

export async function approveApplication(
  applicationId: string,
  reviewerId: string,
  choice: { universityId?: string; newUniversity?: NewUniversityInput } = {}
): Promise<{
  ambassadorId: string;
  referralCode: string;
  slotCode: string;
  fullName: string;
  /** The ambassador's phone, for the HOG's pre-filled WhatsApp welcome. */
  ambassadorPhone: string | null;
  /** The ambassador's device-locked group link, for the email and the HOG's message. */
  groupInviteUrl: string | null;
  /** The HOG's WhatsApp welcome, the Settings template filled for this ambassador. */
  welcomeMessage: string;
}> {
  const application = await db.ambassadorApplication.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      status: true,
      fullName: true,
      phone: true,
      email: true,
      universityId: true,
      department: true,
      level: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
      slotCode: true,
      userId: true,
      recruitCardCode: true,
      recruitedByType: true,
      recruitedBy: true,
    },
  });
  if (!application) throw new ApplicationError("Application not found");
  if (application.status !== "PENDING") {
    throw new ApplicationError("This application has already been reviewed");
  }

  const listedId = application.universityId ?? choice.universityId;
  if (!listedId && !choice.newUniversity) {
    throw new ApplicationError("Pick or add a university for this ambassador before approving");
  }
  const uni = listedId
    ? await db.university.findUnique({ where: { id: listedId }, select: { id: true, abbreviation: true } })
    : await addUniversity(choice.newUniversity!);
  if (!uni) throw new ApplicationError("That university does not exist");
  const universityId = uni.id;

  // The slot held since they applied — unless someone filled it meanwhile
  // (admin edit in Manage), in which case they get the next free one.
  let slotCode = application.slotCode;
  if (slotCode) {
    const [slot, holder] = await Promise.all([
      db.ambassadorSlot.findUnique({ where: { code: slotCode }, select: { vacant: true } }),
      db.ambassador.findUnique({ where: { legacySlotId: slotCode }, select: { id: true } }),
    ]);
    if ((slot && !slot.vacant) || holder) slotCode = null;
  }
  if (!slotCode) slotCode = (await nextGeneralCode()).code;
  const claimed = slotCode;

  // Checked before the transaction so a lookup can never hold it open: a
  // holder who has gone, a retired card or a self-credit all fall back to
  // "APPLICATION", which is the existing value for applying off your own bat.
  const recruited = await creditForApproval(application);

  const ambassadorId = await nextId("AMBASSADOR");

  const ambassador = await (async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await db.$transaction(async (tx) => {
          const created = await tx.ambassador.create({
            data: {
              ambassadorId,
              fullName: application.fullName,
              phone: application.phone,
              email: application.email,
              universityId,
              department: application.department,
              level: application.level,
              bankName: application.bankName,
              accountNumber: application.accountNumber,
              accountName: application.accountName,
              referralCode: generateReferralCode(application.fullName),
              legacySlotId: claimed,
              userId: application.userId,
              tier: "BRONZE",
              status: "Active",
              recruitedByType: recruited.recruitedByType,
              recruitedBy: recruited.recruitedBy,
              // The slot is theirs for 30 days; a confirmed order makes it permanent.
              provisionalUntil: provisionalDeadline(),
            },
            select: { id: true, referralCode: true, provisionalUntil: true },
          });
          // Fill (or create) the slot — its /EduCraftA/{code} link is live now.
          await tx.ambassadorSlot.upsert({
            where: { code: claimed },
            create: {
              kind: "GENERAL",
              code: claimed,
              name: application.fullName,
              school: uni.abbreviation,
              vacant: false,
            },
            update: { name: application.fullName, school: uni.abbreviation, vacant: false },
          });
          if (application.userId) {
            await tx.user.update({ where: { id: application.userId }, data: { isActive: true } });
          }
          await tx.ambassadorApplication.update({
            where: { id: applicationId },
            data: {
              status: "APPROVED",
              reviewedById: reviewerId,
              reviewedAt: new Date(),
              ambassadorId: created.id,
              slotCode: claimed,
            },
          });
          return created;
        });
      } catch (error) {
        const isP2002 =
          typeof error === "object" &&
          error !== null &&
          (error as { code?: string }).code === "P2002";
        if (isP2002 && attempt < 3) continue;
        throw error;
      }
    }
    throw new ApplicationError("Could not allocate an ambassador id — try again");
  })();

  // An executive's other email makes the new record Platinum. Outside the approval's
  // transaction (kept short); a failure only delays it to the next recount.
  await recountAmbassador(db, ambassador.id).catch((err) => console.error("[exec-tier] recount after approval failed", err));

  // Clicks recorded on this slot's link before they had an HQ record were
  // stored with no ambassador (invisible on the leaderboard and in their
  // analytics) — claim them now that the slot is theirs. Non-fatal; the
  // `clicks:attribute` backfill catches anything missed.
  await claimSlotClicks(db, ambassador.id, claimed).catch((err) =>
    console.error("[click-tracking] claiming slot clicks after approval failed", err)
  );

  // The WhatsApp welcome and the welcome email, built exactly as the "Send
  // WhatsApp welcome" button on their page builds them, so a resend is never a
  // different message. Their device-locked welcome page is minted here; a
  // failure there never undoes the approval (the button mints one later).
  const welcome = await buildAmbassadorWelcome(ambassador.id, reviewerId);
  const groupInviteUrl = welcome.welcomePageUrl;
  const welcomeMessage = welcome.message;
  // A failed send never undoes the approval — the HOG can resend it from their page.
  await sendAmbassadorWelcomeEmail(welcome);

  await notifyAdmins({
    title: "Ambassador approved",
    message: `${application.fullName} is now an ambassador (slot ${claimed}).`,
    type: "success",
    link: `/admin/ambassadors/${ambassador.id}`,
  });

  return {
    ambassadorId: ambassador.id,
    referralCode: ambassador.referralCode,
    slotCode: claimed,
    fullName: application.fullName,
    ambassadorPhone: application.phone,
    groupInviteUrl,
    welcomeMessage,
  };
}

export async function rejectApplication(
  applicationId: string,
  reviewerId: string,
  note?: string
): Promise<void> {
  const application = await db.ambassadorApplication.findUnique({
    where: { id: applicationId },
    select: { status: true, userId: true, fullName: true, email: true },
  });
  if (!application) throw new ApplicationError("Application not found");
  if (application.status !== "PENDING") {
    throw new ApplicationError("This application has already been reviewed");
  }

  await db.$transaction(async (tx) => {
    // Releases the held slot for the next applicant.
    await tx.ambassadorApplication.update({
      where: { id: applicationId },
      data: {
        status: "REJECTED",
        reviewedById: reviewerId,
        reviewedAt: new Date(),
        reviewNote: note?.trim() || null,
        slotCode: null,
        userId: null,
      },
    });
    // The login was created inactive at submission; drop it so the email is
    // free if they apply again.
    if (application.userId) {
      await tx.user.deleteMany({ where: { id: application.userId, isActive: false } });
    }
  });

  // The applicant hears the outcome by email (the note stays internal). Sent
  // after the response; a failed send never undoes the rejection.
  if (application.email) {
    const mail = applicationRejectedEmail({ fullName: application.fullName, role: "ambassador", hq: await getHqContact() });
    const to = application.email;
    waitUntil(
      sendMail({ to, ...mail }).then((sent) => {
        if (sent.ok) console.info("[rejectApplication] decision email sent");
        else console.error("[rejectApplication] decision email failed:", sent.error);
      })
    );
  }
}

/** Ambassador applications waiting for a decision — the sidebar "needs attention" count. */
export async function countPendingAmbassadorApplications(): Promise<number> {
  return db.ambassadorApplication.count({ where: { status: "PENDING" } });
}
