/**
 * Company-level variables (audit quality, leverage, board size…) for Mode 5
 * studies of Nigerian listed firms. Two layers, both pure:
 *
 *   FIRM_ITEMS   the figures and facts read from a company's audited accounts,
 *                as printed (company-report.ts reads them, with the page);
 *   a formula    what Chapter 3 measures with them: "ln(total_assets)",
 *                "total_liabilities / total_assets", "abs(discretionary_accruals)".
 *
 * Claude writes the formula when it reads Chapter 3; parseFormula accepts only
 * the items, derived measures and functions below, and the arithmetic is done
 * here, never by the model.
 */

export interface FirmItem {
  key: string;
  label: string;
  hint: string;
  /** money = in the currency of the accounts (scaled to units); number = a count, a ratio or a per-share amount; text = a name or a date. */
  kind: "money" | "number" | "text";
}

export const FIRM_ITEMS: readonly FirmItem[] = [
  { key: "total_assets", label: "Total assets", hint: "statement of financial position", kind: "money" },
  { key: "current_assets", label: "Total current assets", hint: "statement of financial position; not shown by banks and insurers", kind: "money" },
  { key: "ppe", label: "Property, plant and equipment", hint: "carrying amount", kind: "money" },
  { key: "intangible_assets", label: "Intangible assets", hint: "carrying amount", kind: "money" },
  { key: "inventories", label: "Inventories", hint: "carrying amount", kind: "money" },
  { key: "receivables", label: "Trade and other receivables", hint: "for a bank, loans and advances to customers; for an insurer, trade receivables", kind: "money" },
  { key: "cash", label: "Cash and cash equivalents", hint: "statement of financial position", kind: "money" },
  { key: "total_liabilities", label: "Total liabilities", hint: "statement of financial position", kind: "money" },
  { key: "current_liabilities", label: "Total current liabilities", hint: "not shown by banks and insurers", kind: "money" },
  { key: "non_current_liabilities", label: "Total non-current liabilities", hint: "not shown by banks and insurers", kind: "money" },
  { key: "borrowings", label: "Borrowings", hint: "total interest-bearing loans, current and non-current", kind: "money" },
  { key: "trade_payables", label: "Trade and other payables", hint: "statement of financial position", kind: "money" },
  { key: "deposits", label: "Deposits from customers", hint: "banks", kind: "money" },
  { key: "loans", label: "Loans and advances to customers", hint: "banks, net", kind: "money" },
  { key: "total_equity", label: "Total equity", hint: "statement of financial position", kind: "money" },
  { key: "share_capital", label: "Share capital", hint: "issued share capital", kind: "money" },
  { key: "retained_earnings", label: "Retained earnings", hint: "statement of financial position", kind: "money" },
  { key: "revenue", label: "Revenue", hint: "revenue or turnover; gross earnings for a bank; insurance revenue or gross premium income for an insurer", kind: "money" },
  { key: "cost_of_sales", label: "Cost of sales", hint: "income statement, as a positive amount", kind: "money" },
  { key: "gross_profit", label: "Gross profit", hint: "income statement", kind: "money" },
  { key: "operating_profit", label: "Operating profit", hint: "profit before interest and tax", kind: "money" },
  { key: "operating_expenses", label: "Operating expenses", hint: "total, as a positive amount", kind: "money" },
  { key: "interest_income", label: "Interest income", hint: "banks", kind: "money" },
  { key: "interest_expense", label: "Interest expense or finance cost", hint: "as a positive amount", kind: "money" },
  { key: "profit_before_tax", label: "Profit before tax", hint: "negative for a loss", kind: "money" },
  { key: "income_tax", label: "Income tax expense", hint: "positive for an expense", kind: "money" },
  { key: "profit_after_tax", label: "Profit after tax", hint: "profit for the year, negative for a loss", kind: "money" },
  { key: "depreciation", label: "Depreciation and amortisation", hint: "as a positive amount", kind: "money" },
  { key: "operating_cash_flow", label: "Net cash from operating activities", hint: "statement of cash flows, negative for an outflow", kind: "money" },
  { key: "capital_expenditure", label: "Purchase of property, plant and equipment", hint: "statement of cash flows, as a positive amount", kind: "money" },
  { key: "dividends_paid", label: "Dividends paid", hint: "statement of cash flows, as a positive amount", kind: "money" },
  { key: "premium_income", label: "Gross premium income", hint: "insurers", kind: "money" },
  { key: "claims", label: "Claims expenses", hint: "insurers, as a positive amount", kind: "money" },
  { key: "staff_costs", label: "Staff costs", hint: "personnel expenses, as a positive amount", kind: "money" },
  { key: "donations", label: "Donations and corporate social responsibility spending", hint: "directors' report", kind: "money" },
  { key: "directors_remuneration", label: "Directors' remuneration", hint: "total paid to directors", kind: "money" },
  { key: "audit_fee", label: "Auditor's remuneration", hint: "the audit fee, notes to the accounts", kind: "money" },
  { key: "earnings_per_share", label: "Basic earnings per share", hint: "in kobo, as printed", kind: "number" },
  { key: "dividend_per_share", label: "Dividend per share", hint: "in kobo, declared for the year", kind: "number" },
  { key: "shares_outstanding", label: "Number of ordinary shares in issue", hint: "in units, not thousands", kind: "number" },
  { key: "employees", label: "Number of employees", hint: "at the year end or the average, as disclosed", kind: "number" },
  { key: "npl_ratio", label: "Non-performing loans ratio", hint: "banks, in per cent", kind: "number" },
  { key: "capital_adequacy_ratio", label: "Capital adequacy ratio", hint: "banks, in per cent", kind: "number" },
  { key: "board_size", label: "Directors on the board", hint: "count at the year end", kind: "number" },
  { key: "board_non_executive", label: "Non-executive directors", hint: "count, independent ones included", kind: "number" },
  { key: "board_independent", label: "Independent directors", hint: "count", kind: "number" },
  { key: "board_women", label: "Women on the board", hint: "count", kind: "number" },
  { key: "board_meetings", label: "Board meetings in the year", hint: "count", kind: "number" },
  { key: "audit_committee_size", label: "Audit committee members", hint: "statutory audit committee, shareholders' representatives included", kind: "number" },
  { key: "audit_committee_non_executive", label: "Non-executive directors on the audit committee", hint: "count of board directors on it who are not executives, independent ones included; shareholders' representatives are not directors, so never count them", kind: "number" },
  { key: "audit_committee_independent", label: "Independent members of the audit committee", hint: "count of independent non-executive directors on it", kind: "number" },
  { key: "audit_committee_experts", label: "Audit committee members with accounting or finance qualifications", hint: "count of members shown with ICAN, ANAN, ACCA, FCA, ACA, CFA, CNA or a stated finance background", kind: "number" },
  { key: "audit_committee_meetings", label: "Audit committee meetings in the year", hint: "count", kind: "number" },
  { key: "directors_shares", label: "Shares held by directors", hint: "direct and indirect, in units", kind: "number" },
  { key: "largest_shareholding", label: "Largest shareholding", hint: "in per cent", kind: "number" },
  { key: "foreign_shareholding", label: "Foreign shareholding", hint: "in per cent", kind: "number" },
  { key: "auditor", label: "External auditor", hint: "the firm that signed the audit report", kind: "text" },
  { key: "audit_report_date", label: "Date of the audit report", hint: "YYYY-MM-DD", kind: "text" },
  { key: "year_end", label: "Financial year end", hint: "YYYY-MM-DD", kind: "text" },
];

