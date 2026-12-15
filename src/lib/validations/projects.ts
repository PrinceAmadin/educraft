import { z } from "zod";
import { CHAPTER_LIMIT_MESSAGE, MAX_REPORT_CHAPTERS } from "@/lib/deliverables";
import { DEGREE_LEVELS, PAGE_REQUIREMENT_MESSAGE, parsePageRequirement } from "@/lib/degree-level";
import { INTAKE_MODE_ANSWERS } from "@/lib/constants";
import { MAX_PAPERS } from "@/lib/publication-pricing";
import { ProjectStatus, ProjectType, ReferencingStyle } from "@prisma/client";
import { commissionRateSchema } from "@/lib/validations/commission";
import { composeFullName, isValidNamePart, NAME_PART_MAX, NAME_PARTS_TEXT } from "@/lib/call-name";

const statusValues = Object.values(ProjectStatus) as [ProjectStatus, ...ProjectStatus[]];
const projectTypeValues = Object.values(ProjectType) as [ProjectType, ...ProjectType[]];
const referencingValues = Object.values(ReferencingStyle) as [ReferencingStyle, ...ReferencingStyle[]];

/** Parses raw `searchParams` into safe {@link ProjectListFilters}. */
export const projectListParamsSchema = z.object({
  status: z.enum(statusValues).optional().catch(undefined),
  stage: z.enum(["new", "confirmed", "assigned", "in_progress", "qa", "approved", "delivered", "corrections"]).optional().catch(undefined),
  service: z.string().min(1).optional().catch(undefined),
  university: z.string().min(1).optional().catch(undefined),
  worker: z.string().min(1).optional().catch(undefined),
  dept: z.string().trim().min(1).max(120).optional().catch(undefined),
  payment: z.enum(["Unpaid", "Partial", "Paid"]).optional().catch(undefined),
  deadline: z.enum(["overdue", "week", "at-risk"]).optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  q: z.string().trim().min(1).max(120).optional().catch(undefined),
  flag: z.enum(["at-risk", "overdue", "revision-escalated", "flagged"]).optional().catch(undefined),
  page: z.coerce.number().int().positive().optional().catch(undefined),
  /** Active (default) / Finished / All: delivered work kept apart from the work that needs a hand. */
  view: z.enum(["active", "finished", "balance", "all", "topics", "registration"]).optional().catch(undefined),
});

export const transitionBodySchema = z.object({
  to: z.enum(statusValues),
  note: z.string().trim().max(500).optional(),
});

