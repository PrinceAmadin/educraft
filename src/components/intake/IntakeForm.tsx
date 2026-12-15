"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Controller, FormProvider, useFieldArray, useForm, useFormContext } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  LuCircleAlert as CircleAlert,
  LuClock,
  LuLoaderCircle as Loader2,
  LuPlus as Plus,
  LuTrash2 as Trash2,
  LuX,
} from "react-icons/lu";
import { COLOUR_PRESETS, defenceOptions, normalizeHexColour } from "@/lib/defence-slides";
import { ENT_COVER_WORDINGS, ENT_FUNDING_SOURCES, ENT_IDEA_STAGE_HREF, ENT_TEXT } from "@/lib/ent-intake";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/forms/Field";
import { TagInput } from "@/components/forms/TagInput";
import { UniversityCombobox } from "@/components/forms/UniversityCombobox";
import { FormProgress } from "@/components/intake/FormProgress";
import { DEPARTMENT_TEMPLATES, intakeSubmitSchema, type IntakeSubmitInput } from "@/lib/validations/intake";
import { PAGE_REQUIREMENT_RANGE } from "@/lib/degree-level";
import { TEMPLATE_STEPS, type FormTemplate as IntakeTemplate } from "@/lib/intake-templates";
import { ACADEMIC_LEVELS, PROJECT_TYPES, REFERENCING_STYLES, COMMON_SKILLS } from "@/lib/constants";
import { computePrice } from "@/lib/pricing";
import { expressQuote, expressRange, parseSchedule } from "@/lib/express";
import { ExpressPicker } from "@/components/intake/ExpressPicker";
import { CouponField, type AppliedCoupon } from "@/components/intake/CouponField";
import { baseOptionLabel } from "@/lib/service-groups";
import { ChapterCalculator } from "@/components/services/ChapterCalculator";
import { PaperStepper } from "@/components/services/PaperStepper";
import { chapterListLabel, intakeBasePrice, isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import { isPublicationService, paperCountLabel, PUBLICATION_PRICING_TEXT } from "@/lib/publication-pricing";
import { MAX_REPORT_CHAPTERS } from "@/lib/deliverables";
import { AttachmentsField, UploadBusyContext } from "@/components/intake/AttachmentsField";
import { ManuscriptField } from "@/components/intake/ManuscriptField";
import { FormattingTierPanel } from "@/components/formatting/FormattingTierPanel";
import { formatTierFor, isPerPageService, isPostgraduateFormatting, otherTierCode, PAGE_RULE_TEXT, pagesFromWords } from "@/lib/formatting/rules";
import { VariantField, type ServiceVariantProp } from "@/components/intake/VariantField";
import { ModeAnswerField } from "@/components/intake/ModeAnswerField";
import { cn, formatNaira } from "@/lib/utils";
import { AccountFields, AccountStateContext, type AccountState } from "@/components/intake/AccountFields";
import { NamePartsFields } from "@/components/forms/NamePartsFields";
import { ACK_QUESTIONS } from "@/lib/generation/acknowledgement-rules";
import { composeFullName } from "@/lib/call-name";
import { INTAKE_ACCOUNT_TEXT, INTAKE_PASSWORD_MIN } from "@/lib/intake-account";
import { TOPIC_TEXT, topicModeForService, topicTextFor } from "@/lib/topics/rules";
import {
  MAX_REGISTRATION_TOPICS,
  MIN_REGISTRATION_TOPICS,
  REGISTRATION_TEXT,
  cleanTopics,
  registrationTopicsProblem,
  type RegistrationPick,
} from "@/lib/registration/rules";
import { INSTALMENT_TEXT, dueOf, legsForPlan, planAmounts } from "@/lib/finance/instalment-rules";
import { clearDraft, draftValues, readDraft, readDraftPassword, useDraftAutosave, writeDraftPassword } from "@/hooks/useFormDraft";

export interface ServiceProp {
  variants?: ServiceVariantProp[];
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  estimatedDays: number;
  expressDeliverySurcharge: number | null;
  /** Express (8 Dec 2026): the CEO's per-day schedule; null/absent = no express. */
  expressSchedule?: unknown;
  pricingModel: string;
  downpaymentPercentage: number;
}

type UniversityOption = { id: string; name: string; abbreviation: string };

/**
 * Pro bono mode: the form posts to a one-time link instead of taking payment,
 * and every money or referral element disappears.
 */
export interface ProBonoMode {
  submitUrl: string;
  onDone: (result: { projectId: string; clientId?: string }) => void;
}

const ProBonoContext = React.createContext(false);
/** The base the express fee is a percentage of (base + option + chapters/papers), for the day picker. */
const ExpressBaseContext = React.createContext(0);
/** An instalment plan link (?plan=), resolved on the server; the server prices it again on submit. */
export interface IntakePlan {
  token: string;
  /** [] = the standard terms (only on a trusted link). */
  shares: number[];
  /** A trusted link (CEO only): nothing is charged; the order starts on submit. */
  trusted?: boolean;
  /** The email the link was made for (a trusted link always has one). */
  clientEmail?: string | null;
}
const PlanContext = React.createContext<IntakePlan | null>(null);

/** A project a topic-package student may say they plan to order, with its options. */
/**
 * The cart (8 Dec 2026): the form runs once per project in a multi-service
 * order. The details shared by every line are typed once (the first line) and
 * carried into the rest, whose matching step is skipped when it is complete.
 * There is no review step per line: the order is reviewed, agreed and paid once.
 */
export interface CartMode {
  /** The details from the first line (name, contact, school, login, referral). */
  shared?: Partial<IntakeSubmitInput>;
  /** This line's own answers when the client comes back to change them. */
  initial?: Partial<IntakeSubmitInput>;
  /** Papers that wait for a report in this order: the report's name. */
  waitsFor?: string;
  isLast: boolean;
  onDone: (data: IntakeSubmitInput) => void;
  /** Back from this line's first step (to the previous line). */
  onBack?: () => void;
}

/** The fields every line of a cart shares, copied from the first line. */
export const CART_SHARED_FIELDS = [
  "surname",
  "firstName",
  "middleName",
  "phone",
  "email",
  "password",
  "passwordConfirm",
  "universityId",
  "faculty",
  "department",
  "level",
  "matricNumber",
  "referralCode",
  "linkedin",
  "address",
] as const satisfies readonly (keyof IntakeSubmitInput)[];

const CartWaitContext = React.createContext<string | null>(null);

export interface TopicUpgradeOption {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  variants: { id: string; name: string; priceAddon: number }[];
}

const TopicOptionsContext = React.createContext<TopicUpgradeOption[]>([]);

/**
 * A project registration (11 Dec 2026): the main ticked project's form, with
 * the topic optional; on the public link, a step for the topics they hold.
 */
export interface RegistrationMode {
  picks: RegistrationPick[];
  /** The ticked projects' names, in order (the first is the main one). */
  names: string[];
  withTopics: boolean;
  /** Back from the first step: choose the projects again. */
  onChangeProjects: () => void;
}
const RegistrationContext = React.createContext<RegistrationMode | null>(null);

const DATA_OPTIONS = [
  { value: "PRIMARY", label: "Primary (I will collect data)" },
  { value: "SECONDARY", label: "Secondary (existing data / literature)" },
  { value: "BOTH", label: "Both" },
  { value: "NONE", label: "None" },
  { value: "NOT_SURE", label: "Not sure yet" },
];

const STEP_FIELDS: Record<IntakeTemplate, Record<string, (keyof IntakeSubmitInput)[]>> = {
  academic_fyp: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    project: ["projectTitle", "intakeModeAnswer", "supervisorName", "otherSupervisors", "hodName", "projectType", "chapterCount", "referencingStyle", "dataRequirements", "minimumPages"],
    requirements: ["departmentOutline", "proposalNotes", "specialInstructions", "isExpressDelivery", "expressDays"],
    prelims: ["dedicationType", "dedicationDetails", "acknowledgmentDetails", ...ACK_QUESTIONS.map((q) => q.key)],
    review: ["agreeTerms"],
  },
  academic_termpaper: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "department", "level", "referralCode"],
    details: ["courseTitle", "courseCode", "projectTitle", "wordCount", "referencingStyle"],
    files: ["lecturerInstructions", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  academic_ent: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    ent: ["entHasIdea", "entCoverWording", "businessName", "businessIdea", "businessOffer", "businessCity"],
    money: ["entCapital", "entFundingSources", "entPartners", "entPrices"],
    files: ["specialInstructions", "attachments", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  academic_seminar: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    seminar: ["projectTitle", "supervisorName", "otherSupervisors", "referencingStyle"],
    requirements: ["departmentOutline", "specialInstructions", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  academic_it: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    it: ["companyName", "companyAddress", "itDuration", "companyDepartment", "companySupervisor", "projectTitle"],
    files: ["specialInstructions", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  academic_topic: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    topic: ["topicHaveOwn", "projectTitle", "topicInterest", "intakeModeAnswer", "specialInstructions", "topicIntendedService", "topicIntendedVariantId"],
    review: ["agreeTerms"],
  },
  academic_publication: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "department", "level", "referralCode"],
    source: ["projectTitle", "attachments", "specialInstructions", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  career_cv: {
    contact: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "linkedin", "address", "universityId", "referralCode"],
    education: ["education"],
    experience: ["experience"],
    skills: ["skills", "certifications"],
    style: ["stylePreference", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  design_presentation: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "referralCode"],
    presentation: ["projectTitle", "purpose", "slideCount", "contentSource", "attachments"],
    design: ["colorScheme", "designStyle"],
    files: ["specialInstructions", "isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
  editing: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "referralCode"],
    editing: ["editingType", "pageCount", "referencingStyle", "isExpressDelivery", "expressDays"],
    files: ["specialInstructions"],
    review: ["agreeTerms"],
  },
  formatting: {
    personal: ["surname", "firstName", "middleName", "phone", "email", "password", "passwordConfirm", "universityId", "faculty", "department", "level", "matricNumber", "referralCode"],
    document: ["attachments", "documentWords", "projectTitle", "postgradLevel", "supervisorName", "referencingStyle", "specialInstructions"],
    delivery: ["isExpressDelivery", "expressDays"],
    review: ["agreeTerms"],
  },
};

export function IntakeForm({
  template,
  service,
  universities,
  initialReferralCode = "",
  initialChapters = [],
  initialPapers = 1,
  initialVariantId = "",
  initialTopicIntended = "",
  proBono,
  topicUpgradeOptions = [],
  plan = null,
  cart = null,
  registration = null,
}: {
  template: IntakeTemplate;
  service: ServiceProp;
  universities: UniversityOption[];
  initialReferralCode?: string;
  initialChapters?: number[];
  initialPapers?: number;
  initialVariantId?: string;
  /** The topic stage opened for a named project (`/intake/TOPIC?intended=BIZ-PROP`). */
  initialTopicIntended?: string;
  proBono?: ProBonoMode;
  /** Topic package only: the projects the student may name as the one they plan to order. */
  topicUpgradeOptions?: TopicUpgradeOption[];
  plan?: IntakePlan | null;
  cart?: CartMode | null;
  registration?: RegistrationMode | null;
}) {
  const router = useRouter();
  /** The fields a step asks for (a registration's topics step is its own). */
  const stepFields = (id: string): (keyof IntakeSubmitInput)[] =>
    id === "regtopics" ? ["registrationTopics"] : (STEP_FIELDS[template][id] ?? []);
  const [step, setStep] = React.useState(0);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  // What the email is to us (new / has a login / ordered before): decides the login part of the details step.
  const [account, setAccount] = React.useState<AccountState>({ kind: "unknown" });
  const accountCtx = React.useMemo(() => ({ state: account, setState: setAccount }), [account]);

  const defaults = {
      template,
      serviceCode: service.serviceCode,
      serviceVariantId: initialVariantId,
      ...(initialTopicIntended ? { topicIntendedService: initialTopicIntended } : {}),
      chapters: initialChapters,
      papers: initialPapers,
      attachments: [],
      surname: "",
      firstName: "",
      middleName: "",
      fullName: "",
      preferredName: "",
      password: "",
      passwordConfirm: "",
      phone: "",
      email: plan?.clientEmail ?? "",
      linkedin: "",
      address: "",
      universityId: "",
      faculty: "",
      department: "",
      level: "",
      matricNumber: "",
      referralCode: initialReferralCode,
      planToken: plan?.token ?? "",
      projectTitle: "",
      supervisorName: "",
      otherSupervisors: "",
      hodName: "",
      projectType: "",
      intakeModeAnswer: "",
      referencingStyle: "",
      dataRequirements: "",
      minimumPages: "",
      courseTitle: "",
      courseCode: "",
      lecturerInstructions: "",
      companyName: "",
      companyAddress: "",
      itDuration: "",
      companyDepartment: "",
      companySupervisor: "",
      education: [{ degree: "", school: "", year: "", cgpa: "" }],
      experience: [{ title: "", company: "", dates: "", description: "" }],
      skills: [],
      certifications: [],
      stylePreference: "",
      purpose: "",
      audience: "",
      contentSource: "",
      colorScheme: "",
      designStyle: "",
      editingType: "",
      postgradLevel: "",
      departmentOutline: "",
      proposalNotes: "",
      specialInstructions: "",
      clientDeadline: "",
      isExpressDelivery: false,
      expressDays: null,
      dedicationType: "",
      dedicationDetails: "",
      acknowledgmentDetails: "",
      ackSupervisor: "",
      ackStaff: "",
      ackFamily: "",
      ackOthers: "",
      // In a cart: the details typed on the first line, this line's own answers
      // if the client came back, and the terms, agreed once on the order review.
      ...(registration
        ? {
            registrationServices: registration.picks,
            registrationWithTopics: registration.withTopics,
            ...(registration.withTopics ? { registrationTopics: ["", "", ""] } : {}),
          }
        : {}),
      ...(cart?.shared ?? {}),
      ...(cart?.initial ?? {}),
      ...(cart ? { template, serviceCode: service.serviceCode, agreeTerms: true } : {}),
    } as Partial<IntakeSubmitInput> as IntakeSubmitInput;

  // A cart line has no review step, and skips a step whose every field the
  // shared details already answer correctly (worked out once, on mount).
  const [steps] = React.useState(() => {
    const own = TEMPLATE_STEPS[template];
    const all =
      registration?.withTopics
        ? [{ id: "regtopics", label: "Your topics" }, ...own]
        : own;
    if (!cart) return all;
    const parsed = intakeSubmitSchema.safeParse({ ...defaults, agreeTerms: true });
    const bad = new Set(parsed.success ? [] : parsed.error.issues.map((i) => String(i.path[0])));
    const shared = new Set<string>(CART_SHARED_FIELDS);
    const kept = all.filter((s) => {
      if (s.id === "review") return false;
      if (!cart.shared) return true;
      const fields = stepFields(s.id);
      const sharedStep = fields.length > 0 && fields.every((f) => shared.has(f));
      return !(sharedStep && fields.every((f) => !bad.has(f)));
    });
    return kept.length ? kept : all.filter((s) => s.id !== "review");
  });

  const form = useForm<IntakeSubmitInput>({
    resolver: zodResolver(intakeSubmitSchema),
    mode: "onBlur",
    defaultValues: defaults,
  });

  const { trigger, handleSubmit, watch, getValues, setError, setFocus } = form;

  // What the client typed is kept in this browser (founder, 8 Dec 2026): a
  // reload, a phone that drops the tab, or a client who leaves and comes back
  // finds the form as they left it. Not for pro bono links or cart lines (the
  // cart keeps its own). Since 10 Dec 2026 a reload loses nothing: the password
  // is kept for this tab only, and each step comes back scrolled to where the
  // client stopped (see useFormDraft).
  const draftKey = proBono || cart
    ? null
    : registration
      ? `intake:${service.serviceCode}:${template}:${registration.withTopics ? "topics-first" : "plain"}`
      : `intake:${service.serviceCode}`;
  const [draftChecked, setDraftChecked] = React.useState(!draftKey);
  const [restored, setRestored] = React.useState<null | "kept" | "password">(null);
  // A password was typed in an earlier visit: keep asking for it after a restore.
  const keptNeedsPassword = React.useRef(false);

  // Where the page was scrolled to on each step. Not recorded while a step is
  // being swapped, when the browser clamps the scroll to the new, shorter page.
  const scrollByStep = React.useRef<Record<string, number>>({});
  const stepRef = React.useRef(step);
  const scrollFrozen = React.useRef(false);
  const pendingScroll = React.useRef<number | null>(null);
  const [scrollTick, setScrollTick] = React.useState(0);
  React.useEffect(() => {
    const prev = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    const onScroll = () => {
      if (!scrollFrozen.current) scrollByStep.current[String(stepRef.current)] = Math.round(window.scrollY);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.history.scrollRestoration = prev;
    };
  }, []);
  React.useEffect(() => {
    stepRef.current = step;
    const y = pendingScroll.current;
    if (y === null) return;
    // The step may still be filling in (the university list, uploads): try a
    // few times until the page is long enough to reach the spot. The target is
    // only dropped once reached, so an effect run twice still gets there.
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const go = () => {
      window.scrollTo({ top: y, behavior: "auto" });
      tries += 1;
      if (Math.abs(window.scrollY - y) > 4 && tries < 8) {
        timer = setTimeout(go, 150 * tries);
        return;
      }
      if (pendingScroll.current === y) pendingScroll.current = null;
      scrollByStep.current[String(stepRef.current)] = Math.round(window.scrollY);
      scrollFrozen.current = false;
    };
    const frame = requestAnimationFrame(go);
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
    };
  }, [step, scrollTick]);
  /** Moves to a step: back where the client left it, or the top of a new one. */
  function goToStep(n: number) {
    const to = Math.max(0, Math.min(n, steps.length - 1));
    if (!scrollFrozen.current) scrollByStep.current[String(step)] = Math.round(window.scrollY);
    scrollFrozen.current = true;
    pendingScroll.current = scrollByStep.current[String(to)] ?? 0;
    setStep(to);
    setScrollTick((t) => t + 1);
  }

  React.useEffect(() => {
    if (!draftKey) return;
    const d = readDraft<IntakeSubmitInput>(draftKey);
    // A client who opened their payment link and comes back on a plain address
    // (a reopened tab, the page a payment provider returns to) goes back to
    // their link, so a trusted order is never turned into a pay-first one. Once
    // per tab, so a link that no longer works cannot loop.
    const keptToken = typeof d?.values.planToken === "string" ? d.values.planToken.trim() : "";
    if (!plan && /^[a-f0-9]{32}$/.test(keptToken)) {
      let tried = true;
      try {
        const flag = `ec:planback:${keptToken}`;
        tried = window.sessionStorage.getItem(flag) === "1";
        window.sessionStorage.setItem(flag, "1");
      } catch {
        tried = true;
      }
      if (!tried) {
        const url = new URL(window.location.href);
        url.searchParams.set("plan", keptToken);
        window.location.replace(url.toString());
        return;
      }
    }
    if (d && Object.keys(d.values).length > 0) {
      // What the link itself says wins over what was kept.
      const fromLink: Partial<IntakeSubmitInput> = {
        template,
        serviceCode: service.serviceCode,
        ...(registration ? { registrationServices: registration.picks, registrationWithTopics: registration.withTopics } : {}),
        ...(initialChapters.length ? { chapters: initialChapters } : {}),
        ...(initialVariantId ? { serviceVariantId: initialVariantId } : {}),
        ...(initialPapers !== 1 ? { papers: initialPapers } : {}),
        ...(initialTopicIntended ? { topicIntendedService: initialTopicIntended } : {}),
        ...(initialReferralCode ? { referralCode: initialReferralCode } : {}),
        planToken: plan?.token ?? "",
        ...(plan?.clientEmail ? { email: plan.clientEmail } : {}),
      };
      const pw = readDraftPassword(draftKey);
      form.reset({
        ...defaults,
        ...d.values,
        ...(pw ? { password: pw.password, passwordConfirm: pw.passwordConfirm } : {}),
        ...fromLink,
      } as IntakeSubmitInput);
      keptNeedsPassword.current = Boolean(d.needsPassword);
      // The password lives only as long as the tab: a new tab asks for it again.
      const retype = Boolean(d.needsPassword) && !pw;
      const detailsAt = steps.findIndex((s) => stepFields(s.id).includes("email"));
      const at = Math.max(0, Math.min(retype && detailsAt >= 0 ? Math.min(d.step, detailsAt) : d.step, steps.length - 1));
      scrollByStep.current = { ...(d.scroll ?? {}) };
      scrollFrozen.current = true;
      pendingScroll.current = retype ? 0 : scrollByStep.current[String(at)] ?? 0;
      setStep(at);
      setScrollTick((t) => t + 1);
      setRestored(retype ? "password" : "kept");
    }
    setDraftChecked(true);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const allValues = watch();
  const typedSomething = form.formState.isDirty || step > 0 || restored !== null;
  useDraftAutosave<IntakeSubmitInput>(
    draftChecked && typedSomething ? draftKey : null,
    () => ({
      step,
      values: draftValues(getValues() as unknown as Record<string, unknown>) as Partial<IntakeSubmitInput>,
      needsPassword: account.kind === "new" || account.kind === "returning" || keptNeedsPassword.current,
      scroll: {
        ...scrollByStep.current,
        ...(scrollFrozen.current ? {} : { [String(stepRef.current)]: Math.round(window.scrollY) }),
      },
    }),
    [JSON.stringify(allValues), step, account.kind]
  );
  const typedPassword = watch("password") ?? "";
  const typedPasswordConfirm = watch("passwordConfirm") ?? "";
  React.useEffect(() => {
    if (!draftKey || !draftChecked) return;
    writeDraftPassword(draftKey, { password: typedPassword, passwordConfirm: typedPasswordConfirm });
  }, [draftKey, draftChecked, typedPassword, typedPasswordConfirm]);
  // The password boxes only appear once the email check says "new", after the
  // restore: fill them then from this tab's copy.
  React.useEffect(() => {
    if (!draftKey || account.kind !== "new") return;
    const pw = readDraftPassword(draftKey);
    if (!pw) return;
    form.setValue("password", pw.password);
    form.setValue("passwordConfirm", pw.passwordConfirm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, account.kind]);
  function startOver() {
    if (draftKey) clearDraft(draftKey);
    form.reset(defaults);
    setAccount({ kind: "unknown" });
    setRestored(null);
    setSubmitError(null);
    keptNeedsPassword.current = false;
    scrollByStep.current = {};
    goToStep(0);
  }

  const stepId = steps[step].id;
  // A cart line ends on its last step, which hands the answers to the order.
  const isReview = stepId === "review" || (Boolean(cart) && step === steps.length - 1);
  const expressDays = watch("expressDays") ?? null;
  const variantId = watch("serviceVariantId");
  const chosenChapters = watch("chapters");
  const chosenPapers = watch("papers");
  const chapterService = isChapterService(service.serviceCode);
  const publicationService = isPublicationService(service.serviceCode);
  const variantAddon = service.variants?.find((v) => v.id === variantId)?.priceAddon ?? 0;
  const [uploading, setUploading] = React.useState(false);
  // A coupon the client applied on the review step. The server priced it; this
  // only feeds the figures on screen, and the order is priced again on submit.
  const [coupon, setCoupon] = React.useState<AppliedCoupon | null>(null);

  // Per page: the pages the server counted in the uploaded file (shown only; priced again on submit).
  const countedPages = pagesFromWords(Number(watch("documentWords") ?? 0) || 0);
  const expressBase = intakeBasePrice({
    serviceCode: service.serviceCode,
    basePrice: service.basePrice,
    variantAddon,
    chapters: chosenChapters,
    papers: chosenPapers,
    pages: countedPages,
  });
  // Express: the fee for the exact day picked (shown only; the server prices it again).
  const expressPick =
    expressDays != null && !proBono
      ? expressQuote({ schedule: parseSchedule(service.expressSchedule), standardDays: service.estimatedDays, base: expressBase, days: expressDays })
      : null;
  const standardPrice = computePrice({
    basePrice: expressBase,
    expressSurcharge: expressPick?.ok ? expressPick.surcharge : 0,
    isExpressDelivery: Boolean(expressPick?.ok),
    downpaymentPercentage: service.downpaymentPercentage,
    discountAmount: coupon?.discountAmount ?? 0,
  });
  // On an instalment plan the first part is what is charged today.
  const price = plan && plan.shares.length && !proBono ? { ...standardPrice, ...legsForPlan(standardPrice.payable, plan) } : standardPrice;

  // Variable-priced services (amount confirmed on WhatsApp, not upfront) have
  // no fixed downpayment to charge before submission — they keep the old
  // submit-then-arrange-payment flow. Everything else is pay-first: the form
  // only becomes a real project once the Paystack downpayment clears.
  const variablePrice = !proBono && service.pricingModel === "VARIABLE" && service.basePrice === 0;

  async function next() {
    setSubmitError(null);
    if (uploading) {
      setSubmitError("Please wait for your files to finish uploading.");
      return;
    }
    // Checked on its own: the form's cross-field rules only run once every other step is filled in.
    if (steps[step]?.id === "regtopics") {
      const problem = registrationTopicsProblem(getValues("registrationTopics"));
      if (problem) {
        setError("registrationTopics", { type: "required", message: problem });
        return;
      }
    }
    if (chapterService && step === 0 && normalizeChapters(chosenChapters, service.serviceCode).length === 0) {
      setSubmitError("Choose at least one chapter to continue.");
      return;
    }
    const fields = stepFields(stepId);
    const fieldOk = await trigger(fields as never[], { shouldFocus: true });
    const ok = requiredOk(fields) && fieldOk && (!fields.includes("email") || accountOk());
    if (ok) goToStep(step + 1);
  }

  /**
   * The form's cross-field rules (a university, a topic, the details each
   * template needs) live in the schema's superRefine, which never runs while a
   * later field, such as the terms box, is still empty. So a step could let a
   * client through with something missing, and the payment button then failed
   * silently on the last page. Here the whole schema is run with the terms
   * treated as accepted, and any problem that belongs to this step blocks it.
   */
  function requiredOk(fields: (keyof IntakeSubmitInput)[]): boolean {
    const parsed = intakeSubmitSchema.safeParse({ ...getValues(), agreeTerms: true });
    if (parsed.success) return true;
    let first: keyof IntakeSubmitInput | null = null;
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof IntakeSubmitInput;
      if (!fields.includes(key)) continue;
      setError(key as never, { type: "required", message: issue.message });
      first ??= key;
    }
    if (first) {
      setSubmitError("Please complete the highlighted fields to continue.");
      setFocus(first as never);
      return false;
    }
    return true;
  }

  /**
   * The login part of the details step: a new email needs its password, an email
   * that ordered before needs its code step finished. The server checks again.
   */
  function accountOk(): boolean {
    if (account.kind === "checking") {
      setSubmitError(INTAKE_ACCOUNT_TEXT.checking);
      return false;
    }
    if (account.kind === "returning" && !account.ready) {
      setSubmitError(INTAKE_ACCOUNT_TEXT.needsAccount);
      return false;
    }
    if (account.kind === "new") {
      const pw = getValues("password") ?? "";
      if (pw.length < INTAKE_PASSWORD_MIN) {
        setError("password", { type: "required", message: INTAKE_ACCOUNT_TEXT.tooShort });
        setFocus("password");
        setSubmitError("Please complete the highlighted fields to continue.");
        return false;
      }
      if (pw !== (getValues("passwordConfirm") ?? "")) {
        setError("passwordConfirm", { type: "validate", message: INTAKE_ACCOUNT_TEXT.mismatch });
        setFocus("passwordConfirm");
        setSubmitError("Please complete the highlighted fields to continue.");
        return false;
      }
    }
    return true;
  }

  /** The final button was pressed with something still wrong: go to it and say so. */
  function onInvalid(errors: Record<string, unknown>) {
    const at = steps.findIndex((s) => stepFields(s.id).some((f) => errors[f as string]));
    if (at >= 0 && at !== step) goToStep(at);
    setSubmitError(
      at >= 0 && at !== step
        ? `Some required details are missing. We've taken you to "${steps[at].label}".`
        : "Please complete the highlighted fields before paying."
    );
  }

  function back() {
    setSubmitError(null);
    if (step === 0 && cart?.onBack) {
      cart.onBack();
      return;
    }
    if (step === 0 && registration) {
      registration.onChangeProjects();
      return;
    }
    goToStep(step - 1);
  }

  const onSubmit = async (data: IntakeSubmitInput) => {
    setSubmitError(null);
    if (!accountOk()) {
      const at = steps.findIndex((s) => stepFields(s.id).includes("email"));
      if (at >= 0 && at !== step) goToStep(at);
      return;
    }
    if (uploading) {
      setSubmitError("Please wait for your files to finish uploading.");
      return;
    }

    // A cart line: nothing is sent yet. The order is reviewed and paid once.
    if (cart) {
      cart.onDone(data);
      return;
    }

    // Pro bono link: no payment. The link itself enforces one submission from
    // one device, so a failure here leaves it usable.
    if (proBono) {
      try {
        const res = await fetch(proBono.submitUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const body = (await res.json().catch(() => null)) as
          | { projectId?: string; clientId?: string; error?: string }
          | null;
        if (!res.ok || !body?.projectId) {
          throw new Error(body?.error ?? "Could not submit. Please try again.");
        }
        proBono.onDone({ projectId: body.projectId, clientId: body.clientId });
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "Could not submit. Please try again.");
      }
      return;
    }

    // Variable-priced services: no fixed amount to charge upfront, so this
    // still submits straight away and arranges payment on WhatsApp. A trusted
    // link (the CEO's) also submits straight away: the order starts unpaid.
    if (variablePrice || plan?.trusted) {
      try {
        const res = await fetch("/api/intake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const body = (await res.json().catch(() => null)) as
          | { projectId?: string; error?: string }
          | null;
        if (!res.ok || !body?.projectId) {
          throw new Error(body?.error ?? "Could not submit. Please try again.");
        }
        router.push(`/intake/success?p=${encodeURIComponent(body.projectId)}`);
      } catch (err) {
        setSubmitError(err instanceof Error ? err.message : "Could not submit. Please try again.");
      }
      return;
    }

    // Everything else: pay first. Nothing is submitted yet — Paystack's
    // webhook creates the project once the downpayment actually clears, and
    // the redirect lands back here to poll for that.
    try {
      const res = await fetch("/api/intake/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = (await res.json().catch(() => null)) as
        | { authorizationUrl?: string; error?: string }
        | null;
      if (!res.ok || !body?.authorizationUrl) {
        throw new Error(body?.error ?? "Could not start payment. Please try again.");
      }
      window.location.href = body.authorizationUrl;
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not start payment. Please try again.");
    }
  };

  const isSubmitting = form.formState.isSubmitting;

  return (
    <RegistrationContext.Provider value={registration}>
    <CartWaitContext.Provider value={cart?.waitsFor ?? null}>
    <AccountStateContext.Provider value={accountCtx}>
    <TopicOptionsContext.Provider value={topicUpgradeOptions}>
    <ProBonoContext.Provider value={Boolean(proBono)}>
    <ExpressBaseContext.Provider value={expressBase}>
    <PlanContext.Provider value={proBono ? null : plan}>
    <UploadBusyContext.Provider value={setUploading}>
    <FormProvider {...form}>
      <form onSubmit={handleSubmit(onSubmit, onInvalid)} noValidate className="space-y-9">
        {restored ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-zone px-4 py-3 text-sm">
            <p className="text-foreground">
              {restored === "password"
                ? "We kept what you typed. Type your password again to carry on."
                : "We kept what you typed, so you can carry on where you stopped."}
            </p>
            <button type="button" onClick={startOver} className="font-medium text-primary hover:underline">
              Start over
            </button>
          </div>
        ) : null}

        <FormProgress steps={steps} current={step} />

        {step === 0 && chapterService ? (
          <ChapterPicker service={service} />
        ) : step === 0 && publicationService && !cart?.waitsFor ? (
          <PublicationPicker service={service} />
        ) : publicationService ? null : step === 0 && service.variants && service.variants.length > 0 ? (
          <VariantField basePrice={service.basePrice} variants={service.variants} />
        ) : null}

        {/* The step sits directly on the page — its heading organises it, not a card. */}
        <StepContent
          template={template}
          stepId={stepId}
          universities={universities}
          service={service}
          price={price}
          coupon={coupon}
          onCoupon={setCoupon}
        />

        {submitError ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-danger">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {submitError}
          </p>
        ) : null}

        <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 bg-background/95 px-4 py-3 pb-safe shadow-[0_-12px_24px_-18px_rgb(15_23_42/0.25)] backdrop-blur sm:static sm:mx-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none">
          <Button type="button" variant="ghost" onClick={back} disabled={(step === 0 && !cart?.onBack && !registration) || isSubmitting}>
            Back
          </Button>
          {isReview ? (
            // Keyed apart from Continue: reusing one DOM button would let the click
            // that reaches the last step land as a submit and skip that step.
            <Button key="submit" type="submit" disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {cart
                ? cart.isLast
                  ? "Review your order"
                  : "Next service"
                : proBono
                ? isSubmitting
                  ? "Submitting…"
                  : "Submit project"
                : isSubmitting
                ? variablePrice || plan?.trusted
                  ? "Submitting…"
                  : "Opening the payment page…"
                : variablePrice || plan?.trusted
                  ? "Submit project"
                  : `Pay ${formatNaira(price.downpaymentAmount)} to submit`}
            </Button>
          ) : (
            <Button key="next" type="button" onClick={next}>
              Continue
            </Button>
          )}
        </div>
      </form>
    </FormProvider>
    </UploadBusyContext.Provider>
    </PlanContext.Provider>
    </ExpressBaseContext.Provider>
    </ProBonoContext.Provider>
    </TopicOptionsContext.Provider>
    </AccountStateContext.Provider>
    </CartWaitContext.Provider>
    </RegistrationContext.Provider>
  );
}

// ── Step router ──────────────────────────────────────────────

function StepContent({
  template,
  stepId,
  universities,
  service,
  price,
  coupon,
  onCoupon,
}: {
  template: IntakeTemplate;
  stepId: string;
  universities: UniversityOption[];
  service: ServiceProp;
  price: ReturnType<typeof computePrice>;
  coupon: AppliedCoupon | null;
  onCoupon: (coupon: AppliedCoupon | null) => void;
}) {
  switch (stepId) {
    case "personal":
      return (
        <PersonalStep
          universities={universities}
          variant={
            template === "academic_termpaper" || template === "design_presentation" || template === "editing"
              ? "light"
              : "full"
          }
          departmentRequired={DEPARTMENT_TEMPLATES.includes(template)}
        />
      );
    case "contact":
      return <CvContactStep universities={universities} />;
    case "project":
      return <FypProjectStep />;
    case "requirements":
      return template === "academic_seminar" ? (
        <SeminarRequirementsStep service={service} />
      ) : (
        <FypRequirementsStep service={service} />
      );
    case "prelims":
      return <FypPrelimsStep />;
    case "seminar":
      return <SeminarStep />;
    case "details":
      return <TermDetailsStep />;
    case "it":
      return <ItStep />;
    case "source":
      return <PublicationSourceStep service={service} />;
    case "topic":
      return <TopicStep />;
    case "education":
      return <CvEducationStep />;
    case "experience":
      return <CvExperienceStep />;
    case "skills":
      return <CvSkillsStep />;
    case "style":
      return <CvStyleStep service={service} />;
    case "ent":
      return <EntStep />;
    case "money":
      return <EntMoneyStep />;
    case "presentation":
      return <PresentationStep service={service} />;
    case "design":
      return <PresentationDesignStep />;
    case "editing":
      return <EditingStep service={service} />;
    case "document":
      return <FormattingDocumentStep service={service} />;
    case "delivery":
      return <FormattingDeliveryStep service={service} />;
    case "files":
      return <FilesStep template={template} service={service} />;
    case "regtopics":
      return <RegistrationTopicsStep />;
    case "review":
      return <ReviewStep template={template} service={service} price={price} coupon={coupon} onCoupon={onCoupon} />;
    default:
      return null;
  }
}

// ── Shared field helpers ─────────────────────────────────────

/** The chapter-based report's chapter choice, bound to the form. */
function ChapterPicker({ service }: { service: ServiceProp }) {
  const { watch, setValue } = useFormContext<IntakeSubmitInput>();
  const variant = service.variants?.[0];
  return (
    <section className="space-y-4">
      <h2 className="text-base font-semibold tracking-tight text-foreground">Choose your chapters</h2>
      <ChapterCalculator
        chapters={watch("chapters") ?? []}
        onChapters={(next) => setValue("chapters", next, { shouldDirty: true })}
        withAnalysis={Boolean(variant && watch("serviceVariantId") === variant.id)}
        onWithAnalysis={(on) => setValue("serviceVariantId", on && variant ? variant.id : "", { shouldDirty: true })}
        basePrice={service.basePrice}
        serviceCode={service.serviceCode}
        analysisAddon={variant?.priceAddon ?? 0}
      />
    </section>
  );
}

/** The publication order's source path and paper count, bound to the form. */
function PublicationPicker({ service }: { service: ServiceProp }) {
  const { watch, setValue } = useFormContext<IntakeSubmitInput>();
  // The single PUB variant is "a report EduCraft did not write", so choosing the
  // outside-report path just selects it — the per-paper premium then rides the
  // variant, exactly as the chapter order's "with data analysis" does.
  const variant = service.variants?.[0];
  return (
    <section className="space-y-4">
      <h2 className="text-base font-semibold tracking-tight text-foreground">Your papers</h2>
      <PaperStepper
        papers={watch("papers") ?? 1}
        onPapers={(n) => setValue("papers", n, { shouldDirty: true })}
        outsideReport={Boolean(variant && watch("serviceVariantId") === variant.id)}
        onOutsideReport={(on) => setValue("serviceVariantId", on && variant ? variant.id : "", { shouldDirty: true })}
        basePrice={service.basePrice}
        premiumPerPaper={variant?.priceAddon ?? 0}
      />
    </section>
  );
}

/** Publication source step: the topic, the report the paper is drawn from, and what we deliver. */
/** A registration through the public link: the topics the student already holds. */
function RegistrationTopicsStep() {
  const {
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const topics = watch("registrationTopics") ?? [];
  const list = topics.length ? topics : ["", "", ""];
  const update = (next: string[]) => setValue("registrationTopics", next, { shouldDirty: true, shouldValidate: false });
  const error = (errors.registrationTopics as { message?: string } | undefined)?.message;
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">{REGISTRATION_TEXT.topicsLabel}</h2>
      <p className="text-sm text-muted-foreground">{REGISTRATION_TEXT.topicsHint}</p>
      <div className="space-y-3">
        {list.map((t, i) => (
          <div key={i} className="flex items-start gap-2">
            <span className="mt-3 w-5 shrink-0 text-right font-mono text-sm text-muted-foreground">{i + 1}</span>
            <Textarea
              aria-label={`Topic ${i + 1}`}
              rows={2}
              value={t}
              onChange={(e) => update(list.map((x, j) => (j === i ? e.target.value : x)))}
            />
            {list.length > MIN_REGISTRATION_TOPICS ? (
              <button
                type="button"
                aria-label={`Remove topic ${i + 1}`}
                className="mt-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-zone hover:text-foreground"
                onClick={() => update(list.filter((_, j) => j !== i))}
              >
                <LuX className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {list.length < MAX_REGISTRATION_TOPICS ? (
        <Button type="button" variant="outline" size="sm" onClick={() => update([...list, ""])}>
          <Plus className="size-4" aria-hidden />
          {REGISTRATION_TEXT.addTopic}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The topic package: what the student wants to research, and the project they plan to order. */
function TopicStep() {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const options = React.useContext(TopicOptionsContext);
  const chosen = options.find((o) => o.serviceCode === watch("topicIntendedService"));
  const variantId = watch("topicIntendedVariantId");
  const price = chosen
    ? chosen.basePrice + (chosen.variants.find((v) => v.id === variantId)?.priceAddon ?? 0)
    : null;
  const haveOwn = watch("topicHaveOwn") === "yes";
  // An ENT report starts from a business idea, not a research topic (8 Dec 2026).
  const business = topicModeForService(watch("topicIntendedService")) === "BUSINESS";
  const text = topicTextFor(business ? "BUSINESS" : "RESEARCH");
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">{business ? "Your business idea" : "Your topic"}</h2>

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium text-foreground">{text.haveOwnQuestion}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(["no", "yes"] as const).map((value) => (
            <label
              key={value}
              className={cn(
                "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-zone px-4 text-sm text-foreground",
                (watch("topicHaveOwn") || "no") === value && "ring-2 ring-primary",
              )}
            >
              <input type="radio" value={value} {...register("topicHaveOwn")} defaultChecked={value === "no"} className="size-4 accent-primary" />
              {value === "yes" ? text.haveOwnYes : text.haveOwnNo}
            </label>
          ))}
        </div>
      </fieldset>

      {haveOwn ? (
        <Field
          label={business ? "Your business idea" : "Your topic"}
          required
          htmlFor="projectTitle"
          hint={text.haveOwnHint}
          error={errors.projectTitle?.message as string | undefined}
        >
          <Textarea id="projectTitle" rows={2} {...register("projectTitle")} />
        </Field>
      ) : (
        <Field
          label={business ? "What kind of business interests you?" : "What would you like to research?"}
          required
          htmlFor="topicInterest"
          hint={
            business
              ? "A product, a trade, or a problem around you that people would pay to have solved. A few sentences is enough."
              : "An area, a problem you have noticed, a course you enjoyed. A few sentences is enough."
          }
          error={errors.topicInterest?.message as string | undefined}
        >
          <Textarea id="topicInterest" rows={4} {...register("topicInterest")} />
        </Field>
      )}

      {business ? null : <ModeAnswerField />}

      <Field
        label={business ? "Has your lecturer said anything about the business?" : "Has your supervisor said anything about your topic?"}
        htmlFor="specialInstructions"
        hint={
          business
            ? "A rule, a limit on the capital, or an idea they turned down. Leave it blank if not."
            : "A rule, an area they prefer, or a topic they turned down. Leave it blank if not."
        }
      >
        <Textarea id="specialInstructions" rows={3} {...register("specialInstructions")} />
      </Field>

      <Field
        label="Which project do you plan to order?"
        required
        htmlFor="topicIntendedService"
        hint="Today's price is held for you, and what you pay now comes off it."
        error={errors.topicIntendedService?.message as string | undefined}
      >
        <Select
          id="topicIntendedService"
          {...register("topicIntendedService", {
            onChange: () => setValue("topicIntendedVariantId", ""),
          })}
        >
          <option value="">Choose a project</option>
          {options.map((o) => (
            <option key={o.serviceCode} value={o.serviceCode}>
              {o.serviceName}
            </option>
          ))}
        </Select>
      </Field>

      {chosen && chosen.variants.length > 0 ? (
        <Field label="Option" htmlFor="topicIntendedVariantId">
          <Select id="topicIntendedVariantId" {...register("topicIntendedVariantId")}>
            <option value="">{baseOptionLabel(chosen.variants)}</option>
            {chosen.variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} (+{formatNaira(v.priceAddon)})
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      {price != null ? (
        <p className="rounded-xl bg-zone p-3.5 text-sm text-muted-foreground">
          {chosen?.serviceName}: <span className="font-mono text-foreground">{formatNaira(price)}</span>, held for
          you once you pay.
        </p>
      ) : null}
    </div>
  );
}

function PublicationSourceStep({ service }: { service: ServiceProp }) {
  const {
    register,
    watch,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const variant = service.variants?.[0];
  const outsideReport = Boolean(variant && watch("serviceVariantId") === variant.id);
  const waitsFor = React.useContext(CartWaitContext);
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Your report</h2>
      {waitsFor ? (
        <p className="rounded-xl bg-zone p-3.5 text-[13.5px] text-muted-foreground">
          We write your papers from your {waitsFor.toLowerCase()} in this order, once your supervisor approves it.
          Nothing to upload, and you pay for the papers then.
        </p>
      ) : null}

      <Field
        label="What is the paper about?"
        required
        htmlFor="projectTitle"
        hint="The topic of the report, or the working title of the paper"
        error={errors.projectTitle?.message as string | undefined}
      >
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>

      <Field
        label={outsideReport ? "Upload your report" : "Attach your report (optional)"}
        htmlFor="att-source"
        hint={PUBLICATION_PRICING_TEXT.sourceFormat}
        error={(errors.attachments?.message as string | undefined) ?? undefined}
      >
        <AttachmentsField bare id="att-source" category="from_client" />
      </Field>
      {!outsideReport && !waitsFor ? (
        <p className="-mt-3 text-xs text-muted-foreground">
          If EduCraft wrote this report, you don&apos;t need to upload it — we work from the copy on your account.
        </p>
      ) : null}

      <Field label="Anything else we should know?" htmlFor="specialInstructions">
        <Textarea id="specialInstructions" rows={3} {...register("specialInstructions")} />
      </Field>

      <div className="rounded-xl bg-zone p-3.5 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">What you receive</p>
        <p className="mt-1">{PUBLICATION_PRICING_TEXT.manuscriptOnly}</p>
      </div>

      <DeliveryField service={service} />
    </div>
  );
}

function ReferralField() {
  const { register } = useFormContext<IntakeSubmitInput>();
  const proBono = React.useContext(ProBonoContext);
  if (proBono) return null;
  return (
    <Field label="Referral code" htmlFor="referralCode" hint="From an EduCraft ambassador, if you have one">
      <Input id="referralCode" {...register("referralCode")} />
    </Field>
  );
}

function ReferencingField() {
  const { register } = useFormContext<IntakeSubmitInput>();
  return (
    <Field label="Referencing style" htmlFor="referencingStyle">
      <Select id="referencingStyle" {...register("referencingStyle")}>
        <option value="">Not sure / school default</option>
        {REFERENCING_STYLES.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/**
 * When it will be ready (founder, 8 Dec 2026): no "When do you need it?" date
 * on any form. The client is told the system's own delivery time, and where
 * the service has express, picks fewer days for a fee instead.
 */
function DeliveryField({ service }: { service: ServiceProp }) {
  const proBono = React.useContext(ProBonoContext);
  const base = React.useContext(ExpressBaseContext);
  const hasExpress = !proBono && base > 0 && expressRange(parseSchedule(service.expressSchedule), service.estimatedDays) !== null;
  if (hasExpress) return <ExpressField service={service} />;
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-zone p-3.5 text-sm">
      <LuClock className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
      <p className="text-foreground">
        Ready in about {service.estimatedDays} day{service.estimatedDays === 1 ? "" : "s"}
        <span className="text-muted-foreground"> after your downpayment.</span>
      </p>
    </div>
  );
}

function ExpressField({ service }: { service: ServiceProp }) {
  const { watch, setValue } = useFormContext<IntakeSubmitInput>();
  const proBono = React.useContext(ProBonoContext);
  const base = React.useContext(ExpressBaseContext);
  const days = watch("expressDays") ?? null;
  if (proBono) return null;
  return (
    <ExpressPicker
      schedule={service.expressSchedule}
      standardDays={service.estimatedDays}
      base={base}
      value={days}
      onChange={(next) => {
        setValue("expressDays", next, { shouldDirty: true });
        setValue("isExpressDelivery", next != null, { shouldDirty: true });
      }}
    />
  );
}

/** Type to filter or scroll the list — the intake requires a listed university. */
function UniversitySelect({ universities }: { universities: UniversityOption[] }) {
  const {
    control,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <Field label="University" required htmlFor="universityId" error={errors.universityId?.message as string | undefined}>
      <Controller
        control={control}
        name="universityId"
        render={({ field }) => (
          <UniversityCombobox
            id="universityId"
            universities={universities}
            value={(field.value as string | undefined) ?? ""}
            onChange={(v) => field.onChange(v)}
            onBlur={field.onBlur}
            allowOther={false}
            invalid={!!errors.universityId}
          />
        )}
      />
    </Field>
  );
}

// ── Academic steps ───────────────────────────────────────────

function PersonalStep({
  universities,
  variant,
  departmentRequired,
}: {
  universities: UniversityOption[];
  variant: "full" | "light";
  /**
   * Whether the schema will insist on a department for this template. NOT the
   * same as `variant`: the term-paper form is "light" (no faculty or matric
   * number) but still has to name a department.
   */
  departmentRequired: boolean;
}) {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const full = variant === "full";

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Your details</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <NamePartsFields register={register} errors={errors} />
        <Field label="Phone (WhatsApp)" required htmlFor="phone" error={errors.phone?.message}>
          <Input id="phone" inputMode="tel" autoComplete="tel" {...register("phone")} />
        </Field>
        <Field label="Email" required htmlFor="email" error={errors.email?.message} hint="You'll sign in to your dashboard with this email">
          <Input id="email" type="email" inputMode="email" autoComplete="email" {...register("email")} />
        </Field>
        <AccountFields />
        <UniversitySelect universities={universities} />
        {full ? (
          <Field label="Faculty" htmlFor="faculty">
            <Input id="faculty" {...register("faculty")} />
          </Field>
        ) : null}
        <Field
          label="Department"
          required={departmentRequired}
          htmlFor="department"
          error={errors.department?.message as string | undefined}
        >
          <Input id="department" {...register("department")} />
        </Field>
        <Field label="Level" htmlFor="level">
          <Select id="level" {...register("level")}>
            <option value="">Not specified</option>
            {ACADEMIC_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {full ? (
          <Field label="Matric number" htmlFor="matricNumber">
            <Input id="matricNumber" {...register("matricNumber")} />
          </Field>
        ) : null}
        <ReferralField />
      </div>
    </div>
  );
}

function FypProjectStep() {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const registration = React.useContext(RegistrationContext);
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Project</h2>
      <Field
        label={registration ? REGISTRATION_TEXT.topicOptionalLabel : "Project topic"}
        required={!registration}
        hint={registration ? REGISTRATION_TEXT.topicOptionalHint : undefined}
        htmlFor="projectTitle"
        error={errors.projectTitle?.message as string | undefined}
      >
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
      <ModeAnswerField />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Supervisor" htmlFor="supervisorName">
          <Input id="supervisorName" {...register("supervisorName")} />
        </Field>
        <Field label="Co-supervisor" htmlFor="otherSupervisors" hint="Only if you have one. Each gets their own signature line. Separate two names with a semicolon">
          <Input id="otherSupervisors" {...register("otherSupervisors")} />
        </Field>
        <Field label="Head of department" htmlFor="hodName">
          <Input id="hodName" {...register("hodName")} />
        </Field>
        <Field label="Project type" htmlFor="projectType">
          <Select id="projectType" {...register("projectType")}>
            <option value="">Not sure</option>
            {PROJECT_TYPES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Number of chapters" htmlFor="chapterCount" error={errors.chapterCount?.message as string | undefined}>
          <Input id="chapterCount" type="number" inputMode="numeric" min={1} max={MAX_REPORT_CHAPTERS} {...register("chapterCount")} />
        </Field>
        <ReferencingField />
        <Field label="Data requirements" htmlFor="dataRequirements">
          <Select id="dataRequirements" {...register("dataRequirements")}>
            <option value="">Not sure</option>
            {DATA_OPTIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Minimum pages"
          htmlFor="minimumPages"
          hint="If your school sets one. We write to this length, so give it as a plain number."
          error={errors.minimumPages?.message as string | undefined}
        >
          <Input
            id="minimumPages"
            type="number"
            inputMode="numeric"
            min={PAGE_REQUIREMENT_RANGE.min}
            max={PAGE_REQUIREMENT_RANGE.max}
            placeholder="e.g. 180"
            {...register("minimumPages")}
          />
        </Field>
      </div>
    </div>
  );
}

function FypRequirementsStep({ service }: { service: ServiceProp }) {
  const { register } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Requirements</h2>
      <Field
        label="Department outline"
        htmlFor="departmentOutline"
        hint="Type or paste your department's outline, or attach the file"
      >
        <div className="space-y-2.5">
          <Textarea id="departmentOutline" rows={4} {...register("departmentOutline")} />
          <AttachmentsField bare id="att-outline" category="department_outline" />
        </div>
      </Field>
      <Field
        label="Proposal or existing work"
        htmlFor="proposalNotes"
        hint="Describe what you have already written or been given, or attach it"
      >
        <div className="space-y-2.5">
          <Textarea id="proposalNotes" rows={3} {...register("proposalNotes")} />
          <AttachmentsField bare id="att-docs" category="from_client" />
        </div>
      </Field>
      <Field label="Special instructions" htmlFor="specialInstructions">
        <Textarea id="specialInstructions" rows={3} {...register("specialInstructions")} />
      </Field>
      <DeliveryField service={service} />
    </div>
  );
}

function FypPrelimsStep() {
  const { register, watch } = useFormContext<IntakeSubmitInput>();
  const dedication = watch("dedicationType");
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Preliminary pages</h2>
      <p className="text-sm text-muted-foreground">
        Optional now — these help us prepare your dedication and acknowledgement pages.
      </p>
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium text-foreground">Dedication</legend>
        {[
          { value: "God", label: "To God" },
          { value: "Family", label: "To my family" },
          { value: "Both", label: "To God and my family" },
          { value: "Custom", label: "Someone specific" },
        ].map((o) => (
          <label key={o.value} className="flex items-center gap-2.5 text-sm">
            <input type="radio" value={o.value} className="size-4 accent-primary" {...register("dedicationType")} />
            {o.label}
          </label>
        ))}
      </fieldset>
      {dedication === "Custom" || dedication === "Family" || dedication === "Both" ? (
        <Field label="Names for the dedication" htmlFor="dedicationDetails">
          <Input id="dedicationDetails" placeholder="e.g. My parents, Mr & Mrs Okafor" {...register("dedicationDetails")} />
        </Field>
      ) : null}
      <div className="space-y-5 pt-2">
        <div className="space-y-1">
          <h3 className="text-[15px] font-semibold text-foreground">Acknowledgement</h3>
          <p className="text-sm text-muted-foreground">
            Supervisors read this page first. Tell us what each person really did for you, in your own words, so it sounds like you.
          </p>
        </div>
        {ACK_QUESTIONS.map((q) => (
          <Field key={q.key} label={q.label} htmlFor={q.key} hint={q.hint}>
            <Textarea id={q.key} rows={2} placeholder={q.placeholder} {...register(q.key)} />
          </Field>
        ))}
      </div>
    </div>
  );
}

function SeminarStep() {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const registration = React.useContext(RegistrationContext);
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Seminar details</h2>
      <Field
        label={registration ? REGISTRATION_TEXT.topicOptionalLabel : "Seminar topic"}
        required={!registration}
        hint={registration ? REGISTRATION_TEXT.topicOptionalHint : undefined}
        htmlFor="projectTitle"
        error={errors.projectTitle?.message as string | undefined}
      >
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Supervisor" htmlFor="supervisorName">
          <Input id="supervisorName" {...register("supervisorName")} />
        </Field>
        <Field label="Co-supervisor" htmlFor="otherSupervisors" hint="Only if you have one. Each gets their own signature line. Separate two names with a semicolon">
          <Input id="otherSupervisors" {...register("otherSupervisors")} />
        </Field>
        <ReferencingField />
      </div>
    </div>
  );
}

function SeminarRequirementsStep({ service }: { service: ServiceProp }) {
  const { register } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Requirements</h2>
      <Field
        label="Department outline / structure"
        htmlFor="departmentOutline"
        hint="Type or paste what your department expects, or attach the file"
      >
        <div className="space-y-2.5">
          <Textarea id="departmentOutline" rows={4} {...register("departmentOutline")} />
          <AttachmentsField bare id="att-outline" category="department_outline" />
        </div>
      </Field>
      <Field label="Special instructions" htmlFor="specialInstructions" hint="Attach any other documents here too">
        <div className="space-y-2.5">
          <Textarea id="specialInstructions" rows={3} {...register("specialInstructions")} />
          <AttachmentsField bare id="att-docs" category="from_client" />
        </div>
      </Field>
      <DeliveryField service={service} />
    </div>
  );
}

function TermDetailsStep() {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Details</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Course title" required htmlFor="courseTitle" error={errors.courseTitle?.message as string | undefined}>
          <Input id="courseTitle" {...register("courseTitle")} />
        </Field>
        <Field label="Course code" htmlFor="courseCode">
          <Input id="courseCode" {...register("courseCode")} />
        </Field>
      </div>
      <Field label="Topic" required htmlFor="projectTitle" error={errors.projectTitle?.message as string | undefined}>
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Word count" htmlFor="wordCount" error={errors.wordCount?.message as string | undefined}>
          <Input id="wordCount" type="number" inputMode="numeric" min={1} {...register("wordCount")} />
        </Field>
        <ReferencingField />
      </div>
    </div>
  );
}

function ItStep() {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">IT placement</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Company / organisation" required htmlFor="companyName" error={errors.companyName?.message as string | undefined}>
          <Input id="companyName" {...register("companyName")} />
        </Field>
        <Field label="Company address" htmlFor="companyAddress">
          <Input id="companyAddress" {...register("companyAddress")} />
        </Field>
        <Field label="Placement duration" required htmlFor="itDuration" error={errors.itDuration?.message as string | undefined} hint="e.g. 3 months, 6 months, 1 year">
          <Input id="itDuration" {...register("itDuration")} />
        </Field>
        <Field label="Department at the company" htmlFor="companyDepartment">
          <Input id="companyDepartment" {...register("companyDepartment")} />
        </Field>
        <Field label="Supervisor at the company" htmlFor="companySupervisor">
          <Input id="companySupervisor" {...register("companySupervisor")} />
        </Field>
      </div>
      <Field label="Report topic / focus" required htmlFor="projectTitle" error={errors.projectTitle?.message as string | undefined}>
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
    </div>
  );
}

// ── CV steps ─────────────────────────────────────────────────

function CvContactStep({ universities }: { universities: UniversityOption[] }) {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Contact</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <NamePartsFields register={register} errors={errors} />
        <Field label="Phone (WhatsApp)" required htmlFor="phone" error={errors.phone?.message}>
          <Input id="phone" inputMode="tel" {...register("phone")} />
        </Field>
        <Field label="Email" required htmlFor="email" error={errors.email?.message} hint="You'll sign in to your dashboard with this email">
          <Input id="email" type="email" inputMode="email" {...register("email")} />
        </Field>
        <AccountFields />
        <Field label="LinkedIn" htmlFor="linkedin" hint="Profile URL or handle">
          <Input id="linkedin" {...register("linkedin")} />
        </Field>
        <Field label="Address / city" htmlFor="address">
          <Input id="address" {...register("address")} />
        </Field>
        <UniversitySelect universities={universities} />
        <ReferralField />
      </div>
    </div>
  );
}

function CvEducationStep() {
  const { control, register } = useFormContext<IntakeSubmitInput>();
  const { fields, append, remove } = useFieldArray({ control, name: "education" });
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Education</h2>
      {fields.map((f, i) => (
        <div key={f.id} className="space-y-3 rounded-2xl bg-zone p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Entry {i + 1}</span>
            {fields.length > 1 ? (
              <button type="button" onClick={() => remove(i)} className="text-xs text-danger hover:underline" aria-label={`Remove education entry ${i + 1}`}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Degree / qualification" htmlFor={`edu-${i}-degree`}>
              <Input id={`edu-${i}-degree`} {...register(`education.${i}.degree` as const)} />
            </Field>
            <Field label="School" htmlFor={`edu-${i}-school`}>
              <Input id={`edu-${i}-school`} {...register(`education.${i}.school` as const)} />
            </Field>
            <Field label="Year" htmlFor={`edu-${i}-year`}>
              <Input id={`edu-${i}-year`} {...register(`education.${i}.year` as const)} />
            </Field>
            <Field label="CGPA / grade" htmlFor={`edu-${i}-cgpa`}>
              <Input id={`edu-${i}-cgpa`} {...register(`education.${i}.cgpa` as const)} />
            </Field>
          </div>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => append({ degree: "", school: "", year: "", cgpa: "" })}>
        <Plus className="size-4" aria-hidden />
        Add education
      </Button>
    </div>
  );
}

function CvExperienceStep() {
  const { control, register } = useFormContext<IntakeSubmitInput>();
  const { fields, append, remove } = useFieldArray({ control, name: "experience" });
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Experience</h2>
      <p className="text-sm text-muted-foreground">Jobs, internships, volunteering, leadership roles.</p>
      {fields.map((f, i) => (
        <div key={f.id} className="space-y-3 rounded-2xl bg-zone p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Entry {i + 1}</span>
            {fields.length > 1 ? (
              <button type="button" onClick={() => remove(i)} className="text-danger hover:underline" aria-label={`Remove experience entry ${i + 1}`}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Title / role" htmlFor={`exp-${i}-title`}>
              <Input id={`exp-${i}-title`} {...register(`experience.${i}.title` as const)} />
            </Field>
            <Field label="Company / organisation" htmlFor={`exp-${i}-company`}>
              <Input id={`exp-${i}-company`} {...register(`experience.${i}.company` as const)} />
            </Field>
            <Field label="Dates" htmlFor={`exp-${i}-dates`} hint="e.g. Jun 2024 – Aug 2024">
              <Input id={`exp-${i}-dates`} {...register(`experience.${i}.dates` as const)} />
            </Field>
          </div>
          <Field label="What you did" htmlFor={`exp-${i}-desc`}>
            <Textarea id={`exp-${i}-desc`} rows={2} {...register(`experience.${i}.description` as const)} />
          </Field>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => append({ title: "", company: "", dates: "", description: "" })}>
        <Plus className="size-4" aria-hidden />
        Add experience
      </Button>
    </div>
  );
}

function CvSkillsStep() {
  const { control } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Skills &amp; certifications</h2>
      <Field label="Skills" htmlFor="skills" hint="Type and press Enter">
        <Controller
          control={control}
          name="skills"
          render={({ field }) => (
            <TagInput id="skills" value={field.value ?? []} onChange={field.onChange} placeholder="e.g. Microsoft Excel" suggestions={[...COMMON_SKILLS]} />
          )}
        />
      </Field>
      <Field label="Certifications" htmlFor="certifications" hint="Courses, licences, awards">
        <Controller
          control={control}
          name="certifications"
          render={({ field }) => (
            <TagInput id="certifications" value={field.value ?? []} onChange={field.onChange} placeholder="e.g. Google Data Analytics" />
          )}
        />
      </Field>
    </div>
  );
}

const CV_STYLES = [
  { value: "Modern", label: "Modern", blurb: "Clean, colour accent, single column" },
  { value: "Classic", label: "Classic", blurb: "Traditional, black & white, formal" },
  { value: "Creative", label: "Creative", blurb: "Bold layout, for design / media roles" },
];

function CvStyleStep({ service }: { service: ServiceProp }) {
  const { register } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Style preference</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {CV_STYLES.map((s) => (
          <label
            key={s.value}
            className="flex cursor-pointer flex-col gap-1 rounded-xl bg-zone p-3.5 text-sm ring-1 ring-transparent transition-colors has-[:checked]:bg-primary/10 has-[:checked]:ring-primary/50"
          >
            <span className="flex items-center gap-2">
              <input type="radio" value={s.value} className="size-4 accent-primary" {...register("stylePreference")} />
              <span className="font-medium text-foreground">{s.label}</span>
            </span>
            <span className="text-xs text-muted-foreground">{s.blurb}</span>
          </label>
        ))}
      </div>
      <DeliveryField service={service} />
    </div>
  );
}

// ── ENT business proposal / feasibility report (8 Dec 2026) ─────────────

function EntStep() {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const hasIdea = watch("entHasIdea");
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Your business</h2>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">{ENT_TEXT.hasIdeaQuestion}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup">
          {(
            [
              ["yes", ENT_TEXT.hasIdeaYes],
              ["no", ENT_TEXT.hasIdeaNo],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={hasIdea === value}
              onClick={() => setValue("entHasIdea", value, { shouldDirty: true, shouldValidate: value === "yes" })}
              className={cn(
                "min-h-12 rounded-xl px-4 text-left text-[15px] font-medium transition-colors duration-fast",
                hasIdea === value ? "bg-primary text-primary-foreground" : "bg-zone text-foreground hover:bg-zone/70"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {errors.entHasIdea && hasIdea !== "no" ? (
          <p className="text-[13px] text-danger">{errors.entHasIdea.message as string}</p>
        ) : null}
      </fieldset>

      {hasIdea === "no" ? (
        <div className="space-y-3 rounded-2xl bg-zone p-4">
          <p className="font-medium text-foreground">{ENT_TEXT.noIdeaTitle}</p>
          <p className="text-sm text-muted-foreground">{ENT_TEXT.noIdeaBody}</p>
          <a
            href={ENT_IDEA_STAGE_HREF}
            className="inline-flex h-12 items-center rounded-xl bg-primary px-5 text-[0.9375rem] font-medium text-primary-foreground hover:bg-primary-hover"
          >
            {ENT_TEXT.noIdeaAction}
          </a>
        </div>
      ) : null}

      {hasIdea === "yes" ? (
        <>
          <Field label="On the cover" required htmlFor="entCoverWording" error={errors.entCoverWording?.message as string | undefined}>
            <Select id="entCoverWording" {...register("entCoverWording")}>
              <option value="">Choose one</option>
              {ENT_COVER_WORDINGS.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label} ({w.cover})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Business name" required htmlFor="businessName" error={errors.businessName?.message as string | undefined}>
            <Input id="businessName" {...register("businessName")} />
          </Field>
          <Field
            label="The business in a few sentences"
            required
            htmlFor="businessIdea"
            hint="What it is and why people need it"
            error={errors.businessIdea?.message as string | undefined}
          >
            <Textarea id="businessIdea" rows={4} {...register("businessIdea")} />
          </Field>
          <Field
            label="What it sells, and to whom"
            required
            htmlFor="businessOffer"
            hint="Products or services, and the customers you have in mind"
            error={errors.businessOffer?.message as string | undefined}
          >
            <Textarea id="businessOffer" rows={3} {...register("businessOffer")} />
          </Field>
          <Field label="City where it will operate" required htmlFor="businessCity" error={errors.businessCity?.message as string | undefined}>
            <Input id="businessCity" {...register("businessCity")} />
          </Field>
        </>
      ) : null}
    </div>
  );
}

function EntMoneyStep() {
  const {
    register,
    control,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Money and people</h2>
      <Field
        label="Capital set by your lecturer or competition (naira)"
        htmlFor="entCapital"
        hint="Leave blank if none was set. We work the whole budget around this figure."
        error={errors.entCapital?.message as string | undefined}
      >
        <Input id="entCapital" type="number" inputMode="numeric" min={1} placeholder="2500000" {...register("entCapital")} />
      </Field>
      <Controller
        control={control}
        name="entFundingSources"
        render={({ field }) => {
          const picked = (field.value ?? []) as string[];
          return (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">Where the money will come from</legend>
              <p className="-mt-1 text-xs text-muted-foreground">Pick any that apply, or none and we propose a mix.</p>
              <div className="flex flex-wrap gap-2">
                {ENT_FUNDING_SOURCES.map((src) => {
                  const on = picked.includes(src);
                  return (
                    <button
                      key={src}
                      type="button"
                      aria-pressed={on}
                      onClick={() => field.onChange(on ? picked.filter((p) => p !== src) : [...picked, src])}
                      className={cn(
                        "min-h-11 rounded-full px-4 text-[13.5px] font-medium transition-colors duration-fast",
                        on ? "bg-foreground text-background" : "bg-zone text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {src}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        }}
      />
      <Field label="Partners or group members" htmlFor="entPartners" hint="Names, if the business is a group's (optional)">
        <Textarea id="entPartners" rows={2} {...register("entPartners")} />
      </Field>
      <Field label="Prices you have in mind" htmlFor="entPrices" hint="For example: bread ₦1,200 a loaf (optional)">
        <Textarea id="entPrices" rows={2} {...register("entPrices")} />
      </Field>
    </div>
  );
}

// ── Presentation steps ───────────────────────────────────────

function PresentationStep({ service }: { service: ServiceProp }) {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const defences = defenceOptions(service.serviceCode);
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Your defence</h2>
      <Field label="Which defence is it for?" required htmlFor="purpose" error={errors.purpose?.message as string | undefined}>
        <Select id="purpose" {...register("purpose")}>
          <option value="">Choose one</option>
          {defences.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Project topic" required htmlFor="projectTitle" error={errors.projectTitle?.message as string | undefined}>
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
      <Field
        label="Approx. slides"
        htmlFor="slideCount"
        hint="Leave it blank and we follow your department's usual length"
        error={errors.slideCount?.message as string | undefined}
      >
        <Input id="slideCount" type="number" inputMode="numeric" min={1} {...register("slideCount")} />
      </Field>
      <Field
        label="What should the slides cover?"
        htmlFor="contentSource"
        hint="Paste what you have, or tell us what to take from your report. Upload the report below and we build the slides from it."
      >
        <Textarea id="contentSource" rows={4} {...register("contentSource")} />
      </Field>
      <AttachmentsField
        id="att-report"
        category="from_client"
        label="Upload your project report"
        hint="Word or PDF. Add your department's slide template too, if you have one."
      />
    </div>
  );
}

function PresentationDesignStep() {
  const { register, control } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Colour and style</h2>
      <Controller
        control={control}
        name="colorScheme"
        render={({ field }) => <ColourPicker value={(field.value as string | undefined) ?? ""} onChange={field.onChange} />}
      />
      <Field label="Style" htmlFor="designStyle" hint="Minimal, formal, bold… (optional)">
        <Input id="designStyle" {...register("designStyle")} />
      </Field>
    </div>
  );
}

/**
 * The deck's colour (founder, 8 Dec 2026): the slides' theme is built from it.
 * Stored as a hex in `colorScheme`; blank = the designer chooses.
 */
function ColourPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const hex = normalizeHexColour(value);
  const [typed, setTyped] = React.useState(hex ?? "");
  React.useEffect(() => setTyped(hex ?? ""), [hex]);
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-foreground">Main colour</legend>
      <p className="-mt-1 text-xs text-muted-foreground">
        Your school or department colour works well. The whole deck is styled around it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onChange("")}
          aria-pressed={!hex}
          className={cn(
            "min-h-11 rounded-full px-4 text-[13.5px] font-medium transition-colors duration-fast",
            !hex ? "bg-foreground text-background" : "bg-zone text-muted-foreground hover:text-foreground"
          )}
        >
          Designer&apos;s choice
        </button>
        {COLOUR_PRESETS.map((c) => (
          <button
            key={c.hex}
            type="button"
            onClick={() => onChange(c.hex)}
            aria-label={c.name}
            aria-pressed={hex === c.hex}
            title={c.name}
            className={cn(
              "flex size-11 items-center justify-center rounded-full transition-transform duration-fast",
              hex === c.hex ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : "hover:scale-105"
            )}
          >
            <span className="size-8 rounded-full" style={{ backgroundColor: c.hex }} />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <label className="relative flex size-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-zone">
          <span className="sr-only">Pick any colour</span>
          <span
            className="size-8 rounded-lg"
            style={{ backgroundColor: hex ?? "transparent", boxShadow: hex ? undefined : "inset 0 0 0 1.5px rgb(100 116 139 / 0.55)" }}
          />
          <input
            type="color"
            value={hex ?? "#0D9488"}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
        <Input
          aria-label="Colour code"
          placeholder="#0D9488"
          value={typed}
          maxLength={7}
          onChange={(e) => {
            setTyped(e.target.value);
            const next = normalizeHexColour(e.target.value);
            if (next) onChange(next);
            else if (!e.target.value.trim()) onChange("");
          }}
          className="max-w-[10rem] font-mono uppercase"
        />
      </div>
    </fieldset>
  );
}

// ── Editing step ─────────────────────────────────────────────

function EditingStep({ service }: { service: ServiceProp }) {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Editing</h2>
      <Field label="What do you need?" required htmlFor="editingType" error={errors.editingType?.message as string | undefined}>
        <Select id="editingType" {...register("editingType")}>
          <option value="">Select</option>
          <option value="Editing">Editing (grammar, clarity, flow)</option>
          <option value="Formatting">Formatting only (layout, structure)</option>
          <option value="Both">Both</option>
        </Select>
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Approx. page count" htmlFor="pageCount" error={errors.pageCount?.message as string | undefined}>
          <Input id="pageCount" type="number" inputMode="numeric" min={1} {...register("pageCount")} />
        </Field>
        <ReferencingField />
      </div>
      <DeliveryField service={service} />
      <p className="text-xs text-muted-foreground">
        Editing is priced per document — we&apos;ll confirm the amount once we see it.
      </p>
    </div>
  );
}

// ── Formatting (per page, 11 Dec 2026) ───────────────────────

function FormattingDocumentStep({ service }: { service: ServiceProp }) {
  const {
    register,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const tier = formatTierFor(service.serviceCode) ?? "FORMAT_ONLY";
  const other = otherTierCode(service.serviceCode);
  const postgraduate = isPostgraduateFormatting(service.serviceCode);
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Your document</h2>
      <FormattingTierPanel tier={tier} heading={`What ${tier === "FORMAT_ONLY" ? "Formatting" : "Editing & Formatting"} covers`} switchHref={other ? `/intake/${other}` : null} />
      <Field
        label="Your project"
        required
        htmlFor="manuscript"
        hint={PAGE_RULE_TEXT}
      >
        <ManuscriptField ratePerPage={service.basePrice} error={errors.attachments?.message as string | undefined} />
      </Field>
      <Field label="Topic" required htmlFor="projectTitle" error={errors.projectTitle?.message as string | undefined}>
        <Input id="projectTitle" {...register("projectTitle")} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {postgraduate ? (
          <Field label="Degree" required htmlFor="postgradLevel" error={errors.postgradLevel?.message as string | undefined}>
            <Select id="postgradLevel" {...register("postgradLevel")}>
              <option value="">Select</option>
              <option value="MASTERS">Master&apos;s</option>
              <option value="PHD">PhD</option>
            </Select>
          </Field>
        ) : null}
        <Field label="Supervisor's name" htmlFor="supervisorName">
          <Input id="supervisorName" {...register("supervisorName")} />
        </Field>
        <ReferencingField />
      </div>
      <Field
        label="Your department's formatting guide"
        htmlFor="att-guide"
        hint="If your department or supervisor gave you a format to follow, attach it and we will follow it (optional)"
      >
        <AttachmentsField bare id="att-guide" category="department_outline" />
      </Field>
      <Field label="Anything your supervisor insists on" htmlFor="specialInstructions" hint="Optional">
        <Textarea id="specialInstructions" rows={4} {...register("specialInstructions")} />
      </Field>
    </div>
  );
}

function FormattingDeliveryStep({ service }: { service: ServiceProp }) {
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Delivery</h2>
      <DeliveryField service={service} />
    </div>
  );
}

// ── Files step (shared) ──────────────────────────────────────

function FilesStep({ template, service }: { template: IntakeTemplate; service: ServiceProp }) {
  const { register } = useFormContext<IntakeSubmitInput>();
  const label =
    template === "academic_it"
      ? "Anything else we should know"
      : template === "design_presentation"
        ? "Anything else we should know"
        : template === "editing"
          ? "Notes for the editor"
          : "Special instructions";

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">
        {template === "editing" ? "Your document" : "Instructions"}
      </h2>
      <Field
        label={label}
        htmlFor="specialInstructions"
        hint={
          template === "editing"
            ? "Attach the document you want edited or formatted, and add any notes"
            : template === "design_presentation"
              ? "Your defence date, your supervisor's wishes, anything else (optional)"
              : template === "academic_ent"
                ? "Attach your lecturer's ENT template or guide, and any pictures you want in the report (optional)"
              : "Type your requirements, and attach any documents (lecturer instructions, an outline, existing work)"
        }
      >
        <div className="space-y-2.5">
          <Textarea id="specialInstructions" rows={5} {...register("specialInstructions")} />
          {template === "design_presentation" ? null : <AttachmentsField bare id="att-docs" category="from_client" />}
        </div>
      </Field>
      {template !== "editing" ? <DeliveryField service={service} /> : null}
    </div>
  );
}

// ── Review ───────────────────────────────────────────────────

function ReviewStep({
  template,
  service,
  price,
  coupon,
  onCoupon,
}: {
  template: IntakeTemplate;
  service: ServiceProp;
  price: ReturnType<typeof computePrice>;
  coupon: AppliedCoupon | null;
  onCoupon: (coupon: AppliedCoupon | null) => void;
}) {
  const {
    register,
    getValues,
    formState: { errors },
  } = useFormContext<IntakeSubmitInput>();
  const v = getValues();
  const proBono = React.useContext(ProBonoContext);
  const topicOptions = React.useContext(TopicOptionsContext);
  const variablePrice = !proBono && service.pricingModel === "VARIABLE" && service.basePrice === 0;
  const plan = React.useContext(PlanContext);
  const planParts = plan && plan.shares.length && !variablePrice ? planAmounts(price.payable, plan.shares) : null;
  const trusted = Boolean(plan?.trusted) && !variablePrice;
  const registration = React.useContext(RegistrationContext);

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">Review &amp; submit</h2>
      {registration ? (
        <p className="rounded-xl bg-zone p-3.5 text-sm text-muted-foreground">
          {registration.withTopics ? REGISTRATION_TEXT.linkIntro(service.basePrice) : REGISTRATION_TEXT.formIntro(service.basePrice)}
        </p>
      ) : null}
      {template === "academic_topic" ? (
        <p className="rounded-xl bg-zone p-3.5 text-sm text-muted-foreground">
          {TOPIC_TEXT.serviceLine(service.basePrice)}
        </p>
      ) : null}

      <dl className="divide-y divide-border/80 text-sm">
        <Row label="Service" value={service.serviceName} />
        {registration ? <Row label="Registering for" value={registration.names.join(", ")} /> : null}
        {registration?.withTopics ? (
          <Row label="Your topics" value={cleanTopics(v.registrationTopics).join("; ")} />
        ) : null}
        <Row label="Name" value={composeFullName({ surname: v.surname ?? "", firstName: v.firstName ?? "", middleName: v.middleName })} />
        <Row label="Phone" value={v.phone} />
        {v.projectTitle ? <Row label="Topic" value={v.projectTitle} /> : null}
        {template === "career_cv" ? (
          <Row
            label="Entries"
            value={`${(v.education ?? []).filter((e) => e.degree || e.school).length} education, ${
              (v.experience ?? []).filter((e) => e.title || e.company).length
            } experience`}
          />
        ) : null}
        {template === "academic_it" && v.companyName ? <Row label="Company" value={v.companyName} /> : null}
        {template === "editing" && v.editingType ? <Row label="Service" value={v.editingType} /> : null}
        {isPerPageService(service.serviceCode) && v.documentWords ? (
          <Row
            label="Pages"
            value={`${pagesFromWords(Number(v.documentWords)).toLocaleString("en-NG")} (${Number(v.documentWords).toLocaleString("en-NG")} words) × ${formatNaira(service.basePrice)}`}
          />
        ) : null}
        {isPostgraduateFormatting(service.serviceCode) && v.postgradLevel ? (
          <Row label="Degree" value={v.postgradLevel === "PHD" ? "PhD" : "Master's"} />
        ) : null}
        {isChapterService(service.serviceCode) ? (
          <Row label="Chapters" value={chapterListLabel(v.chapters ?? [])} />
        ) : null}
        {isPublicationService(service.serviceCode) ? (
          <Row label="Papers" value={paperCountLabel(v.papers)} />
        ) : null}
        {service.variants?.length && v.serviceVariantId ? (
          <Row label="Option" value={service.variants.find((x) => x.id === v.serviceVariantId)?.name ?? ""} />
        ) : service.variants?.length ? (
          <Row label="Option" value={baseOptionLabel(service.variants)} />
        ) : null}
        {(v.attachments ?? []).length > 0 ? (
          <Row label="Files attached" value={String((v.attachments ?? []).length)} />
        ) : null}
        {template === "academic_topic" ? (
          <Row
            label="Project you plan to order"
            value={topicOptions.find((o) => o.serviceCode === v.topicIntendedService)?.serviceName ?? ""}
          />
        ) : null}
        {v.clientDeadline ? <Row label="Needed by" value={v.clientDeadline} /> : null}
        {!proBono && !registration && template !== "editing" && template !== "career_cv" && template !== "academic_topic" ? (
          <Row
            label="Delivery"
            value={v.expressDays != null && price.expressSurcharge > 0 ? `Express, ${v.expressDays} days (+${formatNaira(price.expressSurcharge)})` : "Standard"}
          />
        ) : null}
        {v.referralCode ? <Row label="Referral code" value={v.referralCode} /> : null}
      </dl>

      {proBono || variablePrice || registration || template === "academic_topic" ? null : (
        <CouponField serviceCode={service.serviceCode} coupon={coupon} onCoupon={onCoupon} />
      )}

      {proBono ? null : (
      <div className="rounded-2xl bg-zone p-4 text-sm">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">Total price</span>
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {variablePrice ? "Confirmed after review" : formatNaira(price.total)}
          </span>
        </div>
        {!variablePrice && price.discountAmount > 0 ? (
          <div className="mt-1 flex items-center justify-between text-success">
            <span>Your code</span>
            <span className="font-mono tabular-nums">− {formatNaira(price.discountAmount)}</span>
          </div>
        ) : null}
        {plan && planParts ? (
          <>
            <p className="mt-3 font-medium text-foreground">{INSTALMENT_TEXT.intakeHeading}</p>
            {planParts.map((amount, i) => (
              <div
                key={i}
                className={`mt-1 flex items-center justify-between ${i === 0 ? "font-medium text-foreground" : "text-muted-foreground"}`}
              >
                <span>
                  {i === 0 ? (trusted ? "Part 1" : "Pay now") : `Instalment ${i + 1}`} ({plan.shares[i]}%
                  {i === 0
                    ? trusted
                      ? ", before Chapters 1 and 2 are opened to you"
                      : ""
                    : `, ${INSTALMENT_TEXT.dueLabel[dueOf(i + 1, plan.shares.length)]}`})
                </span>
                <span className="font-mono tabular-nums">{formatNaira(amount)}</span>
              </div>
            ))}
          </>
        ) : !variablePrice ? (
          <>
            <div className="mt-1 flex items-center justify-between text-muted-foreground">
              <span>
                {trusted
                  ? `Part 1 (${service.downpaymentPercentage}%, before Chapters 1 and 2 are opened to you)`
                  : registration
                    ? REGISTRATION_TEXT.payNow
                    : `Pay now (${service.downpaymentPercentage}% downpayment)`}
              </span>
              <span className="font-mono tabular-nums">{formatNaira(price.downpaymentAmount)}</span>
            </div>
            {registration ? null : (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Balance after approval</span>
                <span className="font-mono tabular-nums">{formatNaira(price.balanceAmount)}</span>
              </div>
            )}
          </>
        ) : null}
      </div>
      )}

      <div className="rounded-xl bg-zone p-3.5 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">What happens next</p>
        <p className="mt-1">
          {proBono
            ? "There is nothing to pay. Once you submit, your project goes straight to our team. This link works once, so check your details before you send. Track progress any time with your project ID."
            : registration
            ? REGISTRATION_TEXT.nextSteps
            : trusted
            ? `${INSTALMENT_TEXT.trustedReviewNote} Track progress any time with your project ID.`
            : variablePrice
            ? "We confirm your details on WhatsApp and send payment instructions. Work begins once your downpayment is verified. Track progress any time with your project ID."
            : "You'll be taken to a secure page to pay the downpayment. Your project is only created once payment succeeds — you won't need to submit again. Track progress any time with your project ID."}
        </p>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" {...register("agreeTerms")} />
        <span>
          {proBono
            ? "I agree to EduCraft's terms: up to 3 rounds of revisions within scope."
            : registration
              ? REGISTRATION_TEXT.terms(service.basePrice)
              : trusted
              ? `I agree to EduCraft's terms: I pay ${plan && plan.shares.length ? INSTALMENT_TEXT.trustedSummary(plan.shares) : INSTALMENT_TEXT.trustedStandardSummary(service.downpaymentPercentage)}, my complete project is released once everything is paid, and up to 3 rounds of revisions within scope.`
              : plan && !variablePrice
              ? `I agree to EduCraft's terms: I pay in parts (${INSTALMENT_TEXT.summary(plan.shares)}), my complete project is released once every part is paid, and up to 3 rounds of revisions within scope.`
              : `I agree to EduCraft's terms: ${variablePrice ? "a" : `${service.downpaymentPercentage}%`} downpayment to begin, balance on approval, and up to 3 rounds of revisions within scope.`}
        </span>
      </label>
      {errors.agreeTerms ? <p className="text-xs text-danger">{errors.agreeTerms.message as string}</p> : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="max-w-[60%] text-right text-foreground">{value || "—"}</dd>
    </div>
  );
}
