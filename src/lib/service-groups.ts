import { formatNaira } from "@/lib/utils";
import { isPerPageService } from "@/lib/formatting/rules";

/**
 * How the public catalogue is organised.
 *
 * The database category (ACADEMIC / DESIGN / CAREER / DIGITAL) is too coarse
 * for a student scanning a price list — "ACADEMIC" holds final year projects,
 * letters and editing alike. These groups follow the sections of the price
 * list (EduCraft_Price_List.docx, Sept 2026), in its order, and a service is
 * placed by its code so a new service lands in the right group without a
 * schema change. Anything unmatched falls back on its category.
 */

export interface ServiceGroup {
  key: string;
  /** Section heading. */
  label: string;
  /** Filter pill — kept to one short word. */
  pill: string;
}

export const SERVICE_GROUPS: ServiceGroup[] = [
  // The order the "All" tab lists them in (8 Dec 2026, founder: categorised).
  { key: "topic", label: "Project topic + approval page", pill: "Topic" },
  { key: "fyp", label: "Final year reports", pill: "Final year" },
  { key: "slides", label: "Defence slides", pill: "Slides" },
  { key: "postgraduate", label: "Postgraduate reports", pill: "Postgraduate" },
  { key: "pgslides", label: "Postgraduate defence slides", pill: "PG slides" },
  { key: "publication", label: "Publication", pill: "Publication" },
  // Per-page formatting (11 Dec 2026): Formatting, and Editing & Formatting, by level.
  { key: "formatting", label: "Formatting & editing", pill: "Formatting" },
  { key: "pgformatting", label: "Postgraduate formatting & editing", pill: "PG formatting" },
  { key: "chapters", label: "Chapter-based reports", pill: "Chapters" },
  { key: "presentations", label: "Other slides", pill: "Slides" },
  { key: "it", label: "IT report / seminar", pill: "IT" },
  { key: "academic", label: "Academic writing", pill: "Academic" },
  { key: "letters", label: "Letter writing", pill: "Letters" },
  { key: "editing", label: "Proofreading & formatting", pill: "Editing" },
  // Old projects only: the combos were retired when the cart came (8 Dec 2026).
  { key: "combos", label: "Final year combos", pill: "Combos" },
];

/**
 * The tabs on the price list (founder, 8 Dec 2026): Undergraduate, Postgraduate,
 * Chapter-based, All. A service may sit in two tabs (the topic stage and
 * publication serve both levels). The combos are on none: the cart replaced them.
 */
export type ServiceTabKey = "undergraduate" | "postgraduate" | "chapters" | "all";

export interface ServiceTab {
  key: ServiceTabKey;
  label: string;
  /** Group keys shown under this tab. */
  groups: string[];
}

export const SERVICE_TABS: ServiceTab[] = [
  { key: "undergraduate", label: "Undergraduate", groups: ["topic", "fyp", "slides", "publication", "formatting"] },
  { key: "postgraduate", label: "Postgraduate", groups: ["topic", "postgraduate", "pgslides", "publication", "pgformatting"] },
  { key: "chapters", label: "Chapter-based", groups: ["chapters"] },
  {
    key: "all",
    label: "All",
    groups: ["topic", "fyp", "slides", "postgraduate", "pgslides", "publication", "formatting", "pgformatting", "chapters", "presentations", "it", "academic", "letters", "editing"],
  },
];

export function isServiceTabKey(value: unknown): value is ServiceTabKey {
  return SERVICE_TABS.some((t) => t.key === value);
}

/** The chapter-based services by level: the sub-tabs of "Chapter-based". */
export const CHAPTER_SUBTABS = [
  { key: "fyp", label: "Final year", serviceCode: "FYP-CHAPTERS", fullName: "final year project" },
  { key: "masters", label: "Master's", serviceCode: "THESIS-CHAPTERS", fullName: "master's dissertation" },
  { key: "phd", label: "PhD", serviceCode: "PHD-CHAPTERS", fullName: "PhD thesis" },
] as const;

