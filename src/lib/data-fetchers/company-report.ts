/**
 * Reads figures from a company's audited accounts (a PDF filed with the
 * Nigerian Exchange): the text of every page is taken out in code, the few
 * pages that can hold the wanted items go to Claude, and every figure Claude
 * gives is looked up again on the page it names. A figure that is not printed
 * there is thrown away, so nothing in the dataset is the model's own.
 */

import { callClaudeForJson } from "@/lib/anthropic";
import type { AiUsageContext } from "@/lib/ai-usage-log";
import { FIRM_ITEMS, firmItem } from "./firm-measures";

/** The pages that can hold an item, most telling first. */
/** A page that repeats the statements in another cut: segments, five years, subsidiaries, maturities. */
const NOT_STATEMENT = /segment|\byears? financial summary|(?:four|five)-?\s?year|\blevel 1\b|condensed|elimination|maturity|carrying amount|at a glance|restatement of|geographical|sensitivity/i;
const PAGES: { items: string[]; need: RegExp[]; statement?: boolean; take: number }[] = [
  { items: ["total_assets", "current_assets", "ppe", "intangible_assets", "inventories", "receivables", "cash", "total_liabilities", "current_liabilities", "non_current_liabilities", "borrowings", "trade_payables", "deposits", "loans", "total_equity", "share_capital", "retained_earnings"], need: [/statements? of financial position|balance sheet/i, /total assets/i, /total liabilities/i, /total equity|shareholders.? funds|equity and liabilities/i, /property|plant/i, /share capital|retained earnings/i, /cash and (?:cash|bank|balances)/i], statement: true, take: 2 },
  { items: ["revenue", "cost_of_sales", "gross_profit", "operating_profit", "operating_expenses", "interest_income", "interest_expense", "profit_before_tax", "income_tax", "profit_after_tax", "earnings_per_share", "premium_income", "claims"], need: [/statements? of (?:profit|comprehensive)|income statement/i, /profit before (?:income )?tax/i, /(?:profit|loss)[^\n]{0,25} (?:after|for the) /i, /earnings per share/i, /revenue|gross earnings|premium|interest income/i, /income tax|taxation/i], statement: true, take: 2 },
  { items: ["operating_cash_flow", "capital_expenditure", "dividends_paid"], need: [/statements? of cash ?flows?/i, /operating activities/i, /investing activities/i, /financing activities/i], statement: true, take: 2 },
  { items: ["revenue"], need: [/gross earnings|gross premium income|insurance revenue/i, /operating results|financial (?:highlights|summary)|results/i], take: 1 },
  // The five-year summary: the way out when the balance sheet itself is a poor scan.
  { items: ["total_assets", "total_liabilities", "total_equity"], need: [/total liabilities/i, /(?:four|five)-?\s?years?|financial summary/i, /total assets|shareholders.? funds|total equity/i], take: 1 },
  { items: ["audit_fee"], need: [/audit(?:ors?.?)? ?(?:fees?|remuneration)|remuneration of (?:the )?auditors?/i, /depreciation|directors.? (?:fees|remuneration|emoluments)|administrative|operating expenses/i, /audit(?:ors?.{0,2})? ?(?:fees?|remuneration)[^\n]{0,60}\d,?\d/i], take: 2 },
  { items: ["auditor"], need: [/(?:ernst ?& ?young|kpmg|price ?waterhouse|deloitte|\bPKF\b|\bBDO\b|grant thornton|siao|baker tilly|nexia|mazars|moore stephens)/i, /auditors?\b/i, /registered office|corporate information|company secretary|for:|FRC\//i], take: 2 },
  { items: ["auditor", "audit_report_date", "year_end"], need: [/independent auditor.?s.? report|report of the independent auditor/i, /for:|engagement partner|chartered accountants/i, /FRC\/|lagos,? nigeria/i], take: 3 },
  { items: ["audit_committee_size", "audit_committee_non_executive", "audit_committee_independent", "audit_committee_experts", "audit_committee_meetings"], need: [/(?:statutory )?audit (?:and risk |and compliance )?committee/i, /report of the (?:statutory )?audit committee/i, /shareholders?.? representatives?|representing shareholders/i, /independent|non-executive/i, /attendance|number of meetings|meetings held/i], take: 4 },
  { items: ["audit_committee_experts"], need: [/\b(?:FCA|ACA|FCCA|ACCA|CFA|CNA|FCIB)\b|chartered accountant/i, /director|chairman/i, /profile|experience|career|degree/i], take: 3 },
  { items: ["board_size", "board_non_executive", "board_independent", "board_women", "board_meetings"], need: [/(?:board of )?directors/i, /independent/i, /non-executive/i, /attendance|meetings held|corporate governance|corporate information/i], take: 4 },
  { items: ["directors_shares", "largest_shareholding", "foreign_shareholding", "shares_outstanding", "dividend_per_share", "donations"], need: [/directors.? (?:report|interests?|shareholding)|substantial interest/i, /shareholding|ordinary shares/i, /donation|charitable|dividend/i], take: 4 },
  { items: ["staff_costs", "employees", "directors_remuneration"], need: [/personnel expenses|staff costs|employee (?:costs|benefits? expense)/i, /average number|number of employees|persons employed/i, /directors.? (?:remuneration|emoluments|fees)/i], take: 3 },
  { items: ["depreciation"], need: [/depreciation/i, /amorti[sz]ation/i, /operating activities|operating expenses|administrative/i], take: 2 },
  { items: ["npl_ratio", "capital_adequacy_ratio"], need: [/non-?performing/i, /capital adequacy/i, /tier (?:1|2|one|two)/i, /ratio/i], take: 3 },
];
const MAX_PAGES = 22;
/** Copying printed figures, each one checked in code afterwards: the cheap model's work. */
export const READER_MODEL = "claude-haiku-5-5";
const MAX_PAGE_CHARS = 7_000;

/** Pure: the pages (0-based) worth sending for these items. Each group's best page is taken before any group's second. */
export function pickPages(pages: string[], items: string[]): number[] {
  // The contents page names every statement; it holds none.
  const contents = new Set(pages.flatMap((p, i) => (i < 12 && /\bcontents\b/i.test(p.slice(0, 400)) ? [i] : [])));
  const numbers = pages.map((p) => (p.match(/\d{1,3}(?:,\d{3})+/g) ?? []).length);
  const ranked = PAGES.filter((g) => g.items.some((i) => items.includes(i))).map((g) =>
    pages
      .map((p, i) => {
        const hits = g.need.filter((r) => r.test(p)).length;
        if (contents.has(i) || hits < Math.min(2, g.need.length)) return { i, s: 0 };
        // A primary statement is known by its lines and its figures: many reports print its title as a picture.
        if (g.statement) return { i, s: numbers[i] < 12 ? 0 : hits + Math.min(2, numbers[i] / 30) - (NOT_STATEMENT.test(p) ? 3 : 0) };
        return { i, s: hits + (g.need[0].test(p.slice(0, 600)) ? 1.5 : 0) };
      })
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s || x.i - y.i)
      .slice(0, g.take)
  );
  const chosen = new Set<number>();
  for (let rank = 0; rank < 4; rank++) for (const g of ranked) if (g[rank] && chosen.size < MAX_PAGES) chosen.add(g[rank].i);
  return [...chosen].sort((x, y) => x - y);
}

/** The text of every page. A scanned report gives (almost) none: see isScanned. */
export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    return (text as string[]).map((t) => t.replace(/[ \t]+/g, " "));
  } finally {
    await Promise.resolve(pdf.cleanup()).catch(() => {});
  }
}

