/**
 * Citations and reference lists in a journal's own style (15 Dec 2026). Pure. The paper is always
 * written author-date, so it can be checked against its reference list; the builder turns that into
 * the confirmed journal's style here. Nothing is guessed: a citation that names no single work on
 * the list is left as written, and PQ9 reports it.
 */

import type { DocReference } from "@/lib/research-references-doc";
import { citationsIn, referencesForCitation } from "./text-rules";

type Seg = { text: string; italics?: boolean };
const PAREN = /\(([^()]*?\b(?:1[5-9]|20)\d{2}[a-z]?[^()]*?)\)/g;
const YEARS_ONLY = /^\s*(?:(?:1[5-9]|20)\d{2}[a-z]?)(?:\s*,\s*(?:1[5-9]|20)\d{2}[a-z]?)*\s*$/;

/** "(Pozar, 2012; Friis, 1944)" becomes "[1], [2]" and "Pozar (2012)" becomes "Pozar [1]", numbered as they first appear. */
export function numberCitations(refs: readonly DocReference[]): { cite: (text: string) => string; order: () => readonly DocReference[] } {
  const order: DocReference[] = [];
  const pool = [...refs];
  const numberOf = (r: DocReference) => {
    const at = order.indexOf(r);
    return at >= 0 ? at + 1 : order.push(r);
  };
  const single = (c: { author: string; year: string }): DocReference | null => {
    const hit = referencesForCitation(pool, c);
    return hit.length === 1 ? hit[0] : null;
  };
  const cite = (text: string) =>
    text.replace(PAREN, (whole: string, inner: string, offset: number) => {
      if (YEARS_ONLY.test(inner)) {
        // A narrative citation: the name is just before the bracket. Several years are read one at a time.
        const before = text.slice(Math.max(0, offset - 200), offset);
        const found = inner.split(",").map((y) => {
          const c = citationsIn(`${before}(${y.trim()})`).filter((x) => x.year === y.trim()).pop();
          return c ? single(c) : null;
        });
        return found.every(Boolean) ? found.map((r) => `[${numberOf(r!)}]`).join(", ") : whole;
      }
      const parts = inner.split(/;\s*/);
      const found = parts.map((part) => citationsIn(`(${part})`).map(single));
      if (!found.every((f) => f.length && f.every(Boolean))) return whole;
      return parts
        .map((part, i) => {
          const page = /,\s*((?:pp?\.|para\.|chap\.)\s*.+)$/.exec(part)?.[1];
          return found[i].map((r) => `[${numberOf(r!)}${page ? `, ${page.trim()}` : ""}]`).join(", ");
        })
        .join(", ");
    });
  return { cite, order: () => order };
}

/** APA writes "&" between two names inside the brackets, and "and" outside them. */
export function apaCitations(text: string): string {
  return text
    .replace(PAREN, (whole: string, inner: string) => (YEARS_ONLY.test(inner) ? whole : `(${inner.replace(/(\p{L})\*?,?\s+and\s+(?=\p{Lu}[\p{L}'’-]+,?\s+(?:1[5-9]|20)\d{2})/gu, "$1 & ")})`))
    .replace(/(\p{Lu}[\p{L}'-]+)\s*&\s*(\p{Lu}[\p{L}'-]+)\s*\((\d{4}[a-z]?)\)/gu, "$1 and $2 ($3)");
}

// ─── One entry of the list ───────────────────────────────────────────────────

const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const stop = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

function names(r: DocReference): { list: { family: string; initials: string[] }[]; etAl: boolean } {
  const raw = squash(r.authors).split(/\s*;\s*/).map((a) => a.replace(/^(?:&|and)\s+/i, "")).filter(Boolean);
  let etAl = false;
  const list: { family: string; initials: string[] }[] = [];
  for (const a of raw) {
    const bare = a.replace(/,?\s*et\.?\s*al\.?$/i, () => ((etAl = true), "")).trim();
    if (!bare) continue;
    const [family, given = ""] = bare.split(/,\s*(.+)/);
    list.push({ family: family.trim(), initials: given.split(/[\s.-]+/).filter(Boolean).map((x) => x.charAt(0).toUpperCase()) });
  }
  return { list, etAl };
}