export type ChapterSubtabKey = (typeof CHAPTER_SUBTABS)[number]["key"];

// First match wins, so the specific rules come before the general ones.
const CODE_RULES: [RegExp, string][] = [
  [/^COMBO/, "combos"],
  [/-CHAPTERS$|^FYP-CHAP/, "chapters"],
  [/^TOPIC$/, "topic"],
  [/^PUB$/, "publication"],
  [/^(FMT|EDFMT)-UG$/, "formatting"],
  [/^(FMT|EDFMT)-PG$/, "pgformatting"],
  [/^(THESIS|PHD-THESIS)$/, "postgraduate"],
  [/^PPT-PG$/, "pgslides"],
  [/^(PPT-FYP|PPT-DEF)/, "slides"],
  [/^(FYP|SEM$|ENT-PROJ$|BIZ-PROP$)/, "fyp"],
  [/^PPT/, "presentations"],
  [/^(IT-|EDIT-IT$)/, "it"],
  [/^(EDIT|FORMAT|PROOF)/, "editing"],
  [/^(LTR|ESSAY)/, "letters"],
];

const CATEGORY_FALLBACK: Record<string, string> = {
  ACADEMIC: "academic",
  LEARNING: "academic",
  DESIGN: "presentations",
  CAREER: "letters",
  DIGITAL: "academic",
};

export function groupKeyFor(service: { serviceCode: string; category: string }): string {
  const code = service.serviceCode.toUpperCase();
  for (const [rule, key] of CODE_RULES) if (rule.test(code)) return key;
  return CATEGORY_FALLBACK[service.category] ?? "academic";
}

export function groupServices<T extends { serviceCode: string; category: string }>(
  services: T[],
  /** Only these groups (in SERVICE_GROUPS order); left out = every group. */
  only?: string[]
): { group: ServiceGroup; services: T[] }[] {
  const buckets = new Map<string, T[]>();
  for (const s of services) {
    const key = groupKeyFor(s);
    buckets.set(key, [...(buckets.get(key) ?? []), s]);
  }
  return SERVICE_GROUPS.filter((g) => buckets.has(g.key) && (!only || only.includes(g.key))).map((group) => ({
    group,
    services: buckets.get(group.key) ?? [],
  }));
}

interface PricedService {
  serviceCode?: string;
  basePrice: number;
  pricingModel: string;
  description: string | null;
  variants: { priceAddon: number }[];
}

/**
 * The one price string a row shows. Percentage-priced editing carries its rate
 * in the description ("Priced at 20% of the original project cost"), so that is
 * read back rather than duplicated into a second column.
 */
export function priceLabel(service: PricedService): string {
  const code = service.serviceCode?.toUpperCase() ?? "";
  if (code.startsWith("FYP-CHAP") || code.endsWith("-CHAPTERS")) return "by chapter";
  // Per-page formatting (11 Dec 2026): basePrice is the rate per page of 250 words.
  if (isPerPageService(code)) return `${formatNaira(service.basePrice)} / page`;
  if (service.pricingModel === "QUOTE") return "Custom quote";
  if (service.pricingModel === "VARIABLE" && service.basePrice === 0) {
    const pct = service.description?.match(/(\d+(?:\.\d+)?)\s?%/);
    return pct ? `${pct[1]}% of cost` : "Quote on request";
  }
  const from = service.variants.length > 0 || service.pricingModel === "VARIABLE";
  return `${from ? "from " : ""}${formatNaira(service.basePrice)}`;
}

/** "With Data Analysis" means the base option reads "Without Data Analysis". */
export function baseOptionLabel(variants: { name: string }[]): string {
  if (variants.length > 0 && variants.every((v) => /^with\s/i.test(v.name))) {
    return `Without ${variants[0].name.replace(/^with\s/i, "")}`;
  }
  return "Standard";
}

export function turnaroundLabel(days: number): string {
  return `~${days} day${days === 1 ? "" : "s"}`;
}
