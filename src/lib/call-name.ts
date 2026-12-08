/**
 * What HQ calls a person. Pure: safe in server and client components.
 *
 * Names are typed in both orders: "Prince Amadin" and "Amadin Prince",
 * "Victor Iyalomhe" and "Igbinovia Efosa Timothy". No rule can tell which word
 * is the given name, so every sign-up form asks "What should we call you?" and
 * stores the answer on the login (`User.preferredName`, founder, 4 Dec 2026).
 *
 * Until someone has answered, a greeting falls back to the LAST word of the full
 * name (the Nigerian surname-first convention: "Amadin Prince" -> "Prince"), and
 * their dashboard asks them once.
 */

export const PREFERRED_NAME_MAX = 40;

/** "PRINCE" -> "Prince": a greeting shouldn't shout. Mixed case is left as typed. */
function softenCaps(word: string): string {
  return word.length > 1 && word === word.toUpperCase() ? word[0] + word.slice(1).toLowerCase() : word;
}

/** The last word of a full name, for people who have not told us what to call them. */
export function lastNameWord(fullName: string | null | undefined): string {
  const words = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  return words.length ? softenCaps(words[words.length - 1]!) : "";
}

/**
 * The name to greet someone by: what they asked to be called, else the last word
 * of their full name, else `fallback`.
 */
export function callName(
  fullName: string | null | undefined,
  preferredName?: string | null,
  fallback = "there"
): string {
  const preferred = preferredName?.trim();
  if (preferred) return softenCaps(preferred);
  return lastNameWord(fullName) || fallback;
}

/** Cleans and checks a typed call name. */
export function validatePreferredName(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const value = raw.replace(/\s+/g, " ").trim();
  if (!value) return { ok: false, error: "Tell us what to call you." };
  if (value.length > PREFERRED_NAME_MAX) return { ok: false, error: `Keep it under ${PREFERRED_NAME_MAX} characters.` };
  if (!/^[\p{L}][\p{L}\p{M}' .-]*$/u.test(value)) {
    return { ok: false, error: "Use letters only (a hyphen or apostrophe is fine)." };
  }
  return { ok: true, value: softenCaps(value) };
}

/* ------------------------------------------------------------------------- */
/* Surname / first name / middle name (founder, 6 Dec 2026).                  */
/*                                                                            */
/* Sign-up forms no longer ask "What should we call you?": they take the name */
/* in three boxes, so the first name is known for certain. The one-line full  */
/* name (cover page, receipts, WhatsApp) is composed SURNAME FIRST, and the   */
/* first name becomes `preferredName`, which every greeting already reads.    */
/* ------------------------------------------------------------------------- */

export const NAME_PART_MAX = 40;

export interface NameParts {
  surname: string;
  firstName: string;
  middleName?: string | null;
}

const NAME_PART_RE = /^[\p{L}][\p{L}\p{M}' .-]*$/u;

/** "amadin" -> "Amadin", "eddy-igbinedion" -> "Eddy-Igbinedion"; mixed case is left as typed. */
function capitalizeLower(word: string): string {
  if (word !== word.toLowerCase()) return word;
  return word.replace(/(^|[-'])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/**
 * Cleans one name box: whitespace collapsed, ALL CAPS softened and all lower
 * case capitalised (a phone keyboard either way). The composed name goes on the
 * cover page, so "amadin" must not reach it as typed.
 */
export function cleanNamePart(raw: string | null | undefined): string {
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  return value ? value.split(" ").map((w) => capitalizeLower(softenCaps(w))).join(" ") : "";
}

/** True when a typed name box holds only letters (and hyphens, apostrophes, dots, spaces). */
export function isValidNamePart(raw: string | null | undefined): boolean {
  const value = cleanNamePart(raw);
  return value.length > 0 && value.length <= NAME_PART_MAX && NAME_PART_RE.test(value);
}

/** "Amadin" + "Prince" + "Osas" -> "Amadin Prince Osas" (surname first; a blank middle name is skipped). */
export function composeFullName(parts: NameParts): string {
  return [parts.surname, parts.firstName, parts.middleName]
    .map(cleanNamePart)
    .filter(Boolean)
    .join(" ");
}

/** What a sign-up stores: the composed full name, the first name to greet by, and the cleaned parts. */
export function namesFromParts(parts: NameParts): {
  fullName: string;
  preferredName: string;
  surname: string;
  firstName: string;
  middleName: string | null;
} {
  const surname = cleanNamePart(parts.surname);
  const firstName = cleanNamePart(parts.firstName);
  const middleName = cleanNamePart(parts.middleName) || null;
  return {
    fullName: composeFullName({ surname, firstName, middleName }),
    preferredName: firstName,
    surname,
    firstName,
    middleName,
  };
}

/**
 * True when two full names hold the same words in any order and case:
 * "Prince Amadin" and "AMADIN Prince". A profile may put its own name into
 * surname-first order; a name with different words is a real rename, which
 * goes through staff (or the ambassador's own rename, with its history).
 */
export function sameNameWords(a: string | null | undefined, b: string | null | undefined): boolean {
  const words = (v: string | null | undefined) =>
    (v ?? "")
      .toLowerCase()
      .split(/[\s.]+/)
      .filter(Boolean)
      .sort()
      .join(" ");
  const left = words(a);
  return left.length > 0 && left === words(b);
}

export const NAME_PARTS_TEXT = {
  surname: "Surname",
  firstName: "First name",
  middleName: "Middle name",
  middleHint: "Optional",
  hint: "We'll greet you by your first name.",
  surnameMissing: "Enter your surname",
  firstMissing: "Enter your first name",
  badCharacters: "Use letters only (a hyphen or apostrophe is fine)",
  tooLong: `Keep it under ${NAME_PART_MAX} characters`,
  profileTitle: "Your name",
  profileHelp: "Your surname, first name and middle name. We greet you by your first name.",
  save: "Save",
  saved: "Saved. We'll call you",
  recordKept: (name: string) =>
    `Your name on our records stays "${name}". To change the name itself, message us.`,
} as const;

/** Every sentence a person reads about it. */
export const CALL_NAME_TEXT = {
  label: "What should we call you?",
  hint: "Your first name, or the name you go by. We'll use it to greet you.",
  promptTitle: "What should we call you?",
  promptBody: "Names get written in different orders, so tell us the name you'd like us to use.",
  save: "Save",
  saved: "Saved. We'll call you",
} as const;
