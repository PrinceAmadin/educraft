/**
 * The house deck themes — the twelve of the presentation standard (PROMPT 1 / 2,
 * §4.2): six dark themes and their six white twins. Every theme shares one
 * layout, one type system and one motion; only these tokens change, so every
 * deck holds the same quality bar whatever its colour.
 *
 * Pure, browser-safe. Hex values carry no "#" (pptxgenjs refuses one).
 */

import type { SectionKey } from "@/lib/generation/department-map";

export const THEME_KEYS = [
  "midnight_gold",
  "graphite_amber",
  "carbon_emerald",
  "ink_azure",
  "charcoal_crimson",
  "slate_violet",
] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];
export type ThemeTone = "dark" | "white";

export interface ThemeTokens {
  /** Slide background. */
  base: string;
  /** Cards, tables, chips. */
  panel: string;
  /** Table header, second card tone. */
  panel2: string;
  /** 1px borders and chart gridlines. */
  line: string;
  /** Kicker bars, numbers, icons, the primary chart series. */
  accent: string;
  /** Text or icon on an accent fill. */
  onAccent: string;
  /** The quiet second chart series (never a second accent). */
  series2: string;
  /** Headings and figures. */
  heading: string;
  /** Body text. */
  body: string;
  /** Captions and axis labels. */
  mute: string;
}

export interface DeckTheme {
  key: ThemeKey;
  tone: ThemeTone;
  /** "Midnight & Gold" / "Pearl & Gold". */
  name: string;
  /** What it suits, in the founder's words. */
  niche: string;
  tokens: ThemeTokens;
}

const DARK_TEXT = { heading: "FFFFFF", body: "C9D0D8", mute: "8A94A0" };
const WHITE_TEXT = { heading: "1A1F28", body: "4C5663", mute: "8A94A0" };

type Pair = {
  niche: string;
  dark: { name: string } & Omit<ThemeTokens, "heading" | "body" | "mute">;
  white: { name: string } & Omit<ThemeTokens, "heading" | "body" | "mute">;
};

/** Transcribed from the standard's two theme tables. */
const PAIRS: Record<ThemeKey, Pair> = {
  midnight_gold: {
    niche: "Finance, business, banking, accounting, economics",
    dark: { name: "Midnight & Gold", base: "0E1420", panel: "18202E", panel2: "222C3C", line: "33405A", accent: "E8B23A", onAccent: "0E1013", series2: "6F7C92" },
    white: { name: "Pearl & Gold", base: "FFFFFF", panel: "F6F5F1", panel2: "EDEBE2", line: "E1DFCF", accent: "C0891A", onAccent: "2A2204", series2: "A3A08F" },
  },
  graphite_amber: {
    niche: "Mechanical, automotive, industrial and trade engineering",
    dark: { name: "Graphite & Amber", base: "15181C", panel: "1E232A", panel2: "272E38", line: "39424D", accent: "FF8A1E", onAccent: "0E1013", series2: "6E7A88" },
    white: { name: "Ivory & Amber", base: "FFFFFF", panel: "F4F6F8", panel2: "E9EDF2", line: "DCE2E9", accent: "EF7D12", onAccent: "2A1B04", series2: "9AA6B4" },
  },
  carbon_emerald: {
    niche: "Energy, agriculture, environment, health and nursing",
    dark: { name: "Carbon & Emerald", base: "121613", panel: "1B211C", panel2: "25302A", line: "34423A", accent: "20B562", onAccent: "08130C", series2: "6E8577" },
    white: { name: "Mist & Emerald", base: "FFFFFF", panel: "F1F7F3", panel2: "E3EFE8", line: "D3E6DB", accent: "11925A", onAccent: "FFFFFF", series2: "93AE9F" },
  },
  ink_azure: {
    niche: "Computing, software, electrical, telecoms, data",
    dark: { name: "Ink & Azure", base: "0D1017", panel: "161C27", panel2: "1F2838", line: "2E3B52", accent: "3B9EFF", onAccent: "07121E", series2: "6A7A94" },
    white: { name: "Paper & Azure", base: "FFFFFF", panel: "F1F5FA", panel2: "E3ECF5", line: "D3E1EF", accent: "1C7FEA", onAccent: "FFFFFF", series2: "91A6BF" },
  },
  charcoal_crimson: {
    niche: "Law, security, civil engineering and construction",
    dark: { name: "Charcoal & Crimson", base: "17141A", panel: "211C24", panel2: "2C2530", line: "403646", accent: "E23A4E", onAccent: "FFFFFF", series2: "7E7286" },
    white: { name: "Bone & Crimson", base: "FFFFFF", panel: "F7F3F4", panel2: "EFE5E7", line: "E6D5D8", accent: "D0213A", onAccent: "FFFFFF", series2: "AE989C" },
  },
  slate_violet: {
    niche: "Research, sciences, education, humanities, AI and data science",
    dark: { name: "Slate & Violet", base: "14131C", panel: "1E1C28", panel2: "282536", line: "3C3850", accent: "9B6CF0", onAccent: "FFFFFF", series2: "77728E" },
    white: { name: "Quartz & Violet", base: "FFFFFF", panel: "F5F3FA", panel2: "EAE6F4", line: "DDD5ED", accent: "7446DA", onAccent: "FFFFFF", series2: "A69FBF" },
  },
};

