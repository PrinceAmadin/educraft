/**
 * The client's reference list against real published works (Editing & Formatting, 12 Dec 2026).
 *
 * An entry is read by code, its title looked up in the same index HQ's own source stage uses
 * (OpenAlex), and compared. Three answers, and none of them is "fake": the index does not hold
 * every book, thesis, report or web page, so an entry it lacks is "not confirmed" and a person
 * opens it. Nothing is ever swapped, completed or invented here. Pure.
 */

import { referenceDuplicateKey } from "@/lib/assembly/text-rules";
import { titleSimilarity, workMatches, type ParsedCitation } from "@/lib/client-material/rules";

export type ReferenceVerdict = "confirmed" | "differs" | "unconfirmed" | "unchecked";

export interface ReferenceCheck {
  /** The entry's letters and digits: the same entry in the finished file has the same key. */
  key: string;
  text: string;
  verdict: ReferenceVerdict;
  /** Plain words for the specialist. */
  note: string;
  /** The work found, as a link to open. */
  doi: string | null;
  /** Who opened the source and says it is right. */
  by?: string;
  at?: string;
}

export interface FoundWork {
  doi: string;
  title: string;
  year: number | null;
  authors: string;
}

export const referenceKeyOf = (text: string) => referenceDuplicateKey(text).slice(0, 240);

