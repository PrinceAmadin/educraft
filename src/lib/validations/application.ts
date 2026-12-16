import { namePartsShape, withComposedName } from "@/lib/validations/name-parts";
import { z } from "zod";
import { STATE_REGION } from "@/lib/universities";
import { phoneSchema } from "@/lib/validations/clients";

// The reach/strategy questions (reachRoles, reachSize, reachGroups,
// expectedReferrals, firstWeekPlan) were removed Oct 2026 (HOG's call): they
// invited fabrication and gave no real signal — the HOG judges ambassadors on
// what they actually do. The columns stay on AmbassadorApplication so an
// application submitted while they were live still reads in full; nothing
// writes them any more.

export const ambassadorApplicationSchema = z
  .object({
    /** Surname / first name / middle name; fullName + preferredName are composed from them. */
    ...namePartsShape,
    phone: phoneSchema,
    // Required now: it is their dashboard login.
    email: z.string().trim().min(1, "Enter your email").email("Enter a valid email").max(160),
    password: z.string().min(8, "At least 8 characters").max(72),
    confirmPassword: z.string(),
    /** 6-digit code emailed when this email already has a login (worker applying as ambassador). */
    emailCode: z.string().trim().regex(/^\d{6}$/).optional().or(z.literal("")),
    universityId: z.string().optional().or(z.literal("")),
    otherUniversity: z.string().trim().max(120).optional().or(z.literal("")),
    department: z.string().trim().max(120).optional().or(z.literal("")),
    level: z.string().trim().max(40).optional().or(z.literal("")),
    // Payment details — used to pay commission, so held to the same bar as
    // the original ambassador app: a real bank, a 10-digit account number.
    bankName: z.string().trim().min(2, "Select or enter your bank").max(80),
    accountNumber: z
      .string()
      .trim()
      .regex(/^\d{10}$/, "Enter a 10-digit account number"),
    accountName: z.string().trim().min(2, "Enter the account name").max(120),
    agreeTerms: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.password !== v.confirmPassword) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["confirmPassword"], message: "Passwords do not match" });
    }
    if (!v.agreeTerms) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["agreeTerms"],
        message: "You must agree to the Ambassador Terms to apply",
      });
    }
    if (!v.universityId && !v.otherUniversity) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["universityId"],
        message: "Select your university (or choose Other and type it in)",
      });
    }
  })
  .transform(withComposedName);

export type AmbassadorApplicationInput = z.infer<typeof ambassadorApplicationSchema>;

/** A school that isn't in HQ yet, added as its first ambassador is approved. */
export const newUniversitySchema = z.object({
  name: z.string().trim().min(4, "Enter the university's full name").max(120),
  abbreviation: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9-]{1,15}$/, "Enter a short name, like FULAFIA: letters and numbers, no spaces"),
  type: z.enum(["FEDERAL", "STATE", "PRIVATE"]),
  state: z.string().refine((s) => Object.hasOwn(STATE_REGION, s), "Choose the state"),
});

export type NewUniversityInput = z.infer<typeof newUniversitySchema>;

/** One of the two is needed only when the application has no linked university. */
export const approveApplicationSchema = z
  .object({
    universityId: z.string().min(1).optional(),
    newUniversity: newUniversitySchema.optional(),
  })
  .refine((v) => !(v.universityId && v.newUniversity), "Pick a listed university or add a new one, not both");

export const rejectApplicationSchema = z.object({
  note: z.string().trim().max(1000).optional().or(z.literal("")),
});

/**
 * Admin correcting a pending application before deciding it. Every field is
 * optional: the dialog sends only what was changed. The password and the
 * login itself are never editable here.
 */
export const editApplicationSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter the full name").max(120).optional(),
    phone: phoneSchema.optional(),
    // "" only survives validation for older migrated rows that never had one.
    email: z.string().trim().email("Enter a valid email").max(160).optional().or(z.literal("")),
    /** "" with `otherUniversity` set means a school that isn't listed. */
    universityId: z.string().optional().or(z.literal("")),
    otherUniversity: z.string().trim().max(120).optional().or(z.literal("")),
    department: z.string().trim().max(120).optional().or(z.literal("")),
    level: z.string().trim().max(40).optional().or(z.literal("")),
    motivation: z.string().trim().max(200, "Keep it under 200 characters").optional().or(z.literal("")),
    bankName: z.string().trim().min(2, "Enter the bank").max(80).optional().or(z.literal("")),
    accountNumber: z
      .string()
      .trim()
      .regex(/^\d{10}$/, "Enter a 10-digit account number")
      .optional()
      .or(z.literal("")),
    accountName: z.string().trim().min(2, "Enter the account name").max(120).optional().or(z.literal("")),
    /** General slot number, e.g. "7" or "007" — stored padded to three digits. "" leaves it as is. */
    slotCode: z
      .string()
      .trim()
      .regex(/^\d{1,4}$/, "Slot IDs are numbers, like 067")
      .optional()
      .or(z.literal("")),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");

export type EditApplicationInput = z.infer<typeof editApplicationSchema>;
