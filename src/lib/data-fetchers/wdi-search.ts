/**
 * The World Bank's own list of about 1,500 development indicators, searched for
 * a variable the hand-checked catalogue does not have (12 Dec 2026). Three
 * safeguards replace the hand check: Claude picks only from candidates the
 * search found, or none; the series must actually hold values for Nigeria in
 * the period; and the World Bank's own metadata must say CC BY 4.0.
 */

import { callClaudeForJson } from "@/lib/anthropic";
import type { AiUsageContext } from "@/lib/ai-usage-log";
import type { SpecVariable } from "./model-spec";
import { fetchWorldBankSeries } from "./sources/world-bank";
import { timedGetJson, type FetchLike, type RequestLogEntry } from "./timed-fetch";

export const WDI_LIST_URL = "https://api.worldbank.org/v2/sources/2/indicators?format=json&per_page=2000";
export const wdiMetadataUrl = (code: string) => `https://api.worldbank.org/v2/sources/2/series/${encodeURIComponent(code)}/metadata?format=json`;
const CANDIDATES = 20;
const LIST_TIMEOUT_MS = 25_000;

export interface WdiIndicator {
  code: string;
  name: string;
  note: string;
}

export function parseWdiList(json: unknown): WdiIndicator[] {
  const rows = Array.isArray(json) && Array.isArray(json[1]) ? (json[1] as { id?: string; name?: string; sourceNote?: string }[]) : [];
  return rows.filter((r) => r.id && r.name).map((r) => ({ code: r.id!, name: r.name!, note: (r.sourceNote ?? "").replace(/\s+/g, " ").trim() }));
}

const STOP = new Set("the of and in to a an for on by as is at from with per cent percent percentage total rate value measured annual nigeria nigerian naira level ratio proxy proxied natural logarithm log index number billion million real current constant prices".split(" "));
/** Words a Nigerian chapter uses for what the World Bank calls something else. */
const SYNONYMS: Record<string, string[]> = {
  openness: ["trade"],
  investment: ["capital", "formation"],
  capital: ["formation"],
  expenditure: ["expense", "consumption", "spending"],
  spending: ["expense", "expenditure"],
  debt: ["debt"],
  poverty: ["poverty", "headcount"],
  labour: ["labor"],
  enrolment: ["enrollment"],
  fertiliser: ["fertilizer"],
  credit: ["credit"],
  savings: ["savings", "saving"],
  aid: ["assistance", "oda"],
  governance: ["estimate", "effectiveness"],
  crude: ["oil", "fuel"],
  women: ["female"],
  men: ["male"],
};
const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(?:ies)$/, "y").replace(/s$/, ""));

/** Pure: the indicators whose names share most with the variable's name and measure, rarer words counting more. */
export function wdiCandidates(list: WdiIndicator[], v: Pick<SpecVariable, "name" | "measure">, limit = CANDIDATES): WdiIndicator[] {
  const asked = new Set<string>();
  for (const w of words(`${v.name} ${v.measure}`)) {
    asked.add(w);
    for (const s of SYNONYMS[w] ?? []) asked.add(s.replace(/s$/, ""));
  }
  if (!asked.size) return [];
  const seen = new Map<string, number>();
  const names = list.map((i) => new Set(words(i.name)));
  for (const n of names) for (const w of n) seen.set(w, (seen.get(w) ?? 0) + 1);
  return list
    .map((i, at) => ({ i, score: [...names[at]].reduce((s, w) => s + (asked.has(w) ? Math.log(list.length / (seen.get(w) ?? 1)) : 0), 0) / Math.sqrt(4 + names[at].size) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.i);
}

export const WDI_TEXT = {
  system: "You match the variables of a Nigerian research model to World Bank series. A match measures the same thing in the same way; a near miss is not a match.",
  instruction:
    "For each variable below, give the code of the one candidate that measures what the chapter measures (same concept, and the same form: share of GDP, growth rate, current or constant prices, per head), or \"none\". A variable the chapter measures in naira is not matched by a dollar series or a share of GDP. Use the record_matches tool.",
} as const;

/** The World Bank's metadata for the series says it may be reused (CC BY 4.0). */
export function isOpenLicence(json: unknown): boolean {
  const text = JSON.stringify(json ?? "");
  return /"License_Type","value":"CC BY-?\s?4\.0/i.test(text);
}

/** The World Bank sometimes leaves a connection hanging and answers the next at once: three short tries beat one long one. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await ask();
    } catch (error) {
      if (i === 3) throw error;
    }
  }
}

/**
 * Finds a series for every variable without a catalogue entry. One list
 * request, one Claude call when there is anything to choose from, then two
 * checks per match. Never throws: a variable that is not found stays missing.
 */
export async function findWdiSeries(
  variables: SpecVariable[],
  period: { start: number; end: number },
  opts: { usage?: AiUsageContext; fetchImpl?: FetchLike; log?: RequestLogEntry[]; print?: (line: string) => void } = {}
): Promise<Map<string, { code: string; name: string }>> {
  const found = new Map<string, { code: string; name: string }>();
  const open = variables.filter((v) => !v.catalogueKey);
  if (!open.length) return found;
  const log = opts.log ?? [];
  const http = { fetchImpl: opts.fetchImpl, print: opts.print };
  try {
    const list = parseWdiList(await patiently(() => timedGetJson("World Bank", WDI_LIST_URL, log, { ...http, timeoutMs: LIST_TIMEOUT_MS })));
    const offers = open.map((v) => ({ v, c: wdiCandidates(list, v) })).filter((o) => o.c.length);
    if (!offers.length) return found;
    const raw = await callClaudeForJson<{ matches?: { symbol?: string; code?: string }[] }>({
      system: WDI_TEXT.system,
      user: `${WDI_TEXT.instruction}\n\n${offers.map((o) => `${o.v.symbol}: ${o.v.name}. Measured as: ${o.v.measure || "not stated"}\nCandidates:\n${o.c.map((i) => `  ${i.code}: ${i.name}`).join("\n")}`).join("\n\n")}`,
      toolName: "record_matches",
      toolDescription: "Record, for each variable, the World Bank series that measures it, or none.",
      inputSchema: {
        type: "object",
        properties: { matches: { type: "array", items: { type: "object", properties: { symbol: { type: "string" }, code: { type: "string" } }, required: ["symbol", "code"] } } },
        required: ["matches"],
      },
      maxTokens: 1500,
      timeoutMs: 60_000,
      usage: opts.usage,
    });
    for (const m of Array.isArray(raw.matches) ? raw.matches : []) {
      const offer = offers.find((o) => o.v.symbol === m.symbol);
      const pick = offer?.c.find((i) => i.code === m.code);
      if (!offer || !pick) continue;
      try {
        const [series, meta] = await Promise.all([
          patiently(() => fetchWorldBankSeries(pick.code, period.start, period.end, log, { ...http, timeoutMs: 10_000 })),
          patiently(() => timedGetJson("World Bank", wdiMetadataUrl(pick.code), log, { ...http, timeoutMs: 10_000 })),
        ]);
        if (Object.keys(series.values).length >= 5 && isOpenLicence(meta)) found.set(offer.v.symbol, { code: pick.code, name: pick.name });
      } catch {
        // Not confirmed: it stays missing.
      }
    }
  } catch (error) {
    (opts.print ?? console.warn)(`[secondary-data] the World Bank list could not be searched: ${(error as Error).message}`);
  }
  return found;
}
