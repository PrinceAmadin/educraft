/**
 * From a planned slide to a template layout. The plan says what a slide has to
 * show; this says which of the template's slides shows it best, so the deck
 * moves from one look to the next the way a designer would: no look returns
 * within six slides, the picture changes sides, and no more than two numbered
 * slides follow one another.
 *
 * Pure, browser-safe.
 */

import { parseEquation, type MathNode } from "@/lib/assembly/equation-omml";
import type { SlideSpec } from "../slide-types";
import { fitRegion, fitText, type Item } from "./fit";
import { heightOf } from "./measure";
import type { DeckTemplate, LayoutRole, Rect, TemplateLayout } from "./types";

export interface Content {
  spec: SlideSpec;
  role: LayoutRole;
  title: string;
  items: Item[];
  /** The order of the points matters (steps, objectives). */
  ordered?: boolean;
  stats?: boolean;
  lead?: string;
  statement?: string[];
  equation?: string;
  /** Report pictures shown whole. */
  figures?: { key: string; caption: string }[];
  /** A report photograph that can fill the template's photo shape. */
  ownPhoto?: { key: string; caption: string };
  caption?: string;
  source?: string;
  startAt: number;
}

export interface Chosen {
  /** The photographs it shows, one for each of the layout's photo shapes. */
  photos: string[];
  content: Content;
  layout: TemplateLayout;
}

export interface PickContext {
  /** Photographs still unused that suit a slide: the report's own, then ones found for its words. No photograph is shown twice. */
  photosFor(c: Content): readonly string[];
  /** Puts them on the slide, so no later slide has them. */
  take(keys: readonly string[]): void;
  sizes: ReadonlyMap<string, { width: number; height: number }>;
}

const clean = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
const item = (head: string | undefined, ...text: (string | undefined)[]): Item => ({ head: head ? clean(head) : undefined, text: text.filter((t): t is string => Boolean(t?.trim())).map(clean) });

export function isPhotograph(key: string, size: { width: number; height: number } | undefined): boolean {
  if (!size || key.startsWith("diagram/") || !/\.jpe?g$/i.test(key)) return false;
  const r = size.width / Math.max(1, size.height);
  return size.width >= 500 && r >= 0.55 && r <= 2.4;
}

/** What a planned slide shows, in the template's terms; null for what a template deck does not use. */
export function contentOf(s: SlideSpec, sizes: PickContext["sizes"]): Content | null {
  const base = { spec: s, title: "title" in s ? clean(s.title).replace(/(?<!\w)\*|\*(?!\w)/g, "") : "", items: [] as Item[], source: "source" in s && s.source ? clean(s.source) : undefined, startAt: ("startAt" in s && s.startAt) || 1 };
  switch (s.kind) {
    case "cover":
      return { ...base, role: "cover" };
    case "closing":
      return { ...base, role: "closing" };
    case "contents":
      return { ...base, role: "contents", title: "Outline", items: s.items.map((t) => item(undefined, t)), ordered: true };
    case "section":
      // The parts of the talk are on the outline slide; a divider between every part is a slide that says nothing.
      return null;
    case "bullets":
      if (s.bullets.length === 1) return { ...base, role: "statement", statement: [s.lead, s.bullets[0]].filter((t): t is string => Boolean(t)).map(clean) };
      return { ...base, role: "points", lead: s.lead ? clean(s.lead) : undefined, items: s.bullets.map((t) => item(undefined, t)) };
    case "objectives":
      return { ...base, role: "points", lead: s.aim ? clean(s.aim) : undefined, items: s.items.map((t) => item(undefined, t)), ordered: true };
    case "kpi":
      return { ...base, role: "points", stats: true, items: s.stats.map((x) => item(x.value, x.label)) };
    case "cards":
      return { ...base, role: "points", items: s.cards.map((c) => item(c.heading, c.text)) };
    case "comparison":
      return { ...base, role: "points", items: [item(s.left.heading, ...s.left.points), item(s.right.heading, ...s.right.points)] };
    case "process":
      return { ...base, role: "points", ordered: true, items: s.steps.map((x) => (x.detail ? item(x.label, x.detail) : item(undefined, x.label))) };
    case "method":
      if (s.flow) return { ...base, role: "wide", items: s.points.map((p) => item(p.heading, p.text)) };
      return { ...base, role: "points", items: s.points.map((p) => item(p.heading, p.text)), equation: s.equation };
    case "statement":
      return { ...base, role: "statement", statement: [s.statement, s.support].filter((t): t is string => Boolean(t?.trim())).map(clean) };
    case "figure": {
      const size = sizes.get(s.imageKey);
      const items = s.points.map((t) => item(undefined, t));
      if (isPhotograph(s.imageKey, size) && items.length >= 2) return { ...base, role: "points", items, ownPhoto: { key: s.imageKey, caption: clean(s.caption) } };
      const ratio = size ? size.width / Math.max(1, size.height) : 1;
      const wide = ratio > 2.1;
      return { ...base, role: wide || !items.length ? "wide" : "figure", items, figures: [{ key: s.imageKey, caption: clean(s.caption) }], caption: clean(s.caption) };
    }
    case "figures":
      return { ...base, role: "wide", figures: s.images.map((i) => ({ key: i.imageKey, caption: clean(i.caption) })), items: s.takeaway ? [item(undefined, s.takeaway)] : [] };
    case "diagram":
      return { ...base, role: "wide", caption: s.caption ? clean(s.caption) : undefined };
    case "table":
      return { ...base, role: "table", caption: clean(s.caption), items: s.takeaway ? [item(undefined, s.takeaway)] : [] };
    case "chart":
      return { ...base, role: "chart", caption: clean(s.caption), items: s.takeaway ? [item(undefined, s.takeaway)] : [] };
  }
}

