/**
 * Finding a company's annual reports on its own website, and the shared
 * library of reports already read (14 Dec 2026, founder: uploading every report
 * by hand is too much work). Pure rules only, so the check script can hold them:
 * matching one company's names across projects, which addresses HQ may open,
 * robots.txt, which copy of a report to read, and the request sent to a client
 * for the reports nobody could find.
 */

// ─── One company, whatever it is called ──────────────────────────────────────

/** Words that do not tell two Nigerian companies apart ("Guaranty Trust Bank Plc" and "Guaranty Trust Holding Company Plc" are one business). */
const FILLER = new Set(["plc", "limited", "ltd", "holding", "holdings", "company", "co", "group", "nigeria", "nigerian", "of", "the", "and", "inc", "incorporated", "bank", "corporation", "corp", "hldgs", "hold"]);

/** The name reduced for matching across projects: "Guaranty Trust Holding Company Plc" -> "guaranty trust". "" when nothing is left. */
export function companyKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  return (kept.length ? kept : words).join(" ");
}

/** One company under a longer or shorter name ("zenith" and "zenith international"); whole words only. */
export function sameCompanyKey(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

/** Every key a company of the sample answers to: its name and its former names. */
export function keysOf(c: { name: string; aliases?: string[] }): string[] {
  return [...new Set([c.name, ...(c.aliases ?? [])].map(companyKey).filter(Boolean))];
}

// ─── Addresses ───────────────────────────────────────────────────────────────

/** "https://www.zenithbank.com/x" -> "zenithbank.com"; null when it is not a usable web address. */
export function siteDomain(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\./, "").replace(/\.$/, "");
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || isIpLiteral(host)) return null;
    return host;
  } catch {
    return null;
  }
}

const isIpLiteral = (host: string) => /^\d+(\.\d+){3}$/.test(host) || host.includes(":");

/** HQ opens only https addresses on the company's own domain or one of its subdomains. */
export function onCompanyDomain(url: string, domain: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    if (isIpLiteral(host)) return false;
    return host === domain || host === `www.${domain}` || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

/** False for loopback, private, link-local, carrier-grade and other non-public addresses (a page must never make HQ call its own network). */
export function isPublicAddress(ip: string): boolean {
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPublicAddress(v6.slice(7));
  if (v6 === "::" || v6 === "::1") return false;
  if (/^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff")) return false;
  return v6.includes(":");
}

export const isPdf = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

// ─── robots.txt ──────────────────────────────────────────────────────────────

/** The token HQ's requests identify as. */
export const ROBOTS_AGENT = "educraft";

/**
 * Whether robots.txt lets HQ open `path`: the group for our agent if there is
 * one, else the "*" group; the longest matching rule wins, Allow on a tie.
 * An empty or missing file allows everything.
 */
export function robotsAllows(robots: string, path: string, agent = ROBOTS_AGENT): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && current) {
      lastWasAgent = false;
      if (value) current.rules.push({ allow: field === "allow", pattern: value });
    } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.toLowerCase().includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best: { allow: boolean; length: number } | null = null;
  for (const r of rules) {
    if (!robotsMatch(r.pattern, path)) continue;
    const length = r.pattern.length;
    if (!best || length > best.length || (length === best.length && r.allow)) best = { allow: r.allow, length };
  }
  return best?.allow ?? true;
}

function robotsMatch(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
}

// ─── Which copy of a report to read ──────────────────────────────────────────

export interface ReportCopy {
  id: number;
  /** EXCHANGE | UPLOAD | WEB */
  source: string;
  companyKey: string;
  financialYear: number;
  /** An upload of this project (as against one shared from another project). */
  own: boolean;
  /** READ | SCANNED | FAILED, or null when not read yet. */
  status: string | null;
  attempts: number;
  /** The items already read from it. */
  asked: string[];
}

/** Below this a copy that failed is tried again. */
export const MAX_READ_ATTEMPTS = 3;

