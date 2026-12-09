/**
 * The ENT report's money, computed. Pure: no database, no Claude.
 *
 * Claude proposes the business's INPUTS only (what it buys to start, how it is funded, what it
 * sells and at what price, how many it sells each year, what its people and its running costs
 * cost). Every table in the report is computed here from those inputs, so every total adds up,
 * the balance sheet balances, and the income statement agrees with the demand schedule, which
 * the founder's hand-written samples did not always manage (AgroRoute's income statement and
 * demand schedule show different revenue for the same year).
 *
 * A capital figure the student gave (a grant of ₦2,500,000, say) is a hard constraint: the
 * capital items are fitted to it exactly, and the sources of funds total it exactly.
 *
 * Money is whole naira throughout. Every total is the sum of rounded parts, never a rounded
 * sum, so a reader adding up a column always gets the printed total.
 */

export const ENT_YEARS = 5;

export type EntCapitalKind = "ASSET" | "STARTUP" | "WORKING_CAPITAL";
export type EntFundingKind = "GRANT" | "EQUITY" | "LOAN";

export interface EntCapitalItem {
  item: string;
  description: string;
  amount: number;
  /** ASSET is depreciated; STARTUP (registration, branding, launch) is spent in Year 1; WORKING_CAPITAL is cash kept to run on. */
  kind: EntCapitalKind;
  /** Straight-line life of an ASSET, in years (default 5). */
  usefulLifeYears?: number | null;
}

export interface EntFunding {
  source: string;
  kind: EntFundingKind;
  /** Share of the total capital, in percent. */
  sharePct: number;
  /** A loan's yearly interest rate, in percent. */
  interestRatePct?: number | null;
  /** A loan's term in years, repaid in equal parts. */
  tenorYears?: number | null;
}

export interface EntStream {
  name: string;
  /** What one sale is: "delivery", "crate", "monthly subscription", "repair job". */
  unit: string;
  /** Year 1 price of one unit, in naira. */
  unitPrice: number;
  /** Units sold in each of Years 1 to 5. */
  unitsPerYear: number[];
}

export interface EntStaff {
  role: string;
  duties: string;
  /** People in this role in each of Years 1 to 5. */
  headcount: number[];
  /** Year 1 monthly salary of one person, in naira. */
  monthlySalary: number;
}

export interface EntRunningCost {
  item: string;
  /** Year 1 monthly cost, in naira. */
  monthly: number;
}

export interface EntInputs {
  /** The cover's subtitle after the business name: "A Business to Business Farm to Retail Logistics Enterprise". */
  subtitle: string;
  capitalItems: EntCapitalItem[];
  funding: EntFunding[];
  /** The first stream is the main one: installed capacity is measured in its unit. */
  streams: EntStream[];
  priceGrowthPct: number;
  /** Cost of goods sold (materials, stock, direct costs), as a percentage of revenue. */
  cogsPct: number;
  staff: EntStaff[];
  salaryGrowthPct: number;
  runningCosts: EntRunningCost[];
  costGrowthPct: number;
  market: {
    /** What the market is counted in: "restaurants", "households", "students". */
    unit: string;
    /** Buyers in the target market in Year 1. */
    potentialYear1: number;
    growthPct: number;
    /** Buyers already served by competitors in Year 1. */
    existingSupplyYear1: number;
    supplyGrowthPct: number;
    /** Buyers this business serves in each of Years 1 to 5. */
    customersPerYear: number[];
  };
  capacity: {
    /** Most units of the main stream the business can deliver in a year, as set up. */
    perYear: number;
    /** How the figure is arrived at: "3 tonnes a day, 300 days". */
    basis: string;
  };
  scale: "SMALL" | "MEDIUM" | "LARGE";
  /** Months of outgoings the working-capital table shows (usually 3). */
  workingCapitalMonths: number;
}