const DOI = /\b10\.\d{4,9}\/[^\s"<>]+/i;
const YEAR = /\b(1[5-9]\d{2}|20\d{2})[a-z]?\b/;
const WEB = /https?:\/\/|www\.|\bavailable (?:at|from)\b|\bretrieved\b|\[online\]/i;
export const isWebPage = (text: string) => WEB.test(text) && !DOI.test(text);

/** Surnames from "Day, D. J. and Burns, B. M." or "D. J. Day and B. M. Burns". */
function surnames(names: string): string {
  const clean = names.replace(/\(eds?\.?\)|\bet al\.?/gi, " ").replace(/\s+/g, " ").trim();
  const initialsLast = /\p{Lu}[\p{L}'’-]+,\s*\p{Lu}\./u.test(clean);
  return clean
    .split(initialsLast ? /\s*(?:;|&|\band\b|,\s*(?=\p{Lu}[\p{L}'’-]{2,},))\s*/u : /\s*(?:;|&|\band\b|,)\s*/u)
    .map((x) => {
      const part = x.trim();
      if (initialsLast) return part.split(",")[0].trim();
      const words = part.split(/\s+/).filter((w) => !/^(?:\p{Lu}\.?-?)+$/u.test(w));
      // A body's name is kept whole ("World Health Organization").
      return words.length > 2 ? part : (words[words.length - 1] ?? "");
    })
    .filter((x) => x.length > 1 && !/^\p{Lu}\.$/u.test(x))
    .join("; ");
}

/** An entry's parts, when it is written the usual way; null when a closer reading is needed. */
export function parseEntry(raw: string): ParsedCitation | null {
  const text = raw.replace(/\s+/g, " ").trim();
  const doi = DOI.exec(text)?.[0].replace(/[.,;)\]]+$/, "").toLowerCase() ?? null;
  const entry = text.replace(/^\s*(?:\[\d+\]|\d+[.)])\s*/, "");
  const of = (authors: string, year: string | undefined, title: string): ParsedCitation | null => {
    const t = title.replace(/^["“'‘]|["”'’,.]+$/g, "").trim();
    if (t.length < 8 || t.split(/\s+/).length < 2) return null;
    return { text, kind: "WORK", authors: surnames(authors), year: year ? Number(year) : null, title: t.slice(0, 400), doi };
  };
  // IEEE and the like: A. Author, "Title," Journal, 2019.
  const quoted = /^(.{2,300}?),?\s*(?:\((\d{4})[a-z]?\)[.,]?\s*)?["“]([^"”]{8,400})["”]/.exec(entry);
  if (quoted) return of(quoted[1], quoted[2] ?? [...entry.slice(quoted[0].length).matchAll(new RegExp(YEAR, "g"))].pop()?.[1], quoted[3]);
  // APA and Harvard: Author, A. (2019). Title. Journal …  or  Author, A., 2019. Title. Journal …
  const dated = /^(.{2,400}?)[\s,.]*\(\s*(\d{4})[a-z]?(?:,[^)]*)?\s*\)[.,:]?\s*(.+)$/.exec(entry) ?? /^(.{2,400}?),\s*(\d{4})[a-z]?\.\s*(.+)$/.exec(entry);
  if (!dated) return null;
  // The title ends at the first full stop or question mark that closes a sentence, not at "Vol." or an initial.
  const rest = dated[3];
  const end = /(?<!\b(?:vol|no|pp|ed|eds|vs|St|Dr|\p{Lu}))[.?!](?=\s+[\p{Lu}\d(“"]|\s*$)/u.exec(rest);
  return of(dated[1], dated[2], end ? rest.slice(0, end.index) : rest);
}

/** The answer for one entry, from the works the index gave for its title. `works` null: the index did not answer. */
export function judgeEntry(text: string, parsed: ParsedCitation | null, works: readonly FoundWork[] | null): ReferenceCheck {
  const base = { key: referenceKeyOf(text), text: text.replace(/\s+/g, " ").trim().slice(0, 500), doi: null };
  if (isWebPage(text) && !parsed?.doi) return { ...base, verdict: "unconfirmed", note: "A web page. Open the link and see that it is the page described." };
  if (!parsed || (!parsed.title && !parsed.doi)) return { ...base, verdict: "unconfirmed", note: "The entry is not written clearly enough to look up. Find the work and correct the entry." };
  if (works === null) return { ...base, verdict: "unchecked", note: "The index of published works did not answer. Check again in a moment." };
  const hit = works.find((w) => workMatches(parsed, w));
  if (hit) {
    const wrong: string[] = [];
    if (parsed.year !== null && hit.year !== null && parsed.year !== hit.year) wrong.push(`the year is ${hit.year}, not ${parsed.year}`);
    if (parsed.title && titleSimilarity(parsed.title, hit.title) < 0.8) wrong.push(`the title is "${hit.title}"`);
    return wrong.length
      ? { ...base, verdict: "differs", note: `The work is real, but published records say ${wrong.join(" and ")}. Open it and correct the entry.`, doi: hit.doi }
      : { ...base, verdict: "confirmed", note: "Found among published works.", doi: hit.doi };
  }
  const near = parsed.title ? works.find((w) => titleSimilarity(parsed.title!, w.title) >= 0.85) : undefined;
  if (near) return { ...base, verdict: "differs", note: `A work with this title was published by ${near.authors.split(";").slice(0, 3).join(";")}${near.year ? ` in ${near.year}` : ""}. The entry gives other authors or another year. Open it and correct the entry.`, doi: near.doi };
  return { ...base, verdict: "unconfirmed", note: "Not found in the index of published works. Many books, theses and reports are not in it, so look for it yourself before you accept it or take it out." };
}

/** May this entry go to the client as it is? */
export const settled = (r: Pick<ReferenceCheck, "verdict" | "by">) => r.verdict === "confirmed" || Boolean(r.by);

/** The entries of a file against what was already checked: an entry whose wording changed is a new one. */
export function matchChecks(entries: readonly string[], known: readonly ReferenceCheck[]): { known: ReferenceCheck[]; unknown: string[] } {
  const by = new Map(known.map((k) => [k.key, k]));
  const out: ReferenceCheck[] = [];
  const unknown: string[] = [];
  for (const e of entries) {
    const hit = by.get(referenceKeyOf(e));
    if (hit && hit.verdict !== "unchecked") out.push(hit);
    else unknown.push(e);
  }
  return { known: out, unknown };
}

