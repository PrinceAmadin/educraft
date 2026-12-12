/**
 * From the figures read out of the companies' accounts to the project's
 * company-by-year dataset. Pure.
 */

import { leastSquares } from "./econometrics";
import { gapText, missingYears, panelKey, roundTo, type Dataset, type MissingItem } from "./dataset-csv";
import { discretionaryAccruals, evaluateFormula, firmItem, formulaNames, formulaText, changesWithUnit, itemsNeeded, needsPriorYear, parseFormula, type FirmFacts, type FirmYear } from "./firm-measures";
import type { CompanyPlan } from "./company-filings";
import type { ReadItems } from "./company-report";
import type { ModelSpec } from "./model-spec";

export const COMPANY_SOURCE = "Audited annual reports of the sampled companies";

export interface ReadingForPanel {
  filingId: number;
  financialYear: number;
  items: ReadItems;
  currency: string | null;
}

export interface EvidenceRow {
  company: string;
  year: number;
  item: string;
  value: number | string;
  printed: string;
  page: number;
  filingId: number;
}

/** What the formulas of a company study need read, or null when none of its variables can be worked out from accounts. */
export function panelNeeds(spec: ModelSpec): { items: string[]; priorYear: boolean } | null {
  const formulas = spec.variables.flatMap((v) => (v.formula ? [parseFormula(v.formula)] : [])).filter((f) => f !== null);
  if (!spec.panel?.listedCompanies || !formulas.length) return null;
  const items = itemsNeeded(formulas);
  // Equity is read beside liabilities: it checks them, and gives them (assets less equity) where their total is not printed.
  if (items.includes("total_liabilities") && !items.includes("total_equity")) items.push("total_equity");
  if (items.includes("total_equity") && !items.includes("total_assets")) items.push("total_assets");
  return { items, priorYear: formulas.some(needsPriorYear) };
}

/**
 * Each company-year from its own accounts; a figure they did not give comes
 * from last year's column in the next accounts. When the two disagree by a
 * thousand times, one of them was read in the wrong unit and neither is used.
 */
export function mergeFacts(plans: CompanyPlan[], readings: ReadingForPanel[]): { facts: FirmFacts; evidence: EvidenceRow[]; warnings: string[] } {
  const facts: FirmFacts = new Map();
  const evidence: EvidenceRow[] = [];
  const warnings: string[] = [];
  const byId = new Map(readings.map((r) => [r.filingId, r]));
  for (const p of plans) {
    const own = new Map<number, FirmYear>();
    const mine = Object.values(p.filings).flatMap((id) => byId.get(id) ?? []);
    const years = [...new Set(mine.flatMap((r) => [r.financialYear, r.financialYear - 1]))].sort();
    for (const y of years) {
      const now = mine.find((r) => r.financialYear === y);
      const next = mine.find((r) => r.financialYear === y + 1);
      const a = now?.items[y] ?? {};
      const b = next?.items[y] ?? {};
      const year: FirmYear = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const first = a[key];
        // Last year's column in another currency is not the same figure.
        const second = now?.currency && next?.currency && now.currency !== next.currency && firmItem(key)?.kind === "money" ? undefined : b[key];
        if (first && second && typeof first.value === "number" && typeof second.value === "number" && first.value !== 0 && second.value !== 0) {
          const ratio = Math.abs(first.value / second.value);
          if (ratio > 300 || ratio < 1 / 300) {
            warnings.push(`${p.name} ${y}: ${firmItem(key)?.label ?? key} is ${first.printed} in the ${y} accounts and ${second.printed} in the ${y + 1} accounts, so neither was used.`);
            continue;
          }
        }
        // A figure looked up in the text beats the same one read from a scanned page.
        const pick = first && !(first.picture && second && !second.picture) ? first : second;
        if (!pick) continue;
        // The audit report, the board and the committees are always this year's: never taken from another year's accounts.
        year[key] = pick.value;
        evidence.push({ company: p.name, year: y, item: key, value: pick.value, printed: pick.picture ? `${pick.printed} (from a scanned page: check it)` : pick.printed, page: pick.page, filingId: (pick === first ? now! : next!).filingId });
      }
      if (year.total_liabilities === undefined && typeof year.total_assets === "number" && typeof year.total_equity === "number") {
        year.total_liabilities = year.total_assets - year.total_equity;
        const at = evidence.filter((e) => e.company === p.name && e.year === y && e.item === "total_equity").pop()!;
        evidence.push({ ...at, item: "total_liabilities", value: year.total_liabilities, printed: "worked out: total assets less total equity" });
      }
      const { total_assets: ta, total_liabilities: tl, total_equity: te } = year;
      if (typeof ta === "number" && typeof tl === "number" && typeof te === "number" && Math.abs(ta - tl - te) > 0.02 * Math.abs(ta)) {
        warnings.push(`${p.name} ${y}: total assets do not equal liabilities plus equity. Check these three figures.`);
      }
      own.set(y, year);
    }
    facts.set(p.name, own);
  }
  return { facts, evidence, warnings };
}

