import { db } from "@/lib/db";
import { validatePreferredName } from "@/lib/call-name";

/** What this login asked to be called, or null if they have not said. */
export async function preferredNameFor(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const row = await db.user.findUnique({ where: { id: userId }, select: { preferredName: true } });
  return row?.preferredName?.trim() || null;
}

export class CallNameError extends Error {}

/** Saves what a person asked to be called. Throws `CallNameError` with a reason to show them. */
export async function savePreferredName(userId: string, raw: string): Promise<string> {
  const checked = validatePreferredName(raw);
  if (!checked.ok) throw new CallNameError(checked.error);
  await db.user.update({ where: { id: userId }, data: { preferredName: checked.value } });
  return checked.value;
}

/**
 * Records a call name typed on a sign-up form. A name the person already chose
 * is never replaced by a later form, except when `overwrite` says they are
 * answering the question again on purpose.
 */
export async function recordPreferredName(
  userId: string,
  raw: string | null | undefined,
  overwrite = false
): Promise<void> {
  if (!raw) return;
  const checked = validatePreferredName(raw);
  if (!checked.ok) return;
  await db.user.updateMany({
    where: overwrite ? { id: userId } : { id: userId, preferredName: null },
    data: { preferredName: checked.value },
  });
}
