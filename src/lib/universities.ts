import type { Region, UniversityType } from "@prisma/client";

/**
 * Universities somebody types in because theirs isn't listed. Pure: shared by the
 * application form, the approval dialog, the service behind it and the check script.
 */

export interface UniversityLike {
  id: string;
  name: string;
  abbreviation: string;
}

/** Every state, with the region HQ files it under. */
export const STATE_REGION: Record<string, Region> = {
  Abia: "SOUTH_EAST", Adamawa: "NORTH_EAST", "Akwa Ibom": "SOUTH_SOUTH", Anambra: "SOUTH_EAST",
  Bauchi: "NORTH_EAST", Bayelsa: "SOUTH_SOUTH", Benue: "NORTH_CENTRAL", Borno: "NORTH_EAST",
  "Cross River": "SOUTH_SOUTH", Delta: "SOUTH_SOUTH", Ebonyi: "SOUTH_EAST", Edo: "SOUTH_SOUTH",
  Ekiti: "SOUTH_WEST", Enugu: "SOUTH_EAST", FCT: "NORTH_CENTRAL", Gombe: "NORTH_EAST",
  Imo: "SOUTH_EAST", Jigawa: "NORTH_WEST", Kaduna: "NORTH_WEST", Kano: "NORTH_WEST",
  Katsina: "NORTH_WEST", Kebbi: "NORTH_WEST", Kogi: "NORTH_CENTRAL", Kwara: "NORTH_CENTRAL",
  Lagos: "SOUTH_WEST", Nasarawa: "NORTH_CENTRAL", Niger: "NORTH_CENTRAL", Ogun: "SOUTH_WEST",
  Ondo: "SOUTH_WEST", Osun: "SOUTH_WEST", Oyo: "SOUTH_WEST", Plateau: "NORTH_CENTRAL",
  Rivers: "SOUTH_SOUTH", Sokoto: "NORTH_WEST", Taraba: "NORTH_EAST", Yobe: "NORTH_EAST",
  Zamfara: "NORTH_WEST",
};

export const STATES = Object.keys(STATE_REGION);

export const UNIVERSITY_TYPES: { value: UniversityType; label: string }[] = [
  { value: "FEDERAL", label: "Federal" },
  { value: "STATE", label: "State" },
  { value: "PRIVATE", label: "Private" },
];

/** Other names people know a listed school by, keyed by its short name in HQ. */
const ALSO_KNOWN_AS: Record<string, string[]> = {
  GVU: ["Samuel Adegboyega University", "SAU"],
  BSU: ["Moses Orshio Adasu University", "Father Adasu University", "MOAUM"],
  JOSTUM: ["Federal University of Agriculture, Makurdi", "FUAM"],
  UNIABUJA: ["Yakubu Gowon University"],
  EUI: ["Edo State University Iyamho", "Edo State University Uzairue", "EDSU"],
};

/** Case, punctuation, "&", "uni" and "the" never make two schools. */
export function normaliseUniversity(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\buni\b/g, "university")
    .replace(/^the /, "");
}

const namesOf = (u: UniversityLike) =>
  [u.name, u.abbreviation, ...(ALSO_KNOWN_AS[u.abbreviation] ?? [])].map(normaliseUniversity);

/** For the picker: does what they typed find this school, by any of its names? */
export function universityMatchesQuery(u: UniversityLike, query: string): boolean {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  if (u.name.toLowerCase().includes(raw) || u.abbreviation.toLowerCase().includes(raw)) return true;
  const q = normaliseUniversity(query);
  return q !== "" && namesOf(u).some((n) => n.includes(q));
}

/** The listed school that IS what they typed (same name or short name). Safe to link with nobody looking. */
export function findListedUniversity<T extends UniversityLike>(typed: string | null | undefined, list: T[]): T | null {
  const q = normaliseUniversity(typed ?? "");
  if (!q) return null;
  return list.find((u) => namesOf(u).includes(q)) ?? null;
}

/**
 * The listed school they probably mean: an exact match, or a listed name with more after it
 * ("Adekunle Ajasin University Akungba Akoko"). Only ever preselects: a person confirms it.
 * A listed name followed by "of" is a different school ("Lagos State University of Education").
 */
export function suggestUniversity<T extends UniversityLike>(typed: string | null | undefined, list: T[]): T | null {
  const exact = findListedUniversity(typed, list);
  if (exact) return exact;
  const q = `${normaliseUniversity(typed ?? "")} `;
  let best: { u: T; length: number } | null = null;
  for (const u of list) {
    for (const n of namesOf(u)) {
      if (!n.includes(" ")) continue; // a short name at the start of a sentence proves nothing
      if (!q.startsWith(`${n} `) || q.startsWith(`${n} of `)) continue;
      if (!best || n.length > best.length) best = { u, length: n.length };
    }
  }
  return best?.u ?? null;
}

/** "Federal University of Wukari" -> "FUW"; empty when the list already uses it. */
export function suggestShortName(name: string, taken: string[]): string {
  const letters = name
    .split(/[^A-Za-z]+/)
    .filter((w) => w && !["of", "the", "and", "in", "at", "for"].includes(w.toLowerCase()))
    .map((w) => w[0]!.toUpperCase())
    .join("")
    .slice(0, 8);
  return letters.length >= 2 && !taken.some((t) => t.toUpperCase() === letters) ? letters : "";
}
