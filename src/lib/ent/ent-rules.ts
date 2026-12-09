/**
 * The ENT arm's rules, in one pure module: no database, no Claude, no docx. `npm run check:ent`
 * reads every function here.
 *
 *   the brief      what the order says (the intake keys the ENT form saves), with what is missing
 *   the sections   the founder's FEASIBILITY REPORT TEMPLATE, heading by heading, in four parts
 *   the inputs     the one structured call: Claude proposes the business's inputs, never a total
 *   the prompts    every sentence HQ adds to the founder's template (ENT_TEXT)
 *   the tables     placed by code where the writer marks them, or at the end of their section
 *   the checks     sections, tables placed, tables add up, every naira figure traced, words agree
 *
 * The template itself (prompts/ent/FEASIBILITY REPORT TEMPLATE.docx) is never edited: HQ's own
 * text lives here.
 */

import { ENT_FUNDING_SOURCES, entCoverLine } from "@/lib/ent-intake";
import { untracedNumbers } from "@/lib/publication/paper-rules";
import { scanChapterVoice } from "@/lib/screening/final-practical";
import {
  ENT_YEARS,
  computeEntModel,
  modelNumbersText,
  naira,
  nairaBoth,
  nairaInWords,
  tableSumProblems,
  type EntFundingKind,
  type EntInputs,
  type EntModel,
  type EntTable,
  type EntTableId,
} from "./finance";

/** The two ENT service codes: BIZ-PROP, and ENT-PROJ for orders placed before the two were merged. */
export const ENT_SERVICE_CODES = ["BIZ-PROP", "ENT-PROJ"] as const;

export function isEntService(code: string | null | undefined): boolean {
  return (ENT_SERVICE_CODES as readonly string[]).includes(code ?? "");
}

// ─── The brief ───────────────────────────────────────────────────────────────

export interface EntBrief {
  coverWording: "PROPOSAL" | "FEASIBILITY";
  businessName: string;
  idea: string;
  offer: string | null;
  city: string | null;
  /** A capital or grant figure the student gave: the totals must equal it. */
  capital: number | null;
  fundingSources: string[];
  partners: string | null;
  prices: string | null;
  studentName: string;
  matricNumber: string;
  department: string;
  faculty: string | null;
  university: string;
  instructions: string | null;
}

/** The pieces the COO can fill in on the tab when an order lacks them. Never guessed. */
export const ENT_BRIEF_FIELDS = {
  coverWording: "On the cover: business proposal or feasibility report",
  businessName: "The business name",
  idea: "The business idea",
  matricNumber: "The student's matric number",
  studentName: "The student's name",
  department: "The student's department",
  university: "The student's university",
} as const;
export type EntBriefField = keyof typeof ENT_BRIEF_FIELDS;

export interface EntBriefProject {
  projectTitle: string | null;
  specialInstructions: string | null;
  matricNumber: string | null;
  additionalData: unknown;
  client: { fullName: string | null; department: string | null; faculty: string | null; university: { name: string } | null };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

function coverWordingOf(v: unknown): EntBrief["coverWording"] | null {
  const s = str(v)?.toUpperCase();
  if (s === "PROPOSAL" || s === "BUSINESS PROPOSAL") return "PROPOSAL";
  if (s === "FEASIBILITY" || s === "FEASIBILITY REPORT") return "FEASIBILITY";
  return null;
}

/** "2,500,000", "₦2.5m" and 2500000 all read as 2500000; anything else is no capital. */
export function capitalOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  const s = str(v);
  if (!s) return null;
  const m = /^₦?\s*([\d,]+(?:\.\d+)?)\s*(m|million|k|thousand)?\s*$/i.exec(s.replace(/naira/i, "").trim());
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ""));
  const unit = m[2]?.toLowerCase();
  if (unit === "m" || unit === "million") n *= 1_000_000;
  if (unit === "k" || unit === "thousand") n *= 1_000;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * The brief from the order, and what is missing. An old order (placed before the ENT form asked
 * for these) falls back to its title and instructions for the idea; a name, a matric number or a
 * business name is never made up: it is listed as missing for the COO to fill in.
 */
export function readEntBrief(p: EntBriefProject): { brief: EntBrief; missing: EntBriefField[] } {
  const d = (p.additionalData && typeof p.additionalData === "object" ? p.additionalData : {}) as Record<string, unknown>;
  const fallbackIdea = [str(p.projectTitle), str(p.specialInstructions)].filter(Boolean).join(". ");
  const funding = Array.isArray(d.entFundingSources) ? d.entFundingSources.map(str).filter((x): x is string => Boolean(x)) : [];
  const brief: EntBrief = {
    coverWording: coverWordingOf(d.entCoverWording) ?? "PROPOSAL",
    businessName: str(d.businessName) ?? "",
    idea: str(d.businessIdea) ?? fallbackIdea,
    offer: str(d.businessOffer),
    city: str(d.businessCity),
    capital: capitalOf(d.entCapital),
    fundingSources: funding,
    partners: str(d.entPartners),
    prices: str(d.entPrices),
    studentName: str(p.client.fullName) ?? "",
    matricNumber: str(p.matricNumber) ?? str(d.matricNumber) ?? "",
    department: str(p.client.department) ?? "",
    faculty: str(p.client.faculty),
    university: str(p.client.university?.name) ?? "",
    instructions: str(p.specialInstructions),
  };
  const missing: EntBriefField[] = [];
  if (!coverWordingOf(d.entCoverWording)) missing.push("coverWording");
  if (!brief.businessName) missing.push("businessName");
  if (!brief.idea) missing.push("idea");
  if (!brief.matricNumber) missing.push("matricNumber");
  if (!brief.studentName) missing.push("studentName");
  if (!brief.department) missing.push("department");
  if (!brief.university) missing.push("university");
  return { brief, missing };
}

// ─── The cover ───────────────────────────────────────────────────────────────

const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];

/** "Department of Civil Engineering" whether the record says "Civil Engineering" or the whole name. */
function departmentLine(department: string): string {
  const d = department.trim();
  return (/^department\b/i.test(d) ? d : `Department of ${d}`).toUpperCase();
}

/**
 * The cover, line by line, exactly as the founder's samples set it (AgroRoute, ConXtruct, Switchly):
 *   A BUSINESS PROPOSAL / ON / NAME: SUBTITLE / PREPARED BY / NAME / (MATRIC) / DEPARTMENT / UNIVERSITY / MONTH, YEAR
 * The first two lines come from the order's cover wording ("A BUSINESS PROPOSAL ON").
 */
