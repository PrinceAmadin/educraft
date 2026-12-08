import { db } from "@/lib/db";
import { DEFAULT_WELCOME_MESSAGE, fillWelcomeMessage, validateWelcomeTemplate } from "@/lib/ambassadors/welcome-message";
import { ensureGroupInvite } from "@/lib/services/ambassador-group";
import { siteUrl } from "@/lib/site-url";
import { toWaNumber } from "@/lib/whatsapp";
import { callName } from "@/lib/call-name";
import { EXEC_ROLE_LABELS } from "@/lib/rbac";
import { ambassadorWelcomeEmail } from "@/lib/emails/ambassador-welcome";
import { sendMail } from "@/lib/mailer";
import { getAmbassadorTourVideo } from "@/lib/services/settings";

/**
 * The WhatsApp welcome template, edited by the CEO and the Head of Growth on
 * Settings > Ambassador welcome. An empty or missing row means the default.
 * Read at approval time, so an edit reaches the very next approval.
 */
const KEYS = {
  template: "ambassador_welcome_wa_message",
  updatedAt: "ambassador_welcome_wa_message_updated_at",
  updatedBy: "ambassador_welcome_wa_message_updated_by",
} as const;

export class WelcomeTemplateError extends Error {}

export interface WelcomeTemplateState {
  /** What approvals use now. */
  template: string;
  isDefault: boolean;
  updatedAt: Date | null;
  updatedByName: string | null;
}

/** The template approvals fill. Never throws: a read failure falls back to the default. */
export async function getWelcomeTemplate(): Promise<string> {
  try {
    const row = await db.setting.findUnique({ where: { key: KEYS.template } });
    return row?.value?.trim() || DEFAULT_WELCOME_MESSAGE;
  } catch (err) {
    console.error("[ambassador-welcome] template read failed, using the default", err);
    return DEFAULT_WELCOME_MESSAGE;
  }
}

export async function getWelcomeTemplateState(): Promise<WelcomeTemplateState> {
  const rows = await db.setting.findMany({ where: { key: { in: Object.values(KEYS) } } });
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const saved = byKey[KEYS.template]?.trim() ?? "";
  const updatedAt = byKey[KEYS.updatedAt] ? new Date(byKey[KEYS.updatedAt]!) : null;
  const userId = byKey[KEYS.updatedBy] || null;
  let updatedByName: string | null = null;
  if (userId) {
    const [profile, user] = await Promise.all([
      db.execProfile.findUnique({ where: { userId }, select: { fullName: true } }),
      db.user.findUnique({ where: { id: userId }, select: { displayName: true, email: true } }),
    ]);
    updatedByName = profile?.fullName ?? user?.displayName ?? user?.email ?? null;
  }
  return {
    template: saved || DEFAULT_WELCOME_MESSAGE,
    isDefault: saved === "",
    updatedAt: updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt : null,
    updatedByName,
  };
}

/** Saves the template (empty = back to the default). Throws `WelcomeTemplateError` with a reason the editor can show. */
export async function saveWelcomeTemplate(raw: string, actorUserId: string): Promise<void> {
  const checked = validateWelcomeTemplate(raw);
  if (!checked.ok) throw new WelcomeTemplateError(checked.error);
  const writes = [
    { key: KEYS.template, value: checked.value },
    { key: KEYS.updatedAt, value: new Date().toISOString() },
    { key: KEYS.updatedBy, value: actorUserId },
  ];
  await db.$transaction(
    writes.map((w) =>
      db.setting.upsert({ where: { key: w.key }, update: { value: w.value }, create: { key: w.key, value: w.value } })
    )
  );
}

// ── One ambassador's welcome ──────────────────────────────────────

/**
 * The signed-in executive sending a welcome: their call name and their title on
 * Team & roles. Null when there is no actor or no executive record (the message
 * then signs off as the EduCraft team).
 */
export async function welcomeSender(userId: string | null | undefined): Promise<{ name: string; title: string } | null> {
  if (!userId) return null;
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { preferredName: true, displayName: true, role: true, execProfile: { select: { fullName: true, title: true } } },
  });
  if (!u) return null;
  const full = u.execProfile?.fullName ?? u.displayName ?? "";
  const title = u.execProfile?.title?.trim() || (EXEC_ROLE_LABELS as Record<string, string>)[u.role] || "";
  if (!full && !u.preferredName) return null;
  return { name: callName(full, u.preferredName, "EduCraft"), title };
}