export function deckTheme(key: ThemeKey, tone: ThemeTone): DeckTheme {
  const pair = PAIRS[key];
  const half = tone === "dark" ? pair.dark : pair.white;
  const { name, ...rest } = half;
  return {
    key,
    tone,
    name,
    niche: pair.niche,
    tokens: { ...rest, ...(tone === "dark" ? DARK_TEXT : WHITE_TEXT) },
  };
}

export function allThemes(): DeckTheme[] {
  return THEME_KEYS.flatMap((k) => [deckTheme(k, "dark"), deckTheme(k, "white")]);
}

export function isThemeKey(v: unknown): v is ThemeKey {
  return typeof v === "string" && (THEME_KEYS as readonly string[]).includes(v);
}

export function isThemeTone(v: unknown): v is ThemeTone {
  return v === "dark" || v === "white";
}

const SECTION_THEME: Record<SectionKey, ThemeKey> = {
  BUSINESS: "midnight_gold",
  ECONOMICS: "midnight_gold",
  COMPUTER_SCIENCE: "ink_azure",
  ENGINEERING: "graphite_amber",
  AGRICULTURE: "carbon_emerald",
  MEDICAL_SCIENCE: "carbon_emerald",
  NURSING: "carbon_emerald",
  LAW_DOCTRINAL: "charcoal_crimson",
  LAW_NON_DOCTRINAL: "charcoal_crimson",
  EDUCATION: "slate_violet",
  HUMANITIES: "slate_violet",
};

/** Department words that beat their section's default (Engineering covers several looks). */
const DEPARTMENT_THEME: Array<[RegExp, ThemeKey]> = [
  [/electric|electronic|telecom|computer|software|information|cyber|data/i, "ink_azure"],
  [/civil|structur|construct|building|quantity|architect/i, "charcoal_crimson"],
  [/petroleum|energy|renewable|chemical|environment|agric/i, "carbon_emerald"],
  [/mechanic|automotive|industrial|production|marine|metal/i, "graphite_amber"],
  [/account|bank|finance|economic|insurance|actuar/i, "midnight_gold"],
];

/**
 * HQ's suggestion for a report: the department's own words first, then its
 * section, else Slate & Violet (the research default). Always dark: the COO
 * switches to white for a print-minded or white-background supervisor.
 */
export function recommendTheme(section: SectionKey | null | undefined, department: string | null | undefined): { key: ThemeKey; tone: ThemeTone } {
  const dept = department ?? "";
  for (const [re, key] of DEPARTMENT_THEME) if (re.test(dept)) return { key, tone: "dark" };
  if (section && SECTION_THEME[section]) return { key: SECTION_THEME[section], tone: "dark" };
  return { key: "slate_violet", tone: "dark" };
}
