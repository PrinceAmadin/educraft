import { PricingModel, ServiceCategory } from "@prisma/client";

/**
 * The EduCraft service catalogue — the single source for both `prisma/seed.ts`
 * and `scripts/sync-service-catalogue.ts`.
 *
 * Prices and the order below follow the founder's price list,
 * EduCraft_Price_List.docx (Sept 2026), section by section:
 *
 *   Section A  Final year services: 1. Final Year Report, 2. Final Year Combo
 *              (express delivery +₦5,000)
 *   Section B  General academic services: PowerPoint slides, IT report /
 *              seminar, academic writing, letter writing, proofreading and
 *              formatting (express delivery +₦2,000)
 *
 * The list's order is the display order (the sync writes each service's
 * position as its sortOrder). Ranges ("₦5,000 – ₦10,000") are stored as
 * VARIABLE from the lower figure, with the full range in the description;
 * percentage-priced editing carries its rate in the description.
 *
 * Not on the list but kept: the chapter-based final year report
 * (FYP-CHAPTERS), priced from the full report's own prices.
 */

export type CatalogueService = {
  serviceCode: string;
  serviceName: string;
  category: ServiceCategory;
  basePrice: number;
  pricingModel?: PricingModel;
  intakeFormTemplate: string;
  estimatedDays: number;
  description?: string;
  expressDeliverySurcharge?: number;
  variants?: { name: string; priceAddon: number }[];
  /** Share paid to start (45 when left out). The topic package is paid in one go. */
  downpaymentPercentage?: number;
};

export const EXPRESS_GENERAL = 2000;
export const EXPRESS_FINAL_YEAR = 5000;