export type EntTableId = "prices" | "capital" | "funding" | "workingCapital" | "demand" | "staff" | "capacity" | "income" | "balance";

/** How a table's arithmetic is checked: `row` = sum of `plus` less sum of `minus`, column by column. */
export interface EntIdentity {
  row: number;
  plus: number[];
  minus: number[];
}

export interface EntTable {
  id: EntTableId;
  /** "Total capital requirement", printed as "Table 2.1: Total capital requirement". */
  caption: string;
  /** The template section it belongs to ("2.1"). */
  section: string;
  header: string[];
  rows: string[][];
  identities: EntIdentity[];
}

export interface EntModel {
  version: 1;
  capitalTotal: number;
  /** The capital the student gave, when they gave one. */
  capitalGiven: number | null;
  revenue: number[];
  cogs: number[];
  grossProfit: number[];
  staffCost: number[];
  runningCost: number[];
  startupExpense: number[];
  ebitda: number[];
  depreciation: number[];
  interest: number[];
  netProfit: number[];
  marginPct: number[];
  balance: { netAssets: number[]; cash: number[]; totalAssets: number[]; loan: number[]; paidIn: number[]; retained: number[]; totalLiabilitiesEquity: number[] };
  /** First year with a net profit, or null when none of the five has one. */
  breakEvenYear: number | null;
  /** First year by whose end the profit plus depreciation earned so far covers the capital, or null. */
  paybackYear: number | null;
  /** Headcount in Year 1. */
  staffYear1: number;
  /** One month of Year 1 outgoings (salaries, running costs, an average month of cost of goods sold). */
  monthlyOutgoingsYear1: number;
  workingCapitalReserve: number;
  tables: EntTable[];
  /** Plain sentences for the card: what was adjusted, what looks thin. */
  notes: string[];
}

// ─── Formatting ──────────────────────────────────────────────────────────────

/** 2500000 -> "2,500,000"; a negative figure in brackets, as accounts print it: "(150,000)". */
export function naira(n: number): string {
  const r = Math.round(n);
  const s = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return r < 0 ? `(${s})` : s;
}

