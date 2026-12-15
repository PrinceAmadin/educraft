/** The prepared templates HQ can build a deck on. Pure, browser-safe. */

import { GENERAL } from "./general";
import type { DeckTemplate } from "./types";

export const TEMPLATES: Readonly<Record<string, DeckTemplate>> = { general: GENERAL };
export const DEFAULT_TEMPLATE = "general";

export function templateFor(key: string | null | undefined): DeckTemplate {
  return TEMPLATES[key ?? ""] ?? TEMPLATES[DEFAULT_TEMPLATE];
}