const SOURCE_SIZE = 12;

/** The lines a slide keeps for its references, under the text region. */
export function sourceBox(l: TemplateLayout, source: string | undefined): Rect | null {
  if (!source) return null;
  const x = l.source?.[0] ?? l.region?.box[0] ?? l.para?.box[0] ?? 0.75;
  const w = l.source?.[2] ?? l.region?.box[2] ?? l.para?.box[2] ?? 11.6;
  const h = Math.min(0.62, heightOf(source, w, SOURCE_SIZE));
  return [x, l.source ? l.source[1] : 7.32 - h, w, h];
}

export const LEAD_SIZE = 20;
export const EQ_SIZE = 20;
export const EQ_H = 1.05;

/** The room the points themselves get once a lead line, an equation and the references have theirs. */
export function pointsBox(l: TemplateLayout, c: Content): { box: Rect; leadH: number } {
  const [x, y, w, h] = l.region!.box;
  const src = sourceBox(l, c.source);
  const bottom = Math.min(y + h, src && !l.source ? src[1] - 0.12 : y + h);
  const leadH = c.lead ? heightOf(c.lead, w, LEAD_SIZE, true) + 0.22 : 0;
  return { box: [x, y + leadH, w, bottom - y - leadH - (c.equation ? EQ_H + 0.35 : 0)], leadH };
}

export function paraBox(l: TemplateLayout, c: Content): Rect {
  const [x, y, w, h] = l.para!.box;
  const src = sourceBox(l, c.source);
  return [x, y, w, Math.min(h, src && !l.source ? src[1] - 0.12 - y : h)];
}

function fits(l: TemplateLayout, c: Content, min?: number): number | null {
  if (c.role === "points") {
    const { box } = pointsBox(l, c);
    if (box[3] <= 0.8) return null;
    return fitRegion(l.region!, c.items, box, { stats: c.stats, min })?.size ?? null;
  }
  if (c.role === "statement") {
    const b = paraBox(l, c);
    return fitText(c.statement!, b[2], b[3], l.para!.size.max, min ?? l.para!.size.min);
  }
  return 22;
}

