/**
 * Reads a Mode 5 project's model from its written Chapter 3 (Phase D5): the
 * dependent and independent variables, the equation, the period and the
 * frequency. One Claude call through src/lib/anthropic.ts (a forced tool, so
 * the answer is structured) matches each variable to the indicator catalogue
 * or marks it unmatched; everything after that is checked in code here:
 * symbols must be in the chapter, the stated period is read by regex as well,
 * years are kept to complete ones.
 *
 * Claude is shown, and may pick, only the catalogue entries of the project's
 * department domains (domain-map.ts): the tool's enum is built per call.
 */

import { callClaudeForJson } from "@/lib/anthropic";
import type { AiUsageContext } from "@/lib/ai-usage-log";
import { listFrom } from "@/lib/research/source-policy";
import { domainList, type Domain } from "./domain-map";
import { firmItemsForPrompt, parseFormula } from "./firm-measures";
import { CATALOGUE_KEYS, indicatorsForDomains } from "./indicator-catalogue";

export const EARLIEST_YEAR = 1960;
const MAX_VARIABLES = 12;

export type SpecFrequency = "annual" | "quarterly" | "monthly" | "not stated";

export interface SpecVariable {
  symbol: string;
  name: string;
  measure: string;
  role: "dependent" | "independent";
  /** A key of the indicator catalogue, or null when the variable is not one we can fetch. */
  catalogueKey: string | null;
  /** The equation takes this variable's natural logarithm and the dataset holds its level (national data). */
  logged?: boolean;
  /** A World Bank series found for a variable the catalogue does not have (wdi-search.ts). */
  wdi?: { code: string; name: string } | null;
  /** Company studies: how the variable is worked out from the accounts (firm-measures.ts), or null when the accounts cannot give it. */
  formula?: string | null;
}

/** A study of many companies, states or countries over several years, not of Nigeria's yearly totals. */
export interface SpecPanel {
  /** "Company", "Bank", "State", "Country": the CSV's first column. */
  unit: string;
  /** True when the units are companies listed on the Nigerian Exchange, whose accounts HQ can read. */
  listedCompanies: boolean;
  /** The units Chapter 3 names, if it names them. */
  entities: string[];
  /** Who is in the sample, as Chapter 3 says it ("deposit money banks and insurance companies listed on the NGX"). */
  population: string;
  /** How many units Chapter 3 says the sample has, or null. */
  sampleSize: number | null;
}

export interface ModelSpec {
  /** Absent for a national time series (and on every reading saved before 12 Dec 2026). */
  panel?: SpecPanel;
  variables: SpecVariable[];
  equation: string;
  period: { start: number; end: number };
  frequency: SpecFrequency;
  technique: string;
  sourcesNamed: string[];
  /** Plain notes for the COO about anything the checks changed. */
  notes: string[];
}

export class ModelSpecError extends Error {}

/** Wording sent to Claude, for the founder to review. */
export const MODEL_SPEC_TEXT = {
  system: (department: string | null) =>
    `You read the methodology chapter of a Nigerian final year secondary data project${department ? ` in ${department}` : ""} and record its quantitative model exactly as the chapter states it. You never add a variable, change a symbol or guess a period the chapter does not state.`,
  instruction: (catalogue: string, domains: readonly Domain[]) =>
    [
      "Record the model this Chapter Three specifies, using the record_model_spec tool.",
      "- dependent: the one dependent (explained) variable. independents: every explanatory variable in the model equation, in the order the equation gives them. Leave out the constant, the coefficients and the error term.",
      "- symbol: the symbol exactly as the chapter writes it in the equation (for example GDP, INF, EXR). If the chapter takes the log of a variable (lnGDP, LOG(EXR)), give the symbol without the log (GDP, EXR): the dataset holds levels.",
      "- name and measure: the variable's name and its measure or proxy, as the chapter defines it (unit, currency, current or constant prices).",
      "- catalogueKey: the one entry below that measures the same thing in the same way (for example current US dollars and constant naira are different entries). Use \"none\" when no entry matches: never pick a near miss.",
      "- logged: true when the equation takes the natural logarithm of this variable and the symbol you gave is without the log; otherwise false.",
      "- dataShape: \"national_series\" when every observation is one year (or quarter or month) for Nigeria as a whole. \"panel\" when the observations are several companies, banks, states or countries each followed over several years (subscripts i and t, firm-year observations, fixed or random effects).",
      "- For a panel: unit is what is followed (Company, Bank, State, Country); listedCompanies is true only when they are companies listed on the Nigerian Exchange (NGX, formerly NSE); entities lists the ones the chapter names, or is empty; population is the chapter's own description of who is in the sample; sampleSize is the number of units it states, or 0. For a national series leave unit, entities and population empty.",
      "- formula (listed companies only, otherwise \"none\"): how the variable is worked out from a company's audited accounts exactly as the chapter measures it, using only the item names below, numbers, + - * / ( ) and the functions ln(), abs(), lag() (last year's value), delta() (change from last year) and avg() (mean of this and last year's). Include ln() in the formula when the chapter measures the variable as a logarithm. Examples: ln(total_assets); total_liabilities / total_assets; 100 * profit_after_tax / total_equity; abs(discretionary_accruals). Use \"none\" when the items cannot give it: never use a near miss.",
      "The items:",
      firmItemsForPrompt(),
      "",
      "- periodStart and periodEnd: the first and last year of the data period the chapter states. frequency: as stated (annual, quarterly or monthly), or \"not stated\".",
      "- equation: the model equation as written. technique: the estimation technique named (OLS, ARDL, VAR, VECM, GMM, ...). sourcesNamed: every data source the chapter names.",
      "",
      ...(catalogue
        ? [`The entries are the series EduCraft can fetch automatically for this department (${domainList(domains)}), key: what it measures:`, catalogue]
        : ["No series can be fetched automatically for this department: set every catalogueKey to \"none\"."]),
    ].join("\n"),
} as const;