export class AmbassadorWelcomeError extends Error {}

export interface AmbassadorWelcome {
  ambassadorId: string;
  fullName: string;
  /** What the message greets them by. */
  callName: string;
  /** Their phone as stored, and as WhatsApp wants it (null when it cannot be read as a Nigerian number). */
  phone: string | null;
  waNumber: string | null;
  email: string | null;
  /** Their device-locked welcome page (same link every time until the HOG makes a new one). */
  welcomePageUrl: string | null;
  /** The Settings template, filled for them. */
  message: string;
  /** For the welcome email. */
  slotLabel: string;
  linkUrl: string;
  hasLogin: boolean;
  provisionalUntil: Date | null;
}

/**
 * The WhatsApp welcome for one ambassador, built the same way at approval and
 * whenever the HOG sends it again from their page (founder, 4 Dec 2026:
 * ambassadors who never got it had no way to get it). Their existing welcome
 * page link is reused, so a link they already opened keeps working; one is
 * minted only if they have none.
 */
export async function buildAmbassadorWelcome(ambassadorId: string, actorId?: string): Promise<AmbassadorWelcome> {
  const a = await db.ambassador.findUnique({
    where: { id: ambassadorId },
    select: {
      id: true,
      fullName: true,
      phone: true,
      email: true,
      legacySlotId: true,
      referralCode: true,
      userId: true,
      provisionalUntil: true,
      user: { select: { preferredName: true } },
    },
  });
  if (!a) throw new AmbassadorWelcomeError("Ambassador not found");

  const base = siteUrl();
  let welcomePageUrl: string | null = null;
  try {
    const token = await ensureGroupInvite(a.id, actorId);
    welcomePageUrl = `${base}/ambassador-group/${token}`;
  } catch (err) {
    console.error("[ambassador-welcome] group invite failed:", err);
  }

  const slot = a.legacySlotId;
  const linkPath = slot
    ? slot.startsWith("ECCA-")
      ? `/ECCA/${slot}`
      : slot.startsWith("ECSA-")
        ? `/ECSA/${slot.replace(/^ECSA/, "")}`
        : `/EduCraftA/${slot}`
    : `/services?ref=${encodeURIComponent(a.referralCode)}`;

  const preferredName = a.user?.preferredName ?? null;
  const sender = await welcomeSender(actorId);
  const message = fillWelcomeMessage(await getWelcomeTemplate(), {
    sender,
    fullName: a.fullName,
    preferredName,
    slotCode: slot ?? a.referralCode,
    linkPath,
    siteUrl: base,
    welcomePageUrl,
  });

  return {
    ambassadorId: a.id,
    fullName: a.fullName,
    callName: callName(a.fullName, preferredName),
    phone: a.phone,
    waNumber: toWaNumber(a.phone),
    email: a.email,
    welcomePageUrl,
    message,
    slotLabel: slot ?? a.referralCode,
    linkUrl: `${base}${linkPath}`,
    hasLogin: Boolean(a.userId),
    provisionalUntil: a.provisionalUntil,
  };
}

/** Emails the welcome (slot, link, welcome page, how to sign in). Never throws: false when it was not sent. */
export async function sendAmbassadorWelcomeEmail(w: AmbassadorWelcome): Promise<boolean> {
  if (!w.email) return false;
  try {
    // Only promise the tour if one is actually configured.
    const hasTour = Boolean((await getAmbassadorTourVideo()).videoUrl);
    const mail = ambassadorWelcomeEmail({
      fullName: w.fullName,
      preferredName: w.callName,
      slotCode: w.slotLabel,
      referralLink: w.linkUrl,
      // /ambassador, not /login: a worker who became an ambassador would
      // otherwise land on their worker dashboard.
      loginUrl: `${siteUrl()}/ambassador`,
      hasLogin: w.hasLogin,
      provisionalUntil: w.provisionalUntil,
      groupInviteUrl: w.welcomePageUrl,
      hasTour,
    });
    const sent = await sendMail({ to: w.email, ...mail });
    if (!sent.ok) console.error("[ambassador-welcome] email failed:", sent.error);
    return sent.ok;
  } catch (err) {
    console.error("[ambassador-welcome] email failed:", err);
    return false;
  }
}
