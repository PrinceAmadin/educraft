import { isRegistrationTemplate } from "@/lib/registration/rules";
import { isGroupKey } from "@/lib/service-groups";
import { z } from "zod";
import { phoneSchema } from "@/lib/validations/clients";

/** "ec-00032; EC-00069 ,EC-00032" -> ["EC-00032", "EC-00069"]: upper case, de-duplicated, blanks dropped. */
export function normaliseProjectCodes(raw: string): string[] {
  return [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))];
}

const pct = z.coerce.number().min(0, "0–100").max(100, "0–100");

/** "a@x.com, b@y.com" (commas, semicolons, spaces or new lines) -> distinct lower-case addresses. */
export function splitEmailList(raw: string): string[] {
  return [...new Set(raw.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

const emailList = z
  .string()
  .trim()
  .max(1000)
  .superRefine((raw, ctx) => {
    const emails = splitEmailList(raw);
    if (emails.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter at least one email" });
      return;
    }
    if (emails.length > 10) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Up to 10 addresses" });
      return;
    }
    const bad = emails.find((e) => !z.string().email().safeParse(e).success);
    if (bad) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${bad}" is not a valid email` });
  });
const blank = z.literal("");
const text = (max: number) => z.string().trim().max(max).optional().or(blank);

/** An https link, or blank. http is refused: these are embedded in the app. */
const httpsUrl = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((raw) => {
      if (raw === "") return true;
      try {
        return new URL(raw).protocol === "https:";
      } catch {
        return false;
      }
    }, message);

/**
 * Every field optional — the form only sends what the signed-in role is
 * allowed to change, and `updateGeneralSettings` only writes keys present in
 * the payload.
 */
export const generalSettingsSchema = z.object({
  companyName: z.string().trim().min(1, "Required").max(120).optional(),
  companyPhone: phoneSchema.optional(),
  companyEmail: z.string().trim().email("Enter a valid email").max(160).optional(),
  /** The WhatsApp line every ambassador link and "message us" link opens. Blank = the contact phone. */
  hqWhatsapp: phoneSchema.optional().or(blank),
  /** Telegram username, with or without the @. Blank = none. */
  hqTelegram: z
    .string()
    .trim()
    .max(60)
    .transform((raw) => raw.replace(/^@/, ""))
    .refine((raw) => raw === "" || /^[A-Za-z0-9_]{5,32}$/.test(raw), "A Telegram username is 5–32 letters, digits or underscores")
    .optional(),
  /** A postal address for the footer. Blank = none. */
  hqAddress: text(200),
  bankName: text(120),
  accountNumber: text(20),
  accountName: text(120),
  /** The account a listed project's Payments tab shows for paying by direct transfer (e.g. when online payment fails for a client). */
  directTransferBankName: text(120),
  directTransferAccountNumber: text(20),
  directTransferAccountName: text(120),
  /** Project codes that show it, comma-separated. Blank = none. */
  directTransferProjects: z
    .string()
    .trim()
    .max(500)
    .transform((raw) => normaliseProjectCodes(raw).join(", "))
    .optional(),
  /** Who gets the new-application and paid-order emails. Super Admin only. */
  alertEmails: emailList.optional(),
  /** The WhatsApp group invite link new ambassadors' device-locked links open. Super Admin only. */
  ambassadorGroupUrl: z
    .string()
    .trim()
    .max(200)
    .refine(
      (raw) => raw === "" || /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(raw),
      "Enter a WhatsApp group invite link (https://chat.whatsapp.com/…)",
    )
    .optional(),
  /** WhatsApp message a general or sub ambassador's link pre-fills. {AMBASSADOR} = the ambassador's name. Super Admin only. */
  ambassadorReferralMessage: z
    .string()
    .trim()
    .max(500)
    .refine(
      (raw) => raw === "" || raw.includes("{AMBASSADOR}"),
      "Include {AMBASSADOR} where the ambassador's name should appear",
    )
    .optional(),
  /** WhatsApp message a Core ambassador's recruitment link pre-fills. {AMBASSADOR} = the ambassador's name. Super Admin only. */
  ambassadorCoreMessage: z
    .string()
    .trim()
    .max(500)
    .refine(
      (raw) => raw === "" || raw.includes("{AMBASSADOR}"),
      "Include {AMBASSADOR} where the ambassador's name should appear",
    )
    .optional(),
  /** The ambassador tutorial video. Blank = no tour at all. Super Admin only. */
  ambassadorTourVideoUrl: httpsUrl(600, "Enter an https link to the video file, or leave it blank").optional(),
  /** Its poster frame. Blank = the browser's own first frame. Super Admin only. */
  ambassadorTourPosterUrl: httpsUrl(600, "Enter an https link to the poster image, or leave it blank").optional(),
  /**
   * Projects delivered, as the homepage states it. Blank leaves the stat off
   * the page entirely — deliberately possible, so the band is never padded.
   * Stated rather than computed: HQ cannot see the work that predates it.
   */
  marketingProjectsDelivered: z
    .string()
    .trim()
    .max(7)
    .refine((raw) => raw === "" || (/^\d+$/.test(raw) && Number(raw) > 0), "Enter a whole number, or leave it blank")
    .optional(),
  /** The recruitment clip the public /join page plays. Blank = no video section. Super Admin only. */
  ambassadorRecruitmentVideoUrl: httpsUrl(600, "Enter an https link to the video file, or leave it blank").optional(),
  /** Its poster frame. Blank = the browser's own first frame. Super Admin only. */
  ambassadorRecruitmentPosterUrl: httpsUrl(600, "Enter an https link to the poster image, or leave it blank").optional(),
  /** Margin on top of the auto-fetched ₦/$ rate, in percent (0–20). Super Admin only. */
  fxRateMarginPercent: z.coerce.number().min(0, "0–20").max(20, "0–20").optional(),
  /** Optional manual override of the base ₦/$ rate. Empty string clears it. Super Admin only. */
  fxRateManualOverride: z
    .string()
    .trim()
    .max(20)
    .refine(
      (raw) => {
        if (raw === "") return true;
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 && n < 100_000;
      },
      "Enter a positive number, or leave empty for the auto rate",
    )
    .optional(),
});
export type GeneralSettingsInput = z.infer<typeof generalSettingsSchema>;

const money = z.coerce.number().nonnegative("Must be 0 or more");

/** "" / null / undefined -> undefined, otherwise coerce to a non-negative number. */
const optionalMoney = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().nonnegative().optional()
);

/** How a service's price follows others (see src/lib/price-rules.ts). */
const serviceCodeRef = z.string().trim().toUpperCase().min(2).max(30);
export const pricingRuleSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("BUNDLE"),
    parts: z
      .array(z.object({ code: serviceCodeRef, variant: z.string().trim().max(80).optional() }))
      .min(2, "A bundle needs at least two services")
      .max(8),
    discount: z.union([z.literal("SHARED"), z.coerce.number().int("Whole naira only").nonnegative("Must be 0 or more")]),
  }),
  z.object({
    kind: z.literal("SHARE"),
    of: serviceCodeRef,
    percent: z.coerce.number().gt(0, "More than 0").max(100, "At most 100"),
  }),
  z.object({ kind: z.literal("SAME_AS"), of: serviceCodeRef }),
]);
export const expressGroupSchema = z.enum(["FINAL_YEAR", "GENERAL"]);

