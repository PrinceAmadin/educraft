import { db } from "@/lib/db";
import { DEFAULT_WELCOME_MESSAGE, validateWelcomeTemplate } from "@/lib/ambassadors/welcome-message";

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
