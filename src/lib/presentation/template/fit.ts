/**
 * How a slide's points sit in a template's text region: the largest readable
 * size at which all of them fit, spaced evenly, or null when they do not fit
 * (the slide is then given a roomier layout, or carried on to a second slide).
 *
 * Pure, browser-safe.
 */

import { heightOf, widestWord } from "./measure";
import type { Rect, Region } from "./types";

/** Nothing on a slide is set smaller than this, bar references, captions and slide numbers. */
export const BODY_MIN = 18;
export const BODY_MAX = 22;

export interface Item {
  head?: string;
  text: string[];
}

export interface PlacedItem {
  y: number;
  x: number;
  w: number;
  headH: number;
  textH: number;
  h: number;
}
export interface RegionFit {
  size: number;
  headSize: number;
  items: PlacedItem[];
  /** Where the points end, so an equation can follow them. */
  bottom: number;
}


export function fitRegion(region: Region, items: readonly Item[], box: Rect, opts: { stats?: boolean; min?: number } = {}): RegionFit | null {
  const [x, y, w, h] = box;
  const n = items.length;
  if (!n) return null;
  const min = opts.min ?? BODY_MIN;
  const gutter = region.proto.num ? (region.gutter ?? 0) : 0;
  const pad = region.proto.card ? (region.pad ?? 0.16) : 0;
  for (let size = BODY_MAX; size >= min; size--) {
    const headSize = opts.stats ? 44 : Math.min(24, size + 2);
    const measure = (it: Item, tw: number, hw = tw) => ({
      headH: it.head ? heightOf(it.head, hw, headSize, true) + 0.04 : 0,
      textH: it.text.length ? heightOf(it.text, it.text.length > 1 ? tw - 0.25 : tw, size, false, 4) : 0,
    });
    if (region.flow === "rows") {
      const tw = w - gutter - (pad ? 0.35 : 0);
      const m = items.map((i) => measure(i, tw));
      let hs = m.map((k) => Math.max(k.headH + k.textH + pad * 2, gutter ? Math.min(0.62, (h / n) * 0.8) : 0));
      if (pad) hs = hs.map(() => Math.max(...hs, 1.15));
      const total = hs.reduce((a, b) => a + b, 0);
      const minGap = pad ? 0.2 : n > 4 ? 0.12 : 0.26;
      if (total + minGap * (n - 1) > h) continue;
      const free = h - total;
      const gap = n > 1 ? Math.min(pad ? 0.45 : 0.6, free / (n - 1)) : 0;
      // What is left over goes mostly underneath, so the points start near the title.
      let at = y + Math.min(0.6, Math.max(0, free - gap * (n - 1)) * 0.3);
      const out: PlacedItem[] = [];
      m.forEach((k, i) => {
        out.push({ x, y: at, w, headH: k.headH, textH: k.textH, h: hs[i] });
        at += hs[i] + gap;
      });
      return { size, headSize, items: out, bottom: at - gap };
    }
    const cols = region.flow === "grid" ? (n > 4 && w > 10 ? 3 : 2) : n;
    const gap = region.flow === "grid" ? 0.5 : n > 3 ? 0.4 : 0.55;
    const cw = (w - gap * (cols - 1)) / cols;
    const m = items.map((i) => measure(i, cw, cw - gutter));
    if (items.some((i) => widestWord(i.text.join(" "), size) > cw * 0.98 || widestWord(i.head ?? "", headSize, true) > (cw - gutter) * 0.98)) continue;
    const rows = Math.ceil(n / cols);
    const rowHead: number[] = [];
    const rowH: number[] = [];
    for (let r = 0; r < rows; r++) {
      const part = m.slice(r * cols, r * cols + cols);
      rowHead[r] = Math.max(...part.map((k) => k.headH), part.some((k) => k.headH) && gutter ? 0.6 : 0);
      rowH[r] = rowHead[r] + Math.max(...part.map((k) => k.textH));
    }
    const total = rowH.reduce((a, b) => a + b, 0);
    if (total + 0.35 * (rows - 1) > h) continue;
    const free = h - total;
    const vgap = rows > 1 ? Math.min(0.7, free / (rows - 1)) : 0;
    const top = y + Math.min(0.45, Math.max(0, free - vgap * (rows - 1)) * 0.3);
    const out = m.map((k, i): PlacedItem => {
      const r = Math.floor(i / cols);
      const yy = top + rowH.slice(0, r).reduce((a, b) => a + b, 0) + vgap * r;
      return { x: x + (i % cols) * (cw + gap), y: yy, w: cw, headH: rowHead[r], textH: k.textH, h: rowH[r] };
    });
    return { size, headSize, items: out, bottom: top + total + vgap * (rows - 1) };
  }
  return null;
}

/** The largest whole size at which one block of text fits a box, or null. */
export function fitText(paras: readonly string[], w: number, h: number, max: number, min: number, bold = false): number | null {
  for (let s = max; s >= min; s--) {
    if (widestWord(paras.join(" "), s, bold) > w * 0.98) continue;
    if (heightOf(paras, w, s, bold, Math.round(s * 0.5)) <= h) return s;
  }
  return null;
}