/** The shared figures on Settings > Services. */
export const pricingSettingsSchema = z.object({
  comboDiscount: z.coerce.number().int("Whole naira only").nonnegative("Must be 0 or more").optional(),
  expressFees: z
    .object({
      FINAL_YEAR: z.coerce.number().int("Whole naira only").nonnegative("Must be 0 or more").nullable().optional(),
      GENERAL: z.coerce.number().int("Whole naira only").nonnegative("Must be 0 or more").nullable().optional(),
    })
    .optional(),
});
export type PricingSettingsBody = z.infer<typeof pricingSettingsSchema>;

export const createServiceSchema = z.object({
  serviceCode: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, "Too short")
    .max(30)
    .regex(/^[A-Z0-9][A-Z0-9-]*$/, "Letters, numbers and hyphens only"),
  serviceName: z.string().trim().min(2, "Enter a name").max(120),
  category: z.enum(["ACADEMIC", "DESIGN", "CAREER", "LEARNING", "DIGITAL"]),
  basePrice: money,
  pricingModel: z.enum(["FIXED", "VARIABLE", "QUOTE"]).default("FIXED"),
  intakeFormTemplate: z.string().trim().min(1, "Required").max(60),
  /** 0 only for a registration (its days start at activation); see serviceDaysProblem. */
  estimatedDays: z.coerce.number().int().min(0, "Number can't be negative").max(180),
  requiresDownpayment: z.boolean().default(true),
  downpaymentPercentage: pct.default(45),
  description: text(500),
  deliverables: text(1000),
  expressDeliverySurcharge: optionalMoney,
  sortOrder: z.coerce.number().int().optional(),
  /** null = its own price. */
  pricingRule: pricingRuleSchema.nullable().optional(),
  /** null = its own express fee. */
  expressGroup: expressGroupSchema.nullable().optional(),
  /** The cart: copies a client may order in one checkout (1 = one only; each copy is its own project). */
  maxQuantity: z.coerce.number().int().min(1).max(10).optional(),
  /** The price-list tabs it sits under; [] = only under "All". */
  tabs: z.array(z.enum(["undergraduate", "postgraduate", "chapters"])).max(3).optional(),
  /** The price-list section it sits under. */
  section: z.string().trim().max(40).refine(isGroupKey, "Choose a section").optional(),
});
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/**
 * Estimated days must be at least 1, except on a project registration (11 Dec
 * 2026): its days only start when the project is activated, so 0 is allowed.
 */
export function serviceDaysProblem(template: string | null | undefined, days: number | null | undefined): string | null {
  if (days == null || Number.isNaN(days)) return null;
  if (days >= 1) return null;
  return isRegistrationTemplate(template) ? null : "Number must be greater than 0";
}

/** The create form's schema with the days rule (the route and the dialog both use it). */
export const createServiceFormSchema = createServiceSchema.superRefine((v, ctx) => {
  const problem = serviceDaysProblem(v.intakeFormTemplate, v.estimatedDays);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["estimatedDays"], message: problem });
});

export const updateServiceSchema = createServiceSchema
  .omit({ serviceCode: true })
  .extend({ isActive: z.boolean().optional() })
  .partial();
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

/** The edit dialog sends both fields, so it is checked the same way (the server re-checks against the saved row). */
export const updateServiceFormSchema = updateServiceSchema.superRefine((v, ctx) => {
  const problem = serviceDaysProblem(v.intakeFormTemplate, v.estimatedDays);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["estimatedDays"], message: problem });
});

// The executive team's schemas live in `validations/team.ts`.