const ITEM = new Map(FIRM_ITEMS.map((i) => [i.key, i]));
export const firmItem = (key: string) => ITEM.get(key) ?? null;

/** Measures worked out in code from several items or several years. */
export const DERIVED: Readonly<Record<string, { label: string; hint: string; needs: string[]; unit: string }>> = {
  big4: { label: "Audited by a Big Four firm", hint: "1 for Deloitte, PwC, EY or KPMG (a joint audit with one of them included), 0 otherwise", needs: ["auditor"], unit: "1 = yes, 0 = no" },
  auditor_tenure: { label: "Auditor tenure", hint: "consecutive years with the same auditor", needs: ["auditor"], unit: "years" },
  audit_report_lag: { label: "Audit report lag", hint: "days from the year end to the audit report", needs: ["audit_report_date", "year_end"], unit: "days" },
  discretionary_accruals: {
    label: "Discretionary accruals",
    hint: "residuals of the performance-adjusted modified Jones model, scaled by last year's total assets; signed, so use abs() for the absolute value",
    needs: ["total_assets", "profit_after_tax", "operating_cash_flow", "revenue", "receivables", "ppe"],
    unit: "share of last year's total assets",
  },
};

const FUNCTIONS = ["ln", "abs", "lag", "delta", "avg"] as const;
type Fn = (typeof FUNCTIONS)[number];