export function entCoverLines(brief: Pick<EntBrief, "coverWording" | "businessName" | "studentName" | "matricNumber" | "department" | "university">, subtitle: string, date: Date): string[] {
  const first = entCoverLine(brief.coverWording).replace(/\s+ON$/i, "");
  const title = subtitle.trim() ? `${brief.businessName.trim()}: ${subtitle.trim()}` : brief.businessName.trim();
  return [
    first.toUpperCase(),
    "ON",
    title.toUpperCase(),
    "PREPARED BY",
    brief.studentName.trim().toUpperCase(),
    `(${brief.matricNumber.trim().toUpperCase()})`,
    departmentLine(brief.department),
    brief.university.trim().toUpperCase(),
    `${MONTHS[date.getMonth()]}, ${date.getFullYear()}`,
  ];
}

// ─── The template, section by section ────────────────────────────────────────

export interface EntSection {
  /** "ES", "1.0", "1.1", … "CONCLUSION". */
  code: string;
  /** The heading as printed, upper case: "1.1 PROBLEM DEFINITION". */
  heading: string;
  /** 1 = a main heading (1.0, the summary, the conclusion); 2 = a numbered subsection. */
  level: 1 | 2;
  /** About how many words of prose, tables not counted. */
  words: number;
  /** The tables placed in this section, in order. */
  tables: EntTableId[];
}

const s = (code: string, title: string, level: 1 | 2, words: number, tables: EntTableId[] = []): EntSection => ({
  code,
  heading: code === "ES" || code === "CONCLUSION" ? title : `${code} ${title}`,
  level,
  words,
  tables,
});

/** The founder's template, heading for heading (prompts/ent/FEASIBILITY REPORT TEMPLATE.docx). */
export const ENT_SECTIONS: EntSection[] = [
  s("ES", "EXECUTIVE SUMMARY", 1, 380),
  s("1.0", "BACKGROUND", 1, 320),
  s("1.1", "PROBLEM DEFINITION", 2, 280),
  s("1.2", "PRODUCT/SERVICE DESCRIPTION", 2, 320, ["prices"]),
  s("1.3", "ECONOMIES OF BUSINESS", 2, 230),
  s("1.4", "OBJECTIVES (YEAR 1 TO YEAR 5)", 2, 280),
  s("2.0", "FINANCIAL REQUIREMENTS", 1, 70),
  s("2.1", "TOTAL CAPITAL REQUIREMENT", 2, 180, ["capital"]),
  s("2.2", "SOURCES OF FUNDS", 2, 170, ["funding"]),
  s("2.3", "WORKING CAPITAL REQUIREMENTS", 2, 190, ["workingCapital"]),
  s("3.0", "DEMAND AND SUPPLY ANALYSIS", 1, 70),
  s("3.1", "MARKET POTENTIAL", 2, 260),
  s("3.2", "QUANTITY SUPPLY", 2, 230),
  s("3.3", "DEMAND SCHEDULE AND MARKET SHARE", 2, 180, ["demand"]),
  s("4.0", "PERSONNEL REQUIREMENTS", 1, 70),
  s("4.1", "STAFF STRENGTH", 2, 130, ["staff"]),
  s("4.2", "KEY ROLES AND JOB SPECIFICATIONS", 2, 360),
  s("5.0", "PRODUCTION REQUIREMENTS", 1, 70),
  s("5.1", "EQUIPMENT AND INFRASTRUCTURE", 2, 250),
  s("5.2", "SCALE OF OPERATION", 2, 160),
  s("5.3", "INSTALLED CAPACITY", 2, 160, ["capacity"]),
  s("6.0", "FINANCIAL PROJECTIONS", 1, 70),
  s("6.1", "INCOME STATEMENT SUMMARY", 2, 220, ["income"]),
  s("6.2", "BALANCE SHEET", 2, 170, ["balance"]),
  s("7.0", "LEGAL REQUIREMENTS", 1, 320),
  s("8.0", "SOCIAL AND ENVIRONMENTAL IMPACT", 1, 60),
  s("8.1", "SOCIAL RESPONSIBILITY", 2, 200),
  s("8.2", "ENVIRONMENTAL STEWARDSHIP", 2, 190),
  s("9.0", "INFORMATION AND TECHNOLOGY", 1, 260),
  s("CONCLUSION", "CONCLUSION", 1, 260),
];

/** The founder's samples run 4,000 to 7,700 words. */
export const ENT_WORDS = { min: 4000, max: 7700, hardMin: 3000, hardMax: 9000 } as const;

/** Four parts, each one streamed call: the opening, the money and the market, people to projections, the rest. */
export const ENT_PART_STARTS = ["ES", "2.0", "4.0", "7.0"] as const;

export function entParts(): EntSection[][] {
  const parts: EntSection[][] = [];
  for (const sec of ENT_SECTIONS) {
    if ((ENT_PART_STARTS as readonly string[]).includes(sec.code)) parts.push([]);
    parts[parts.length - 1].push(sec);
  }
  return parts;
}

/** Room for the part's words and the model's thinking; a retry gets more. */
export function entPartMaxTokens(words: number, failures: number): number {
  return Math.min(32_000, Math.round(words * 2.2 + 8_000) * (failures > 0 ? 1.5 : 1));
}

/** Table numbers by chapter: the capital table is Table 2.1, the balance sheet Table 6.2. */
export function tableLabels(): Map<EntTableId, string> {
  const out = new Map<EntTableId, string>();
  const perChapter = new Map<string, number>();
  for (const sec of ENT_SECTIONS) {
    const chapter = sec.code.split(".")[0];
    for (const t of sec.tables) {
      const n = (perChapter.get(chapter) ?? 0) + 1;
      perChapter.set(chapter, n);
      out.set(t, `${chapter}.${n}`);
    }
  }
  return out;
}

// ─── Claude's inputs: one structured call ────────────────────────────────────

const nums = (description: string) => ({ type: "array", items: { type: "number" }, minItems: ENT_YEARS, maxItems: ENT_YEARS, description });