export const SERVICE_CATALOGUE: CatalogueService[] = [
  // ── Section A.1: Final year report ──
  {
    serviceCode: "PPT-FYP",
    serviceName: "Defence Slides",
    category: ServiceCategory.DESIGN,
    basePrice: 13000,
    intakeFormTemplate: "design_presentation",
    estimatedDays: 5,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    // Defence slides for a master's dissertation or a PhD thesis (Presentation arm, 7 Dec 2026).
    // The undergraduate price until the founder changes it (founder, 7 Dec 2026).
    serviceCode: "PPT-PG",
    serviceName: "Postgraduate Defence Slides",
    category: ServiceCategory.DESIGN,
    basePrice: 15000,
    intakeFormTemplate: "design_presentation",
    estimatedDays: 5,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    // The topic package (founder, 7 Dec 2026): three researched topics, then the
    // page the supervisor approves. Priced low for students who have never heard
    // of us; the whole fee is a deposit, credited to the project within 60 days
    // (src/lib/topics/rules.ts). Paid in one go, so no balance leg.
    // Apply only on his word: npm run catalogue:sync -- --only=TOPIC --apply
    serviceCode: "TOPIC",
    serviceName: "Project Topic + Approval Page",
    category: ServiceCategory.ACADEMIC,
    basePrice: 2500,
    intakeFormTemplate: "academic_topic",
    estimatedDays: 2,
    description:
      "Three researched topics for your department, then the page your supervisor approves: your aim, objectives and research questions. The fee comes off your project when you start it.",
    downpaymentPercentage: 100,
  },
  {
    serviceCode: "FYP-PROP",
    serviceName: "Final Year Project (Proposal Only)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 20000,
    intakeFormTemplate: "academic_fyp_proposal",
    estimatedDays: 7,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "FYP-FULL",
    serviceName: "Final Year Project (Full)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 75000,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 30,
    description: "Full 5-chapter final year project report.",
    expressDeliverySurcharge: 10000,
    variants: [{ name: "With Data Analysis", priceAddon: 20000 }],
  },
  {
    serviceCode: "ENT-PROJ",
    serviceName: "ENT Project Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 30000,
    intakeFormTemplate: "academic_termpaper",
    estimatedDays: 7,
    description: "Entrepreneurship (ENT) project report.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "SEM",
    serviceName: "Seminar Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 35000,
    intakeFormTemplate: "academic_seminar",
    estimatedDays: 10,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "PUB",
    serviceName: "Publication Paper",
    category: ServiceCategory.ACADEMIC,
    // The first paper. Each further paper from the same report costs less
    // (₦17,000 · ₦15,000 · ₦13,000) — the ladder is in
    // `src/lib/publication-pricing.ts`, and the variant's addon below is the
    // PER-PAPER premium when EduCraft did not write the source report.
    basePrice: 20000,
    intakeFormTemplate: "academic_publication",
    estimatedDays: 14,
    description: "A journal or conference paper written from a finished research report, delivered as a submission-ready manuscript. Several papers can come from one report, and each paper after the first costs less.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "From a report EduCraft did not write", priceAddon: 5000 }],
  },

  // ── Section A.2: Final year combo ──
  {
    serviceCode: "FYP-CH4",
    serviceName: "Final Year Project (Chapter 4 Only)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 26500,
    intakeFormTemplate: "academic_fyp_chapter",
    estimatedDays: 7,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 7000 }],
  },
  {
    serviceCode: "COMBO-PR",
    serviceName: "Proposal + Report (without DA)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 92000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 28,
    expressDeliverySurcharge: 10000,
  },
  {
    serviceCode: "COMBO-PR-DA",
    serviceName: "Proposal + Report (with DA)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 112000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 28,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "COMBO-RS",
    serviceName: "Report (without DA) + Slides",
    category: ServiceCategory.ACADEMIC,
    basePrice: 85000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 25,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "COMBO-RS-DA",
    serviceName: "Report (with DA) + Slides",
    category: ServiceCategory.ACADEMIC,
    basePrice: 105000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 25,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "COMBO-PRDS",
    serviceName: "Proposal + DA Report + Slides",
    category: ServiceCategory.ACADEMIC,
    basePrice: 125000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 30,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },
  {
    serviceCode: "COMBO-PFRS",
    serviceName: "Proposal + Full Report + Slides",
    category: ServiceCategory.ACADEMIC,
    basePrice: 105000,
    intakeFormTemplate: "academic_fyp_combo",
    estimatedDays: 30,
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
  },

  // ── Chapter-based final year reports (not on the price list; kept) ──
  // Priced per chapter as a share of the full report (see src/lib/chapter-pricing.ts).
  // basePrice is the full report without data analysis; the option is the same
  // report with it. The public price is worked out from the chapters picked.
  {
    serviceCode: "FYP-CHAPTERS",
    serviceName: "Final Year Project (Chapter-based)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 75000,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 14,
    description:
      "Order only the chapters you need. Chapter 1: 12%, Chapter 2: 18%, Chapter 3: 30%, Chapter 4: 35%, Chapter 5: 5% of the full report price.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 20000 }],
  },

  // ── Section B.1: PowerPoint slides ──
  {
    serviceCode: "PPT-DESIGN",
    serviceName: "PowerPoint (Design Only)",
    category: ServiceCategory.DESIGN,
    basePrice: 8000,
    intakeFormTemplate: "design_presentation",
    estimatedDays: 3,
    description: "You provide the content, we design the slides.",
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "PPT-FULL",
    serviceName: "PowerPoint (Design + Content)",
    category: ServiceCategory.DESIGN,
    basePrice: 10000,
    intakeFormTemplate: "design_presentation",
    estimatedDays: 4,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },

  // ── Section B.2: IT report / seminar ──
  {
    serviceCode: "EDIT-IT",
    serviceName: "Editing (Existing IT / Seminar Report)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 8000,
    intakeFormTemplate: "editing",
    estimatedDays: 4,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "IT-3M",
    serviceName: "IT Report (1–3 Months)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 15000,
    intakeFormTemplate: "academic_it",
    estimatedDays: 7,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "IT-6M",
    serviceName: "IT Report (4–6 Months)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 20000,
    intakeFormTemplate: "academic_it",
    estimatedDays: 10,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "IT-PPT",
    serviceName: "PowerPoint + IT / Seminar Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 28000,
    intakeFormTemplate: "academic_it",
    estimatedDays: 10,
    description: "The written IT or seminar report together with its presentation slides.",
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },

  // ── Section B.3: Academic writing ──
  {
    serviceCode: "ASSIGN",
    serviceName: "Assignment-Based Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 5000,
    pricingModel: PricingModel.VARIABLE,
    intakeFormTemplate: "academic_termpaper",
    estimatedDays: 5,
    description: "₦5,000–₦10,000 depending on length and depth.",
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "TERM",
    serviceName: "Term Paper",
    category: ServiceCategory.ACADEMIC,
    basePrice: 15000,
    intakeFormTemplate: "academic_termpaper",
    estimatedDays: 7,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "MINI",
    serviceName: "Mini Project Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 15000,
    intakeFormTemplate: "academic_mini",
    estimatedDays: 10,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "BIZ-PROP",
    serviceName: "ENT Business Proposal / Feasibility Report",
    category: ServiceCategory.ACADEMIC,
    basePrice: 30000,
    // Its own form since 8 Dec 2026: the business idea first, then what the report is built from.
    intakeFormTemplate: "academic_ent",
    estimatedDays: 7,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "CASE",
    serviceName: "Case Study Analysis",
    category: ServiceCategory.ACADEMIC,
    basePrice: 31500,
    intakeFormTemplate: "academic_casestudy",
    estimatedDays: 10,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    // A master's dissertation: ₦120,000 flat (founder, 26 Nov 2026). Priced for the work, not the
    // title — the base covers writing the report from research and results the student supplies,
    // and data analysis is the separate option below. 150-200 pages of written chapters.
    serviceCode: "THESIS",
    serviceName: "Master's Dissertation",
    category: ServiceCategory.ACADEMIC,
    basePrice: 120000,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 45,
    description: "A master's dissertation written from your research and results, 150-200 pages.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 40000 }],
  },
  {
    // Quote-only from 26 Nov 2026; a definite price from 8 Dec 2026 (founder).
    serviceCode: "PHD-THESIS",
    serviceName: "PhD Thesis",
    category: ServiceCategory.ACADEMIC,
    // A definite price since 8 Dec 2026 (founder): ₦200,000, ₦260,000 with data analysis.
    basePrice: 200000,
    pricingModel: PricingModel.FIXED,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 90,
    description: "A doctoral thesis written from your research and results, 250-400 pages.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 60000 }],
  },
  {
    // Chapter-based master's (founder, 8 Dec 2026): each chapter a share of the full
    // dissertation's price (src/lib/chapter-pricing.ts), SAME_AS THESIS in the price rules.
    serviceCode: "THESIS-CHAPTERS",
    serviceName: "Master's Dissertation (Chapter-based)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 120000,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 30,
    description:
      "Order only the chapters you need. Chapter 1: 12%, Chapter 2: 18%, Chapter 3: 30%, Chapter 4: 35%, Chapter 5: 5% of the full dissertation price.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 40000 }],
  },
  {
    // Chapter-based PhD: SIX chapters, so its shares are a PROPOSAL awaiting the founder
    // (PHD_CHAPTER_SHARES). Not applied until he confirms: never --only it before then.
    serviceCode: "PHD-CHAPTERS",
    serviceName: "PhD Thesis (Chapter-based)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 200000,
    intakeFormTemplate: "academic_fyp",
    estimatedDays: 60,
    description: "Order only the chapters you need, each a fixed share of the full thesis price.",
    expressDeliverySurcharge: EXPRESS_FINAL_YEAR,
    variants: [{ name: "With Data Analysis", priceAddon: 60000 }],
  },

  // ── Section B.4: Letter writing ──
  {
    serviceCode: "LTR-INF",
    serviceName: "Informal Letter",
    category: ServiceCategory.ACADEMIC,
    basePrice: 5000,
    intakeFormTemplate: "letter",
    estimatedDays: 2,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "LTR-APP",
    serviceName: "Application / Cover Letter",
    category: ServiceCategory.ACADEMIC,
    basePrice: 5000,
    intakeFormTemplate: "letter",
    estimatedDays: 2,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "LTR-FORM",
    serviceName: "Formal Letter",
    category: ServiceCategory.ACADEMIC,
    basePrice: 8000,
    intakeFormTemplate: "letter",
    estimatedDays: 2,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "ESSAY",
    serviceName: "Essay Writing (Any Kind)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 10000,
    intakeFormTemplate: "academic_essay",
    estimatedDays: 5,
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },

  // ── Section B.5: Proofreading & formatting ──
  {
    serviceCode: "EDIT-LG",
    serviceName: "Editing & Formatting (50+ pages)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 0,
    pricingModel: PricingModel.VARIABLE,
    intakeFormTemplate: "editing",
    estimatedDays: 6,
    description: "Priced at 25% of the original project cost.",
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },
  {
    serviceCode: "EDIT-SM",
    serviceName: "Editing & Formatting (under 50 pages)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 0,
    pricingModel: PricingModel.VARIABLE,
    intakeFormTemplate: "editing",
    estimatedDays: 4,
    description: "Priced at 20% of the original project cost.",
    expressDeliverySurcharge: EXPRESS_GENERAL,
  },

  // ── Formatting arm (11 Dec 2026): per page of 250 words, counted from the client's file ──
  // basePrice is the RATE PER PAGE (src/lib/formatting/rules.ts). Two tiers on one production
  // line: Formatting never changes the student's words; Editing & Formatting also edits them.
  {
    serviceCode: "FMT-UG",
    serviceName: "Formatting (Undergraduate)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 100,
    intakeFormTemplate: "formatting",
    estimatedDays: 3,
    description: "Your project laid out exactly the way your department expects. Your words stay as you wrote them. Priced per page of 250 words.",
  },
  {
    serviceCode: "FMT-PG",
    serviceName: "Formatting (Postgraduate)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 150,
    intakeFormTemplate: "formatting",
    estimatedDays: 4,
    description: "Your dissertation or thesis laid out exactly the way your school expects. Your words stay as you wrote them. Priced per page of 250 words.",
  },
  {
    serviceCode: "EDFMT-UG",
    serviceName: "Editing & Formatting (Undergraduate)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 150,
    intakeFormTemplate: "formatting",
    estimatedDays: 6,
    description: "Everything in Formatting, and we fix the writing, check your citations and make it pass our full quality check. Priced per page of 250 words.",
  },
  {
    serviceCode: "EDFMT-PG",
    serviceName: "Editing & Formatting (Postgraduate)",
    category: ServiceCategory.ACADEMIC,
    basePrice: 250,
    intakeFormTemplate: "formatting",
    estimatedDays: 8,
    description: "Everything in Formatting, and we fix the writing, check your citations and make it pass our full quality check. Priced per page of 250 words.",
  },
];

