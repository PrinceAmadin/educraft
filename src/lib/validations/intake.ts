import {
  MAX_REGISTRATION_SERVICES,
  MAX_REGISTRATION_TOPICS,
  registrationPicksProblem,
  registrationTopicsProblem,
} from "@/lib/registration/rules";
import { ENT_FUNDING_SOURCES, ENT_TEXT } from "@/lib/ent-intake";
import { z } from "zod";
import { CHAPTER_LIMIT_MESSAGE, MAX_REPORT_CHAPTERS } from "@/lib/deliverables";
import { MAX_PAPERS } from "@/lib/publication-pricing";
import { DataRequirement, ProjectType, ReferencingStyle } from "@prisma/client";
import { phoneSchema } from "@/lib/validations/clients";
import { PAGE_REQUIREMENT_MESSAGE, parsePageRequirement } from "@/lib/degree-level";
import { INTAKE_MODE_ANSWERS } from "@/lib/constants";
import { namePartsShape, withComposedName } from "@/lib/validations/name-parts";
import { INTAKE_ACCOUNT_TEXT, INTAKE_PASSWORD_MAX, INTAKE_PASSWORD_MIN } from "@/lib/intake-account";
import { isTopicUpgradeService } from "@/lib/topics/rules";
import { isPostgraduateFormatting } from "@/lib/formatting/rules";

const projectTypeValues = Object.values(ProjectType) as [ProjectType, ...ProjectType[]];
const referencingValues = Object.values(ReferencingStyle) as [ReferencingStyle, ...ReferencingStyle[]];
const dataValues = Object.values(DataRequirement) as [DataRequirement, ...DataRequirement[]];

const text = z.string().trim().max(1000).optional().or(z.literal(""));

/**
 * A page requirement the planner can actually read. Blank is fine (the level's own band decides);
 * free text is not, because `parsePageRequirement` ignores what it cannot read and the client would
 * never know their number did nothing.
 */
const pageRequirement = z
  .string()
  .trim()
  .optional()
  .or(z.literal(""))
  .refine((v) => !v || parsePageRequirement(v) !== null, PAGE_REQUIREMENT_MESSAGE);

/** One person's answer on the acknowledgement step; four of them stay inside the 6,000 characters Edit intake allows. */
const ackAnswer = z.string().trim().max(1400, "Keep this under 1,400 characters").optional().or(z.literal(""));
const longText = z.string().trim().max(6000).optional().or(z.literal(""));

const optionalPositiveInt = (max: number, tooMany?: string) =>
  z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.coerce.number().int().positive().max(max, tooMany).optional()
  );

const educationEntry = z.object({
  degree: z.string().trim().max(160).optional().or(z.literal("")),
  school: z.string().trim().max(160).optional().or(z.literal("")),
  year: z.string().trim().max(40).optional().or(z.literal("")),
  cgpa: z.string().trim().max(20).optional().or(z.literal("")),
});

const experienceEntry = z.object({
  title: z.string().trim().max(160).optional().or(z.literal("")),
  company: z.string().trim().max(160).optional().or(z.literal("")),
  dates: z.string().trim().max(80).optional().or(z.literal("")),
  description: z.string().trim().max(2000).optional().or(z.literal("")),
});

/**
 * A document the client attached on the form. Uploaded straight from the
 * browser to Vercel Blob, so only a Blob URL is ever accepted here, never an
 * arbitrary link.
 */
/** "manuscript" = the client's own document on a per-page formatting order (src/lib/formatting). */
export const ATTACHMENT_CATEGORIES = ["from_client", "department_outline", "manuscript"] as const;
export const MAX_ATTACHMENTS = 10;

/**
 * The public host of OUR Blob store, read from the server's token the same way
 * @vercel/blob does ("vercel_blob_rw_<storeId>_…" -> "<storeid>.public.blob.
 * vercel-storage.com"). Null in the browser (the token is server-only) and when
 * no token is set; the API re-validates on the server, where it is known, so a
 * link to some other Vercel customer's store is refused.
 */
function ourBlobHost(): string | null {
  if (typeof window !== "undefined") return null;
  const storeId = (process.env.BLOB_READ_WRITE_TOKEN ?? "").split("_")[3];
  return storeId ? `${storeId.toLowerCase()}.public.blob.vercel-storage.com` : null;
}