export type Formula = { t: "n"; v: number } | { t: "id"; v: string } | { t: "fn"; f: Fn; a: Formula } | { t: "op"; o: "+" | "-" | "*" | "/"; a: Formula; b: Formula };

/** The formula as a tree, or null when it uses anything but the items, the functions and + - * / ( ). */
export function parseFormula(text: string): Formula | null {
  const src = text.trim();
  if (!src || src.length > 300) return null;
  const tokens = src.match(/[a-z_][a-z0-9_]*|\d+(?:\.\d+)?|[-+*/()]/gi) ?? [];
  if (tokens.join("") !== src.replace(/\s+/g, "")) return null;
  let i = 0;
  const peek = () => tokens[i];
  class Bad extends Error {}
  const expr = (): Formula => {
    let a = term();
    while (peek() === "+" || peek() === "-") a = { t: "op", o: tokens[i++] as "+" | "-", a, b: term() };
    return a;
  };
  const term = (): Formula => {
    let a = unary();
    while (peek() === "*" || peek() === "/") a = { t: "op", o: tokens[i++] as "*" | "/", a, b: unary() };
    return a;
  };
  const unary = (): Formula => {
    if (peek() !== "-") return atom();
    i++;
    return { t: "op", o: "-", a: { t: "n", v: 0 }, b: unary() };
  };
  const atom = (): Formula => {
    const tok = tokens[i++];
    if (tok === undefined) throw new Bad();
    if (tok === "(") {
      const a = expr();
      if (tokens[i++] !== ")") throw new Bad();
      return a;
    }
    if (/^\d/.test(tok)) return { t: "n", v: Number(tok) };
    const name = tok.toLowerCase();
    if ((FUNCTIONS as readonly string[]).includes(name)) {
      if (tokens[i++] !== "(") throw new Bad();
      const a = expr();
      if (tokens[i++] !== ")") throw new Bad();
      return { t: "fn", f: name as Fn, a };
    }
    if (Object.prototype.hasOwnProperty.call(DERIVED, name) || (ITEM.has(name) && ITEM.get(name)!.kind !== "text")) return { t: "id", v: name };
    throw new Bad();
  };
  try {
    const out = expr();
    return i === tokens.length && formulaNames(out).length ? out : null;
  } catch {
    return null;
  }
}

export function formulaNames(f: Formula): string[] {
  if (f.t === "id") return [f.v];
  if (f.t === "fn") return formulaNames(f.a);
  if (f.t === "op") return [...new Set([...formulaNames(f.a), ...formulaNames(f.b)])];
  return [];
}

