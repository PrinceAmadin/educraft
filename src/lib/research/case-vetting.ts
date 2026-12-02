/**
 * HQ chooses the cases itself (2 Dec 2026, founder: "this needs technical expertise, of which can be
 * done by the AI itself"). Until now a case the Supreme Court's own record could not confirm started
 * unticked, and the COO had to open each page, understand the case and decide whether the chapters
 * should cite it. Now every case a search found is vetted the moment its point is searched:
 *
 *  1. Its page is opened (15 s, an honest User-Agent, never a blocked site) and read as text. A page that
 *     opens but names neither party means the case cannot be shown to exist: it is dropped, whatever
 *     the model says. This is the check the COO was asked to make by hand.
 *  2. One Claude call per point reads the point, the topic and objectives, and each case with the part
 *     of its page that discusses it, and decides KEEP or DROP with a one-line reason: kept only when the
 *     page really discusses this case and its holding decides or directly supports the point.
 *
 * The verdict ticks or unticks the case and the reason shows on the card, so the COO approves rather
 * than researches; a person can still change any tick. Every sentence sent to Claude is in VET_TEXT.
 */

import { callClaudeForJson } from "@/lib/anthropic";
import type { AiUsageContext } from "@/lib/ai-usage-log";
import { USER_AGENT } from "@/lib/data-fetchers/timed-fetch";

/** Law blogs answer slowly; a case page gets longer than a data API. */
const PAGE_TIMEOUT_MS = 15_000;
import { isBlockedDomain, listFrom, partyTokens } from "@/lib/research/source-policy";
import type { SourceContext } from "@/lib/research/legal-source-fetcher";

export interface CaseToVet {
  key: string;
  caseName: string;
  court: string | null;
  year: string | null;
  citation: string | null;
  sourceUrl: string | null;
  supports: string | null;
  /** Matched in the Supreme Court's own record: it exists; only its relevance is judged. */
  confirmed: boolean;
}

export interface CaseVerdict {
  keep: boolean;
  reason: string;
}

/** How a page reading went. */
export type PageReading = { kind: "read"; excerpt: string } | { kind: "absent" } | { kind: "unreadable"; why: string };

// ─── Pure ───────────────────────────────────────────────────────────────────

/** HTML to readable text: scripts, styles and tags out, entities that matter decoded, spaces collapsed. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * The part of a page about this case: the window around the first place its most distinctive party is
 * named, or "absent" when the page names neither of the two most distinctive party words. Pure.
 */
export function excerptFor(text: string, caseName: string, width = 3000): PageReading {
  const tokens = partyTokens(caseName).slice(0, 2);
  if (!tokens.length) return { kind: "unreadable", why: "the case name has no distinctive party" };
  const lower = text.toLowerCase();
  // One of the two is enough: pages shorten names ("NMB v. Akinloye" for Nigeria Merchant Bank v. Akinloye).
  // partyTokens keeps letters only, so a token is safe inside a pattern.
  const word = (t: string) => new RegExp(`(?:^|[^a-z])${t}(?:[^a-z]|$)`);
  const found = tokens.find((t) => word(t).test(lower));
  if (!found) return { kind: "absent" };
  const at = lower.search(word(found));
  const start = Math.max(0, at - Math.floor(width / 3));
  return { kind: "read", excerpt: text.slice(start, start + width).trim() };
}

export const VET_TEXT = {
  system:
    "You are a senior Nigerian lawyer checking the case law found for a law student's final year project before the chapters may cite it. " +
    "For each case you are given the legal point it was found for, what the search said it decides, and the text of the page it was found on (or a note that the page could not be read). " +
    "KEEP a case only when both hold: (1) the page text really discusses this case (the same parties) and describes its decision in a way consistent with what the search said, or the case is marked as confirmed in the Supreme Court's own record; and (2) what the court decided answers the legal point or directly supports it, so a supervisor would accept it as authority for that point. " +
    "DROP a case when the page does not discuss it, describes a different decision, the court is not Nigerian, the decision is only on a side issue, or it supports the point only loosely. A dropped case is not cited; the point is then written with a placeholder for the specialist, which is better than a weak or doubtful authority. " +
    "When the page could not be read, keep the case if what the search said is specific: a named superior court (the Supreme Court, the Court of Appeal, the Federal High Court, a State High Court or the National Industrial Court) and a year, and a holding on this exact point. A law report citation is not required, and an unreadable page alone is not a reason to drop; a case from a magistrate or customary court is never authority. " +
    "A decision being recent (this year or last) is not a reason to doubt it. " +
    "Judge each case on its own; do not keep a case just so that the point has one. Give each verdict a reason of one plain sentence that a manager with no legal training can follow.",
  tool: "Record your verdict on every case: keep or drop, with one plain sentence of reason.",
} as const;

export const VET_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          key: { type: "string", description: "The case's key exactly as given" },
          verdict: { type: "string", enum: ["KEEP", "DROP"] },
          reason: { type: "string", description: "One plain sentence: why it is kept or dropped" },
        },
        required: ["key", "verdict", "reason"],
      },
    },
  },
  required: ["verdicts"],
} as const;