export const ENT_INPUTS_TOOL = {
  name: "record_business_inputs",
  description: "Record the business's inputs: what it buys to start, how it is funded, what it sells and at what price, how many it sells each year, its staff and its running costs. Give inputs only: HQ computes every total and every table from them.",
  input_schema: {
    type: "object",
    required: ["subtitle", "capitalItems", "funding", "streams", "priceGrowthPct", "cogsPct", "staff", "salaryGrowthPct", "runningCosts", "costGrowthPct", "market", "capacity", "scale", "workingCapitalMonths", "notes"],
    properties: {
      subtitle: { type: "string", description: "The cover subtitle after the business name, in Title Case, at most 14 words: what the business is, e.g. 'A Business to Business Farm to Retail Logistics Enterprise'." },
      capitalItems: {
        type: "array",
        minItems: 4,
        maxItems: 14,
        description: "Every item of the start-up capital, with its cost in naira. Include at least one WORKING_CAPITAL item (cash kept to run on).",
        items: {
          type: "object",
          required: ["item", "description", "amount", "kind", "usefulLifeYears"],
          properties: {
            item: { type: "string" },
            description: { type: "string", description: "A few words: what exactly is bought." },
            amount: { type: "number", description: "Naira, a whole number." },
            kind: { type: "string", enum: ["ASSET", "STARTUP", "WORKING_CAPITAL"], description: "ASSET is equipment or a vehicle (depreciated); STARTUP is spent before or at launch (registration, branding, deposit, launch marketing); WORKING_CAPITAL is cash kept to run on." },
            usefulLifeYears: { type: ["number", "null"], description: "For an ASSET, its life in years (3 to 10); null otherwise." },
          },
        },
      },
      funding: {
        type: "array",
        minItems: 1,
        maxItems: 5,
        items: {
          type: "object",
          required: ["source", "kind", "sharePct", "interestRatePct", "tenorYears"],
          properties: {
            source: { type: "string", description: "The source's name, exactly as the brief lists it when it lists any." },
            kind: { type: "string", enum: ["GRANT", "EQUITY", "LOAN"] },
            sharePct: { type: "number", description: "Share of the capital, in percent. The shares total 100." },
            interestRatePct: { type: ["number", "null"], description: "A loan's yearly rate; null otherwise." },
            tenorYears: { type: ["number", "null"], description: "A loan's term in years; null otherwise." },
          },
        },
      },
      streams: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        description: "What the business sells. The FIRST stream is the main one; installed capacity is counted in its unit.",
        items: {
          type: "object",
          required: ["name", "unit", "unitPrice", "unitsPerYear"],
          properties: {
            name: { type: "string" },
            unit: { type: "string", description: "One sale: 'delivery', 'crate', 'monthly subscription', 'repair job'." },
            unitPrice: { type: "number", description: "Year 1 price of one unit, naira." },
            unitsPerYear: nums("Units sold in Years 1 to 5."),
          },
        },
      },
      priceGrowthPct: { type: "number", description: "Yearly price rise, percent (0 to 30)." },
      cogsPct: { type: "number", description: "Cost of goods sold as a percent of revenue (materials, stock, direct costs), 0 to 85." },
      staff: {
        type: "array",
        minItems: 2,
        maxItems: 16,
        items: {
          type: "object",
          required: ["role", "duties", "headcount", "monthlySalary"],
          properties: {
            role: { type: "string" },
            duties: { type: "string", description: "One sentence." },
            headcount: nums("People in this role in Years 1 to 5 (0 before the role exists)."),
            monthlySalary: { type: "number", description: "Year 1 monthly pay of one person, naira." },
          },
        },
      },
      salaryGrowthPct: { type: "number", description: "Yearly pay rise, percent (0 to 30)." },
      runningCosts: {
        type: "array",
        minItems: 2,
        maxItems: 12,
        description: "Monthly running costs other than salaries and cost of goods sold: rent, power, fuel, data, marketing, maintenance, insurance.",
        items: { type: "object", required: ["item", "monthly"], properties: { item: { type: "string" }, monthly: { type: "number", description: "Year 1, naira a month." } } },
      },
      costGrowthPct: { type: "number", description: "Yearly rise in running costs, percent (0 to 30)." },
      market: {
        type: "object",
        required: ["unit", "potentialYear1", "growthPct", "existingSupplyYear1", "supplyGrowthPct", "customersPerYear"],
        properties: {
          unit: { type: "string", description: "What the market is counted in: 'restaurants', 'households', 'students'." },
          potentialYear1: { type: "number", description: "Buyers in the target market (the city and reach in the brief) in Year 1." },
          growthPct: { type: "number" },
          existingSupplyYear1: { type: "number", description: "How many of those buyers competitors already serve in Year 1." },
          supplyGrowthPct: { type: "number" },
          customersPerYear: nums("Buyers this business serves in Years 1 to 5."),
        },
      },
      capacity: {
        type: "object",
        required: ["perYear", "basis"],
        properties: {
          perYear: { type: "number", description: "Most units of the MAIN stream the business can deliver in a year, as equipped. At least the Year 5 units." },
          basis: { type: "string", description: "How the figure is reached, e.g. '50 deliveries a day, 300 days'." },
        },
      },
      scale: { type: "string", enum: ["SMALL", "MEDIUM", "LARGE"] },
      workingCapitalMonths: { type: "number", description: "Months of outgoings the working capital table shows (usually 3)." },
      notes: { type: "array", items: { type: "string" }, description: "Assumptions a lecturer might ask about, one sentence each (at most 6)." },
    },
  },
} as const;