export function catalogueForPrompt(domains: readonly Domain[]): string {
  return indicatorsForDomains(domains)
    .map((i) => `${i.key}: ${i.name}, ${i.unit} (${i.hint})`)
    .join("\n");
}

// ─── Pure pieces ─────────────────────────────────────────────────────────────

const HEADING = /^\s*\[(H[23])\]\s*(.+)$/;
const RELEVANT = /data|source|variable|model|specification|estimation|method of analysis|technique|population|sampl/i;

/**
 * The parts of Chapter 3 that describe the data and the model: every [H2]/[H3]
 * section whose heading matches, with its sub-sections. The whole chapter when
 * no heading matches (or the chapter has none).
 */
export function relevantSections(chapter: string): string {
  const lines = chapter.split(/\r?\n/);
  const kept: string[] = [];
  let keepLevel: string | null = null;
  for (const line of lines) {
    const h = HEADING.exec(line);
    if (h) {
      const level = h[1];
      if (RELEVANT.test(h[2])) keepLevel = keepLevel && keepLevel === "H2" && level === "H3" ? keepLevel : level;
      else if (!(keepLevel === "H2" && level === "H3")) keepLevel = null;
    }
    if (keepLevel) kept.push(line);
  }
  const text = kept.join("\n").trim();
  return text.length >= 200 ? text : chapter;
}

const YEAR = "(19[5-9]\\d|20\\d\\d)";
const RANGE = new RegExp(`(?:between\\s+|from\\s+)?${YEAR}\\s*(?:–|—|-|to|and|through)\\s*${YEAR}`, "gi");

/** Every distinct plausible year range the chapter states (5 to 70 years long). */
export function statedPeriods(text: string): { start: number; end: number }[] {
  const seen = new Map<string, { start: number; end: number }>();
  for (const m of text.matchAll(RANGE)) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    if (end - start >= 5 && end - start <= 70) seen.set(`${start}-${end}`, { start, end });
  }
  return [...seen.values()];
}

/** The last year whose data is complete: last calendar year. */
export function lastCompleteYear(now: Date): number {
  return now.getUTCFullYear() - 1;
}

