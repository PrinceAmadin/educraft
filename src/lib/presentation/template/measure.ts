/**
 * How many lines text takes in Calibri, from the font's own letter widths, so
 * points on a template slide are spaced by the lines they really fill.
 *
 * Pure, browser-safe.
 */

/** Advance widths in thousandths of an em. */
const WIDTHS: Record<string, number> = {};
const put = (chars: string, widths: number[]) => [...chars].forEach((c, i) => (WIDTHS[c] = widths[i]));
put("abcdefghijklmnopqrstuvwxyz", [479, 525, 423, 525, 498, 305, 471, 525, 229, 239, 455, 229, 799, 525, 527, 525, 525, 349, 391, 335, 525, 452, 715, 433, 453, 395]);
put("ABCDEFGHIJKLMNOPQRSTUVWXYZ", [579, 544, 533, 615, 488, 459, 631, 623, 252, 319, 520, 420, 855, 646, 662, 517, 673, 543, 459, 487, 642, 567, 890, 519, 487, 468]);
put("0123456789", Array(10).fill(507));
put(" .,:;'’‘\"“”()[]-–—/&%*+=<>!?|", [226, 252, 250, 268, 268, 221, 250, 250, 401, 418, 418, 303, 303, 307, 307, 306, 498, 905, 386, 682, 715, 498, 498, 498, 498, 498, 326, 463, 460]);
const OTHER = 560;

/** Text width in inches. */
export function widthOf(text: string, size: number, bold = false): number {
  let w = 0;
  for (const c of text) w += WIDTHS[c] ?? OTHER;
  return (w / 1000) * (bold ? 1.035 : 1) * (size / 72);
}

/** Lines in a box this wide, wrapped word by word as PowerPoint does, with a hair of room to spare. */
export function linesOf(text: string, width: number, size: number, bold = false): number {
  const room = width * 0.985;
  const space = widthOf(" ", size, bold);
  let lines = 1;
  let x = 0;
  // PowerPoint also breaks after a hyphen.
  for (const word of text.replace(/(?<!\w)\*|\*(?!\w)/g, "").split(/\s+/).filter(Boolean)) {
    const parts = word.split(/(?<=\w-)(?=\w)/);
    parts.forEach((part, i) => {
      const w = widthOf(part, size, bold);
      const gap = x > 0 && i === 0 ? space : 0;
      if (x > 0 && x + gap + w > room) {
        lines++;
        x = w;
      } else x += gap + w;
    });
  }
  return lines;
}

/** The widest single word, in inches: a box narrower than this would break it. */
export function widestWord(text: string, size: number, bold = false): number {
  return Math.max(0, ...text.split(/\s+|(?<=\w-)(?=\w)/).map((t) => widthOf(t, size, bold)));
}

/** Height in inches of one or more paragraphs at single spacing (Calibri sets a line at 1.22 times its size). */
export function heightOf(text: string | readonly string[], width: number, size: number, bold = false, after = 0): number {
  const paras = typeof text === "string" ? [text] : text;
  const lines = paras.reduce((n, p) => n + linesOf(p, width, size, bold), 0);
  return (lines * size * 1.23 + (paras.length - 1) * after) / 72 + 0.02;
}
