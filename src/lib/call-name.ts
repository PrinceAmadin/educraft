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

/** Every sentence a person reads about it. */
export const CALL_NAME_TEXT = {
  label: "What should we call you?",
  hint: "Your first name, or the name you go by. We'll use it to greet you.",
  promptTitle: "What should we call you?",
  promptBody: "Names get written in different orders, so tell us the name you'd like us to use.",
  save: "Save",
  saved: "Saved. We'll call you",
} as const;
