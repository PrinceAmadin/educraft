/**
 * The Nigerian Exchange's public index of company filings (doclib.ngxgroup.com,
 * a SharePoint list read without a login): which document is the audited
 * annual accounts of which company for which year. Parsing only, no database
 * and no network, so the check script can hold it.
 *
 * The server answers in Atom XML whatever is asked for, 5,000 rows at most at a
 * time, and is often down for hours, so HQ keeps its own copy of the index.
 */

export const FILINGS_HOST = "doclib.ngxgroup.com";
const LIST = `https://${FILINGS_HOST}/_api/Web/Lists/GetByTitle('XFinancial_News')/items`;
export const FILINGS_PAGE = 2000;

/** The next page of filings after item `afterId`, oldest first. */
export function filingsUrl(afterId: number): string {
  const q = new URLSearchParams({
    $select: "Id,URL,Created,Type_of_Submission,CompanyName,CompanySymbol",
    $filter: `Id gt ${afterId}`,
    $orderby: "Id",
    $top: String(FILINGS_PAGE),
  });
  return `${LIST}?${q.toString().replace(/\+/g, "%20")}`;
}

export interface Filing {
  id: number;
  type: string;
  symbol: string;
  company: string;
  title: string;
  url: string;
  filedAt: string;
}

const unescapeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

/** Only documents on the Exchange's own host are ever opened. */
export function isFilingUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === FILINGS_HOST && /\.pdf$/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function parseFilings(xml: string): Filing[] {
  return xml
    .split("<entry")
    .slice(1)
    .map((e) => {
      const g = (k: string) => unescapeXml(new RegExp(`<d:${k}(?: [^>]*)?>([^<]*)<`).exec(e)?.[1] ?? "").replace(/\s+/g, " ").trim();
      return { id: Number(g("Id")), type: g("Type_of_Submission"), symbol: g("CompanySymbol").toUpperCase(), company: g("CompanyName"), title: g("Description"), url: g("Url").replace(/^http:/, "https:").replace(/ /g, "%20"), filedAt: g("Created") };
    })
    .filter((f) => Number.isInteger(f.id) && f.id > 0);
}

const NOT_ANNUAL =
  /un-?\s?_?audited|half|interim|quarter(?!\s?5)|\bq\s?[1-4]\b|\bh1\b|\bh2\b|[1-9]\s?-?\s?months?|delay|notice|notification|approval|board meeting|press release|presentation|forecast|clarification|postpone|corrigend|extension|management account/i;

/**
 * The financial year of a set of audited annual accounts, from its title
 * ("ZENITH BANK AUDITED DEC 2014", "AUDITED FINANCIAL STATEMENT FOR 2022"), or
 * null when the filing is something else. A title with no year is the year
 * before it was filed. A June 2016 half-year filed in 2016 is not annual; a
 * June year end filed later in the same year is.
 */
export function annualYear(f: Pick<Filing, "type" | "title" | "url" | "filedAt">): number | null {
  if (!/financial statement/i.test(f.type)) return null;
  const text = `${f.title} ${decodeURIComponent(f.url.split("/").pop() ?? "").replace(/[_-]+/g, " ")}`;
  // Since about 2022 the Exchange files the audited annual accounts as "QUARTER 5"; "AFS" is audited financial statements.
  if (!/audit|annual\s*(?:report|accounts)|quarter\s?5|\bAFS\b/i.test(text) || NOT_ANNUAL.test(text)) return null;
  const filed = Number(f.filedAt.slice(0, 4));
  const stated = [...f.title.matchAll(/(?:^|\D)(20\d\d|19\d\d)(?!\d)/g)].map((m) => Number(m[1])).filter((y) => y <= filed && y >= filed - 4);
  if (!stated.length) return filed - 1;
  const year = Math.max(...stated);
  // "YEAR ENDED ... JUNE 2016" by a company with a December year end is a half-year in disguise; banks file those audited.
  if (year === filed && /\b(?:jun|june)\b/i.test(f.title) && !/year end/i.test(f.title)) return null;
  return year;
}

/** "ACCESS HOLDINGS PLC" -> "Access Holdings Plc"; short names that are initials stay as they are. */
export function companyName(raw: string): string {
  const s = raw.replace(/\s+/g, " ").trim();
  if (s !== s.toUpperCase()) return s;
  return s
    .split(" ")
    .map((w) => (/^(?:PLC|LTD|LIMITED)\.?$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w.length <= 3 && !/^(?:AND|THE|FOR|OF)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()))
    .join(" ");
}

// ─── Choosing the sample ─────────────────────────────────────────────────────

export interface CompanyCandidate {
  name: string;
  /** Every symbol the company has traded under (GUARANTY, then GTCO). */
  symbols: string[];
}

export interface CompanyPlan extends CompanyCandidate {
  /** financial year -> the filing to read. */
  filings: Record<number, number>;
  /** Years of the period the accounts cover, from their own filing or the next year's comparative column. */
  covered: number;
}

/** Below this share of the period a company is left out: an unbalanced panel helps nobody. */
export const MIN_COVERAGE = 0.7;
export const DEFAULT_SAMPLE = 12;
export const MAX_SAMPLE = 20;

/** Pure: the companies with the most complete accounts for the period, best first, at most `size`. */
export function planSample(
  candidates: CompanyCandidate[],
  filings: { id: number; symbol: string; financialYear: number | null; filedAt: string | Date }[],
  period: { start: number; end: number },
  opts: { size?: number | null; priorYear: boolean }
): { chosen: CompanyPlan[]; left: CompanyPlan[] } {
  const size = Math.min(MAX_SAMPLE, Math.max(3, opts.size ?? DEFAULT_SAMPLE));
  const from = period.start - (opts.priorYear ? 1 : 0);
  const span = period.end - period.start + 1;
  const plans = candidates.map((c) => {
    const own: Record<number, number> = {};
    const at: Record<number, number> = {};
    for (const f of filings) {
      if (f.financialYear === null || !c.symbols.includes(f.symbol) || f.financialYear < from || f.financialYear > period.end + 1) continue;
      // The last one filed for a year is the corrected or complete one.
      const t = new Date(f.filedAt).getTime();
      if (own[f.financialYear] === undefined || t >= at[f.financialYear]) {
        own[f.financialYear] = f.id;
        at[f.financialYear] = t;
      }
    }
    let covered = 0;
    for (let y = period.start; y <= period.end; y++) if (own[y] !== undefined || own[y + 1] !== undefined) covered++;
    // The year after the period is read only for a last year that has no accounts of its own.
    if (own[period.end] !== undefined) delete own[period.end + 1];
    return { ...c, filings: own, covered };
  });
  const enough = plans.filter((p) => p.covered / span >= MIN_COVERAGE).sort((a, b) => b.covered - a.covered || Object.keys(b.filings).length - Object.keys(a.filings).length || a.name.localeCompare(b.name));
  const chosen = enough.slice(0, size).sort((a, b) => a.name.localeCompare(b.name));
  return { chosen, left: plans.filter((p) => !chosen.includes(p)) };
}