export const attachmentSchema = z.object({
  url: z
    .string()
    .url()
    .max(600)
    .refine((u) => {
      try {
        const { protocol, hostname } = new URL(u);
        if (protocol !== "https:" || !hostname.endsWith(".blob.vercel-storage.com")) return false;
        const ours = ourBlobHost();
        return !ours || hostname.toLowerCase() === ours;
      } catch {
        return false;
      }
    }, "Invalid file link"),
  name: z.string().trim().min(1).max(200),
  size: z.number().int().nonnegative().max(60_000_000).optional(),
  type: z.string().trim().max(120).optional(),
  category: z.enum(ATTACHMENT_CATEGORIES).default("from_client"),
});
export type IntakeAttachment = z.infer<typeof attachmentSchema>;

export const INTAKE_TEMPLATES = [
  "academic_fyp",
  "academic_termpaper",
  "academic_seminar",
  "academic_it",
  "academic_publication",
  "academic_topic",
  "academic_ent",
  "career_cv",
  "design_presentation",
  "editing",
  "formatting",
] as const;

/**
 * The templates that must name a department. The schema's rule below and the
 * form's asterisk read this ONE list, so a field cannot be required by the
 * server while the form leaves it looking optional (which is what happened to
 * the term-paper form: required here, unmarked there, until 26 Nov 2026).
 */
export const DEPARTMENT_TEMPLATES: readonly (typeof INTAKE_TEMPLATES)[number][] = [
  "academic_fyp",
  "academic_termpaper",
  "academic_seminar",
  "academic_it",
  "academic_publication",
  "academic_topic",
  "academic_ent",
  "formatting",
];

/**
 * Public intake submission. One flat shape; `template` drives a superRefine
 * that enforces the fields each form actually requires.
 */
