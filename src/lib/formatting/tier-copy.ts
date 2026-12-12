/**
 * What the client reads about the two formatting tiers (founder, 11 Dec 2026:
 * "put a detailed description like you did here"). One source for the
 * services page, the order form and the client's project page.
 *
 * Plain words for students. Never names software or automation (CLAUDE.md:
 * internal automation is never shown to clients), so "AI-sounding" is said as
 * "reads as machine-written or copied". `check:formatting` scans this file's
 * text for words that must not appear.
 */

import { formatTierFor, type FormatTier } from "./rules";

export interface TierCopy {
  name: string;
  /** One line for a service card. */
  short: string;
  /** The full explanation, one paragraph per entry. */
  summary: string[];
  /** What we change in your work. */
  changes: string[];
  /** What we do NOT change. */
  untouched: string[];
  /** What we promise when it comes back. */
  promise: string[];
}

export const TIER_COPY: Record<FormatTier, TierCopy> = {
  FORMAT_ONLY: {
    name: "Formatting",
    short: "Your work laid out exactly the way your department expects. Your words stay as you wrote them.",
    summary: [
      "We make your work look exactly the way your department expects: the font, spacing and margins, your headings and their numbering, the table of contents, the lists of tables and figures, the captions, the page numbers and the layout of your references.",
      "We do not change your words. Every sentence you wrote comes back as you wrote it.",
      "If we notice problems in the writing itself, such as sentences that read as machine-written or copied, citations that are missing from your reference list, or references that look wrong, we list them for you free of charge, so you can fix them yourself or move up to Editing & Formatting.",
    ],
    changes: [
      "Font, size, line spacing and margins",
      "Headings, their levels and their numbering (1.1, 1.1.1)",
      "Table of contents, list of tables and list of figures, rebuilt",
      "Table and figure captions, numbered by chapter",
      "Page numbers: Roman for the preliminary pages, then 1, 2, 3 from Chapter One",
      "Your reference list laid out in your referencing style",
    ],
    untouched: ["Your sentences and paragraphs", "Your arguments, results and figures"],
    promise: [
      "Your document passes every formatting rule we check before it comes back to you",
      "A free list of the writing problems we noticed, so nothing surprises you at your defence",
    ],
  },
  EDIT_AND_FORMAT: {
    name: "Editing & Formatting",
    short: "Everything in Formatting, and we also fix the writing, check your citations and make it pass our full quality check.",
    summary: [
      "Everything in Formatting, and we also work on the words.",
      "We correct grammar and flow, rewrite text that reads as machine-written or copied so it reads like your own careful writing, and check every citation against your reference list and against real published sources.",
      "Your work must pass our full quality check before it comes back to you, the same check every project we write ourselves must pass.",
    ],
    changes: [
      "Everything listed under Formatting",
      "Grammar, spelling, punctuation and sentence flow",
      "Text that reads as machine-written or copied, rewritten",
      "Citations matched to your reference list, and references checked against real sources",
    ],
    untouched: ["Your topic, your argument and your findings", "Your data and results"],
    promise: ["Your document passes our full quality check, writing and formatting, before it comes back to you"],
  },
};

/** The heading over the two-tier comparison. */
export const TIER_COMPARE_HEADING = "Formatting or Editing & Formatting?";

/** The "Writing" step of the client's progress, in this service's own words. Null for every other service. */
export function formattingWorkLabel(serviceCode: string): { step: string; headline: string } | null {
  const tier = formatTierFor(serviceCode);
  if (!tier) return null;
  return tier === "FORMAT_ONLY"
    ? { step: "Formatting", headline: "Your document is being formatted." }
    : { step: "Editing and formatting", headline: "Your document is being edited and formatted." };
}
