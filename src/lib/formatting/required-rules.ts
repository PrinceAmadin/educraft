/**
 * Which rules a Formatting order must pass before it goes back to the client: the
 * founder's list (Settings > Services), over the rules HQ can measure on a Word file.
 *
 * Three kinds. W1 (the words are unchanged) is the promise of the service, so it is always
 * on. The rules that only the student's own words can settle (a missing caption, a chapter
 * with no title, a work listed twice) can never hold up a Formatting order: nobody here may
 * write for the student in this tier, so they go in the client's free list. Every other rule
 * is the founder's to switch. Pure, server only (the rule list comes with the checks).
 */

import { ARM_RULE_LIST } from "./engine/checks";

export const REQUIRED_RULES_KEY = "formatting_required_rules";

export const ALWAYS_REQUIRED: ReadonlySet<string> = new Set(["W1"]);
export const NEEDS_THE_STUDENT: ReadonlySet<string> = new Set(["C1", "C2", "C3", "FG1", "FG4", "T5", "R1", "R6"]);

/** The rules the founder may switch on or off. */
export const SWITCHABLE_RULES = ARM_RULE_LIST.filter((r) => !ALWAYS_REQUIRED.has(r.id) && !NEEDS_THE_STUDENT.has(r.id));

/** The groups the settings page shows; `check:formatting` proves every switchable rule is in exactly one. */
export const RULE_GROUPS: readonly (readonly [string, RegExp])[] = [
  ["Font", /^F\d/],
  ["Spacing and paragraphs", /^(S|P)\d/],
  ["Margins and page numbers", /^(MG|PN)\d/],
  ["Alignment and headings", /^(AL|H)\d|^N1$/],
  ["Tables", /^T\d/],
  ["Figures and captions", /^FG\d|^N2$/],
  ["Equations", /^EQ\d/],
  ["Contents pages", /^(TOC|LF|LT|LA)\d/],
  ["References", /^R\d/],
];

/** The setting is the list of rules switched OFF, so a rule HQ gains later is required until the founder says otherwise. */
export function requiredRules(saved: string | null | undefined): Set<string> {
  let off: string[] = [];
  try {
    const v: unknown = saved ? JSON.parse(saved) : [];
    if (Array.isArray(v)) off = v.filter((x): x is string => typeof x === "string");
  } catch {
    off = [];
  }
  const gone = new Set(off.filter((id) => SWITCHABLE_RULES.some((r) => r.id === id)));
  return new Set([...ALWAYS_REQUIRED, ...SWITCHABLE_RULES.map((r) => r.id).filter((id) => !gone.has(id))]);
}

/** What is stored for a chosen set of required rules. */
export const savedFrom = (required: ReadonlySet<string>): string => JSON.stringify(SWITCHABLE_RULES.map((r) => r.id).filter((id) => !required.has(id)));

export interface RuleResult {
  id: string;
  title: string;
  status: string;
}

/** The required rules a document fails, less the ones the founder let through for this order. */
export function blockingFailures<T extends RuleResult>(checks: readonly T[], required: ReadonlySet<string>, waived: ReadonlySet<string> = new Set()): T[] {
  return checks.filter((c) => c.status === "FAIL" && required.has(c.id) && !waived.has(c.id));
}