export const intakeSubmitSchema = z
  .object({
    template: z.enum(INTAKE_TEMPLATES),
    serviceCode: z.string().min(1),
    /** Optional package of the service, e.g. "With Data Analysis". Blank = the base option. */
    serviceVariantId: z.string().trim().max(60).optional().or(z.literal("")),
    /** Chapter-based report only: which chapters (1-5) the client wants. */
    chapters: z.array(z.number().int().min(1).max(5)).max(5).optional(),
    /** Publication order only: how many papers (1-MAX_PAPERS) from the one source report. */
    papers: optionalPositiveInt(MAX_PAPERS),
    /** Documents the client attached (proposal, outline, existing work). */
    attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).optional(),

    // Personal / contact
    // Surname / first name / middle name: the full name and the first name to
    // greet by are composed from these on the server (withComposedName).
    ...namePartsShape,
    phone: phoneSchema,
    // Required: it is where the client's dashboard sign-in code is sent.
    email: z.string().trim().min(1, "Enter your email, you will sign in with it").email("Enter a valid email").max(160),
    /**
     * A NEW client's dashboard password (only when nobody has used this email).
     * The server re-checks which case applies and hashes it; it is never stored
     * in plain text, not even on the pending payment.
     */
    password: z.string().max(INTAKE_PASSWORD_MAX).optional().or(z.literal("")),
    passwordConfirm: z.string().max(INTAKE_PASSWORD_MAX).optional().or(z.literal("")),
    linkedin: z.string().trim().max(200).optional().or(z.literal("")),
    address: z.string().trim().max(300).optional().or(z.literal("")),
    universityId: z.string().optional().or(z.literal("")),
    faculty: text,
    department: z.string().trim().max(120).optional().or(z.literal("")),
    level: z.string().trim().max(40).optional().or(z.literal("")),
    matricNumber: text,
    referralCode: z.string().trim().max(40).optional().or(z.literal("")),
    /** A coupon code the client typed. Priced on the server, never trusted. */
    couponCode: z.string().trim().max(32).optional().or(z.literal("")),
    /** An instalment plan link's token (?plan=). Resolved on the server, never trusted. */
    planToken: z.string().trim().max(64).optional().or(z.literal("")),

    // Topic / project
    projectTitle: z.string().trim().max(300).optional().or(z.literal("")),
    supervisorName: text,
    otherSupervisors: text,
    hodName: text,
    projectType: z.enum(projectTypeValues).optional().or(z.literal("")),
    chapterCount: optionalPositiveInt(MAX_REPORT_CHAPTERS, CHAPTER_LIMIT_MESSAGE),
    referencingStyle: z.enum(referencingValues).optional().or(z.literal("")),
    dataRequirements: z.enum(dataValues).optional().or(z.literal("")),
    // D3: how the project collects its data (A–E, or NOT_SURE); the COO's mode card reads it.
    intakeModeAnswer: z.enum([...INTAKE_MODE_ANSWERS, "NOT_SURE"]).optional().or(z.literal("")),
    minimumPages: pageRequirement,

    // Topic package: what the student is interested in, and the project they mean to order.
    /** "yes": the student already has a topic and needs only the approval page (it goes in projectTitle). */
    topicHaveOwn: z.enum(["yes", "no"]).optional().or(z.literal("")),
    topicInterest: longText,
    topicIntendedService: z.string().trim().max(40).optional().or(z.literal("")),
    topicIntendedVariantId: z.string().trim().max(60).optional().or(z.literal("")),

    // Project registration (11 Dec 2026): the projects ticked (the first is the
    // main one, whose form `template` is), and on the public link the topics the
    // student already holds. Present only on a registration.
    registrationServices: z
      .array(z.object({ serviceCode: z.string().trim().min(1).max(40), variantId: z.string().trim().max(60).optional().nullable() }))
      .max(MAX_REGISTRATION_SERVICES)
      .optional(),
    registrationTopics: z.array(z.string().trim().max(300)).max(MAX_REGISTRATION_TOPICS + 5).optional(),
    /** Came through the public link for students who already hold topics. */
    registrationWithTopics: z.boolean().optional(),

    // Term paper
    courseTitle: text,
    courseCode: text,
    wordCount: optionalPositiveInt(200_000),
    lecturerInstructions: longText,

    // ENT business proposal / feasibility report (8 Dec 2026; keys in ent-intake.ts)
    entHasIdea: z.enum(["yes", "no"]).optional().or(z.literal("")),
    entCoverWording: z.enum(["PROPOSAL", "FEASIBILITY", ""]).optional(),
    businessName: text,
    businessIdea: longText,
    businessOffer: longText,
    businessCity: text,
    entCapital: optionalPositiveInt(100_000_000_000),
    entFundingSources: z.array(z.enum(ENT_FUNDING_SOURCES)).max(ENT_FUNDING_SOURCES.length).optional(),
    entPartners: longText,
    entPrices: longText,

    // IT report
    companyName: text,
    companyAddress: text,
    itDuration: text,
    companyDepartment: text,
    companySupervisor: text,

    // CV / resume
    education: z.array(educationEntry).max(15).optional(),
    experience: z.array(experienceEntry).max(15).optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(40).optional(),
    certifications: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
    stylePreference: z.enum(["Modern", "Classic", "Creative", ""]).optional(),

    // Presentation
    purpose: text,
    audience: text,
    slideCount: optionalPositiveInt(300),
    contentSource: longText,
    colorScheme: text,
    designStyle: text,

    // Editing
    editingType: z.enum(["Editing", "Formatting", "Both", ""]).optional(),
    pageCount: optionalPositiveInt(5000),

    // Formatting (per page, 11 Dec 2026). The word count is for the screen only:
    // the server counts the manuscript itself every time it prices the order.
    documentWords: optionalPositiveInt(1_000_000),
    /** Postgraduate formatting only: which degree the work is for. */
    postgradLevel: z.enum(["MASTERS", "PHD", ""]).optional(),

    // Requirements / shared
    departmentOutline: longText,
    proposalNotes: longText,
    specialInstructions: longText,
    clientDeadline: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date")
      .optional()
      .or(z.literal("")),
    isExpressDelivery: z.boolean().default(false),
    /** Express (8 Dec 2026): the days the client picked. Null/absent = standard delivery. Priced by the server only. */
    expressDays: z.preprocess(
      (v) => (v === "" || v === undefined ? null : v),
      z.coerce.number().int().min(1).max(365).nullable(),
    ).optional(),

    // Preliminary pages (FYP)
    dedicationType: z.enum(["God", "Family", "Both", "Custom", ""]).optional(),
    dedicationDetails: longText,
    acknowledgmentDetails: longText,
    // 15 Dec 2026: asked person by person, so the client says what each one did (joined into acknowledgmentDetails).
    ackSupervisor: ackAnswer,
    ackStaff: ackAnswer,
    ackFamily: ackAnswer,
    ackOthers: ackAnswer,

    agreeTerms: z.literal(true, {
      errorMap: () => ({ message: "Please accept the terms to continue" }),
    }),
  })
  .superRefine((v, ctx) => {
    const require = (field: string, ok: boolean, message: string) => {
      if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message });
    };

    if (v.password && v.password !== v.passwordConfirm) {
      require("passwordConfirm", false, INTAKE_ACCOUNT_TEXT.mismatch);
    }
    if (v.password && v.password.length < INTAKE_PASSWORD_MIN) {
      require("password", false, INTAKE_ACCOUNT_TEXT.tooShort);
    }

    // Every EduCraft client is tied to a university.
    require("universityId", Boolean(v.universityId), "Select your university");

    if (DEPARTMENT_TEMPLATES.includes(v.template)) {
      require("department", Boolean(v.department && v.department.length >= 2), "Enter your department");
    }

    const needsTopic = [
      "academic_fyp",
      "academic_termpaper",
      "academic_seminar",
      "academic_it",
      "academic_publication",
      "design_presentation",
      "formatting",
    ].includes(v.template);
    // A registration is for students whose topic is not approved yet: the topic is optional.
    const registration = (v.registrationServices?.length ?? 0) > 0;
    if (registration) {
      const picks = registrationPicksProblem(v.registrationServices);
      if (picks) require("registrationServices", false, picks);
      if (v.registrationWithTopics) {
        const topics = registrationTopicsProblem(v.registrationTopics);
        if (topics) require("registrationTopics", false, topics);
      }
    }
    if (needsTopic && !registration) {
      require("projectTitle", Boolean(v.projectTitle && v.projectTitle.length >= 3), "Enter the topic");
    }

    // Publication: the paper is written FROM a report, so a client whose report
    // EduCraft did not write (the only variant, which carries the per-paper
    // premium) must upload it. A client whose report we wrote leaves the variant
    // blank and we work from the report already on their account.
    if (v.template === "academic_publication" && v.serviceVariantId) {
      require("attachments", (v.attachments ?? []).length > 0, "Upload the report your paper will be written from");
    }

    if (v.template === "academic_fyp") {
      require("intakeModeAnswer", Boolean(v.intakeModeAnswer), "Choose how your project will collect its information, or \"I'm not sure yet\"");
    }

    if (v.template === "academic_topic") {
      if (v.topicHaveOwn === "yes") {
        require("projectTitle", Boolean(v.projectTitle && v.projectTitle.length >= 10), "Type your topic as you will give it to your supervisor");
      } else {
        require("topicInterest", Boolean(v.topicInterest && v.topicInterest.length >= 10), "Tell us the area you'd like to research");
      }
      require("topicIntendedService", isTopicUpgradeService(v.topicIntendedService), "Choose the project you plan to order");
    }

    if (v.template === "academic_ent") {
      require("entHasIdea", v.entHasIdea === "yes", ENT_TEXT.noIdeaRefusal);
      require("entCoverWording", Boolean(v.entCoverWording), "Choose the wording on your cover");
      require("businessName", Boolean(v.businessName && v.businessName.length >= 2), "Give the business a name");
      require("businessIdea", Boolean(v.businessIdea && v.businessIdea.length >= 20), "Describe the business in a few sentences");
      require("businessOffer", Boolean(v.businessOffer && v.businessOffer.length >= 5), "Say what it sells and to whom");
      require("businessCity", Boolean(v.businessCity && v.businessCity.length >= 2), "Where will it operate?");
    }

    if (v.template === "academic_termpaper") {
      require("courseTitle", Boolean(v.courseTitle), "Enter the course title");
    }
    if (v.template === "academic_it") {
      require("companyName", Boolean(v.companyName), "Enter the company / organisation name");
      require("itDuration", Boolean(v.itDuration), "How long was the IT placement?");
    }
    if (v.template === "career_cv") {
      const hasEducation = (v.education ?? []).some((e) => e.degree || e.school);
      const hasExperience = (v.experience ?? []).some((e) => e.title || e.company);
      require(
        "education",
        hasEducation || hasExperience,
        "Add at least one education or experience entry"
      );
    }
    if (v.template === "design_presentation") {
      require("purpose", Boolean(v.purpose), "Choose which defence the slides are for");
    }
    if (v.template === "editing") {
      require("editingType", Boolean(v.editingType), "Choose editing or formatting");
    }
    if (v.template === "formatting") {
      const manuscripts = (v.attachments ?? []).filter((a) => a.category === "manuscript");
      require("attachments", manuscripts.length === 1, "Upload your project as a Word file (.docx)");
      if (isPostgraduateFormatting(v.serviceCode)) {
        require("postgradLevel", v.postgradLevel === "MASTERS" || v.postgradLevel === "PHD", "Choose master's or PhD");
      }
    }
  })
  // One transform (check:prompt-loader reads the object two layers in): the composed
  // name, and an ENT report named after its business (the form asks no separate topic).
  .transform((v) => {
    const named = withComposedName(v);
    return named.template === "academic_ent" && !named.projectTitle?.trim() && named.businessName
      ? { ...named, projectTitle: named.businessName }
      : named;
  });

export type IntakeSubmitInput = z.infer<typeof intakeSubmitSchema>;