/** A copy worth reading (again), or already read. */
export function usableCopy(c: ReportCopy): boolean {
  if (c.status === "READ") return true;
  if (c.status === "SCANNED") return false;
  return c.status !== "FAILED" || c.attempts < MAX_READ_ATTEMPTS;
}

/**
 * The best copy for each company-year: one already read with every item the
 * study needs, then one read with some of them (the rest are read from it),
 * then this project's own upload, then one found on a website. Copies that
 * cannot be read are left out. Pure.
 */
export function bestCopies(copies: ReportCopy[], items: string[]): Map<string, ReportCopy> {
  const rank = (c: ReportCopy) => {
    if (c.status === "READ") return items.every((i) => c.asked.includes(i)) ? 0 : 1;
    if (c.own) return 2;
    return c.source === "WEB" ? 3 : 4;
  };
  const best = new Map<string, ReportCopy>();
  for (const c of copies) {
    if (!usableCopy(c)) continue;
    const key = `${c.companyKey}|${c.financialYear}`;
    const held = best.get(key);
    if (!held || rank(c) < rank(held) || (rank(c) === rank(held) && c.id > held.id)) best.set(key, c);
  }
  return best;
}

/**
 * The years of a company whose report is read. Money figures come with last
 * year's beside them, so a year is skipped when the next year's report covers
 * it, unless the study needs figures printed for one year only (board,
 * committees, auditor).
 */
export function yearsToRead(have: number[], everyYear: boolean): number[] {
  const read: number[] = [];
  for (const y of [...have].sort((a, b) => b - a)) if (everyYear || !read.includes(y + 1)) read.push(y);
  return read;
}

/** The company-years no report covers, either from its own report or the next year's comparative column. */
export function missingYears(have: number[], from: number, to: number, everyYear: boolean): number[] {
  const out: number[] = [];
  for (let y = from; y <= to; y++) if (!have.includes(y) && (everyYear || !have.includes(y + 1))) out.push(y);
  return out;
}

// ─── Asking the client ───────────────────────────────────────────────────────

/** A message staff can send the client for the reports nobody could find (plain words; nothing about how EduCraft works inside). */
export function clientReportRequest(projectCode: string, missing: { company: string; years: number[] }[]): string | null {
  const lines = missing.filter((m) => m.years.length).map((m) => `- ${m.company}: ${yearList(m.years)}`);
  if (!lines.length) return null;
  return [
    `Hello. For your project ${projectCode}, we need the audited annual reports of these companies for the years shown:`,
    ...lines,
    "If you or your department already have any of them, please send them to us as PDF files in your project messages or on WhatsApp. The rest we will get ourselves.",
  ].join("\n");
}

/** [2014, 2015, 2016, 2019] -> "2014 to 2016, 2019". */
export function yearList(years: number[]): string {
  const ys = [...new Set(years)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < ys.length; i++) {
    let j = i;
    while (j + 1 < ys.length && ys[j + 1] === ys[j] + 1) j++;
    parts.push(j - i >= 2 ? `${ys[i]} to ${ys[j]}` : j > i ? `${ys[i]}, ${ys[j]}` : `${ys[i]}`);
    i = j;
  }
  return parts.join(", ");
}

// ─── The links on a company's annual-reports page ────────────────────────────

const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");

/**
 * The document links on a page, with their text: links to a PDF, or whose text
 * or address says "annual report", "financial statements" or "download". An
 * address is resolved against the page; only https ones are kept. Pure.
 */
export function documentLinks(html: string, pageUrl: string, max = 300): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const href = decodeEntities((m[1] ?? m[2] ?? m[3] ?? "").trim());
    if (!href || /^(?:javascript|mailto|tel|#)/i.test(href)) continue;
    let url: string;
    try {
      url = new URL(href, pageUrl).toString();
    } catch {
      continue;
    }
    if (!url.startsWith("https://")) continue;
    const text = decodeEntities(m[4].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 160);
    const looks = /\.pdf(?:$|[?#])/i.test(url) || /annual|financial statement|audited|download/i.test(`${text} ${decodeURIComponent(url)}`);
    if (!looks || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, text });
    if (out.length >= max) break;
  }
  return out;
}