/** The items to read from the accounts for these formulas. */
export function itemsNeeded(formulas: Formula[]): string[] {
  const out = new Set<string>();
  for (const f of formulas) for (const n of formulaNames(f)) for (const k of DERIVED[n]?.needs ?? [n]) out.add(k);
  return FIRM_ITEMS.filter((i) => out.has(i.key)).map((i) => i.key);
}

/** Whether a formula needs the year before the first one (lag, change, average, tenure, accruals). */
export function needsPriorYear(f: Formula): boolean {
  if (f.t === "id") return f.v === "discretionary_accruals" || f.v === "auditor_tenure";
  if (f.t === "fn") return f.f === "lag" || f.f === "delta" || f.f === "avg" || needsPriorYear(f.a);
  return f.t === "op" ? needsPriorYear(f.a) || needsPriorYear(f.b) : false;
}

/** What one company-year's accounts gave: item -> value (money in units of the accounts' currency). */
export type FirmYear = Record<string, number | string | undefined>;
/** company -> year -> items */
export type FirmFacts = Map<string, Map<number, FirmYear>>;

const BIG4 = /deloitte|akintola|pricewaterhouse|\bpwc\b|ernst|\bey\b|kpmg/i;

export function isBigFour(auditor: string): boolean {
  return BIG4.test(auditor);
}

