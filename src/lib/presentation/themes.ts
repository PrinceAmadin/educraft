/**
 * The house deck themes — the twelve of the presentation standard (PROMPT 1 / 2,
 * §4.2): six dark themes and their six white twins. Every theme shares one
 * layout, one type system and one motion; only these tokens change, so every
 * deck holds the same quality bar whatever its colour.
 *
 * A deck may also be in the client's own colour (8 Dec 2026, founder): theme key
 * "custom:RRGGBB" builds both twins from that one hex (deckThemeFromHex), with
 * the accent moved until it reads against the slide (WCAG contrast).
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
/** One of the twelve house themes. */
export type HouseThemeKey = (typeof THEME_KEYS)[number];
/** The client's own colour: "custom:" and six upper-case hex digits. */
export type CustomThemeKey = `custom:${string}`;
export type ThemeKey = HouseThemeKey | CustomThemeKey;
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
const PAIRS: Record<HouseThemeKey, Pair> = {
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
  if (isCustomThemeKey(key)) return deckThemeFromHex(key.slice(CUSTOM_PREFIX.length), tone);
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
  return typeof v === "string" && ((THEME_KEYS as readonly string[]).includes(v) || isCustomThemeKey(v));
}

export function isHouseThemeKey(v: unknown): v is HouseThemeKey {
  return typeof v === "string" && (THEME_KEYS as readonly string[]).includes(v);
}

export function isThemeTone(v: unknown): v is ThemeTone {
  return v === "dark" || v === "white";
}

const SECTION_THEME: Record<SectionKey, HouseThemeKey> = {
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
const DEPARTMENT_THEME: Array<[RegExp, HouseThemeKey]> = [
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

// ── The client's own colour (8 Dec 2026) ─────────────────────────────────

export const CUSTOM_PREFIX = "custom:";

/** The minimum WCAG contrast an accent keeps against the slide background (numbers, icons, kicker bars). */
export const ACCENT_MIN_CONTRAST = 4.5;
/** …and against a card, where it fills chips and chart bars. */
export const ACCENT_MIN_PANEL_CONTRAST = 3;

export function isCustomThemeKey(v: unknown): v is CustomThemeKey {
  return typeof v === "string" && /^custom:[0-9A-F]{6}$/.test(v);
}

/** "#0d9488", "0D9488" or "#0d9" as six upper-case hex digits; null when it is not a colour. */
export function normalizeHex(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) return raw.split("").map((c) => c + c).join("").toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase();
  return null;
}

/** The theme key for a client's colour, or null when it is not a colour. */
export function customThemeKey(input: string | null | undefined): CustomThemeKey | null {
  const hex = normalizeHex(input);
  return hex ? `custom:${hex}` : null;
}

type Rgb = [number, number, number];
type Hsl = { h: number; s: number; l: number };

function hexToRgb(hex: string): Rgb {
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function rgbToHex([r, g, b]: Rgb): string {
  return [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function rgbToHsl([r, g, b]: Rgb): Hsl {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s, l };
}

function hslToHex({ h, s, l }: Hsl): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return rgbToHex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

/** WCAG 2 relative luminance of a six-digit hex. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two six-digit hexes, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Moves a colour's lightness (up on a dark slide, down on a white one) until it
 * reads against every background given, keeping its hue and saturation. The
 * colour is returned unchanged when it already reads.
 */
function clampAccent(hex: string, backgrounds: Array<[string, number]>, direction: 1 | -1): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  let out = hex;
  for (let step = 0; step <= 100; step++) {
    if (backgrounds.every(([bg, min]) => contrastRatio(out, bg) >= min)) return out;
    hsl.l = Math.min(1, Math.max(0, hsl.l + direction * 0.01));
    out = hslToHex(hsl);
  }
  return out;
}

/** A colour deepened until white words can be read on it, and it can be read on white. */
export function readsOnWhite(hex: string): string {
  return clampAccent(hex, [["FFFFFF", ACCENT_MIN_CONTRAST]], -1);
}

/**
 * Both twins of a deck theme from one colour. The neutrals (background, cards,
 * lines) carry a faint tint of its hue; the accent is the colour itself, lifted
 * on the dark twin and deepened on the white one only as far as it must be to
 * reach ACCENT_MIN_CONTRAST against the slide and ACCENT_MIN_PANEL_CONTRAST
 * against a card. Text on the accent is white or near-black, whichever reads.
 */
export function deckThemeFromHex(input: string, tone: ThemeTone): DeckTheme {
  const hex = normalizeHex(input) ?? "7446DA";
  const { h, s } = rgbToHsl(hexToRgb(hex));
  const tint = Math.min(s, 0.6) * 0.35; // a whisper of the hue in the greys
  const n = (l: number, sat = tint) => hslToHex({ h, s: sat, l });
  const dark = tone === "dark";
  const base = dark ? n(0.075) : "FFFFFF";
  const panel = dark ? n(0.11) : n(0.965);
  const panel2 = dark ? n(0.15) : n(0.925);
  const line = dark ? n(0.24) : n(0.87);
  const series2 = dark ? n(0.5, Math.min(s, 0.5) * 0.3) : n(0.66, Math.min(s, 0.5) * 0.3);
  const accent = clampAccent(
    hex,
    [
      [base, ACCENT_MIN_CONTRAST],
      [panel, ACCENT_MIN_PANEL_CONTRAST],
    ],
    dark ? 1 : -1,
  );
  const ink = n(0.06);
  const onAccent = contrastRatio(accent, "FFFFFF") >= contrastRatio(accent, ink) ? "FFFFFF" : ink;
  return {
    key: `custom:${hex}`,
    tone,
    name: `Client colour #${hex}${dark ? "" : " (white)"}`,
    niche: "The client's own colour",
    tokens: { base, panel, panel2, line, accent, onAccent, series2, ...(dark ? DARK_TEXT : WHITE_TEXT) },
  };
}

/**
 * The client's colour from their order form(s): the first form, in the order
 * given, whose `colorScheme` is a hex. Null when none gave one (the designer
 * chooses). Pure, for the Presentation tab's default.
 */
export function clientColourTheme(additionalData: readonly unknown[]): CustomThemeKey | null {
  for (const data of additionalData) {
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    const key = customThemeKey((data as Record<string, unknown>).colorScheme as string | undefined);
    if (key) return key;
  }
  return null;
}