/**
 * Services that are not on the price list. The sync deactivates them — it
 * never deletes, because existing projects reference them.
 *
 *   DATA     Data Analysis Only — not offered on its own
 *   FORMAT   Formatting Only (₦5,000) — formatting is priced as a percentage,
 *            which EDIT-SM / EDIT-LG already cover
 *   GD-FLY   Graphic Design (Flyer) — not offered
 *   WATERMARK, WM-COMPLEX, WM-MARKS, PDF-MOD, PDF-WORD, IMG-WORD, DIAGRAM, UML
 *            Documents & diagrams — not offered (founder, Sept 2026)
 *   CV, PROFILE
 *            CV / Resume and Professional Profile — switched off (founder,
 *            27 Sept 2026: not on EduCraft_Price_List.docx)
 *   EDIT-FYP-SM, EDIT-FYP-LG
 *            Final year editing at 10% / 15% — switched off (same decision)
 */
export const RETIRED_SERVICE_CODES = [
  // Specialising on final-year, ENT, seminar, publication and postgraduate work
  // (founder, 26 Nov 2026). Deactivated, never deleted: existing projects point at them.
  // Note IT-PPT and EDIT-IT also covered SEMINAR reports, so the seminar-slides and
  // seminar-editing routes go with them; SEM remains the seminar service.
  "IT-3M",
  "IT-6M",
  "IT-PPT",
  "EDIT-IT",
  "TERM",
  "ASSIGN",
  "MINI",
  "ESSAY",
  "CASE",
  "LTR-INF",
  "LTR-APP",
  "LTR-FORM",

  "DATA",
  "FORMAT",
  "GD-FLY",
  "WATERMARK",
  "WM-COMPLEX",
  "WM-MARKS",
  "PDF-MOD",
  "PDF-WORD",
  "IMG-WORD",
  "DIAGRAM",
  "UML",
  "CV",
  "PROFILE",
  "EDIT-FYP-SM",
  "EDIT-FYP-LG",
  // Replaced by the per-page formatting arm (founder, 11 Dec 2026): FMT-UG/PG and EDFMT-UG/PG.
  // Old projects keep pointing at them.
  "EDIT-SM",
  "EDIT-LG",

  // The cart replaced the combos (founder, 8 Dec 2026): ticking a report and its
  // slides together saves the same amount, per extra service. Existing combo
  // projects keep their rows; deliverables.ts still reads them.
  "COMBO-PR",
  "COMBO-PR-DA",
  "COMBO-RS",
  "COMBO-RS-DA",
  "COMBO-PRDS",
  "COMBO-PFRS",
  // Turned off (founder, 8 Dec 2026): defence slides are PPT-FYP / PPT-PG.
  "PPT-FULL",
  // Merged into BIZ-PROP, "ENT Business Proposal / Feasibility Report" (founder,
  // 8 Dec 2026): one ENT service; its form asks which cover wording to use.
  "ENT-PROJ",
] as const;