export const verifyPaymentBodySchema = z.object({
  leg: z.enum(["downpayment", "balance"]),
  paymentMethod: z.string().trim().max(60).optional().or(z.literal("")),
  reference: z.string().trim().max(120).optional().or(z.literal("")),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

/** "The client says they've paid": the leg goes to Paid and finance verifies it. Details are optional here. */
export const markPaymentBodySchema = z.object({
  leg: z.enum(["downpayment", "balance"]),
  paymentMethod: z.string().trim().max(60).optional().or(z.literal("")),
  reference: z.string().trim().max(120).optional().or(z.literal("")),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

/** Finance refusing a marked payment: the leg goes back to Unpaid. */
export const rejectPaymentBodySchema = z.object({
  leg: z.enum(["downpayment", "balance"]),
  note: z.string().trim().min(3, "Say why").max(1000),
});

export const holdBodySchema = z.object({
  // Refunding is its own flow (Phase 6: Process refund); it is not a hold.
  to: z.enum(["ON_HOLD", "CANCELLED", "DISPUTED"]),
  note: z.string().trim().min(3, "A reason is required").max(1000),
});

export const assignWorkerBodySchema = z.object({
  workerId: z.string().min(1),
});

export const internalNotesBodySchema = z.object({
  internalNotes: z.string().max(5000),
});

const optionalText = z.string().trim().max(500).optional().or(z.literal(""));

/**
 * A page requirement the planner can actually read. Blank is fine (the level's own band decides);
 * free text is not, because `parsePageRequirement` ignores what it cannot read and nobody would
 * know the number did nothing.
 */
const pageRequirement = optionalText.refine((v) => !v || parsePageRequirement(v) !== null, PAGE_REQUIREMENT_MESSAGE);

/** Empty string / null → undefined, otherwise coerce to a positive int. */
const optionalPositiveInt = (max: number, tooMany?: string) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.coerce.number().int().positive().max(max, tooMany).optional()
  );

const optionalNonNegativeInt = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().int().nonnegative().optional()
);

const emailOrBlank = z
  .string()
  .trim()
  .max(160)
  .refine((v) => v === "" || z.string().email().safeParse(v).success, "Enter a valid email")
  .optional()
  .or(z.literal(""));

/**
 * Manual admin project creation.
 *
 * Flat shape (not a discriminated union) so React Hook Form gets stable field
 * paths; `clientMode` drives a superRefine that enforces the right client
 * fields. Conditional academic fields stay optional here — the form decides
 * which to show, the service which matter.
 */
export const createProjectSchema = z
  .object({
    clientMode: z.enum(["existing", "new"]).default("new"),
    clientId: z.string().optional().or(z.literal("")),
    /** A new client's name in three boxes; `fullName` is composed from them (surname first). */
    surname: z.string().trim().max(NAME_PART_MAX).optional().or(z.literal("")),
    firstName: z.string().trim().max(NAME_PART_MAX).optional().or(z.literal("")),
    middleName: z.string().trim().max(NAME_PART_MAX).optional().or(z.literal("")),
    fullName: z.string().trim().max(160).optional().or(z.literal("")),
    phone: z.string().trim().max(20).optional().or(z.literal("")),
    email: emailOrBlank,
    universityId: z.string().optional().or(z.literal("")),
    faculty: z.string().trim().max(120).optional().or(z.literal("")),
    department: z.string().trim().max(120).optional().or(z.literal("")),
    level: z.string().trim().max(40).optional().or(z.literal("")),
    referralCode: z.string().trim().max(40).optional().or(z.literal("")),

    // Ambassador allocation — blank = "None", no ambassador referred this job.
    ambassadorId: z.string().optional().or(z.literal("")),
    /** Blank = the ambassador's tier rate. */
    ambassadorRate: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? undefined : v),
      commissionRateSchema.optional()
    ),
    notifyAmbassador: z.boolean().default(true),

    serviceId: z.string().min(1, "Select a service"),
    serviceVariantId: z.string().min(1).optional().or(z.literal("")),
    /** Publication orders only: how many papers. Blank = 1. */
    papers: z.number().int().min(1).max(MAX_PAPERS).nullable().optional(),
    isExpressDelivery: z.boolean().default(false),
    /** Express (8 Dec 2026): the days the client picked. Null/absent = standard delivery. Priced by the server only. */
    expressDays: z.preprocess(
      (v) => (v === "" || v === undefined ? null : v),
      z.coerce.number().int().min(1).max(365).nullable(),
    ).optional(),
    priceOverride: optionalNonNegativeInt,
    /** Free job: no price, no payment. Super admin only (enforced in the route). */
    proBono: z.boolean().default(false),
    proBonoReason: z.string().trim().max(300).optional().or(z.literal("")),
    /** Instalment plan: 2 or 3 whole percentages adding to 100. Null = the standard downpayment + balance. Rules checked in the service. */
    paymentShares: z.array(z.number().int().min(1).max(100)).min(2).max(3).nullable().optional(),

    projectTitle: z.string().trim().min(3, "Enter a project title").max(300),

    // FYP / academic
    matricNumber: optionalText,
    supervisorName: optionalText,
    otherSupervisors: optionalText,
    hodName: optionalText,
    referencingStyle: z.enum(referencingValues).optional().or(z.literal("")),
    minimumPages: pageRequirement,
    projectType: z.enum(projectTypeValues).optional().or(z.literal("")),
    /** Blank means the service decides (degreeLevelForService); the admin may override it. */
    degreeLevel: z.enum(DEGREE_LEVELS).optional().or(z.literal("")),
    intakeModeAnswer: z.enum(INTAKE_MODE_ANSWERS).optional().or(z.literal("")),
    chapterCount: optionalPositiveInt(MAX_REPORT_CHAPTERS, CHAPTER_LIMIT_MESSAGE),

    // Term paper
    courseTitle: optionalText,
    courseCode: optionalText,
    wordCount: optionalPositiveInt(200_000),

    specialInstructions: z.string().trim().max(5000).optional().or(z.literal("")),
    clientDeadline: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date")
      .optional()
      .or(z.literal("")),
  })
  .superRefine((val, ctx) => {
    if (val.proBono && !val.proBonoReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["proBonoReason"],
        message: "Say why this job is pro bono",
      });
    }
    if (val.clientMode === "existing") {
      if (!val.clientId) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["clientId"], message: "Pick a client" });
      }
      return;
    }
    if (!val.surname) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["surname"], message: "Enter the client's surname" });
    } else if (!isValidNamePart(val.surname)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["surname"], message: NAME_PARTS_TEXT.badCharacters });
    }
    if (!val.firstName) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["firstName"], message: "Enter the client's first name" });
    } else if (!isValidNamePart(val.firstName)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["firstName"], message: NAME_PARTS_TEXT.badCharacters });
    }
    if (val.middleName && !isValidNamePart(val.middleName)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["middleName"], message: NAME_PARTS_TEXT.badCharacters });
    }
    if (!val.phone || val.phone.trim().length < 7) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phone"], message: "Enter a valid phone number" });
    }
    if (!val.universityId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["universityId"], message: "Select a university" });
    }
    if (!val.department || val.department.trim().length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["department"], message: "Enter the department" });
    }
    if (!val.level) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["level"], message: "Select a level" });
    }
  })
  // A new client's full name is composed on the server, surname first.
  .transform((val) =>
    val.clientMode === "new"
      ? {
          ...val,
          fullName: composeFullName({ surname: val.surname ?? "", firstName: val.firstName ?? "", middleName: val.middleName }),
        }
      : val
  );

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