/** The same audit firm under the names it signs with ("Akintola Williams Deloitte", "Deloitte & Touche"). */
export function auditorKey(name: string): string {
  const s = name.toLowerCase();
  if (/deloitte|akintola/.test(s)) return "deloitte";
  if (/pricewaterhouse|\bpwc\b/.test(s)) return "pwc";
  if (/ernst|\bey\b/.test(s)) return "ey";
  if (/kpmg/.test(s)) return "kpmg";
  return s.replace(/\((?:chartered accountants|nigeria)\)|chartered accountants|professional services|nigeria|\bplc\b|\bllp\b|\band\b|&|[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 2).join(" ");
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * The residuals of the performance-adjusted modified Jones model over every
 * company-year the facts allow, by pooled least squares:
 *   TA/A(-1) = b0 + b1·1/A(-1) + b2·(ΔREV − ΔREC)/A(-1) + b3·PPE/A(-1) + b4·ROA
 * where TA = profit after tax − operating cash flow. Null below 15 rows.
 */
export function discretionaryAccruals(facts: FirmFacts, solve: (X: number[][], y: number[]) => { residuals: number[] } | null): Map<string, number> | null {
  const keys: string[] = [];
  const X: number[][] = [];
  const y: number[] = [];
  for (const [company, byYear] of facts) {
    for (const [year, now] of byYear) {
      const before = byYear.get(year - 1);
      if (!before) continue;
      const A = num(before.total_assets);
      const v = [now.profit_after_tax, now.operating_cash_flow, now.revenue, before.revenue, now.receivables, before.receivables, now.ppe].map(num);
      if (!A || A <= 0 || v.some((x) => x === null)) continue;
      const [pat, cfo, rev, rev0, rec, rec0, ppe] = v as number[];
      keys.push(`${company}|${year}`);
      // 1/A is scaled so it is not lost beside the ratios; the scale only changes its coefficient.
      X.push([1, 1e9 / A, (rev - rev0 - (rec - rec0)) / A, ppe / A, pat / A]);
      y.push((pat - cfo) / A);
    }
  }
  if (X.length < 15) return null;
  const fit = solve(X, y);
  return fit ? new Map(keys.map((k, i) => [k, fit.residuals[i]])) : null;
}

/** Consecutive years up to `year` with the same auditor, as far back as the accounts read go. */
function tenure(byYear: Map<number, FirmYear>, year: number): number | null {
  const now = byYear.get(year)?.auditor;
  if (typeof now !== "string" || !now) return null;
  const key = auditorKey(now);
  let n = 1;
  for (let y = year - 1; ; y--) {
    const a = byYear.get(y)?.auditor;
    if (typeof a !== "string" || auditorKey(a) !== key) return n;
    n++;
  }
}

export interface EvaluateContext {
  facts: FirmFacts;
  accruals: Map<string, number> | null;
}

export function evaluateFormula(f: Formula, company: string, year: number, ctx: EvaluateContext): number | null {
  const byYear = ctx.facts.get(company);
  const go = (n: Formula, y: number): number | null => {
    if (n.t === "n") return n.v;
    if (n.t === "id") {
      const own = byYear?.get(y);
      if (!own) return null;
      switch (n.v) {
        case "big4":
          return typeof own.auditor === "string" && own.auditor ? Number(isBigFour(own.auditor)) : null;
        case "auditor_tenure":
          return tenure(byYear!, y);
        case "audit_report_lag": {
          const days = (Date.parse(String(own.audit_report_date)) - Date.parse(String(own.year_end))) / 86_400_000;
          return Number.isFinite(days) && days > 0 && days < 1500 ? Math.round(days) : null;
        }
        case "discretionary_accruals":
          return ctx.accruals?.get(`${company}|${y}`) ?? null;
        default:
          return num(own[n.v]);
      }
    }
    if (n.t === "fn") {
      const a = go(n.a, y);
      if (n.f === "lag") return go(n.a, y - 1);
      if (n.f === "delta" || n.f === "avg") {
        const b = go(n.a, y - 1);
        return a === null || b === null ? null : n.f === "delta" ? a - b : (a + b) / 2;
      }
      if (a === null) return null;
      return n.f === "ln" ? (a > 0 ? Math.log(a) : null) : Math.abs(a);
    }
    const a = go(n.a, y);
    const b = go(n.b, y);
    if (a === null || b === null) return null;
    const v = n.o === "+" ? a + b : n.o === "-" ? a - b : n.o === "*" ? a * b : b === 0 ? null : a / b;
    return v !== null && Number.isFinite(v) ? v : null;
  };
  return go(f, year);
}

/** Whether the result is itself an amount of money, so it differs with the currency: ln(total assets) does, a ratio does not. */
export function changesWithUnit(f: Formula): boolean {
  const at = (unit: number) => {
    const year = (grow: number): FirmYear => Object.fromEntries(FIRM_ITEMS.map((item, i) => [item.key, item.kind === "money" ? (i + 2) * grow * unit : item.kind === "text" ? "2020-01-01" : i + 1]));
    const facts: FirmFacts = new Map([["x", new Map([[2018, year(1)], [2019, year(1.3)], [2020, year(1.7)]])]]);
    return evaluateFormula(f, "x", 2020, { facts, accruals: new Map([["x|2020", 1], ["x|2019", 1]]) });
  };
  const [a, b] = [at(1), at(1000)];
  return a !== null && b !== null && Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a));
}

/** The formula in words, for the notes under the data: "Total liabilities / Total assets". */
export function formulaText(f: Formula): string {
  if (f.t === "n") return String(f.v);
  if (f.t === "id") return (DERIVED[f.v]?.label ?? ITEM.get(f.v)?.label ?? f.v).replace(/^./, (c) => c.toLowerCase());
  if (f.t === "fn") return { ln: "natural log of ", abs: "absolute value of ", lag: "last year's ", delta: "change in ", avg: "average of this and last year's " }[f.f] + formulaText(f.a);
  const wrap = (x: Formula) => (x.t === "op" && "+-".includes(x.o) ? `(${formulaText(x)})` : formulaText(x));
  return `${wrap(f.a)} ${f.o === "*" ? "×" : f.o === "/" ? "÷" : f.o} ${wrap(f.b)}`;
}

/** For the model-reading prompt. */
export function firmItemsForPrompt(): string {
  return [...FIRM_ITEMS.filter((i) => i.kind !== "text").map((i) => `${i.key}: ${i.label} (${i.hint})`), ...Object.entries(DERIVED).map(([k, d]) => `${k}: ${d.label} (${d.hint})`)].join("\n");
}
