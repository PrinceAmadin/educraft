/**
 * Defence slides (founder, 8 Dec 2026): PPT-FYP is "Defence Slides" for every
 * undergraduate defence; PPT-PG is the postgraduate one, priced on its own.
 * The form asks which defence the slides are for, from the reports EduCraft
 * writes at that level. Pure: the form, the validation and the checks share it.
 */

export const POSTGRADUATE_SLIDES_CODE = "PPT-PG";

export const UNDERGRADUATE_DEFENCES = [
  "Final year project defence",
  "Proposal defence",
  "Seminar presentation",
  "ENT business proposal / feasibility defence",
  "Other",
] as const;

export const POSTGRADUATE_DEFENCES = [
  "Master's defence",
  "Master's proposal defence",
  "PhD defence",
  "PhD proposal defence",
  "Other",
] as const;

/** The defences a slides service offers; empty for any other service. */
export function defenceOptions(serviceCode: string): readonly string[] {
  if (serviceCode === POSTGRADUATE_SLIDES_CODE) return POSTGRADUATE_DEFENCES;
  if (serviceCode.startsWith("PPT-")) return UNDERGRADUATE_DEFENCES;
  return [];
}

/** "#0d9488" / "0D9488" → "#0D9488"; anything else → null. */
export function normalizeHexColour(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? `#${m[1].toUpperCase()}` : null;
}

/** A few starting colours for the picker (school and brand colours clients usually ask for). */
export const COLOUR_PRESETS = [
  { hex: "#0D9488", name: "Teal" },
  { hex: "#1E3A8A", name: "Navy" },
  { hex: "#7F1D1D", name: "Maroon" },
  { hex: "#166534", name: "Green" },
  { hex: "#6D28D9", name: "Purple" },
  { hex: "#B45309", name: "Gold" },
  { hex: "#111827", name: "Black" },
] as const;
