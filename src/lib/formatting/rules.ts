/**
 * The formatting arm (11 Dec 2026): Formatting, and Editing & Formatting, sold
 * per page for undergraduate and postgraduate work.
 *
 * Founder's decisions (11 Dec 2026):
 *  1. Two tiers on one production line. FORMATTING changes only how the work
 *     looks and never the student's words; EDITING & FORMATTING also works on
 *     the words and must pass the whole quality check.
 *  2. A page is 250 words (`WORDS_PER_PAGE`, what one Times New Roman 12pt
 *     double-spaced page holds), counted by HQ from the uploaded Word file. The
 *     same file always gives the same price, and spacing cannot change it.
 *  3. The per-page rate is the service's own `basePrice` (Settings > Services),
 *     never a figure in code: ₦100 / ₦150 for Formatting UG / PG and ₦150 / ₦250
 *     for Editing & Formatting UG / PG when the services were created.
 *  4. Express stays: its fee is a percentage of the base, which is pages × rate.
 *
 * Pure and safe in the browser: the form and the server price with the same
 * functions. Reading a Word file is in `page-count.ts`.
 */

import { WORDS_PER_PAGE } from "@/lib/degree-level";

export type FormatTier = "FORMAT_ONLY" | "EDIT_AND_FORMAT";

/** The four per-page services and what each one is. */
export const FORMATTING_SERVICES: Record<string, { tier: FormatTier; postgraduate: boolean }> = {
  "FMT-UG": { tier: "FORMAT_ONLY", postgraduate: false },
  "FMT-PG": { tier: "FORMAT_ONLY", postgraduate: true },
  "EDFMT-UG": { tier: "EDIT_AND_FORMAT", postgraduate: false },
  "EDFMT-PG": { tier: "EDIT_AND_FORMAT", postgraduate: true },
};

export const FORMATTING_SERVICE_CODES = Object.keys(FORMATTING_SERVICES);

const norm = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();

/** A service priced per page of the client's own document. */
export function isPerPageService(serviceCode: string | null | undefined): boolean {
  return norm(serviceCode) in FORMATTING_SERVICES;
}

export function formatTierFor(serviceCode: string | null | undefined): FormatTier | null {
  return FORMATTING_SERVICES[norm(serviceCode)]?.tier ?? null;
}

export function isPostgraduateFormatting(serviceCode: string | null | undefined): boolean {
  return FORMATTING_SERVICES[norm(serviceCode)]?.postgraduate ?? false;
}

/** The same level of work in the other tier, for "switch to Editing & Formatting". */
export function otherTierCode(serviceCode: string): string | null {
  const code = norm(serviceCode);
  if (!(code in FORMATTING_SERVICES)) return null;
  return code.startsWith("EDFMT-") ? code.replace("EDFMT-", "FMT-") : code.replace("FMT-", "EDFMT-");
}

/** The fewest words a document may have to be priced: below this it is not a project. */
export const MIN_DOCUMENT_WORDS = 250;
/** Past this it is not one student's project (a PhD thesis is ~100,000 words). */
export const MAX_DOCUMENT_WORDS = 250_000;

/** Pages billed for a word count: whole pages, rounded up, never fewer than one. */
export function pagesFromWords(words: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  return Math.max(1, Math.ceil(words / WORDS_PER_PAGE));
}

/** The base price of a per-page order: the rate times the pages. 0 when nothing is counted yet. */
export function perPagePrice(ratePerPage: number, pages: number | null | undefined): number {
  const n = Math.max(0, Math.floor(pages ?? 0));
  return Math.round(Math.max(0, ratePerPage) * n);
}

/** Why a document cannot be priced, in the client's words, or null when it can. */
export function wordCountProblem(words: number): string | null {
  if (words < MIN_DOCUMENT_WORDS) {
    return "We could not find enough text in this file to price it. If it is a scanned copy or pictures of pages, send us the Word file you typed, or message us on WhatsApp.";
  }
  if (words > MAX_DOCUMENT_WORDS) {
    return "This file is longer than one project. Please message us on WhatsApp so we can price it with you.";
  }
  return null;
}

/** "38,412 words = 154 pages × ₦100" (the naira formatting is the caller's). */
export function pagesLine(words: number, pages: number): string {
  return `${words.toLocaleString("en-NG")} words = ${pages.toLocaleString("en-NG")} page${pages === 1 ? "" : "s"}`;
}

export const PAGE_RULE_TEXT = `We count the words in your file and charge per page of ${WORDS_PER_PAGE} words, which is what one page holds in Times New Roman 12, double-spaced. So the price depends only on how much you wrote, not on your current spacing or font size.`;
