/**
 * Who supervises a report (founder, 15 Dec 2026). A co-supervisor has their own signature line on the
 * certification page, so every name must stand alone. Clients write two people into the one
 * "Supervisor" box ("Dr. A, Co-Supervisor: Dr B"), which printed both on one line; this reads that
 * box and the Co-supervisor box (`Project.otherSupervisors`) into separate names. Pure.
 */

export interface Supervisors {
  /** The main supervisor as typed, or null when the order has none. */
  main: string | null;
  co: string[];
}

const TITLE = "(?:prof(?:essor)?|dr|engr|mrs?|miss|ms|rev|barr|barrister|arc|pharm|surv|assoc)";
/** "Supervisor:", "Co-supervisor:", "(Co-Supervisor)", "Second supervisor -". */
const LABEL = /[\s,;(–—-]*\b(?:(?:main|lead|principal|first|project|co|second|third|joint|associate|other)[\s-]*)?supervisors?\b(?:\s*\(s\))?\s*[:)–—-]*\s*/gi;
/** A comma, "&" or "and" that starts another titled person. */
const NEXT_PERSON = new RegExp(`\\s*(?:,|&|\\band\\b)+\\s*(?=${TITLE}\\b\\.?\\s*[\\p{L}(])`, "giu");
const STARTS_WITH_TITLE = new RegExp(`^${TITLE}\\b`, "i");
const ONLY_TITLES = new RegExp(`^(?:${TITLE}\\b[\\s.()]*)+$`, "i");

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,;:&.–—-]+|[\s,;:&–—-]+$/g, "").trim();

/** One box's text as separate names. "Adeyemi, Dr. John" and "Prof. & Mrs. Bello" stay whole. */
export function splitNames(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const piece of (text ?? "").replace(LABEL, "\n").split(/[\n;]|\s\/\s/)) {
    let from = 0;
    for (const m of piece.matchAll(NEXT_PERSON)) {
      const left = tidy(piece.slice(from, m.index));
      // A lone surname or a lone title before the separator belongs to the name after it.
      if (!left || ONLY_TITLES.test(left) || (!STARTS_WITH_TITLE.test(left) && !left.includes(" "))) continue;
      out.push(left);
      from = m.index + m[0].length;
    }
    const last = tidy(piece.slice(from));
    if (last) out.push(last);
  }
  return out;
}

const sameName = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, "");

export function readSupervisors(supervisorName: string | null | undefined, otherSupervisors: string | null | undefined): Supervisors {
  const seen = new Set<string>();
  const names = [...splitNames(supervisorName), ...splitNames(otherSupervisors)].filter((n) => {
    const key = sameName(n);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Only the Co-supervisor box filled: nobody is promoted to main supervisor by a blank.
  if (!supervisorName?.trim()) return { main: null, co: names };
  return { main: names[0] ?? null, co: names.slice(1) };
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Everyone who supervises, on one line ("Supervised by …" on a deck's opening slide), or null. */
export function supervisorsLine(supervisorName: string | null | undefined, otherSupervisors: string | null | undefined): string | null {
  const { main, co } = readSupervisors(supervisorName, otherSupervisors);
  return joinNames([...(main ? [main] : []), ...co]) || null;
}
