import { db } from "@/lib/db";
import { cleanNamePart, isValidNamePart, NAME_PARTS_TEXT, namesFromParts, sameNameWords, validatePreferredName } from "@/lib/call-name";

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

/** The three name boxes a sign-up form took, as typed (cleaned again here). */
export interface TypedNameParts {
  surname?: string | null;
  firstName?: string | null;
  middleName?: string | null;
}

/** The parts to store on a login, or null when the form did not carry valid ones (an older payload). */
export function namePartsForUser(parts: TypedNameParts | null | undefined): {
  surname: string;
  firstName: string;
  middleName: string | null;
} | null {
  if (!parts || !isValidNamePart(parts.surname) || !isValidNamePart(parts.firstName)) return null;
  const middle = cleanNamePart(parts.middleName);
  return {
    surname: cleanNamePart(parts.surname),
    firstName: cleanNamePart(parts.firstName),
    middleName: middle && isValidNamePart(middle) ? middle : null,
  };
}

/**
 * Records the name boxes typed on a sign-up form. Like `recordPreferredName`, a
 * later form never replaces parts the login already has.
 */
export async function recordNameParts(userId: string, parts: TypedNameParts | null | undefined): Promise<void> {
  const clean = namePartsForUser(parts);
  if (!clean) return;
  await db.user.updateMany({ where: { id: userId, firstName: null }, data: clean });
}

/** The parts a login holds, for a profile form to pre-fill. Empty strings when it signed up before the split. */
export async function namePartsFor(userId: string): Promise<{ surname: string; firstName: string; middleName: string }> {
  const row = await db.user.findUnique({
    where: { id: userId },
    select: { surname: true, firstName: true, middleName: true },
  });
  return { surname: row?.surname ?? "", firstName: row?.firstName ?? "", middleName: row?.middleName ?? "" };
}

/**
 * A person setting their own name boxes on their profile. Always saves the parts
 * and greets them by the first name. Their Client / Worker records take the
 * composed (surname-first) name only when it holds the same words as the name
 * already there: a different name is a real rename, which staff make (the
 * ambassador record has its own rename, with its history, and is never touched
 * here). Returns the record names left as they were, for the form to say so.
 */
export async function saveOwnNameParts(
  userId: string,
  raw: TypedNameParts
): Promise<{ preferredName: string; fullName: string; keptNames: string[] }> {
  if (!isValidNamePart(raw.surname)) {
    throw new CallNameError(raw.surname?.trim() ? NAME_PARTS_TEXT.badCharacters : NAME_PARTS_TEXT.surnameMissing);
  }
  if (!isValidNamePart(raw.firstName)) {
    throw new CallNameError(raw.firstName?.trim() ? NAME_PARTS_TEXT.badCharacters : NAME_PARTS_TEXT.firstMissing);
  }
  if (raw.middleName?.trim() && !isValidNamePart(raw.middleName)) {
    throw new CallNameError(NAME_PARTS_TEXT.badCharacters);
  }
  const names = namesFromParts({ surname: raw.surname ?? "", firstName: raw.firstName ?? "", middleName: raw.middleName });

  const [clients, worker] = await Promise.all([
    db.client.findMany({ where: { userId }, select: { id: true, fullName: true } }),
    db.worker.findFirst({ where: { userId }, select: { id: true, fullName: true } }),
  ]);
  const kept = new Set<string>();
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        surname: names.surname,
        firstName: names.firstName,
        middleName: names.middleName,
        preferredName: names.preferredName,
      },
    });
    for (const c of clients) {
      if (c.fullName === names.fullName) continue;
      if (sameNameWords(c.fullName, names.fullName)) {
        await tx.client.update({ where: { id: c.id }, data: { fullName: names.fullName } });
      } else kept.add(c.fullName);
    }
    if (worker && worker.fullName !== names.fullName) {
      if (sameNameWords(worker.fullName, names.fullName)) {
        await tx.worker.update({ where: { id: worker.id }, data: { fullName: names.fullName } });
      } else kept.add(worker.fullName);
    }
  });
  return { preferredName: names.preferredName, fullName: names.fullName, keptNames: [...kept] };
}