/** No text, or the rubbish a bad scanner left behind it (no ordinary word anywhere): the page can only be looked at. */
const bare = (page: string) => page.replace(/\s/g, "").length < 80 || !/\b(?:the|of|and|for|total|group|company|bank|december|note|notes)\b/i.test(page);
const MAX_PICTURES = 14;
/** Of a report scanned from cover to cover, this many pages are looked at: enough to pass the statements and the first notes. */
const MAX_SCANNED = 90;

/**
 * Pure: the scanned pages inside a report that otherwise has text. The balance
 * sheet and the audit report are often signed on paper and scanned in, so a
 * page without text from a little before the first statement to a little after
 * the last is one of them.
 */
export function scannedStatementPages(pages: string[], chosen: number[], items: string[]): number[] {
  if (!items.some((i) => PAGES.some((g) => g.statement && g.items.includes(i)) || i === "auditor" || i === "audit_report_date")) return [];
  const figures = (i: number) => (pages[i].match(/\d{1,3}(?:,\d{3})+/g) ?? []).length;
  const main = chosen.filter((i) => !NOT_STATEMENT.test(pages[i]) && figures(i) >= 25);
  // The cash flow statement is the one page nothing else looks like, and it comes last of the four.
  const anchor = main.find((i) => /operating activities/i.test(pages[i]) && /investing activities/i.test(pages[i])) ?? main.find((i) => /profit before|total assets/i.test(pages[i]));
  if (anchor === undefined) return [];
  const near: number[] = [];
  for (let i = Math.max(0, anchor - MAX_PICTURES); i <= Math.min(pages.length - 1, anchor + 4); i++) if (bare(pages[i])) near.push(i);
  return near.slice(0, MAX_PICTURES);
}