export function pct(n: number): string {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function underThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const tail = rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? ` ${ONES[rest % 10]}` : ""}`;
  if (!h) return tail;
  return `${ONES[h]} Hundred${tail ? ` and ${tail}` : ""}`;
}

/**
 * A whole naira amount in words, as the founder's samples write it:
 * 2500000 -> "Two Million, Five Hundred Thousand Naira".
 */
export function nairaInWords(amount: number): string {
  let n = Math.round(Math.abs(amount));
  if (n === 0) return "Zero Naira";
  const groups: [number, string][] = [
    [1_000_000_000_000, "Trillion"],
    [1_000_000_000, "Billion"],
    [1_000_000, "Million"],
    [1_000, "Thousand"],
    [1, ""],
  ];
  const parts: string[] = [];
  for (const [size, name] of groups) {
    const g = Math.floor(n / size);
    if (!g) continue;
    n -= g * size;
    // "One Hundred and Five Naira" after a thousand group reads "Two Thousand and Five Naira" in the samples' style.
    const words = size === 1 && g < 100 && parts.length ? `and ${underThousand(g)}` : underThousand(g);
    parts.push(name ? `${words} ${name}` : words);
  }
  return `${parts.join(", ").replace(/, and /g, " and ")} Naira`;
}

/** "₦2,500,000 (Two Million, Five Hundred Thousand Naira)", the way headline figures are written. */
export function nairaBoth(n: number): string {
  return `₦${naira(n)} (${nairaInWords(n)})`;
}

// ─── The model ───────────────────────────────────────────────────────────────

const years = () => Array.from({ length: ENT_YEARS }, (_, i) => i);
const grow = (base: number, ratePct: number, year: number) => base * Math.pow(1 + ratePct / 100, year);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * Fits the capital items to a total the student gave, exactly: each item is scaled, rounded to the
 * nearest thousand (or naira, when the total is not a round thousand), and the remainder goes on
 * the largest item. Returns the items unchanged when no total was given or they already match.
 */
export function fitCapital(items: EntCapitalItem[], target: number | null): { items: EntCapitalItem[]; scaledBy: number | null } {
  const total = sum(items.map((i) => Math.round(i.amount)));
  const rounded = items.map((i) => ({ ...i, amount: Math.round(i.amount) }));
  if (!target || target <= 0 || total === target || total <= 0) return { items: rounded, scaledBy: null };
  const step = target % 1000 === 0 ? 1000 : 1;
  const factor = target / total;
  const scaled = rounded.map((i) => ({ ...i, amount: Math.max(0, Math.round((i.amount * factor) / step) * step) }));
  const diff = target - sum(scaled.map((i) => i.amount));
  let largest = 0;
  scaled.forEach((i, k) => {
    if (i.amount > scaled[largest].amount) largest = k;
  });
  scaled[largest] = { ...scaled[largest], amount: scaled[largest].amount + diff };
  return { items: scaled, scaledBy: factor };
}

/** The funding mix as amounts that total the capital exactly; shares are normalised to 100. */
export function fundingAmounts(funding: EntFunding[], capital: number): number[] {
  const shares = funding.map((f) => Math.max(0, f.sharePct));
  const totalShare = sum(shares) || 1;
  const amounts = shares.map((s) => Math.round((capital * s) / totalShare));
  const diff = capital - sum(amounts);
  let largest = 0;
  amounts.forEach((a, k) => {
    if (a > amounts[largest]) largest = k;
  });
  if (amounts.length) amounts[largest] += diff;
  return amounts;
}

/** Percentages to one decimal place that add to exactly 100.0 (the remainder on the largest). */
function sharesOf(amounts: number[]): number[] {
  const total = sum(amounts) || 1;
  const tenths = amounts.map((a) => Math.round((a / total) * 1000));
  const diff = 1000 - sum(tenths);
  let largest = 0;
  tenths.forEach((t, k) => {
    if (t > tenths[largest]) largest = k;
  });
  if (tenths.length) tenths[largest] += diff;
  return tenths.map((t) => t / 10);
}

const FUNDING_TERMS: Record<EntFundingKind, string> = {
  GRANT: "Grant, not repaid",
  EQUITY: "Owner's capital",
  LOAN: "Loan",
};

function termsOf(f: EntFunding): string {
  if (f.kind !== "LOAN") return FUNDING_TERMS[f.kind];
  return `Loan at ${f.interestRatePct ?? 0}% a year over ${Math.max(1, Math.round(f.tenorYears ?? 3))} years`;
}

const YEAR_HEADS = years().map((y) => `Year ${y + 1}`);

export function computeEntModel(raw: EntInputs, opts: { capital: number | null }): EntModel {
  const notes: string[] = [];
  const { items, scaledBy } = fitCapital(raw.capitalItems, opts.capital);
  if (scaledBy !== null) notes.push(`The capital items were scaled by ${(scaledBy * 100).toFixed(1)}% so they total the ₦${naira(opts.capital!)} the student gave.`);
  const capitalTotal = sum(items.map((i) => i.amount));
  const fundAmounts = fundingAmounts(raw.funding, capitalTotal);

  // Revenue
  const prices = raw.streams.map((s) => years().map((y) => Math.round(grow(s.unitPrice, raw.priceGrowthPct, y))));
  const streamRevenue = raw.streams.map((s, k) => years().map((y) => Math.round(s.unitsPerYear[y] ?? 0) * prices[k][y]));
  const revenue = years().map((y) => sum(streamRevenue.map((r) => r[y])));
  const cogs = revenue.map((r) => Math.round((r * raw.cogsPct) / 100));
  const grossProfit = years().map((y) => revenue[y] - cogs[y]);

  // Costs
  const staffRows = raw.staff.map((s) => years().map((y) => Math.round(s.headcount[y] ?? 0) * Math.round(grow(s.monthlySalary, raw.salaryGrowthPct, y)) * 12));
  const staffCost = years().map((y) => sum(staffRows.map((r) => r[y])));
  const runningRows = raw.runningCosts.map((c) => years().map((y) => Math.round(grow(c.monthly, raw.costGrowthPct, y)) * 12));
  const runningCost = years().map((y) => sum(runningRows.map((r) => r[y])));
  const startupTotal = sum(items.filter((i) => i.kind === "STARTUP").map((i) => i.amount));
  const startupExpense = years().map((y) => (y === 0 ? startupTotal : 0));
  const ebitda = years().map((y) => grossProfit[y] - staffCost[y] - runningCost[y] - startupExpense[y]);

  // Depreciation: straight line over each asset's life; the last year takes what is left.
  const assets = items.filter((i) => i.kind === "ASSET");
  const depreciation = years().map(() => 0);
  for (const a of assets) {
    const life = Math.max(1, Math.round(a.usefulLifeYears ?? 5));
    const yearly = Math.floor(a.amount / life);
    let left = a.amount;
    for (let y = 0; y < Math.min(life, ENT_YEARS); y++) {
      const d = y === life - 1 ? left : yearly;
      depreciation[y] += d;
      left -= d;
    }
  }

  // Loans: equal principal each year of the term; interest on the balance at the start of the year.
  const interest = years().map(() => 0);
  const principalPaid = years().map(() => 0);
  const loanOpen = years().map(() => 0);
  raw.funding.forEach((f, k) => {
    if (f.kind !== "LOAN") return;
    const principal = fundAmounts[k];
    const tenor = Math.max(1, Math.round(f.tenorYears ?? 3));
    const yearly = Math.floor(principal / tenor);
    let balance = principal;
    for (let y = 0; y < ENT_YEARS; y++) {
      loanOpen[y] += balance;
      interest[y] += Math.round((balance * (f.interestRatePct ?? 0)) / 100);
      const pay = y < tenor ? (y === tenor - 1 ? balance : yearly) : 0;
      principalPaid[y] += pay;
      balance -= pay;
    }
  });

  const netProfit = years().map((y) => ebitda[y] - depreciation[y] - interest[y]);
  const marginPct = years().map((y) => (revenue[y] ? (netProfit[y] / revenue[y]) * 100 : 0));

  // Balance sheet at the end of each year.
  const assetCost = sum(assets.map((a) => a.amount));
  const loanTotal = sum(raw.funding.map((f, k) => (f.kind === "LOAN" ? fundAmounts[k] : 0)));
  const paidInTotal = capitalTotal - loanTotal;
  const netAssets: number[] = [];
  const cash: number[] = [];
  const loan: number[] = [];
  const retained: number[] = [];
  let accDep = 0;
  let cashNow = capitalTotal - assetCost; // the working capital and the start-up money, before Year 1 spends it
  let loanNow = loanTotal;
  let retainedNow = 0;
  for (let y = 0; y < ENT_YEARS; y++) {
    accDep += depreciation[y];
    cashNow += netProfit[y] + depreciation[y] - principalPaid[y];
    loanNow -= principalPaid[y];
    retainedNow += netProfit[y];
    netAssets.push(assetCost - accDep);
    cash.push(cashNow);
    loan.push(loanNow);
    retained.push(retainedNow);
  }
  const totalAssets = years().map((y) => netAssets[y] + cash[y]);
  const paidIn = years().map(() => paidInTotal);
  const totalLiabilitiesEquity = years().map((y) => loan[y] + paidIn[y] + retained[y]);

  const breakEvenIdx = netProfit.findIndex((p) => p > 0);
  let cumulative = 0;
  let paybackIdx = -1;
  for (let y = 0; y < ENT_YEARS; y++) {
    cumulative += netProfit[y] + depreciation[y];
    if (paybackIdx < 0 && cumulative >= capitalTotal) paybackIdx = y;
  }

  const workingCapitalReserve = sum(items.filter((i) => i.kind === "WORKING_CAPITAL").map((i) => i.amount));
  const monthlyStaff = sum(raw.staff.map((s) => Math.round(s.headcount[0] ?? 0) * Math.round(s.monthlySalary)));
  const monthlyRunning = raw.runningCosts.map((c) => Math.round(c.monthly));
  const monthlyCogs = Math.round(cogs[0] / 12);
  const monthlyOutgoingsYear1 = monthlyStaff + sum(monthlyRunning) + monthlyCogs;
  if (workingCapitalReserve < monthlyOutgoingsYear1) notes.push(`The working capital kept (₦${naira(workingCapitalReserve)}) covers less than one month of Year 1 outgoings (₦${naira(monthlyOutgoingsYear1)}).`);
  const lowCash = cash.findIndex((c) => c < 0);
  if (lowCash >= 0) notes.push(`Cash falls below zero by the end of Year ${lowCash + 1}.`);

  // ─── The tables ────────────────────────────────────────────────────────────
  const tables: EntTable[] = [];

  tables.push({
    id: "prices",
    caption: "Products, services and prices",
    section: "1.2",
    header: ["Product or service", "Unit", "Year 1 price (₦)"],
    rows: raw.streams.map((s, k) => [s.name, s.unit, naira(prices[k][0])]),
    identities: [],
  });

  tables.push({
    id: "capital",
    caption: "Total capital requirement",
    section: "2.1",
    header: ["Item", "Description", "Amount (₦)"],
    rows: [...items.map((i) => [i.item, i.description, naira(i.amount)]), ["TOTAL", "", naira(capitalTotal)]],
    identities: [{ row: items.length, plus: items.map((_, k) => k), minus: [] }],
  });

  const shares = sharesOf(fundAmounts);
  tables.push({
    id: "funding",
    caption: "Sources of funds",
    section: "2.2",
    header: ["Source", "Terms", "Amount (₦)", "Share"],
    rows: [...raw.funding.map((f, k) => [f.source, termsOf(f), naira(fundAmounts[k]), pct(shares[k])]), ["TOTAL", "", naira(capitalTotal), pct(100)]],
    identities: [{ row: raw.funding.length, plus: raw.funding.map((_, k) => k), minus: [] }],
  });

  const months = Math.max(1, Math.round(raw.workingCapitalMonths || 3));
  const wcRows: [string, number][] = [
    ["Staff salaries", monthlyStaff],
    ...raw.runningCosts.map((c, k): [string, number] => [c.item, monthlyRunning[k]]),
    ["Cost of goods sold (average month)", monthlyCogs],
  ];
  tables.push({
    id: "workingCapital",
    caption: "Monthly working capital in Year 1",
    section: "2.3",
    header: ["Item", "Per month (₦)", `For ${months} months (₦)`],
    rows: [...wcRows.map(([item, m]) => [item, naira(m), naira(m * months)]), ["TOTAL", naira(monthlyOutgoingsYear1), naira(monthlyOutgoingsYear1 * months)]],
    identities: [{ row: wcRows.length, plus: wcRows.map((_, k) => k), minus: [] }],
  });

  const demand = years().map((y) => Math.round(grow(raw.market.potentialYear1, raw.market.growthPct, y)));
  const supply = years().map((y) => Math.round(grow(raw.market.existingSupplyYear1, raw.market.supplyGrowthPct, y)));
  const customers = years().map((y) => Math.round(raw.market.customersPerYear[y] ?? 0));
  tables.push({
    id: "demand",
    caption: "Demand schedule and market share",
    section: "3.3",
    header: ["Year", `Market demand (${raw.market.unit})`, "Existing supply", "Unmet demand", "Our customers", "Market share"],
    rows: years().map((y) => [YEAR_HEADS[y], naira(demand[y]), naira(supply[y]), naira(Math.max(0, demand[y] - supply[y])), naira(customers[y]), pct(demand[y] ? (customers[y] / demand[y]) * 100 : 0)]),
    identities: [],
  });

  const headcount = (y: number) => sum(raw.staff.map((s) => Math.round(s.headcount[y] ?? 0)));
  tables.push({
    id: "staff",
    caption: "Staff strength",
    section: "4.1",
    header: ["Role", "Year 1", "Year 3", "Year 5", "Monthly salary, Year 1 (₦)", "Annual cost, Year 1 (₦)"],
    rows: [
      ...raw.staff.map((s, k) => [s.role, String(Math.round(s.headcount[0] ?? 0)), String(Math.round(s.headcount[2] ?? 0)), String(Math.round(s.headcount[4] ?? 0)), naira(s.monthlySalary), naira(staffRows[k][0])]),
      ["TOTAL", String(headcount(0)), String(headcount(2)), String(headcount(4)), "", naira(staffCost[0])],
    ],
    identities: [{ row: raw.staff.length, plus: raw.staff.map((_, k) => k), minus: [] }],
  });

  const main = raw.streams[0];
  const output = years().map((y) => Math.round(main?.unitsPerYear[y] ?? 0));
  const capacity = Math.round(raw.capacity.perYear);
  tables.push({
    id: "capacity",
    caption: `Installed capacity and use (${main?.unit ?? "units"} a year)`,
    section: "5.3",
    header: ["Year", "Installed capacity", "Planned output", "Capacity used"],
    rows: years().map((y) => [YEAR_HEADS[y], naira(capacity), naira(output[y]), pct(capacity ? (output[y] / capacity) * 100 : 0)]),
    identities: [],
  });

  // Income statement: rows are built in order, and the identities name them by position.
  const inc: string[][] = [];
  const at = (label: string, values: number[]) => inc.push([label, ...values.map(naira)]) - 1;
  const rRevenue = at("Revenue", revenue);
  const rCogs = at("Cost of goods sold", cogs);
  const rGross = at("Gross profit", grossProfit);
  const rStaff = at("Staff salaries", staffCost);
  const rRunning = at("Running costs", runningCost);
  const rStartup = startupTotal ? at("Start-up expenses", startupExpense) : -1;
  const rEbitda = at("EBITDA", ebitda);
  const rDep = at("Depreciation", depreciation);
  const rInterest = loanTotal ? at("Interest on loan", interest) : -1;
  const rNet = at("Net profit before tax", netProfit);
  inc.push(["Net margin", ...marginPct.map(pct)]);
  tables.push({
    id: "income",
    caption: "Projected income statement, Years 1 to 5",
    section: "6.1",
    header: ["Item (₦)", ...YEAR_HEADS],
    rows: inc,
    identities: [
      { row: rGross, plus: [rRevenue], minus: [rCogs] },
      { row: rEbitda, plus: [rGross], minus: [rStaff, rRunning, ...(rStartup >= 0 ? [rStartup] : [])] },
      { row: rNet, plus: [rEbitda], minus: [rDep, ...(rInterest >= 0 ? [rInterest] : [])] },
    ],
  });

  const bal: string[][] = [];
  // No "ASSETS" / "LIABILITIES" label rows: a row with one filled cell does not read back as a table row.
  const bAt = (label: string, values: number[]) => bal.push([label, ...values.map(naira)]) - 1;
  const bNet = bAt("Equipment and assets, net of depreciation", netAssets);
  const bCash = bAt("Cash and bank", cash);
  const bTotalA = bAt("TOTAL ASSETS", totalAssets);
  const bLoan = loanTotal ? bAt("Loan outstanding", loan) : -1;
  const bPaid = bAt("Owner's capital and grants", paidIn);
  const bRet = bAt("Retained earnings", retained);
  const bTotalL = bAt("TOTAL LIABILITIES AND EQUITY", totalLiabilitiesEquity);
  tables.push({
    id: "balance",
    caption: "Projected balance sheet at the end of each year",
    section: "6.2",
    header: ["Item (₦)", ...YEAR_HEADS.map((y) => `End ${y}`)],
    rows: bal,
    identities: [
      { row: bTotalA, plus: [bNet, bCash], minus: [] },
      { row: bTotalL, plus: [...(bLoan >= 0 ? [bLoan] : []), bPaid, bRet], minus: [] },
      { row: bTotalL, plus: [bTotalA], minus: [] },
    ],
  });

  return {
    version: 1,
    capitalTotal,
    capitalGiven: opts.capital ?? null,
    revenue,
    cogs,
    grossProfit,
    staffCost,
    runningCost,
    startupExpense,
    ebitda,
    depreciation,
    interest,
    netProfit,
    marginPct,
    balance: { netAssets, cash, totalAssets, loan, paidIn, retained, totalLiabilitiesEquity },
    breakEvenYear: breakEvenIdx >= 0 ? breakEvenIdx + 1 : null,
    paybackYear: paybackIdx >= 0 ? paybackIdx + 1 : null,
    staffYear1: headcount(0),
    monthlyOutgoingsYear1,
    workingCapitalReserve,
    tables,
    notes,
  };
}

// ─── Checking a table as printed ─────────────────────────────────────────────

/** "2,500,000" -> 2500000, "(150,000)" -> -150000, "" -> null, "12.5%" -> null (a share is not summed). */
export function parseNaira(cell: string): number | null {
  const t = cell.trim();
  if (!t || t.endsWith("%")) return null;
  const neg = /^\(.*\)$/.test(t);
  const digits = t.replace(/[(),₦\s]/g, "");
  if (!/^-?\d+$/.test(digits)) return null;
  const n = Number(digits);
  return neg ? -n : n;
}

/**
 * Every identity of every table, checked on the printed cells, column by column: a total that is
 * not the sum of its rows, a gross profit that is not revenue less cost, a balance sheet that does
 * not balance. Returns one plain sentence per fault; empty when every table adds up.
 */
export function tableSumProblems(tables: EntTable[]): string[] {
  const out: string[] = [];
  for (const t of tables) {
    for (const id of t.identities) {
      const target = t.rows[id.row];
      if (!target) {
        out.push(`${t.caption}: a check names a row that is not there.`);
        continue;
      }
      for (let c = 1; c < target.length; c++) {
        const want = parseNaira(target[c]);
        if (want === null) continue;
        const parts = [...id.plus.map((r) => parseNaira(t.rows[r]?.[c] ?? "")), ...id.minus.map((r) => parseNaira(t.rows[r]?.[c] ?? ""))];
        if (parts.some((p) => p === null)) continue;
        const got = sum(id.plus.map((r) => parseNaira(t.rows[r][c])!)) - sum(id.minus.map((r) => parseNaira(t.rows[r][c])!));
        if (got !== want) out.push(`${t.caption}, "${target[0]}" under "${t.header[c]}": printed ${target[c]}, the rows give ${naira(got)}.`);
      }
    }
  }
  return out;
}

/** Every number the tables print, for tracing the prose's figures (PQ13's way). */
export function modelNumbersText(model: EntModel, extra: number[] = []): string {
  const cells = model.tables.flatMap((t) => t.rows.flat());
  const raw = [
    model.capitalTotal,
    model.capitalGiven ?? 0,
    model.monthlyOutgoingsYear1,
    model.workingCapitalReserve,
    model.staffYear1,
    ...model.revenue,
    ...model.netProfit,
    ...model.marginPct.map((m) => Math.round(m * 10) / 10),
    ...extra,
  ].map((n) => naira(n));
  return [...cells, ...raw].join(" \n");
}