const cleanSymbol = (s: unknown) =>
  String(s ?? "")
    .replace(/^\s*(?:ln|log)\s*\(?\s*/i, "")
    .replace(/\)\s*$/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .slice(0, 20);
const cleanText = (s: unknown, max = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function mentioned(chapter: string, needle: string): boolean {
  if (!needle) return false;
  const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_])${esc}([^A-Za-z0-9_]|$)`, "i").test(chapter);
}

interface RawVariable {
  symbol?: unknown;
  name?: unknown;
  measure?: unknown;
  catalogueKey?: unknown;
  logged?: unknown;
  formula?: unknown;
}

export interface RawSpec {
  dependent?: RawVariable | string;
  independents?: unknown;
  equation?: unknown;
  periodStart?: unknown;
  periodEnd?: unknown;
  frequency?: unknown;
  technique?: unknown;
  sourcesNamed?: unknown;
  dataShape?: unknown;
  unit?: unknown;
  listedCompanies?: unknown;
  entities?: unknown;
  population?: unknown;
  sampleSize?: unknown;
}

/**
 * Pure: turns Claude's answer into a checked spec. Throws ModelSpecError when
 * the chapter gives no usable model (no dependent variable, no explanatory
 * variable, or no period). A catalogue key outside `offeredKeys` (the
 * department's entries) is treated as unmatched.
 */
export function validateSpec(raw: RawSpec, chapter: string, now: Date, offeredKeys: readonly string[] = CATALOGUE_KEYS): ModelSpec {
  const notes: string[] = [];
  const dependentRaw = (typeof raw.dependent === "string" ? safeJson(raw.dependent) : raw.dependent) as RawVariable | null;
  const independentsRaw = listFrom(raw.independents, "independents") as RawVariable[];

  const panel: SpecPanel | null =
    raw.dataShape === "panel"
      ? {
          unit: panelUnit(raw.unit, raw.listedCompanies === true),
          listedCompanies: raw.listedCompanies === true,
          entities: [...new Set((listFrom(raw.entities, "entities") as unknown[]).map((e) => cleanText(e, 80)).filter(Boolean))].slice(0, 200),
          population: cleanText(raw.population, 400),
          sampleSize: Number.isInteger(Number(raw.sampleSize)) && Number(raw.sampleSize) > 1 ? Number(raw.sampleSize) : null,
        }
      : null;

  const variables: SpecVariable[] = [];
  const seen = new Set<string>();
  const add = (v: RawVariable | null | undefined, role: SpecVariable["role"]) => {
    if (!v || typeof v !== "object") return;
    const symbol = cleanSymbol(v.symbol);
    const name = cleanText(v.name, 120);
    if (!symbol || symbol.toLowerCase() === "year") return;
    if (seen.has(symbol.toLowerCase())) {
      notes.push(`${symbol} was listed twice; kept once.`);
      return;
    }
    // A variable the chapter never mentions (by symbol or by name) was invented: dropped.
    if (!mentioned(chapter, symbol) && !(name && chapter.toLowerCase().includes(name.toLowerCase()))) {
      notes.push(`${symbol}${name ? ` (${name})` : ""} is not in Chapter 3, so it was left out.`);
      return;
    }
    const key = panel ? null : typeof v.catalogueKey === "string" && offeredKeys.includes(v.catalogueKey) ? v.catalogueKey : null;
    seen.add(symbol.toLowerCase());
    const formula = panel?.listedCompanies && typeof v.formula === "string" && parseFormula(v.formula) ? v.formula.trim() : null;
    variables.push({ symbol, name: name || symbol, measure: cleanText(v.measure, 200), role, catalogueKey: key, ...(panel ? { formula } : { logged: v.logged === true }) });
  };
  add(dependentRaw, "dependent");
  if (!variables.some((v) => v.role === "dependent")) throw new ModelSpecError("Chapter 3 does not state a dependent variable that could be read.");
  for (const v of independentsRaw.slice(0, MAX_VARIABLES)) add(v, "independent");
  if (independentsRaw.length > MAX_VARIABLES) notes.push(`Only the first ${MAX_VARIABLES} explanatory variables were kept.`);
  if (!variables.some((v) => v.role === "independent")) throw new ModelSpecError("Chapter 3 does not state any explanatory variable that could be read.");

  // The period: Claude's reading, checked against what the chapter literally says.
  let start = Number(raw.periodStart);
  let end = Number(raw.periodEnd);
  const stated = statedPeriods(chapter);
  if (stated.length === 1 && (stated[0].start !== start || stated[0].end !== end)) {
    if (Number.isInteger(start) && Number.isInteger(end)) notes.push(`The period was read as ${start}–${end}, but Chapter 3 states ${stated[0].start}–${stated[0].end}; the chapter's period is used.`);
    ({ start, end } = stated[0]);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start >= end) throw new ModelSpecError("Chapter 3 does not state the period of the data (for example 2000–2023).");
  const last = lastCompleteYear(now);
  if (end > last) {
    notes.push(`Chapter 3 runs to ${end}, but ${last} is the last complete year; the data stops at ${last}.`);
    end = last;
  }
  if (start < EARLIEST_YEAR) {
    notes.push(`The sources start in ${EARLIEST_YEAR}; the data starts there.`);
    start = EARLIEST_YEAR;
  }
  if (start >= end) throw new ModelSpecError("The period Chapter 3 states has no complete years of data yet.");

  const frequencyRaw = cleanText(raw.frequency, 20).toLowerCase();
  const frequency: SpecFrequency = frequencyRaw === "annual" || frequencyRaw === "quarterly" || frequencyRaw === "monthly" ? frequencyRaw : "not stated";
  if (frequency === "quarterly" || frequency === "monthly") {
    if (!panel) notes.push(`Chapter 3 states ${frequency} data, but the dataset is annual (the automatic sources publish yearly figures). The specialist converts it, or the COO corrects Chapter 3.`);
  }

  return {
    ...(panel ? { panel } : {}),
    variables,
    equation: cleanText(raw.equation, 400),
    period: { start, end },
    frequency,
    technique: cleanText(raw.technique, 120),
    sourcesNamed: (listFrom(raw.sourcesNamed, "sourcesNamed") as unknown[]).map((s) => cleanText(s, 120)).filter(Boolean).slice(0, 12),
    notes,
  };
}