/** About how wide an equation is set on one line, in inches. */
export function eqNeeds(equation: string): number {
  const em = (nodes: readonly MathNode[]): number =>
    nodes.reduce((sum, n) => {
      switch (n.t) {
        case "run":
          return sum + [...n.text].reduce((a, c) => a + (/[∑∏]/.test(c) ? 1.4 : /[ ,.()|[\]i!lj]/.test(c) ? 0.36 : 0.58), 0);
        case "frac":
          return sum + Math.max(em(n.num), em(n.den)) + 0.2;
        case "sub":
          return sum + em(n.base) + em(n.sub) * 0.72;
        case "sup":
          return sum + em(n.base) + em(n.sup) * 0.72;
        case "subsup":
          return sum + em(n.base) + Math.max(em(n.sub), em(n.sup)) * 0.72;
        case "rad":
          return sum + em(n.body) + 0.8;
      }
    }, 0);
  return Math.min(11.8, (em(parseEquation(equation).nodes) * EQ_SIZE) / 72 + 0.5);
}

function usable(l: TemplateLayout, c: Content, ctx: PickContext): boolean {
  if (!l.roles.includes(c.role)) return false;
  // The cover, outline and closing slides keep their look without a photograph: its shape is then filled with colour.
  if (l.photos.length > ctx.photosFor(c).length && !["cover", "contents", "closing"].includes(c.role)) return false;
  if (c.role !== "points") return true;
  const n = c.items.length;
  if (l.items && (n < l.items.min || n > l.items.max)) return false;
  const r = l.region!;
  if (c.items.some((i) => i.head) && !r.proto.head) return false;
  if (c.stats && r.flow !== "cols") return false;
  if (c.equation && (r.flow !== "rows" || r.box[2] < eqNeeds(c.equation) || r.proto.card)) return false;
  // A long lead line and its points want the full height of a side layout.
  if (c.lead && r.flow === "cols") return false;
  return true;
}

const continued = (t: string) => (/\(continued\)$/i.test(t) ? t : `${t} (continued)`);

/** A tall flowchart gets the whole height of the slide, its title and points beside it. */
export const TALL: TemplateLayout = {
  id: "figure-tall",
  slide: 50,
  family: "figure-tall",
  side: "left",
  title: { id: 2, box: [5.9, 0.4, 6.3, 0.95], align: "l" },
  photos: [],
  frame: { pic: 0, box: [0.5, 0.3, 4.9, 6.9] },
  region: { flow: "rows", box: [5.9, 1.7, 6.7, 4.4], proto: {} },
  roles: ["figure"],
};
const isTall = (c: Content, ctx: PickContext) => {
  const size = c.figures?.length === 1 ? ctx.sizes.get(c.figures[0].key) : undefined;
  return Boolean(size && size.height / Math.max(1, size.width) > 1.5);
};

/** For a slide nothing pictures: the same title line, the points across the page. */
export const PLAIN: TemplateLayout = {
  id: "plain-rows",
  slide: 50,
  family: "plain",
  side: "none",
  title: { id: 2, box: [0.75, 0.4, 11.4, 0.95], align: "l" },
  photos: [],
  region: { flow: "rows", box: [0.75, 1.65, 11.2, 5.2], proto: {} },
  roles: ["points", "statement"],
  para: { text: 0, box: [0.75, 1.9, 10.6, 4.6], size: { max: 30, min: 22 } },
};

/** The same for four short points or more, or an equation under them: two across. */
const PLAIN_GRID: TemplateLayout = { ...PLAIN, id: "plain-grid", region: { flow: "grid", box: [0.75, 1.75, 11.85, 5.1], proto: {} } };
const PLAIN_COLS: TemplateLayout = { ...PLAIN, id: "plain-cols", region: { flow: "cols", box: [0.75, 1.75, 11.85, 5.1], proto: {} } };
const plainFor = (c: Content): TemplateLayout => c.role === "points" && c.items.length === 3 && c.items.every((i) => i.head && i.text.length === 1) && !c.lead ? PLAIN_COLS : (c.role === "points" && c.items.length >= 3 && c.items.some((i) => i.head) && !c.lead ? PLAIN_GRID : PLAIN);