/** "Journal Name, 7(1), 56-60" read into its parts; what cannot be read is kept as written in `rest`. */
export function readVenue(venue: string | null): { name: string; volume: string | null; issue: string | null; pages: string | null; rest: string } | null {
  const v = squash(venue).replace(/\s*https?:\/\/\S+/g, "").replace(/[.\s]+$/, "");
  if (!v) return null;
  const m = /^(.+?),\s*(?:vol\.?\s*)?(\d+)(?:\s*\(([^)]+)\)|,\s*(?:no\.?|issue)\s*([\w-]+))?(?:\s*[,:]\s*(?:pp?\.\s*)?([A-Za-z]?\d[\w.]*(?:\s*[-–]\s*[A-Za-z]?\d[\w.]*)?))?$/i.exec(v);
  if (m) return { name: m[1].trim(), volume: m[2], issue: m[3] ?? m[4] ?? null, pages: m[5]?.replace(/\s*[-–]\s*/, "-") ?? null, rest: "" };
  const cut = /^(.*?)(,\s*(?:\d|vol\.?|pp\.?).*)$/i.exec(v);
  return cut && cut[1].trim() ? { name: cut[1].trim(), volume: null, issue: null, pages: null, rest: cut[2] } : { name: v, volume: null, issue: null, pages: null, rest: "" };
}

const titleOf = (r: DocReference) => squash(r.title ?? r.proposedTitle).replace(/\.$/, "");
const yearOf = (r: DocReference) => (r.year ? String(r.year) : "n.d.");
const tidy = (segs: Seg[]) => segs.filter((s) => s.text);

/** D. M. Pozar and J. Smith, "Title," Journal, vol. 7, no. 1, pp. 56-60, 2012, doi: x. */
export function ieeeReference(r: DocReference): Seg[] {
  const { list, etAl } = names(r);
  const shown = list.map((a) => `${a.initials.map((i) => `${i}. `).join("")}${a.family}`);
  const many = etAl || shown.length > 6;
  const head: Seg[] = many ? [{ text: `${shown[0] ?? ""} ` }, { text: "et al.", italics: true }] : [{ text: shown.length > 2 ? `${shown.slice(0, -1).join(", ")}, and ${shown[shown.length - 1]}` : shown.join(" and ") }];
  const v = readVenue(r.journal ?? null);
  const detail = v ? `${v.volume ? `, vol. ${v.volume}` : ""}${v.issue ? `, no. ${v.issue}` : ""}${v.pages ? `, ${/-/.test(v.pages) ? "pp." : "p."} ${v.pages}` : ""}${v.rest}` : "";
  return tidy([...(list.length ? head : []), { text: `${list.length ? ", " : ""}"${titleOf(r)},"` }, ...(v ? [{ text: " " }, { text: v.name, italics: true }] : []), { text: `${detail}${v ? ", " : " "}${yearOf(r)}${r.doi ? `, doi: ${r.doi}` : ""}.` }]);
}

/** Pozar DM, Smith J. Title. Journal. 2012;7(1):56-60. https://doi.org/x */
export function vancouverReference(r: DocReference): Seg[] {
  const { list, etAl } = names(r);
  const shown = list.map((a) => `${a.family}${a.initials.length ? ` ${a.initials.join("")}` : ""}`);
  const many = etAl || shown.length > 6;
  const head: Seg[] = many ? [{ text: `${shown.slice(0, 6).join(", ")}, ` }, { text: "et al.", italics: true }, { text: " " }] : shown.length ? [{ text: `${stop(shown.join(", "))} ` }] : [];
  const v = readVenue(r.journal ?? null);
  const detail = v?.volume ? `;${v.volume}${v.issue ? `(${v.issue})` : ""}${v.pages ? `:${v.pages}` : ""}` : v?.rest ?? "";
  return tidy([...head, { text: `${stop(titleOf(r))} ` }, ...(v ? [{ text: v.name, italics: true }, { text: ". " }] : []), { text: `${yearOf(r)}${detail}.${r.doi ? ` https://doi.org/${r.doi}` : ""}` }]);
}

/** Pozar, D. M., & Smith, J. (2012). Title. Journal, 7(1), 56-60. https://doi.org/x */
export function apaReference(r: DocReference): Seg[] {
  const { list, etAl } = names(r);
  const shown = list.map((a) => `${a.family}${a.initials.length ? `, ${a.initials.map((i) => `${i}.`).join(" ")}` : ""}`);
  const joined = shown.length > 1 ? `${shown.slice(0, -1).join(", ")}, & ${shown[shown.length - 1]}` : shown[0] ?? "";
  const v = readVenue(r.journal ?? null);
  return tidy([
    ...(etAl ? [{ text: `${shown.join(", ")}, ` }, { text: "et al.", italics: true }, { text: " " }] : joined ? [{ text: `${joined} ` }] : []),
    { text: `(${yearOf(r)}). ${stop(titleOf(r))} ` },
    ...(v ? [{ text: v.volume ? `${v.name}, ${v.volume}` : v.name, italics: true }, { text: `${v.issue ? `(${v.issue})` : ""}${v.pages ? `, ${v.pages}` : ""}${v.rest}.` }] : []),
    { text: r.doi ? ` https://doi.org/${r.doi}` : "" },
  ]);
}