/** The CSV's first column heading: one plain word or two, never "Year" or a variable. */
function panelUnit(raw: unknown, companies: boolean): string {
  const unit = String(raw ?? "").replace(/[^A-Za-z ]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
  return unit && !/^year$/i.test(unit) ? unit[0].toUpperCase() + unit.slice(1).toLowerCase() : companies ? "Company" : "Unit";
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// ─── The Claude call ─────────────────────────────────────────────────────────

/** The record_model_spec tool, whose catalogueKey enum is exactly the offered keys plus "none". */
export function modelSpecTool(offeredKeys: readonly string[]) {
  const variable = {
    type: "object",
    properties: {
      symbol: { type: "string" },
      name: { type: "string" },
      measure: { type: "string" },
      catalogueKey: { type: "string", enum: [...offeredKeys, "none"] },
      logged: { type: "boolean" },
      formula: { type: "string" },
    },
    required: ["symbol", "name", "measure", "catalogueKey", "logged", "formula"],
  };
  return {
    name: "record_model_spec",
    description: "Record the model Chapter Three specifies: its variables (each matched to a catalogue entry or none), equation, data period, frequency, technique and named sources.",
    inputSchema: {
      type: "object",
      properties: {
        dependent: variable,
        independents: { type: "array", items: variable, maxItems: MAX_VARIABLES + 4 },
        equation: { type: "string" },
        periodStart: { type: "integer" },
        periodEnd: { type: "integer" },
        frequency: { type: "string", enum: ["annual", "quarterly", "monthly", "not stated"] },
        technique: { type: "string" },
        sourcesNamed: { type: "array", items: { type: "string" } },
        dataShape: { type: "string", enum: ["national_series", "panel"] },
        unit: { type: "string" },
        listedCompanies: { type: "boolean" },
        entities: { type: "array", items: { type: "string" } },
        population: { type: "string" },
        sampleSize: { type: "integer" },
      },
      required: ["dependent", "independents", "equation", "periodStart", "periodEnd", "frequency", "technique", "sourcesNamed", "dataShape", "unit", "listedCompanies", "entities", "population", "sampleSize"],
    },
  };
}

export interface ExtractModelSpecOptions {
  /** The project's department domains: only their catalogue entries are offered. */
  domains: readonly Domain[];
  /** The department as the COO confirmed it (named in the system prompt). */
  department: string | null;
  usage?: AiUsageContext;
  now?: Date;
}

/** One Claude call (about ₦15–40), then the checks above. */
export async function extractModelSpec(chapterThree: string, opts: ExtractModelSpecOptions): Promise<ModelSpec> {
  const text = chapterThree.trim();
  if (text.length < 200) throw new ModelSpecError("Chapter 3 is too short to read a model from.");
  const excerpt = relevantSections(text);
  const offeredKeys = indicatorsForDomains(opts.domains).map((i) => i.key);
  const tool = modelSpecTool(offeredKeys);
  const raw = await callClaudeForJson<RawSpec>({
    system: MODEL_SPEC_TEXT.system(opts.department),
    user: `${MODEL_SPEC_TEXT.instruction(catalogueForPrompt(opts.domains), opts.domains)}\n\n═══ CHAPTER THREE (the data and model sections) ═══\n\n${excerpt}`,
    toolName: tool.name,
    toolDescription: tool.description,
    inputSchema: tool.inputSchema as unknown as Record<string, unknown>,
    maxTokens: 4096,
    usage: opts.usage,
  });
  return validateSpec(raw, text, opts.now ?? new Date(), offeredKeys);
}
