/**
 * Chapter-based final year reports.
 *
 * A client can order a few chapters instead of the whole report. Each chapter
 * is a fixed share of the full report's price (the price of the same report,
 * with or without data analysis), and the total is the shares added up. The
 * shares below are the founder's, and they add to 100%.
 *
 * `intakeBasePrice` at the foot of this file is the one price function the
 * intake form, the Paystack checkout, the submit path, the coupon quote and
 * the reprice dialog all call, so it also routes publication orders to
 * `publication-pricing.ts`. The shown price is the charged price.
 */

import { isPublicationService, publicationBreakdown } from "./publication-pricing";
import { isPerPageService, perPagePrice } from "./formatting/rules";

export const CHAPTER_SERVICE_CODE = "FYP-CHAPTERS";
export const THESIS_CHAPTER_SERVICE_CODE = "THESIS-CHAPTERS";
export const PHD_CHAPTER_SERVICE_CODE = "PHD-CHAPTERS";

export interface ChapterShare {
  chapter: number;
  percent: number;
}

/** Final year and master's (five chapters), founder's shares. */
export const CHAPTER_SHARES: readonly ChapterShare[] = [
  { chapter: 1, percent: 12 },
  { chapter: 2, percent: 18 },
  { chapter: 3, percent: 30 },
  { chapter: 4, percent: 35 },
  { chapter: 5, percent: 5 },
];

/**
 * A PhD thesis has six chapters (`maxChaptersFor("PHD")`): the five-chapter
 * shares do not fit it. PROPOSED split, awaiting the founder (8 Dec 2026):
 * PHD-CHAPTERS stays switched off until he confirms or changes it.
 */
export const PHD_CHAPTER_SHARES: readonly ChapterShare[] = [
  { chapter: 1, percent: 10 },
  { chapter: 2, percent: 18 },
  { chapter: 3, percent: 22 },
  { chapter: 4, percent: 28 },
  { chapter: 5, percent: 17 },
  { chapter: 6, percent: 5 },
];

/** Each chapter-based service, and the full service its price follows (SAME_AS). */
export const CHAPTER_SERVICES: Readonly<Record<string, { fullService: string }>> = {
  [CHAPTER_SERVICE_CODE]: { fullService: "FYP-FULL" },
  [THESIS_CHAPTER_SERVICE_CODE]: { fullService: "THESIS" },
  [PHD_CHAPTER_SERVICE_CODE]: { fullService: "PHD-THESIS" },
};

/** The shares for a chapter-based service (final year and master's: five; PhD: six). */
export function chapterSharesFor(serviceCode?: string | null): readonly ChapterShare[] {
  return (serviceCode ?? "").trim().toUpperCase() === PHD_CHAPTER_SERVICE_CODE ? PHD_CHAPTER_SHARES : CHAPTER_SHARES;
}

export interface ChapterLine {
  chapter: number;
  percent: number;
  amount: number;
}

export function isChapterService(serviceCode: string | null | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(CHAPTER_SERVICES, (serviceCode ?? "").trim().toUpperCase());
}

/**
 * Sorted, de-duplicated, valid chapter numbers only: valid for that service
 * when the code is given (chapter 6 is a PhD's only), else any chapter a
 * report may have.
 */
export function normalizeChapters(chapters: readonly number[] | undefined | null, serviceCode?: string | null): number[] {
  const table = serviceCode ? chapterSharesFor(serviceCode) : PHD_CHAPTER_SHARES;
  const valid = new Set<number>(table.map((c) => c.chapter));
  return [...new Set(chapters ?? [])].filter((c) => valid.has(c)).sort((a, b) => a - b);
}

/** One line per chosen chapter, each a whole-naira share of `fullPrice`. */
export function chapterBreakdown(
  fullPrice: number,
  chapters: readonly number[],
  serviceCode: string | null = CHAPTER_SERVICE_CODE
): { lines: ChapterLine[]; total: number } {
  const table = chapterSharesFor(serviceCode);
  const lines = normalizeChapters(chapters, serviceCode ?? CHAPTER_SERVICE_CODE).map((chapter) => {
    const percent = table.find((c) => c.chapter === chapter)!.percent;
    return { chapter, percent, amount: Math.round((fullPrice * percent) / 100) };
  });
  return { lines, total: lines.reduce((sum, l) => sum + l.amount, 0) };
}

/**
 * The amount an intake is priced on. Ordinary services use the base price plus
 * the chosen option; the chapter-based service uses the share of that price the
 * chosen chapters make up; a publication order uses its own descending ladder,
 * where the chosen option is the PER-PAPER premium for a report EduCraft did
 * not write rather than a one-off addon. The one function both the form and the
 * server use, so what the student sees is what is charged.
 */
export function intakeBasePrice(input: {
  serviceCode: string;
  basePrice: number;
  variantAddon: number;
  chapters?: readonly number[] | null;
  /** Publication orders only: how many papers from the one source report. */
  papers?: number | null;
  /** Per-page formatting orders only: pages counted from the client's file (src/lib/formatting). */
  pages?: number | null;
}): number {
  // Per page (11 Dec 2026): the base price IS the rate per page; no options.
  if (isPerPageService(input.serviceCode)) return perPagePrice(input.basePrice, input.pages);
  if (isPublicationService(input.serviceCode)) return publicationBreakdown(input.papers, input.basePrice, input.variantAddon).total;
  const full = input.basePrice + input.variantAddon;
  if (!isChapterService(input.serviceCode)) return full;
  return chapterBreakdown(full, input.chapters ?? [], input.serviceCode).total;
}

/** "1", "1 and 2", "1, 2 and 3" */
export function chapterListLabel(chapters: readonly number[]): string {
  const c = normalizeChapters(chapters);
  if (c.length <= 1) return c.join("");
  return `${c.slice(0, -1).join(", ")} and ${c[c.length - 1]}`;
}
