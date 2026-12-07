/**
 * School logos for the defence decks, shipped as files under public/school-logos (founder, 7 Dec 2026).
 * A stopgap until the logo store (one per university, searched online, uploadable) is built: a deck
 * whose report's university matches a row carries that logo, small, in the top-right of every slide.
 */
export const SCHOOL_LOGOS: readonly { match: RegExp; file: string; width: number; height: number }[] = [
  { match: /afe\s+babalola|\babuad\b/i, file: "/school-logos/abuad.png", width: 344, height: 407 },
];

export function schoolLogoFor(university: string | null | undefined): (typeof SCHOOL_LOGOS)[number] | null {
  if (!university) return null;
  return SCHOOL_LOGOS.find((l) => l.match.test(university)) ?? null;
}