/** Those pages alone, as a small PDF for Claude to look at; null when the file will not be taken apart. */
async function extractPages(bytes: Uint8Array, indexes: number[]): Promise<{ data: string; indexes: number[] } | null> {
  try {
    const { PDFDocument } = await import("pdf-lib");
    const from = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    // Too heavy to send (a poor scan is a megabyte a page): the first half is tried, then half of that. The statements come early.
    for (let n = indexes.length; n >= 1; n = Math.floor(n / 2)) {
      const some = indexes.slice(0, n);
      const to = await PDFDocument.create();
      for (const page of await to.copyPages(from, some)) to.addPage(page);
      const out = await to.save();
      if (out.byteLength <= 20 * 1024 * 1024) return { data: Buffer.from(out).toString("base64"), indexes: some };
    }
    return null;
  } catch {
    return null;
  }
}

export function isScanned(pages: string[]): boolean {
  const withText = pages.filter((p) => p.replace(/\s/g, "").length > 200 && !bare(p)).length;
  return withText < Math.max(1, pages.length * 0.3);
}

/** Scanned pictures throughout, in a file that cannot be taken apart to look at. */
export class ScannedReport extends Error {}

export interface ReadItem {
  value: number | string;
  page: number;
  printed: string;
  /** Read from a scanned page, so the digits could not be looked up in the text: a person checks it. */
  picture?: true;
}
/** financial year -> item -> value. */
export type ReadItems = Record<string, Record<string, ReadItem>>;

export const REPORT_TEXT = {
  system: "You copy figures from the audited accounts of a Nigerian company exactly as they are printed. You never calculate, estimate or fill a gap: an item the pages do not show is left out.",
  instruction: (company: string, year: number, items: string[]) =>
    [
      `These are pages from the audited accounts of ${company} for the financial year ${year}. Record the items below with the record_figures tool.`,
      `- Give each item for ${year}, and for ${year - 1} too when the page prints last year's column beside it.`,
      "- Use the Group (consolidated) figures when the accounts show both Group and Company (or Bank). Never mix the two.",
      "- printed: the figure exactly as printed, with its commas, brackets or minus sign. page: the n of the [PAGE n] heading above it, never the number printed at the foot of the page.",
      "- multiplier: what one unit of that statement is worth: 1, 1000 for thousands (₦'000), 1000000 for millions (₦ million), 1000000000 for billions. For counts, ratios, per-share amounts, names and dates use 1.",
      "- A figure in brackets is negative, except where the item below says to give it as a positive amount.",
      "- For a count (directors, committee members, meetings), count the people or meetings the page lists, put the number in printed, and name the people you counted in evidence. Committee and board counts are for the year end.",
      "- Dates as YYYY-MM-DD. auditor: the firm that signed the audit report; two firms in a joint audit separated by \" and \".",
      "- When the accounts print naira columns beside another currency's, use the naira columns for every money figure.",
      "- currency: the three-letter code of the figures you recorded (NGN, USD).",
      "- Leave out any item these pages do not show.",
      "",
      "The items:",
      ...items.map((k) => `${k}: ${firmItem(k)!.label} (${firmItem(k)!.hint})`),
    ].join("\n"),
} as const;

interface RawFigure {
  item?: unknown;
  year?: unknown;
  printed?: unknown;
  page?: unknown;
  multiplier?: unknown;
  evidence?: unknown;
}

const digits = (s: string) => s.replace(/[^0-9]/g, "");
/** The same digits in the same order, as one number on the page (separators and spaces may differ). */
const onPage = (printed: string, text: string) => {
  const d = digits(printed);
  return d !== "" && new RegExp(`(?<![0-9])${[...d].join("[,. \\u00a0]{0,2}")}(?![0-9])`).test(text);
};
const COUNTED = /^(?:board_|audit_committee_)/;
const POSITIVE = new Set(FIRM_ITEMS.filter((i) => /positive/.test(i.hint)).map((i) => i.key));