export function buildCompanyDataset(spec: ModelSpec, plans: CompanyPlan[], readings: ReadingForPanel[]): { dataset: Dataset; missing: MissingItem[]; evidence: EvidenceRow[]; warnings: string[] } {
  const { start, end } = spec.period;
  const { facts, evidence, warnings } = mergeFacts(plans, readings);
  const entities = plans.map((p) => p.name);
  const panel = { unit: spec.panel?.unit ?? "Company", entities };
  const formulas = spec.variables.map((v) => (v.formula ? parseFormula(v.formula) : null));
  // A company reporting in dollars keeps its ratios; a variable that is an amount of money (firm size) cannot stand beside naira ones.
  const inMoney = formulas.map((f) => f !== null && changesWithUnit(f));
  const foreign = new Map<string, Map<number, string>>();
  for (const p of plans) {
    const mine = Object.values(p.filings).flatMap((id) => readings.find((r) => r.filingId === id) ?? []);
    const years = new Map<number, string>();
    for (let y = start; y <= end; y++) {
      const used = evidence.filter((e) => e.company === p.name && e.year === y && firmItem(e.item)?.kind === "money");
      const other = used.map((e) => mine.find((r) => r.filingId === e.filingId)?.currency).find((c) => c && c !== "NGN");
      if (other) years.set(y, other);
    }
    foreign.set(p.name, years);
    if (years.size && inMoney.some(Boolean)) {
      const symbols = spec.variables.filter((_, i) => inMoney[i]).map((v) => v.symbol);
      warnings.push(`${p.name} reports in ${[...years.values()][0]} for ${[...years.keys()].join(", ")}, so ${symbols.join(" and ")} ${symbols.length === 1 ? "is" : "are"} left empty there: the other companies are in naira. Its ratios are used.`);
    }
  }
  const accruals = formulas.some((f) => f && formulaNames(f).includes("discretionary_accruals")) ? discretionaryAccruals(facts, leastSquares) : null;
  const missing: MissingItem[] = [];
  const columns = spec.variables.map((v, i) => {
    const base = { symbol: v.symbol, name: v.name, role: v.role, catalogueKey: null, decimals: 4 };
    const f = formulas[i];
    if (!f) {
      missing.push({ symbol: v.symbol, name: v.name, code: "NO_CATALOGUE_MATCH", reason: "Audited accounts do not show this in a form HQ can work out. The specialist adds this column." });
      return { ...base, unit: null, source: null, code: null, sourceNote: null, values: {} };
    }
    const values: Record<number, number> = {};
    entities.forEach((name, e) => {
      for (let y = start; y <= end; y++) {
        if (inMoney[i] && foreign.get(name)?.has(y)) continue;
        const value = evaluateFormula(f, name, y, { facts, accruals });
        if (value !== null) values[panelKey(e, y)] = roundTo(value, 4);
      }
    });
    const any = Object.keys(values).length > 0;
    if (!any) missing.push({ symbol: v.symbol, name: v.name, code: "FETCHED_EMPTY", reason: "The figures this needs were not found in the accounts. The specialist adds this column." });
    return { ...base, unit: null, source: any ? COMPANY_SOURCE : null, code: null, sourceNote: `worked out as ${formulaText(f)}`, values };
  });
  const dataset: Dataset = { start, end, frequency: "annual", columns, panel };
  for (const c of columns) {
    const gaps = c.source ? missingYears(dataset, c) : [];
    if (gaps.length) missing.push({ symbol: c.symbol, name: c.name, code: "YEARS_MISSING", reason: `Not found in the accounts for ${gapText(dataset, gaps)}. The specialist fills these cells, or they are left out of the estimation.`, years: gaps });
  }
  const pictures = evidence.filter((e) => e.printed.endsWith("check it)")).length;
  if (pictures) warnings.push(`${pictures} figures came from scanned pages, where HQ cannot look the digits up. They are marked in the figures file: check them against the accounts.`);
  if (evidence.some((e) => /^(?:board_|audit_committee_)/.test(e.item))) warnings.push("The counts of directors and committee members were made from the names listed in each report. The figures file shows who was counted: check a few of them.");
  if (accruals) warnings.push("Discretionary accruals are the residuals of one performance-adjusted modified Jones regression over all the companies and years together (too few companies a year for yearly regressions). Chapter 3 should say so.");
  if (formulas.some((f) => f && formulaNames(f).includes("auditor_tenure"))) warnings.push("Auditor tenure counts from the first year EduCraft read, so an auditor appointed earlier shows fewer years than the true number. Check the first years.");
  return { dataset, missing, evidence, warnings };
}

const cell = (s: string | number) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

/** Every figure with the page it is printed on and the document, for the specialist to check. */
export function evidenceCsv(rows: EvidenceRow[], urls: Map<number, string>): string {
  return (
    ["Company,Year,Figure,Value,As printed,Page in the PDF,Document"]
      .concat(rows.map((r) => [r.company, r.year, firmItem(r.item)?.label ?? r.item, r.value, r.printed, r.page, urls.get(r.filingId) ?? ""].map(cell).join(",")))
      .join("\n") + "\n"
  );
}
