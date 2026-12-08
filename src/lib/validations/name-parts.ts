import { z } from "zod";
import { isValidNamePart, NAME_PART_MAX, NAME_PARTS_TEXT, namesFromParts, PREFERRED_NAME_MAX } from "@/lib/call-name";

/**
 * The three name boxes every sign-up form shares (founder, 6 Dec 2026).
 *
 * Spread `namePartsShape` into a form's object schema, then end the schema with
 * `.transform(withComposedName)`: it fills `fullName` (surname first) and
 * `preferredName` (the first name) from the boxes, so every service that reads
 * `input.fullName` / `input.preferredName` keeps working unchanged, and the
 * server never trusts a full name the browser composed.
 */
const part = (missing: string) =>
  z
    .string()
    .trim()
    .min(1, missing)
    .max(NAME_PART_MAX, NAME_PARTS_TEXT.tooLong)
    .refine((v) => isValidNamePart(v), NAME_PARTS_TEXT.badCharacters);

export const namePartsShape = {
  surname: part(NAME_PARTS_TEXT.surnameMissing),
  firstName: part(NAME_PARTS_TEXT.firstMissing),
  middleName: z
    .string()
    .trim()
    .max(NAME_PART_MAX, NAME_PARTS_TEXT.tooLong)
    .refine((v) => !v || isValidNamePart(v), NAME_PARTS_TEXT.badCharacters)
    .optional()
    .or(z.literal("")),
  /** Derived on the server from the boxes above; whatever the browser sends is replaced. */
  fullName: z.string().trim().max(160).default(""),
  /** Derived: the first name. */
  preferredName: z.string().trim().max(PREFERRED_NAME_MAX).default(""),
};

/** Fills `fullName` and `preferredName` from the three boxes, and cleans the boxes. */
export function withComposedName<
  T extends { surname: string; firstName: string; middleName?: string | null; fullName: string; preferredName: string },
>(v: T): T {
  const names = namesFromParts(v);
  return {
    ...v,
    surname: names.surname,
    firstName: names.firstName,
    middleName: names.middleName ?? "",
    fullName: names.fullName,
    preferredName: names.preferredName,
  };
}