/** Pure: keeps a figure only when it is printed on the page it is cited to (or the next one). */
export function checkFigures(raw: RawFigure[], pages: string[], sent: number[], items: string[], year: number, pictures: number[] = []): { items: ReadItems; refused: string[] } {
  const out: ReadItems = {};
  const refused: string[] = [];
  for (const r of raw) {
    const key = String(r.item ?? "");
    const item = firmItem(key);
    const y = Number(r.year);
    const printed = String(r.printed ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    const cited = Number(r.page);
    const figure = item && item.kind !== "text" && !COUNTED.test(key);
    // The number printed at the foot of a page is sometimes given instead of ours: the figure is then one or two pages away.
    const near = [cited, cited + 1, cited - 1, cited + 2, cited - 2];
    const page = near.find((n) => sent.includes(n - 1) && (!figure || onPage(printed, pages[n - 1]))) ?? near.find((n) => pictures.includes(n - 1));
    if (!item || !items.includes(key) || (y !== year && y !== year - 1) || page === undefined || !printed) {
      refused.push(`${key} ${r.year} p${r.page}: ${printed}`);
      continue;
    }
    const picture = pictures.includes(page - 1);
    const text = pages[page - 1];
    let value: number | string | null = null;
    if (item.kind === "text") {
      if (key === "auditor") {
        const main = printed.toLowerCase().split(/[^a-z]+/).find((w) => w.length > 2 && !/^(?:the|and|messrs)$/.test(w)) ?? printed.toLowerCase();
        value = picture || sent.some((i) => pages[i].toLowerCase().includes(main)) ? printed : null;
      } else value = /^\d{4}-\d\d-\d\d$/.test(printed) && !Number.isNaN(Date.parse(printed)) && (picture || text.includes(printed.slice(0, 4))) ? printed : null;
    } else if (COUNTED.test(key)) {
      const n = Number(printed);
      value = Number.isInteger(n) && n >= 0 && n <= 60 ? n : null;
    } else {
      const n = Number(printed.replace(/[()₦N$,\s%a-zA-Z]/g, "").replace(/^-/, ""));
      if (digits(printed) && Number.isFinite(n) && (picture || onPage(printed, text))) {
        const negative = /^\s*[(-]|^-/.test(printed) && !POSITIVE.has(key);
        const mult = [1, 1e3, 1e6, 1e9].includes(Number(r.multiplier)) ? Number(r.multiplier) : 1;
        value = (negative ? -1 : 1) * n * (item.kind === "money" ? mult : 1);
      }
    }
    if (value === null) {
      refused.push(`${key} ${y} p${page}: ${printed} is not on that page`);
      continue;
    }
    (out[y] ??= {})[key] ??= { value, page, printed: COUNTED.test(key) && r.evidence ? `${printed}: ${String(r.evidence).replace(/\s+/g, " ").slice(0, 200)}` : printed, ...(picture ? { picture: true as const } : {}) };
  }
  // "Total equity and liabilities" read as total liabilities.
  for (const y of Object.values(out)) if (y.total_liabilities && y.total_assets && y.total_liabilities.value === y.total_assets.value) delete y.total_liabilities;
  return { items: out, refused };
}

export interface ReadInput {
  company: string;
  year: number;
  pages: string[];
  bytes?: Uint8Array;
  items: string[];
  usage: AiUsageContext;
  model?: string;
}

export interface ReadResult {
  items: ReadItems;
  currency: string | null;
  refused: string[];
  sent: number[];
  pictures: number[];
}

/** Reads the report, then asks once more, with the pages chosen for them alone, for the items the first reading did not give. */
export async function readReport(input: ReadInput): Promise<ReadResult> {
  const first = await readOnce(input);
  const missing = input.items.filter((k) => !first.items[input.year]?.[k]);
  if (!missing.length || isScanned(input.pages)) return first;
  const second = await readOnce({ ...input, items: missing }).catch(() => null);
  if (!second) return first;
  const items: ReadItems = { ...first.items };
  for (const [y, v] of Object.entries(second.items)) items[y] = { ...v, ...items[y] };
  return { ...first, items, currency: first.currency ?? second.currency, refused: [...first.refused, ...second.refused] };
}

export const IDENTIFY_TEXT = {
  system: "You say whose annual report a document is and for which year.",
  instruction: (known: string[]) =>
    [
      "These are the first pages of a file. Use the record_report tool.",
      "- company: the company whose accounts these are, without PLC, Limited or the registration number.",
      ...(known.length ? [`- The study already has these companies: ${known.join("; ")}. When this is one of them, under its present or a former name, give that name exactly as written here.`] : []),
      "- year: the year in which the financial year of the accounts ended, as four digits. Not the year the report was printed.",
      "- is_accounts: false when this is not a company's full-year annual report or audited accounts (a quarterly report, a slide deck, another document).",
    ].join("\n"),
} as const;

/** Whose report an uploaded PDF is, and for which year; null when it is not a set of annual accounts or it does not say. */
export async function identifyReport(pages: string[], bytes: Uint8Array, known: string[], usage: AiUsageContext): Promise<{ company: string; year: number } | null> {
  const first = pages.slice(0, 12).flatMap((p, i) => (bare(p) ? [] : [`[PAGE ${i + 1}]\n${p.slice(0, 2_500)}`])).slice(0, 5);
  const scan = first.length >= 2 ? null : await extractPages(bytes, pages.slice(0, 4).map((_, i) => i));
  if (!first.length && !scan) return null;
  const raw = await callClaudeForJson<{ company?: unknown; year?: unknown; is_accounts?: unknown }>({
    system: IDENTIFY_TEXT.system,
    user: `${IDENTIFY_TEXT.instruction(known)}\n\n${first.join("\n\n") || "The pages are attached."}`,
    ...(scan ? { attachments: [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: scan.data } }] } : {}),
    model: READER_MODEL,
    toolName: "record_report",
    toolDescription: "Record whose annual report this is and its financial year.",
    inputSchema: { type: "object", properties: { company: { type: "string" }, year: { type: "integer" }, is_accounts: { type: "boolean" } }, required: ["company", "year", "is_accounts"] },
    maxTokens: 500,
    timeoutMs: 60_000,
    usage,
  });
  const name = String(raw.company ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const year = Number(raw.year);
  if (raw.is_accounts === false || name.length < 2 || !Number.isInteger(year) || year < 1990 || year > new Date().getFullYear()) return null;
  return { company: known.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name, year };
}

async function readOnce(input: ReadInput): Promise<ReadResult> {
  const items = input.items.filter((k) => firmItem(k));
  const sent = pickPages(input.pages, items);
  const whole = input.bytes && isScanned(input.pages);
  if (!sent.length && !whole) return { items: {}, currency: null, refused: [], sent, pictures: [] };
  let pictures = whole ? input.pages.flatMap((p, i) => (bare(p) ? [i] : [])).slice(0, MAX_SCANNED) : input.bytes ? scannedStatementPages(input.pages, sent, items) : [];
  const scan = pictures.length ? await extractPages(input.bytes!, pictures) : null;
  pictures = scan?.indexes ?? [];
  if (!scan && whole) throw new ScannedReport();
  const raw = await callClaudeForJson<{ figures?: RawFigure[]; currency?: string }>({
    system: REPORT_TEXT.system,
    user: `${REPORT_TEXT.instruction(input.company, input.year, items)}${pictures.length ? `\n\nThe attached PDF holds the pages of the report that are scanned pictures: in order they are ${pictures.map((i) => `PAGE ${i + 1}`).join(", ")}. Read them too.` : ""}\n\n${sent.map((i) => `[PAGE ${i + 1}]\n${input.pages[i].slice(0, MAX_PAGE_CHARS)}`).join("\n\n")}`,
    ...(scan ? { attachments: [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: scan.data } }] } : {}),
    model: input.model ?? READER_MODEL,
    toolName: "record_figures",
    toolDescription: "Record the figures printed in the accounts, each with its year and page.",
    inputSchema: {
      type: "object",
      properties: {
        currency: { type: "string" },
        figures: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item: { type: "string", enum: items },
              year: { type: "integer" },
              printed: { type: "string" },
              page: { type: "integer" },
              multiplier: { type: "integer" },
              evidence: { type: "string" },
            },
            required: ["item", "year", "printed", "page", "multiplier"],
          },
        },
      },
      required: ["currency", "figures"],
    },
    maxTokens: 6000,
    timeoutMs: 150_000,
    usage: input.usage,
  });
  const figures = typeof raw.figures === "string" ? (JSON.parse(raw.figures) as RawFigure[]) : raw.figures;
  const checked = checkFigures(Array.isArray(figures) ? figures : [], input.pages, sent, items, input.year, pictures);
  const currency = /^[A-Z]{3}$/.test(String(raw.currency ?? "").trim().toUpperCase()) ? String(raw.currency).trim().toUpperCase() : null;
  return { ...checked, currency, sent, pictures };
}