export interface CheckedInputs {
  inputs: EntInputs;
  notes: string[];
  /** Always refused. */
  hard: string[];
  /** Refused once, then accepted with a note. */
  soft: string[];
  model: EntModel | null;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** A funding source as the ENT form names it ("Bank loan"), and the kind it must be. */
const SOURCE_KINDS: Record<(typeof ENT_FUNDING_SOURCES)[number], EntFundingKind[]> = {
  "Personal savings": ["EQUITY"],
  Grant: ["GRANT"],
  "Bank loan": ["LOAN"],
  Investors: ["EQUITY"],
  "Family and friends": ["EQUITY", "LOAN", "GRANT"],
};

/**
 * Claude's inputs, checked. Hard faults are refused every time (a missing year, a negative price,
 * output above capacity, cash below zero); soft ones are refused once, then accepted with a note.
 * A capital total off the student's figure is refused once if it is more than 10% off; either way
 * the items are then fitted to it exactly by `computeEntModel`.
 */
export function validateEntInputs(raw: unknown, ctx: { capital: number | null; fundingSources: string[] }): CheckedInputs {
  const hard: string[] = [];
  const soft: string[] = [];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  const five = (v: unknown, what: string): number[] => {
    const a = arr(v).map(Number);
    if (a.length !== ENT_YEARS || a.some((x) => !Number.isFinite(x) || x < 0)) hard.push(`${what} needs ${ENT_YEARS} figures, none negative.`);
    return Array.from({ length: ENT_YEARS }, (_, i) => Math.max(0, Math.round(a[i] ?? 0)));
  };
  const rate = (v: unknown, what: string, max = 30): number => {
    if (!isNum(v) || v < 0 || v > max) {
      hard.push(`${what} must be between 0 and ${max} percent.`);
      return 0;
    }
    return v;
  };

  if (!nonEmpty(r.subtitle)) hard.push("The cover subtitle is empty.");
  else if (r.subtitle.split(/\s+/).length > 16) soft.push("The cover subtitle is longer than 14 words.");

  const capitalItems = arr(r.capitalItems).map((c: any) => ({
    item: String(c?.item ?? "").trim(),
    description: String(c?.description ?? "").trim(),
    amount: Math.round(Number(c?.amount)),
    kind: c?.kind,
    usefulLifeYears: c?.usefulLifeYears == null ? null : Number(c.usefulLifeYears),
  }));
  if (capitalItems.length < 4) hard.push("List at least four capital items.");
  capitalItems.forEach((c, i) => {
    if (!c.item) hard.push(`Capital item ${i + 1} has no name.`);
    if (!(c.amount > 0)) hard.push(`Capital item "${c.item || i + 1}" needs a cost above zero.`);
    if (!["ASSET", "STARTUP", "WORKING_CAPITAL"].includes(c.kind)) hard.push(`Capital item "${c.item}" needs a kind: ASSET, STARTUP or WORKING_CAPITAL.`);
    if (c.kind === "ASSET" && (c.usefulLifeYears == null || !(c.usefulLifeYears >= 1 && c.usefulLifeYears <= 20))) hard.push(`Asset "${c.item}" needs a useful life of 1 to 20 years.`);
  });
  if (!capitalItems.some((c) => c.kind === "WORKING_CAPITAL")) hard.push("Keep some of the capital as working capital (a WORKING_CAPITAL item).");
  const itemsTotal = capitalItems.reduce((a, c) => a + (c.amount > 0 ? c.amount : 0), 0);
  if (ctx.capital && itemsTotal > 0 && Math.abs(itemsTotal - ctx.capital) / ctx.capital > 0.1) {
    soft.push(`The capital items total ₦${naira(itemsTotal)}; the student's capital is ₦${naira(ctx.capital)}. Plan the items to total it.`);
  }

  const funding = arr(r.funding).map((f: any) => ({
    source: String(f?.source ?? "").trim(),
    kind: f?.kind,
    sharePct: Number(f?.sharePct),
    interestRatePct: f?.interestRatePct == null ? null : Number(f.interestRatePct),
    tenorYears: f?.tenorYears == null ? null : Number(f.tenorYears),
  }));
  if (!funding.length) hard.push("Name at least one source of funds.");
  funding.forEach((f) => {
    if (!f.source) hard.push("A source of funds has no name.");
    if (!["GRANT", "EQUITY", "LOAN"].includes(f.kind)) hard.push(`Source "${f.source}" needs a kind: GRANT, EQUITY or LOAN.`);
    if (!(f.sharePct > 0)) hard.push(`Source "${f.source}" needs a share above zero.`);
    if (f.kind === "LOAN" && !(isNum(f.interestRatePct) && f.interestRatePct >= 0 && f.interestRatePct <= 40 && isNum(f.tenorYears) && f.tenorYears >= 1 && f.tenorYears <= 10)) {
      hard.push(`Loan "${f.source}" needs a rate of 0 to 40 percent and a term of 1 to 10 years.`);
    }
  });
  const shareTotal = funding.reduce((a, f) => a + (f.sharePct > 0 ? f.sharePct : 0), 0);
  if (funding.length && Math.abs(shareTotal - 100) > 1) hard.push(`The funding shares total ${shareTotal}%, not 100%.`);
  if (ctx.fundingSources.length) {
    const given = ctx.fundingSources.map((x) => x.toLowerCase());
    for (const f of funding) {
      if (!given.includes(f.source.toLowerCase())) hard.push(`"${f.source}" is not one of the student's sources (${ctx.fundingSources.join(", ")}). Use their names exactly.`);
      const allowed = SOURCE_KINDS[ctx.fundingSources.find((x) => x.toLowerCase() === f.source.toLowerCase()) as keyof typeof SOURCE_KINDS];
      if (allowed && !allowed.includes(f.kind)) hard.push(`"${f.source}" must be recorded as ${allowed.join(" or ")}.`);
    }
    for (const g of ctx.fundingSources) if (!funding.some((f) => f.source.toLowerCase() === g.toLowerCase())) soft.push(`The student named "${g}" as a source of funds; use it.`);
  }

  const streams = arr(r.streams).map((x: any) => ({
    name: String(x?.name ?? "").trim(),
    unit: String(x?.unit ?? "").trim(),
    unitPrice: Number(x?.unitPrice),
    unitsPerYear: five(x?.unitsPerYear, `The units of "${x?.name ?? "a stream"}"`),
  }));
  if (!streams.length) hard.push("Name at least one product or service.");
  streams.forEach((x) => {
    if (!x.name || !x.unit) hard.push("Every product or service needs a name and a unit.");
    if (!(x.unitPrice > 0)) hard.push(`"${x.name}" needs a price above zero.`);
    if (!(x.unitsPerYear[0] > 0)) hard.push(`"${x.name}" sells nothing in Year 1.`);
  });

  const staff = arr(r.staff).map((x: any) => ({
    role: String(x?.role ?? "").trim(),
    duties: String(x?.duties ?? "").trim(),
    headcount: five(x?.headcount, `The headcount of "${x?.role ?? "a role"}"`),
    monthlySalary: Number(x?.monthlySalary),
  }));
  if (staff.length < 2) hard.push("List at least two staff roles.");
  staff.forEach((x) => {
    if (!x.role) hard.push("A staff role has no name.");
    if (!(x.monthlySalary >= 10_000 && x.monthlySalary <= 5_000_000)) hard.push(`"${x.role}" needs a monthly salary between ₦10,000 and ₦5,000,000.`);
  });
  if (staff.length && staff.every((x) => x.headcount[0] === 0)) hard.push("Nobody is employed in Year 1.");

  const runningCosts = arr(r.runningCosts).map((x: any) => ({ item: String(x?.item ?? "").trim(), monthly: Number(x?.monthly) }));
  if (runningCosts.length < 2) hard.push("List at least two running costs.");
  runningCosts.forEach((x) => {
    if (!x.item || !(x.monthly > 0)) hard.push(`Running cost "${x.item || "unnamed"}" needs a name and a monthly cost above zero.`);
  });

  const m = (r.market && typeof r.market === "object" ? r.market : {}) as Record<string, any>;
  const market = {
    unit: String(m.unit ?? "").trim() || "buyers",
    potentialYear1: Math.round(Number(m.potentialYear1)),
    growthPct: rate(m.growthPct, "Market growth"),
    existingSupplyYear1: Math.max(0, Math.round(Number(m.existingSupplyYear1) || 0)),
    supplyGrowthPct: rate(m.supplyGrowthPct, "Supply growth"),
    customersPerYear: five(m.customersPerYear, "Customers per year"),
  };
  if (!(market.potentialYear1 > 0)) hard.push("The market's size in Year 1 must be above zero.");

  const c = (r.capacity && typeof r.capacity === "object" ? r.capacity : {}) as Record<string, any>;
  const capacity = { perYear: Math.round(Number(c.perYear)), basis: String(c.basis ?? "").trim() };
  if (!(capacity.perYear > 0)) hard.push("Installed capacity must be above zero.");

  const inputs: EntInputs = {
    subtitle: nonEmpty(r.subtitle) ? r.subtitle.trim() : "",
    capitalItems: capitalItems as EntInputs["capitalItems"],
    funding: funding as EntInputs["funding"],
    streams,
    priceGrowthPct: rate(r.priceGrowthPct, "Price growth"),
    cogsPct: rate(r.cogsPct, "Cost of goods sold", 85),
    staff,
    salaryGrowthPct: rate(r.salaryGrowthPct, "Salary growth"),
    runningCosts,
    costGrowthPct: rate(r.costGrowthPct, "Running cost growth"),
    market,
    capacity,
    scale: ["SMALL", "MEDIUM", "LARGE"].includes(r.scale) ? r.scale : "SMALL",
    workingCapitalMonths: isNum(r.workingCapitalMonths) && r.workingCapitalMonths >= 1 && r.workingCapitalMonths <= 12 ? Math.round(r.workingCapitalMonths) : 3,
  };
  const notes = arr(r.notes).map((n) => String(n).trim()).filter(Boolean).slice(0, 6);

  let model: EntModel | null = null;
  if (!hard.length) {
    model = computeEntModel(inputs, { capital: ctx.capital });
    const main = inputs.streams[0];
    main.unitsPerYear.forEach((u, y) => {
      if (u > inputs.capacity.perYear) hard.push(`Year ${y + 1}: ${naira(u)} ${main.unit} planned, above the installed capacity of ${naira(inputs.capacity.perYear)}.`);
    });
    const demand = model.tables.find((t) => t.id === "demand")!;
    inputs.market.customersPerYear.forEach((cu, y) => {
      const d = Number(demand.rows[y][1].replace(/,/g, ""));
      if (cu > d) hard.push(`Year ${y + 1}: ${naira(cu)} customers is more than the whole market (${naira(d)}).`);
    });
    const negative = model.balance.cash.findIndex((x) => x < 0);
    if (negative >= 0) hard.push(`Cash falls to ₦${naira(model.balance.cash[negative])} by the end of Year ${negative + 1}. Keep more working capital, or plan costs the revenue can carry.`);
    model.marginPct.forEach((mp, y) => {
      if (mp > 60) hard.push(`A net margin of ${mp.toFixed(1)}% in Year ${y + 1} is not believable; check the prices, the volumes and the costs.`);
    });
    if (model.breakEvenYear === null) soft.push("The business makes no profit in any of the five years.");
    if (model.marginPct[0] < -150) soft.push(`Year 1 loses ${Math.abs(model.marginPct[0]).toFixed(0)}% of revenue; check the Year 1 volumes.`);
  }
  return { inputs, notes, hard, soft, model };
}

/** What blocks: hard faults always, soft ones only on the first try. */
export function blockingInputProblems(checked: CheckedInputs, refusals: number): string[] {
  return [...checked.hard, ...(refusals === 0 ? checked.soft : [])];
}

// ─── The prompts: every sentence HQ adds ─────────────────────────────────────

export const ENT_TEXT = {
  rules: `THE ENT REPORT: EDUCRAFT'S RULES (these override anything above that disagrees)

1. This is a student's business proposal (or feasibility report) for an entrepreneurship course, written in the founder's house style. Follow the template's headings exactly, in its order, numbered as it numbers them. Nothing else: no chapter pages, no certification, no table of contents, no references.
2. Voice: plain first person plural. "We buy from farm gates", "our van", "we expect". Short, direct sentences a lecturer reads in one pass. No "the researcher", no "this study seeks to", no marketing hype.
3. Never cite anything. No author names, no years in brackets, no "according to", no reference list. Do not quote statistics from any source (no national bureau, no World Bank, no percentages of Nigerians). Market sizes come from the business's own count and survey, stated as ours ("a walk round the city counted about 1,200 such businesses").
4. Money: every naira figure you write must be one of the figures HQ gives you in THE FIGURES block, written exactly as given (₦2,500,000, never "₦2.5 million", never a figure of your own). Headline figures (the total capital, Year 1 and Year 5 revenue, Year 1 and Year 5 net profit) are also written in words, in brackets, exactly as THE FIGURES gives them: ₦2,500,000 (Two Million, Five Hundred Thousand Naira).
5. Tables: HQ computes and places every table. Where a table belongs, write its marker alone on its own line, e.g. [TABLE: capital]. Never write a table, a pipe row or a list of figures yourself; describe what the table shows in prose around the marker.
6. Shared rules: the EduCraft voice and anti-AI rules below apply, EXCEPT where they ask for third person, citations or sources: this report uses "we" and cites nothing.`,

  outputFormat: `OUTPUT FORMAT
- A main heading on its own line: [H1] 1.0 BACKGROUND   (also [H1] EXECUTIVE SUMMARY and [H1] CONCLUSION)
- A numbered subsection: [H2] 1.1 PROBLEM DEFINITION
- Headings exactly as the template prints them, in capitals.
- Paragraphs separated by one blank line. A list as lines starting "- ". No bold, no italics, no markdown.
- Table markers alone on their line: [TABLE: prices], [TABLE: capital], [TABLE: funding], [TABLE: workingCapital], [TABLE: demand], [TABLE: staff], [TABLE: capacity], [TABLE: income], [TABLE: balance].
- Nothing before the first heading and nothing after the last: no notes to the reader.`,

  brief: (b: EntBrief) =>
    [
      "THE BRIEF (from the student's order)",
      `Cover: ${entCoverLine(b.coverWording)}`,
      `Business name: ${b.businessName}`,
      `The idea: ${b.idea}`,
      b.offer ? `What it sells and to whom: ${b.offer}` : null,
      b.city ? `Where it runs: ${b.city}` : null,
      b.capital ? `Capital: ₦${naira(b.capital)}. This is fixed: the capital items must total exactly this.` : "Capital: not given; plan a realistic student-scale start-up.",
      b.fundingSources.length ? `Sources of funds the student named: ${b.fundingSources.join(", ")}. Use these names exactly, and no others.` : null,
      b.partners ? `Partners: ${b.partners}` : null,
      b.prices ? `Prices the student has in mind: ${b.prices}` : null,
      `Student: ${b.studentName}, ${b.department}${b.faculty ? `, ${b.faculty}` : ""}, ${b.university}`,
      b.instructions ? `Instructions from the order: ${b.instructions}` : null,
    ]
      .filter(Boolean)
      .join("\n"),

  materialHeading: "THE STUDENT'S OWN MATERIAL (a lecturer's template, notes or pictures, as uploaded). Where it asks for something the template does not, follow it in the section it fits.",

  inputsInstruction: `Plan the business's numbers and record them with record_business_inputs. Give INPUTS only: what it buys to start and what each costs, how it is funded, what it sells and the Year 1 price, how many it sells in each of five years, what share of revenue goes on goods sold, the staff and their monthly pay, the monthly running costs, the market's size and the existing supply, and the installed capacity.
- Realistic for a Nigerian student start-up in the brief's city today: current local prices and wages, a modest first year, growth a lecturer believes.
- Year 1 should be modest; profit may come in Year 1 or later. Keep cash above zero in every year (working capital is the cushion).
- Capacity must cover the main stream's Year 5 units; customers never exceed the market.
- Do not compute totals or tables: HQ does that from your inputs.`,

  inputsRefused: (problems: string[]) => `Your last inputs were refused. Fix each of these and record them again:\n${problems.map((p) => `- ${p}`).join("\n")}`,

  partInstruction: (o: { part: number; parts: number; sections: EntSection[]; nudge: boolean }) =>
    [
      `Write part ${o.part} of ${o.parts}: exactly these sections, in this order, each under its heading:`,
      ...o.sections.map((sec) => `${sec.level === 1 ? "[H1]" : "[H2]"} ${sec.heading}  (about ${sec.words} words${sec.tables.length ? `; place ${sec.tables.map((t) => `[TABLE: ${t}]`).join(" and ")}` : ""})`),
      "Pick up from THE REPORT SO FAR without repeating it. Use THE FIGURES for every number.",
      o.nudge ? "The last attempt at this part was refused or cut off: write every section listed above, completely, and nothing else." : null,
    ]
      .filter(Boolean)
      .join("\n"),

  figures: (model: EntModel, inputs: EntInputs, labels: Map<EntTableId, string>) => {
    const t = (id: EntTableId) => model.tables.find((x) => x.id === id)!;
    const asText = (table: EntTable) => [`Table ${labels.get(table.id)}: ${table.caption}  [TABLE: ${table.id}]`, `| ${table.header.join(" | ")} |`, ...table.rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
    const lines = [
      "THE FIGURES (computed by HQ from the business's inputs; the only figures the report may use)",
      `Total capital: ${nairaBoth(model.capitalTotal)}`,
      `Year 1 revenue: ${nairaBoth(model.revenue[0])}; Year 5 revenue: ${nairaBoth(model.revenue[ENT_YEARS - 1])}`,
      `Year 1 net profit before tax: ${model.netProfit[0] < 0 ? `a loss of ${nairaBoth(-model.netProfit[0])}` : nairaBoth(model.netProfit[0])}; Year 5: ${nairaBoth(model.netProfit[ENT_YEARS - 1])}`,
      `First profitable year: ${model.breakEvenYear ? `Year ${model.breakEvenYear}` : "none in the five years"}. Capital paid back from profit and depreciation by: ${model.paybackYear ? `the end of Year ${model.paybackYear}` : "beyond Year 5"}.`,
      `Staff in Year 1: ${model.staffYear1}. One month of Year 1 outgoings: ₦${naira(model.monthlyOutgoingsYear1)}. Working capital kept: ₦${naira(model.workingCapitalReserve)}.`,
      `Scale: ${inputs.scale.toLowerCase()}. Installed capacity: ${naira(inputs.capacity.perYear)} ${inputs.streams[0]?.unit ?? "units"} a year (${inputs.capacity.basis}).`,
      `Yearly rises assumed: prices ${inputs.priceGrowthPct}%, pay ${inputs.salaryGrowthPct}%, running costs ${inputs.costGrowthPct}%; cost of goods sold ${inputs.cogsPct}% of revenue.`,
      "Staff duties: " + inputs.staff.map((x) => `${x.role}: ${x.duties}`).join(" "),
      "",
      ...[...labels.keys()].map((id) => asText(t(id))),
    ];
    return lines.join("\n");
  },

  sourceHeading: (label: string) => `THE STUDENT'S MATERIAL: ${label}`,
} as const;

// ─── The written text ────────────────────────────────────────────────────────

export function wordsIn(text: string): number {
  return (text.match(/[A-Za-z0-9₦][\w'’₦,.-]*/g) ?? []).length;
}

/** What the model wraps its text in: fences, markdown emphasis, a heading written with #. */
export function cleanPartText(text: string): string {
  return text
    .replace(/^```[a-z]*\s*$/gim, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,4}\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const HEADING_LINE = /^\[H([12])\]\s*(.+?)\s*$/;

function bare(h: string): string {
  return h.replace(/\s+/g, " ").trim().toUpperCase();
}

/** The headings a text has, in order, as written. */
export function headingsOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => HEADING_LINE.exec(l.trim()))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => bare(m[2]));
}

/** Why a written part is refused, or null: a heading missing or out of order, or far too short. */
export function partProblem(text: string, sections: EntSection[]): string | null {
  const got = headingsOf(text);
  const want = sections.map((sec) => bare(sec.heading));
  const missing = want.filter((h) => !got.includes(h));
  if (missing.length) return `The part is missing ${missing.join(", ")}.`;
  const order = want.map((h) => got.indexOf(h));
  if (order.some((x, i) => i > 0 && x < order[i - 1])) return "The part's headings are out of order.";
  const extra = got.filter((h) => !want.includes(h));
  if (extra.length) return `The part has headings it was not asked for: ${extra.join(", ")}.`;
  const target = sections.reduce((a, sec) => a + sec.words, 0);
  const words = wordsIn(text.replace(/^\[[^\]]*\].*$/gm, " "));
  if (words < target * 0.5) return `The part is ${words} words; about ${target} were asked for.`;
  return null;
}

const TABLE_MARKER = /^\s*\[TABLE:\s*([A-Za-z]+)\s*\]\s*$/;

/**
 * The tables, placed: each [TABLE: id] marker becomes "Table 2.1: caption" and its rows. A table
 * the writer did not mark goes at the end of its own section; a second marker for the same table,
 * or a marker for a table that does not exist, is dropped. Returns the text and what was moved.
 */
export function placeTables(text: string, tables: EntTable[]): { text: string; notes: string[] } {
  const labels = tableLabels();
  const byId = new Map(tables.map((t) => [t.id, t]));
  const notes: string[] = [];
  const placed = new Set<EntTableId>();
  const render = (t: EntTable) => ["", `Table ${labels.get(t.id)}: ${t.caption}`, `| ${t.header.join(" | ")} |`, `| ${t.header.map(() => "---").join(" | ")} |`, ...t.rows.map((r) => `| ${r.map((c) => c || " ").join(" | ")} |`), ""];
  const sectionOfHeading = new Map(ENT_SECTIONS.map((sec) => [bare(sec.heading), sec]));

  const out: string[] = [];
  let current: (typeof ENT_SECTIONS)[number] | null = null;
  const flush = () => {
    if (!current) return;
    for (const id of current.tables) {
      if (placed.has(id) || !byId.has(id)) continue;
      out.push(...render(byId.get(id)!));
      placed.add(id);
      notes.push(`Table ${labels.get(id)} (${byId.get(id)!.caption}) was not marked, so it was placed at the end of ${current.heading}.`);
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const h = HEADING_LINE.exec(line.trim());
    if (h) {
      flush();
      current = sectionOfHeading.get(bare(h[2])) ?? current;
      out.push(line);
      continue;
    }
    const m = TABLE_MARKER.exec(line);
    if (m) {
      const id = m[1] as EntTableId;
      if (!byId.has(id)) {
        notes.push(`A marker for an unknown table ([TABLE: ${m[1]}]) was left out.`);
        continue;
      }
      if (placed.has(id)) {
        notes.push(`Table ${labels.get(id)} was marked twice; it is shown once.`);
        continue;
      }
      out.push(...render(byId.get(id)!));
      placed.add(id);
      continue;
    }
    out.push(line);
  }
  flush();
  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), notes };
}

/** The prose alone: no headings, no tables, no captions. */
export function proseOf(placedText: string): string {
  return placedText
    .split(/\r?\n/)
    .filter((l) => !/^\s*(?:\[H[12]\]|\||Table \d+\.\d+:)/.test(l))
    .join("\n");
}

// ─── The checks ──────────────────────────────────────────────────────────────

export type EntCheckStatus = "PASS" | "WARN" | "FAIL";
export interface EntCheck {
  id: string;
  title: string;
  status: EntCheckStatus;
  summary: string;
  details: string[];
}
const check = (id: string, title: string, status: EntCheckStatus, summary: string, details: string[] = []): EntCheck => ({ id, title, status, summary, details });

/** "₦2,500,000 (Two Million, Five Hundred Thousand Naira)": a figure and its words. */
const FIGURE_AND_WORDS = /₦\s?([\d,]+)\s*\(([^)]*?Naira)\)/g;

/**
 * The report's own checks, from its text and its model; no Claude and no Word file.
 *   ENT1 every template section, in order
 *   ENT2 every table in its section
 *   ENT3 the tables add up (and total the student's capital)
 *   ENT4 every naira figure in the prose is one the tables print
 *   ENT5 amounts in words agree with their figures
 *   ENT6 length in the samples' band
 *   ENT7 nothing cited
 *   VOICE the EduCraft voice scan, and "we" rather than "the researcher"
 */
export function checkEntReport(o: { placedText: string; model: EntModel; inputs: EntInputs }): EntCheck[] {
  const out: EntCheck[] = [];
  const got = headingsOf(o.placedText);
  const want = ENT_SECTIONS.map((sec) => bare(sec.heading));
  const missing = want.filter((h) => !got.includes(h));
  const order = want.filter((h) => got.includes(h)).map((h) => got.indexOf(h));
  const ordered = order.every((x, i) => i === 0 || x > order[i - 1]);
  out.push(
    !missing.length && ordered
      ? check("ENT1", "Every template section", "PASS", `${want.length} sections, in the template's order.`)
      : check("ENT1", "Every template section", "FAIL", missing.length ? `${missing.length} section(s) missing.` : "The sections are out of order.", missing.map((m) => `Missing: ${m}`)),
  );

  const labels = tableLabels();
  const tableLines = [...o.placedText.matchAll(/^Table (\d+\.\d+):/gm)].map((m) => m[1]);
  const absent = [...labels.entries()].filter(([, label]) => !tableLines.includes(label)).map(([id, label]) => `Table ${label} (${id})`);
  out.push(absent.length ? check("ENT2", "Every table placed", "FAIL", `${absent.length} table(s) not in the report.`, absent) : check("ENT2", "Every table placed", "PASS", `${labels.size} tables, each in its section.`));

  const sums = tableSumProblems(o.model.tables);
  if (o.model.capitalGiven && o.model.capitalTotal !== o.model.capitalGiven) sums.push(`The capital totals ₦${naira(o.model.capitalTotal)}, not the student's ₦${naira(o.model.capitalGiven)}.`);
  const recomputed = computeEntModel(o.inputs, { capital: o.model.capitalGiven });
  // Compared by what is printed, never by JSON.stringify of the whole object: Postgres JSONB stores
  // an object's keys in its own order, so a model read back from the row never stringifies the same.
  const printed = (tables: EntModel["tables"]) => JSON.stringify(tables.map((t) => [t.id, t.caption, t.header, t.rows]));
  if (printed(recomputed.tables) !== printed(o.model.tables)) sums.push("The stored tables differ from the tables the inputs give: rebuild the model.");
  out.push(
    sums.length
      ? check("ENT3", "The tables add up", "FAIL", `${sums.length} figure(s) do not add up.`, sums)
      : check("ENT3", "The tables add up", "PASS", o.model.capitalGiven ? `Every total adds up, and the capital is the student's ₦${naira(o.model.capitalGiven)}.` : "Every total adds up and the balance sheet balances."),
  );

  const prose = proseOf(o.placedText).replace(FIGURE_AND_WORDS, (m0, fig) => `₦${fig}`);
  const extra = [...o.inputs.streams.map((x) => x.unitPrice), ...o.inputs.staff.map((x) => x.monthlySalary), ...o.inputs.runningCosts.map((x) => x.monthly), o.inputs.capacity.perYear, ...o.inputs.streams.flatMap((x) => x.unitsPerYear), ...o.inputs.market.customersPerYear, o.inputs.market.potentialYear1, o.inputs.market.existingSupplyYear1, o.inputs.priceGrowthPct, o.inputs.salaryGrowthPct, o.inputs.costGrowthPct, o.inputs.cogsPct];
  const untraced = untracedNumbers(prose, modelNumbersText(o.model, extra));
  // A figure of a thousand or more in this report is money (or a count the tables print too).
  const money = untraced.filter((n) => Number(n) >= 1000);
  out.push(
    !untraced.length
      ? check("ENT4", "Every figure traced to a table", "PASS", "Every number in the prose is one the tables or the inputs give.")
      : check("ENT4", "Every figure traced to a table", money.length ? "FAIL" : "WARN", money.length ? `${money.length} naira figure(s) in the prose are not in any table.` : `${untraced.length} small number(s) to look at.`, untraced.slice(0, 20).map((n) => `Not in the tables: ${n}`)),
  );

  const wordProblems: string[] = [];
  let pairs = 0;
  for (const m of proseOf(o.placedText).matchAll(FIGURE_AND_WORDS)) {
    pairs++;
    const n = Number(m[1].replace(/,/g, ""));
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z]/g, "");
    if (norm(m[2]) !== norm(nairaInWords(n))) wordProblems.push(`₦${m[1]} is written as "${m[2]}"; it is ${nairaInWords(n)}.`);
  }
  const capitalInWords = proseOf(o.placedText).toLowerCase().includes(nairaInWords(o.model.capitalTotal).toLowerCase());
  out.push(
    wordProblems.length
      ? check("ENT5", "Amounts in words", "FAIL", `${wordProblems.length} amount(s) in words do not match their figures.`, wordProblems)
      : !capitalInWords
        ? check("ENT5", "Amounts in words", "WARN", "The total capital is never written in words.", [nairaBoth(o.model.capitalTotal)])
        : check("ENT5", "Amounts in words", "PASS", `${pairs} amount(s) in words, each matching its figure.`),
  );

  const words = wordsIn(proseOf(o.placedText));
  out.push(
    words >= ENT_WORDS.min && words <= ENT_WORDS.max
      ? check("ENT6", "Length", "PASS", `${words.toLocaleString("en-NG")} words, in the samples' range.`)
      : check("ENT6", "Length", words >= ENT_WORDS.hardMin && words <= ENT_WORDS.hardMax ? "WARN" : "FAIL", `${words.toLocaleString("en-NG")} words; the samples run ${ENT_WORDS.min.toLocaleString("en-NG")} to ${ENT_WORDS.max.toLocaleString("en-NG")}.`),
  );

  const citations = [
    ...[...prose.matchAll(/\([A-Z][A-Za-z'’-]+(?: et al\.?| and [A-Z][A-Za-z'’-]+)?,\s*\d{4}[a-z]?\)/g)].map((m) => m[0]),
    ...[...prose.matchAll(/\baccording to [A-Z][^,.]{2,40}/g)].map((m) => m[0]),
    ...(/\bet al\b/.test(prose) ? ["et al."] : []),
    ...(got.some((h) => /REFERENCES|BIBLIOGRAPHY/.test(h)) ? ["A references heading"] : []),
  ];
  out.push(citations.length ? check("ENT7", "Nothing cited", "FAIL", `${citations.length} citation(s) found; the report cites nothing.`, citations.slice(0, 10)) : check("ENT7", "Nothing cited", "PASS", "No citations and no reference list."));

  // The report speaks as "we" by design (rule 2 of ENT_TEXT), so the scan's first-person finding is not a fault here.
  const scanned = scanChapterVoice(prose);
  const findings = scanned.findings.filter((f) => f.rule !== "first_person");
  const voice = { findings, total: findings.length, majorCount: findings.filter((f) => f.severity === "MAJOR").length };
  const third = [...prose.matchAll(/\b(?:the researcher|this study|the study)\b/gi)].length;
  const we = [...prose.matchAll(/\b(?:we|our|us)\b/gi)].length;
  const voiceDetails = [...voice.findings.slice(0, 12).map((f) => `${f.label}: "${f.quote}"`), ...(third ? [`"The researcher" or "this study" appears ${third} time(s); the report speaks as "we".`] : [])];
  out.push(
    voice.total || third || we < 10
      ? check("VOICE", "The EduCraft voice", voice.majorCount || third ? "WARN" : we < 10 ? "WARN" : "PASS", `${voice.total} phrase(s) to look at (${voice.majorCount} strong); "we" or "our" ${we} times.`, voiceDetails)
      : check("VOICE", "The EduCraft voice", "PASS", `No stock phrasing; "we" or "our" ${we} times.`),
  );
  return out;
}

export function entChecksSummary(items: EntCheck[]): { failed: number; warned: number; passed: number } {
  return {
    failed: items.filter((c) => c.status === "FAIL").length,
    warned: items.filter((c) => c.status === "WARN").length,
    passed: items.filter((c) => c.status === "PASS").length,
  };
}