/** The user message for one point. Pure. */
export function vetUser(ctx: SourceContext, point: string, cases: CaseToVet[], pages: Map<string, PageReading>, today = new Date()): string {
  // The date, because a judge left to its own sense of time called a 2026 decision "a future year" (2 Dec 2026).
  const lines = [`Today's date: ${today.toISOString().slice(0, 10)}. Decisions up to today are real.`, `Project topic: ${ctx.topic}`, `Department: ${ctx.department}`, "Objectives:", ...ctx.objectives.map((o, i) => `${i + 1}. ${o}`), "", `Legal point: ${point}`, ""];
  for (const c of cases) {
    const page = pages.get(c.key);
    lines.push(
      `--- Case key: ${c.key}`,
      `Name: ${c.caseName}`,
      `Court: ${c.court ?? "not stated"} · Year: ${c.year ?? "not stated"} · Citation: ${c.citation ?? "not stated"}`,
      c.confirmed ? "Confirmed in the Supreme Court of Nigeria's own record of judgments." : "Not in the Supreme Court's own record (that record has gaps, e.g. 2015-2021, and holds no Court of Appeal decisions).",
      `What the search said it decides: ${c.supports || "nothing stated"}`,
      page?.kind === "read" ? `Page text about it (from ${c.sourceUrl}):\n${page.excerpt}` : `Page: could not be read (${page?.kind === "unreadable" ? page.why : "no page"}).`,
      "",
    );
  }
  return lines.join("\n");
}

/** The model's verdicts, held to the cases asked about; a page that never names the parties always drops. Pure. */
export function verdictsFrom(raw: unknown, cases: CaseToVet[], pages: Map<string, PageReading>): Map<string, CaseVerdict> {
  const out = new Map<string, CaseVerdict>();
  for (const item of listFrom(raw, "verdicts")) {
    const v = (item ?? {}) as Record<string, unknown>;
    const key = typeof v.key === "string" ? v.key.trim() : "";
    if (!cases.some((c) => c.key === key) || out.has(key)) continue;
    const reason = typeof v.reason === "string" && v.reason.trim() ? v.reason.replace(/\s+/g, " ").trim().slice(0, 300) : "No reason given.";
    out.set(key, { keep: v.verdict === "KEEP", reason });
  }
  for (const c of cases) {
    const page = pages.get(c.key);
    if (page?.kind === "absent" && !c.confirmed) out.set(c.key, { keep: false, reason: "Dropped: the page it was found on does not name these parties, so the case could not be shown to exist." });
    if (!out.has(c.key)) out.set(c.key, { keep: c.confirmed, reason: c.confirmed ? "Kept: confirmed in the Supreme Court's own record (not judged for relevance)." : "Not judged; left unticked." });
  }
  return out;
}

/** Shown on a case when HQ's check could not run (it is then stored unticked unless the Supreme Court confirmed it). */
export const VET_NOT_RUN = "HQ could not check this case automatically. Press \"Check the cases\" to try again, or tick it yourself.";

/** A found case (and its Supreme Court match, if any) as the check reads it. Pure. */
export function caseToVet(
  key: string,
  c: { caseName: string; court: string | null; year: number | null; citation: string | null; sourceUrl: string; supports: string },
  judgment: { date: string | null; citation: string | null } | null,
): CaseToVet {
  return {
    key,
    caseName: c.caseName,
    court: judgment ? "Supreme Court of Nigeria" : c.court,
    year: judgment?.date ?? (c.year ? String(c.year) : null),
    citation: judgment?.citation ?? c.citation,
    sourceUrl: c.sourceUrl,
    supports: c.supports,
    confirmed: Boolean(judgment),
  };
}

// ─── With the network and Claude ────────────────────────────────────────────

const MAX_PAGE_BYTES = 2_000_000;

/** Opens a case's page as text; never a blocked site, never anything but http(s). */
export async function readCasePage(url: string | null, caseName: string): Promise<PageReading> {
  if (!url || !/^https?:\/\//i.test(url)) return { kind: "unreadable", why: "no web address" };
  if (isBlockedDomain(url)) return { kind: "unreadable", why: "the site's terms forbid automated reading" };
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!res.ok) return { kind: "unreadable", why: `the site answered ${res.status}` };
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) return { kind: "unreadable", why: `the page is not a web page (${type.split(";")[0] || "unknown type"})` };
    const body = await res.text();
    return excerptFor(pageText(body.slice(0, MAX_PAGE_BYTES)), caseName);
  } catch (error) {
    return { kind: "unreadable", why: error instanceof Error && error.name === "TimeoutError" ? "the site did not answer in 15 seconds" : "the site could not be reached" };
  }
}

/** Vets one point's cases: pages read side by side, then one Claude call. Throws only if the call fails. */
export async function vetCasesForPoint(ctx: SourceContext, point: string, cases: CaseToVet[], usage: AiUsageContext): Promise<Map<string, CaseVerdict>> {
  if (!cases.length) return new Map();
  const readings = await Promise.all(cases.map(async (c) => [c.key, await readCasePage(c.sourceUrl, c.caseName)] as const));
  const pages = new Map(readings);
  // Every case already decided by the page alone: no call needed.
  if (cases.every((c) => pages.get(c.key)?.kind === "absent" && !c.confirmed)) return verdictsFrom([], cases, pages);
  const result = await callClaudeForJson<{ verdicts?: unknown }>({
    system: VET_TEXT.system,
    user: vetUser(ctx, point, cases, pages),
    toolName: "record_case_verdicts",
    toolDescription: VET_TEXT.tool,
    inputSchema: VET_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 3000,
    effort: "medium",
    usage,
  });
  return verdictsFrom(result.verdicts, cases, pages);
}