export function chooseLayouts(tpl: DeckTemplate, specs: readonly SlideSpec[], ctx: PickContext): Chosen[] {
  const out: Chosen[] = [];
  const used = new Map<string, number>();

  const pick = (c: Content, min?: number): TemplateLayout | null => {
    const recent = out.slice(-6).map((x) => x.layout);
    const prev = recent[recent.length - 1];
    const back = [...recent].reverse();
    const firstPlain = back.findIndex((l) => !l.numbered);
    const run = firstPlain < 0 ? recent.length : firstPlain;
    // A slide carried on from the one before keeps its numbers, or its lack of them.
    const before = c.startAt > 1 && out[out.length - 1]?.content.spec === c.spec ? out[out.length - 1].layout : null;
    let best: TemplateLayout | null = null;
    let bestScore = Infinity;
    for (const [i, l] of tpl.layouts.entries()) {
      if (!usable(l, c, ctx)) continue;
      if (before && Boolean(before.numbered) !== Boolean(l.numbered)) continue;
      const size = fits(l, c, min);
      if (size === null) continue;
      const ago = back.findIndex((r) => r.family === l.family);
      let score = i * 0.01 + (used.get(l.family) ?? 0) * 9 + Math.max(0, 21 - size) * 5;
      if (ago >= 0) score += (6 - ago) * 60;
      if (prev && prev.side === l.side && l.side !== "none") score += 14;
      if (l.numbered && run >= 2) score += 500;
      if (c.ordered && !l.numbered) score += 12;
      if (!c.ordered && l.numbered) score += 10;
      if (score < bestScore) {
        best = l;
        bestScore = score;
      }
    }
    return best;
  };

  const place = (c: Content, depth = 0): void => {
    let l = c.role === "figure" && isTall(c, ctx) ? TALL : pick(c);
    const bare = ctx.photosFor(c).length === 0;
    const plain = plainFor(c);
    if (!l && bare && (c.role === "statement" || c.role === "contents")) l = PLAIN;
    // An aim that leaves no room for the objectives is given its own slide.
    if (!l && c.lead && c.spec.kind === "objectives" && c.role === "points" && depth === 0) {
      place({ ...c, role: "statement", title: "Aim of the study", statement: [c.lead], items: [], lead: undefined, equation: undefined }, 1);
      place({ ...c, lead: undefined, title: "Objectives of the study" }, 1);
      return;
    }
    // Any other lead line is simply the first of the points.
    if (!l && c.lead && c.role === "points" && c.spec.kind !== "objectives") {
      place({ ...c, lead: undefined, items: [item(undefined, c.lead), ...c.items] }, depth + 1);
      return;
    }
    // One full slide says more than two half-empty ones.
    if (!l && c.role === "points" && c.items.length <= 6 && fits(plain, c) !== null) l = plain;
    if (!l && c.role === "points" && c.items.length > 1 && depth < 5) {
      const half = Math.ceil(c.items.length / 2);
      const part = (items: Item[], extra: Partial<Content>): Content =>
        items.length === 1 && !("equation" in extra ? extra.equation : c.equation)
          ? { ...c, ...extra, role: "statement", statement: [[items[0].head, items[0].text.join(" ")].filter(Boolean).join(": ")], items: [], lead: undefined, equation: undefined }
          : { ...c, ...extra, items };
      place(part(c.items.slice(0, half), { equation: undefined }), depth + 1);
      place(part(c.items.slice(half), { title: continued(c.title), lead: undefined, startAt: c.startAt + half }), depth + 1);
      return;
    }
    if (!l) l = pick(c, 15) ?? (c.role === "points" || c.role === "statement" ? plain : null);
    if (!l) throw new Error(`No slide of the template can show "${c.title}" (${c.role}).`);
    used.set(l.family, (used.get(l.family) ?? 0) + 1);
    const photos = ctx.photosFor(c).slice(0, l.photos.length);
    ctx.take(photos);
    out.push({ content: c, layout: l, photos: [...photos] });
  };

  for (const s of specs) {
    const c = contentOf(s, ctx.sizes);
    if (c) place(c);
  }
  return out;
}
