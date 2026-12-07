/**
 * Layout: slide specs + a theme → positioned boxes on a 13.333 × 7.5 in canvas.
 *
 * One box model feeds both the PowerPoint builder (build-pptx.ts) and the HTML
 * preview on the Presentation tab, so what the COO sees is what is built.
 *
 * Text is fitted, never left to overflow: a box's text is set as large as its
 * kind allows and shrinks to the floor (15 pt for body, per the standard); a
 * slide whose points still do not fit is split onto a continuation slide
 * before layout (`paginate`). Widths are estimated from average glyph widths,
 * the same way the Word builder estimates column widths.
 *
 * Pure, browser-safe.
 */

import type { DeckTheme, ThemeTokens } from "./themes";
import type {
  BulletsSlide,
  ChartSlide,
  ComparisonSlide,
  ContentsSlide,
  FigureSlide,
  KpiSlide,
  ObjectivesSlide,
  ProcessSlide,
  SlideSpec,
  TableSlide,
} from "./slide-types";
import { SLIDE_LIMITS } from "./slide-types";

/** 16:9 widescreen exactly: 12,192,000 EMU (PowerPoint's own 13.333 in). */
export const SLIDE_W = 12192000 / 914400;
export const SLIDE_H = 7.5;
export const MARGIN = 0.6;
export const BODY_FLOOR_PT = 15;
export const CAPTION_PT = 12;

/** Content area under the title chrome. */
const CONTENT = { x: MARGIN, y: 2.05, w: SLIDE_W - MARGIN * 2, h: 4.85 };

export type FontFace = "Arial" | "Calibri";

export interface Para {
  text: string;
  bullet?: boolean;
  /** Bold run inside a paragraph is not needed by the house style; whole-paragraph only. */
  bold?: boolean;
  color?: string;
}

interface BoxBase {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Morph anchor name ("!!slideTitle"); the same name across slides glides. */
  name?: string;
}
export interface RectBox extends BoxBase {
  type: "rect";
  fill: string;
  line?: string;
  radius?: number;
  ellipse?: boolean;
}
export interface TextBox extends BoxBase {
  type: "text";
  paras: Para[];
  font: FontFace;
  size: number;
  bold?: boolean;
  color: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  upper?: boolean;
  charSpacing?: number;
  lineSpacing?: number;
  /** A gap after each paragraph, in points. */
  paraSpaceAfter?: number;
  /** Set the paragraphs as runs on one line (the slide counter "03 / 18"). */
  inline?: boolean;
}
export interface ImageBox extends BoxBase {
  type: "image";
  key: string;
}
export interface DecorBox extends BoxBase {
  type: "decor";
  decor: "backdrop" | "arcs";
}
export interface ChartBox extends BoxBase {
  type: "chart";
  chart: ChartSlide;
}
export interface TableBox extends BoxBase {
  type: "table";
  header: string[];
  rows: string[][];
  colW: number[];
  size: number;
  rowH: number;
}
export type Box = RectBox | TextBox | ImageBox | DecorBox | ChartBox | TableBox;

export interface LaidSlide {
  index: number;
  kind: SlideSpec["kind"];
  boxes: Box[];
  notes?: string;
}

/** Picture sizes, so a figure is fitted whole (contain), never cropped. */
export type MediaSizes = ReadonlyMap<string, { width: number; height: number }>;

// ── Text measurement ──────────────────────────────────────────────────

/** Average glyph width as a share of the point size. */
function emFor(font: FontFace, bold: boolean, upper: boolean): number {
  if (font === "Calibri") return bold ? 0.52 : 0.49;
  if (upper) return bold ? 0.7 : 0.64;
  return bold ? 0.57 : 0.52;
}

/** Lines one paragraph takes at a size in a width (inches). */
export function linesFor(text: string, widthIn: number, size: number, font: FontFace, bold = false, upper = false): number {
  const perLine = Math.max(1, Math.floor((widthIn * 72) / (size * emFor(font, bold, upper))));
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let lines = 1;
  let used = 0;
  for (const w of words) {
    const len = w.length;
    if (used === 0) {
      used = len;
      while (used > perLine) {
        lines++;
        used -= perLine;
      }
    } else if (used + 1 + len <= perLine) used += 1 + len;
    else {
      lines++;
      used = len;
      while (used > perLine) {
        lines++;
        used -= perLine;
      }
    }
  }
  return lines;
}

/** Height (inches) of paragraphs set at a size. */
export function textHeight(
  paras: readonly Para[],
  widthIn: number,
  size: number,
  font: FontFace,
  opts: { bold?: boolean; upper?: boolean; lineSpacing?: number; paraSpaceAfter?: number; bulletIndent?: number } = {},
): number {
  // Arial's own line is about 1.17x its size, so a title set at 100% spacing still takes that much
  // (measured in PowerPoint: a long cover title overflowed when 1.0 was assumed).
  const ls = Math.max(opts.lineSpacing ?? 1.15, font === "Arial" ? 1.17 : 0);
  const gap = opts.paraSpaceAfter ?? 0;
  let pts = 0;
  paras.forEach((p, i) => {
    const w = p.bullet ? widthIn - (opts.bulletIndent ?? 0.35) : widthIn;
    pts += linesFor(p.text, w, size, font, opts.bold || p.bold, opts.upper) * size * ls;
    if (i < paras.length - 1) pts += gap;
  });
  // Box insets (pptxgenjs margin 0 is set on every box; keep a hair of slack).
  return pts / 72 + 0.04;
}

/** The largest size from max down to min (whole points) at which the text fits; null when even min does not. */
export function fitSize(
  paras: readonly Para[],
  widthIn: number,
  heightIn: number,
  font: FontFace,
  max: number,
  min: number,
  opts: Parameters<typeof textHeight>[4] = {},
): number | null {
  for (let s = max; s >= min; s--) {
    const gapScaled = opts.paraSpaceAfter !== undefined ? Math.round(s * 0.55) : undefined;
    if (textHeight(paras, widthIn, s, font, { ...opts, paraSpaceAfter: gapScaled }) <= heightIn) return s;
  }
  return null;
}

// ── Pagination ────────────────────────────────────────────────────────

const BULLET_BOX = { w: CONTENT.w - 0.8, h: CONTENT.h - 0.6 };

function bulletsFit(lead: string | undefined, items: string[]): boolean {
  const paras: Para[] = [...(lead ? [{ text: lead }] : []), ...items.map((t) => ({ text: t, bullet: true }))];
  return fitSize(paras, BULLET_BOX.w, BULLET_BOX.h, "Calibri", 22, 18, { paraSpaceAfter: 10 }) !== null;
}

/** Splits a list into n runs as even as possible, first runs one longer (7 → 4 + 3, 10 → 5 + 5). */
export function balance<T>(items: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const size = Math.floor(items.length / n) + (i < items.length % n ? 1 : 0);
    out.push(items.slice(at, at + size));
    at += size;
  }
  return out.filter((c) => c.length);
}

function continued(title: string): string {
  return /\(continued\)$/i.test(title) ? title : `${title} (continued)`;
}

/** Splits list slides that would not fit at a readable size; keeps everything else. */
export function paginate(specs: readonly SlideSpec[]): SlideSpec[] {
  const out: SlideSpec[] = [];
  for (const s of specs) {
    if (s.kind === "bullets" || s.kind === "objectives") {
      const items = s.kind === "bullets" ? s.bullets : s.items;
      const lead = s.kind === "bullets" ? s.lead : s.aim;
      const chunks: string[][] = [];
      let cur: string[] = [];
      let first = true;
      for (const it of items) {
        const trial = [...cur, it];
        const cap = s.kind === "bullets" ? SLIDE_LIMITS.bullets : SLIDE_LIMITS.objectives;
        if (cur.length && (trial.length > cap || !bulletsFit(first ? lead : undefined, trial))) {
          chunks.push(cur);
          cur = [it];
          first = false;
        } else cur = trial;
      }
      if (cur.length) chunks.push(cur);
      const balanced = balance(items, chunks.length);
      balanced.forEach((c, i) => {
        if (s.kind === "bullets") out.push({ ...s, title: i ? continued(s.title) : s.title, lead: i ? undefined : s.lead, bullets: c, notes: i ? undefined : s.notes });
        else out.push({ ...s, title: i ? continued(s.title) : s.title, aim: i ? undefined : s.aim, items: c, notes: i ? undefined : s.notes });
      });
      continue;
    }
    if (s.kind === "table" && s.rows.length > SLIDE_LIMITS.tableRows) {
      balance(s.rows, Math.ceil(s.rows.length / SLIDE_LIMITS.tableRows)).forEach((rows, i) => {
        out.push({ ...s, title: i ? continued(s.title) : s.title, rows, notes: i ? undefined : s.notes });
      });
      continue;
    }
    if (s.kind === "contents" && s.items.length > SLIDE_LIMITS.contents) {
      for (let i = 0; i < s.items.length; i += SLIDE_LIMITS.contents) out.push({ ...s, items: s.items.slice(i, i + SLIDE_LIMITS.contents) });
      continue;
    }
    out.push(s);
  }
  return out;
}

// ── Chrome ────────────────────────────────────────────────────────────

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function text(
  t: ThemeTokens,
  partial: Omit<TextBox, "type" | "color" | "align" | "valign"> & Partial<Pick<TextBox, "color" | "align" | "valign">>,
): TextBox {
  return { type: "text", color: t.body, align: "left", valign: "top", ...partial };
}

function chrome(t: ThemeTokens, kicker: string, title: string, index: number, total: number): Box[] {
  const titleParas: Para[] = [{ text: title }];
  const size = fitSize(titleParas, 10.6, 0.95, "Arial", 38, 26, { bold: true, upper: true, lineSpacing: 1.0 }) ?? 26;
  return [
    { type: "decor", decor: "backdrop", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, name: "!!backdrop" },
    { type: "decor", decor: "arcs", x: SLIDE_W - 3.2, y: SLIDE_H - 3.0, w: 4.2, h: 4.2, name: "!!arcMotif" },
    { type: "rect", x: MARGIN, y: 0.66, w: 0.42, h: 0.08, fill: t.accent, name: "!!kickerBar" },
    text(t, { x: MARGIN + 0.55, y: 0.52, w: 8, h: 0.34, paras: [{ text: kicker }], font: "Arial", size: 13, bold: true, color: t.accent, upper: true, charSpacing: 2, valign: "middle" }),
    text(t, { x: MARGIN, y: 0.9, w: 10.6, h: 0.95, paras: titleParas, font: "Arial", size, bold: true, color: t.heading, upper: true, valign: "middle", lineSpacing: 1.0, name: "!!slideTitle" }),
    {
      type: "text",
      x: SLIDE_W - MARGIN - 1.6,
      y: 0.5,
      w: 1.6,
      h: 0.36,
      paras: [{ text: `${pad2(index)}`, color: t.accent, bold: true }, { text: ` / ${pad2(total)}`, color: t.mute }],
      font: "Arial",
      size: 13,
      color: t.mute,
      align: "right",
      valign: "middle",
      inline: true,
      name: "!!idxTab",
    },
  ];
}

function card(t: ThemeTokens, x: number, y: number, w: number, h: number, tone: "panel" | "panel2" = "panel"): RectBox {
  return { type: "rect", x, y, w, h, fill: tone === "panel" ? t.panel : t.panel2, line: t.line, radius: 0.08 };
}

// ── Per kind ──────────────────────────────────────────────────────────

function listBox(t: ThemeTokens, x: number, y: number, w: number, h: number, lead: string | undefined, items: string[]): Box[] {
  const paras: Para[] = [...(lead ? [{ text: lead, color: t.heading }] : []), ...items.map((s) => ({ text: s, bullet: true }))];
  const size = fitSize(paras, w, h, "Calibri", 24, BODY_FLOOR_PT, { paraSpaceAfter: 10 }) ?? BODY_FLOOR_PT;
  return [text(t, { x, y, w, h, paras, font: "Calibri", size, paraSpaceAfter: Math.round(size * 0.55), lineSpacing: 1.15 })];
}

function bulletsBoxes(t: ThemeTokens, s: BulletsSlide): Box[] {
  const [list] = listBox(t, CONTENT.x + 0.45, CONTENT.y + 0.35, BULLET_BOX.w - 0.1, BULLET_BOX.h, s.lead, s.bullets) as TextBox[];
  // The card follows its content (never a half-empty panel), at least 2.6 in tall.
  const used = textHeight(list.paras, list.w, list.size, "Calibri", { paraSpaceAfter: list.paraSpaceAfter, lineSpacing: list.lineSpacing });
  const h = Math.min(CONTENT.h, Math.max(2.6, used * 1.1 + 0.85));
  return [card(t, CONTENT.x, CONTENT.y, CONTENT.w, h), { type: "rect", x: CONTENT.x, y: CONTENT.y, w: 0.08, h, fill: t.accent }, { ...list, h: h - 0.7 }];
}

function objectivesBoxes(t: ThemeTokens, s: ObjectivesSlide): Box[] {
  const out: Box[] = [];
  let y = CONTENT.y;
  if (s.aim) {
    const aimParas: Para[] = [{ text: s.aim }];
    const size = fitSize(aimParas, CONTENT.w - 1.6, 0.95, "Calibri", 20, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(card(t, CONTENT.x, y, CONTENT.w, 1.15, "panel2"));
    out.push({ type: "rect", x: CONTENT.x, y, w: 0.08, h: 1.15, fill: t.accent });
    out.push(text(t, { x: CONTENT.x + 0.3, y: y + 0.1, w: 1.0, h: 0.95, paras: [{ text: "AIM" }], font: "Arial", size: 14, bold: true, color: t.accent, valign: "middle", charSpacing: 2 }));
    out.push(text(t, { x: CONTENT.x + 1.3, y: y + 0.1, w: CONTENT.w - 1.6, h: 0.95, paras: aimParas, font: "Calibri", size, color: t.heading, valign: "middle" }));
    y += 1.35;
  }
  const n = s.items.length;
  const avail = CONTENT.y + CONTENT.h - y;
  const rowH = Math.min(0.95, (avail - (n - 1) * 0.12) / n);
  s.items.forEach((item, i) => {
    const ry = y + i * (rowH + 0.12);
    const paras: Para[] = [{ text: item }];
    const size = fitSize(paras, CONTENT.w - 1.3, rowH - 0.1, "Calibri", 20, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(card(t, CONTENT.x, ry, CONTENT.w, rowH));
    const chip = Math.min(0.5, rowH - 0.16);
    out.push({ type: "rect", x: CONTENT.x + 0.2, y: ry + (rowH - chip) / 2, w: chip, h: chip, fill: t.accent, ellipse: true });
    out.push(text(t, { x: CONTENT.x + 0.2, y: ry + (rowH - chip) / 2, w: chip, h: chip, paras: [{ text: String(i + 1) }], font: "Arial", size: 14, bold: true, color: t.onAccent, align: "center", valign: "middle" }));
    out.push(text(t, { x: CONTENT.x + 0.95, y: ry + 0.05, w: CONTENT.w - 1.2, h: rowH - 0.1, paras, font: "Calibri", size, valign: "middle" }));
  });
  return out;
}

function contentsBoxes(t: ThemeTokens, s: ContentsSlide): Box[] {
  const out: Box[] = [];
  const cols = s.items.length > 4 ? 2 : 1;
  const perCol = Math.ceil(s.items.length / cols);
  const colW = (CONTENT.w - (cols - 1) * 0.4) / cols;
  const rowH = Math.min(1.05, (CONTENT.h - (perCol - 1) * 0.15) / perCol);
  s.items.forEach((item, i) => {
    const c = Math.floor(i / perCol);
    const r = i % perCol;
    const x = CONTENT.x + c * (colW + 0.4);
    const y = CONTENT.y + r * (rowH + 0.15);
    const paras: Para[] = [{ text: item }];
    const size = fitSize(paras, colW - 1.5, rowH - 0.1, "Calibri", 22, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(card(t, x, y, colW, rowH));
    out.push(text(t, { x: x + 0.25, y, w: 1.0, h: rowH, paras: [{ text: pad2(i + 1) }], font: "Arial", size: 28, bold: true, color: t.accent, valign: "middle" }));
    out.push(text(t, { x: x + 1.25, y: y + 0.05, w: colW - 1.5, h: rowH - 0.1, paras, font: "Calibri", size, color: t.heading, valign: "middle" }));
  });
  return out;
}

function kpiBoxes(t: ThemeTokens, s: KpiSlide): Box[] {
  const out: Box[] = [];
  const n = s.stats.length;
  const gap = 0.35;
  const cardH = s.note ? 3.4 : CONTENT.h;
  const w = (CONTENT.w - (n - 1) * gap) / n;
  s.stats.forEach((st, i) => {
    const x = CONTENT.x + i * (w + gap);
    out.push(card(t, x, CONTENT.y, w, cardH));
    out.push({ type: "rect", x: x + 0.35, y: CONTENT.y + 0.4, w: 0.5, h: 0.07, fill: t.accent });
    const vParas: Para[] = [{ text: st.value }];
    const vSize = fitSize(vParas, w - 0.7, 1.3, "Arial", 56, 36, { bold: true }) ?? 36;
    out.push(text(t, { x: x + 0.35, y: CONTENT.y + 0.7, w: w - 0.7, h: 1.3, paras: vParas, font: "Arial", size: vSize, bold: true, color: t.accent, valign: "middle" }));
    const lParas: Para[] = [{ text: st.label }];
    const lSize = fitSize(lParas, w - 0.7, cardH - 2.3, "Calibri", 18, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: x + 0.35, y: CONTENT.y + 2.1, w: w - 0.7, h: cardH - 2.3, paras: lParas, font: "Calibri", size: lSize }));
  });
  if (s.note) {
    const nParas: Para[] = [{ text: s.note }];
    const size = fitSize(nParas, CONTENT.w, CONTENT.h - cardH - 0.3, "Calibri", 20, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: CONTENT.x, y: CONTENT.y + cardH + 0.3, w: CONTENT.w, h: CONTENT.h - cardH - 0.3, paras: nParas, font: "Calibri", size, valign: "middle" }));
  }
  return out;
}

function captionBox(t: ThemeTokens, x: number, y: number, w: number, caption: string): Box {
  return text(t, { x, y, w, h: 0.42, paras: [{ text: caption }], font: "Calibri", size: CAPTION_PT, color: t.mute, valign: "middle" });
}

function chartBoxes(t: ThemeTokens, s: ChartSlide): Box[] {
  const side = !!s.takeaway;
  const cw = side ? 8.4 : CONTENT.w;
  const out: Box[] = [card(t, CONTENT.x, CONTENT.y, cw, CONTENT.h)];
  out.push({ type: "chart", x: CONTENT.x + 0.2, y: CONTENT.y + 0.2, w: cw - 0.4, h: CONTENT.h - 0.8, chart: s });
  out.push(captionBox(t, CONTENT.x + 0.3, CONTENT.y + CONTENT.h - 0.55, cw - 0.6, s.caption));
  if (side && s.takeaway) {
    const sx = CONTENT.x + cw + 0.35;
    const sw = CONTENT.w - cw - 0.35;
    out.push(card(t, sx, CONTENT.y, sw, CONTENT.h, "panel2"));
    out.push({ type: "rect", x: sx + 0.35, y: CONTENT.y + 0.45, w: 0.5, h: 0.07, fill: t.accent });
    const paras: Para[] = [{ text: s.takeaway }];
    const size = fitSize(paras, sw - 0.7, CONTENT.h - 1.1, "Calibri", 24, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: sx + 0.35, y: CONTENT.y + 0.75, w: sw - 0.7, h: CONTENT.h - 1.1, paras, font: "Calibri", size, color: t.heading }));
  }
  return out;
}

function tableBoxes(t: ThemeTokens, s: TableSlide): Box[] {
  // Column widths by content length, each at least 1.1 in.
  const lens = s.header.map((h, i) => Math.max(h.length, ...s.rows.map((r) => (r[i] ?? "").length), 4));
  const total = lens.reduce((a, b) => a + b, 0);
  const min = 1.1;
  let colW = lens.map((l) => Math.max(min, (l / total) * CONTENT.w));
  const scale = CONTENT.w / colW.reduce((a, b) => a + b, 0);
  colW = colW.map((w) => w * scale);
  const rows = s.rows.length + 1;
  const rowH = Math.min(0.55, (CONTENT.h - 0.6) / rows);
  // Size: largest at which every cell fits in one or two lines of its row.
  let size = 18;
  for (; size > BODY_FLOOR_PT; size--) {
    const ok = [s.header, ...s.rows].every((r) => r.every((c, i) => textHeight([{ text: c }], colW[i] - 0.15, size, "Calibri") <= rowH * 1.9));
    if (ok) break;
  }
  return [
    { type: "table", x: CONTENT.x, y: CONTENT.y, w: CONTENT.w, h: rowH * rows, header: s.header, rows: s.rows, colW, size, rowH },
    captionBox(t, CONTENT.x, Math.min(CONTENT.y + rowH * rows + 0.12, SLIDE_H - 0.6), CONTENT.w, s.caption),
  ];
}

function figureBoxes(t: ThemeTokens, s: FigureSlide, media: MediaSizes, figIndex: number): Box[] {
  const hasPoints = s.points.length > 0;
  const fw = hasPoints ? 7.6 : CONTENT.w;
  // Alternate the side per figure slide, as the standard asks.
  const leftFig = !hasPoints || figIndex % 2 === 0;
  const fx = leftFig ? CONTENT.x : CONTENT.x + CONTENT.w - fw;
  const out: Box[] = [card(t, fx, CONTENT.y, fw, CONTENT.h, "panel2"), { type: "rect", x: fx, y: CONTENT.y, w: fw, h: 0.06, fill: t.accent }];
  const capH = 0.55;
  const area = { x: fx + 0.25, y: CONTENT.y + 0.25, w: fw - 0.5, h: CONTENT.h - 0.5 - capH };
  const dims = media.get(s.imageKey);
  if (dims && dims.width > 0 && dims.height > 0) {
    const r = Math.min(area.w / dims.width, area.h / dims.height);
    const w = dims.width * r;
    const h = dims.height * r;
    out.push({ type: "image", key: s.imageKey, x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h });
  }
  out.push({ type: "rect", x: fx, y: CONTENT.y + CONTENT.h - capH, w: fw, h: capH, fill: t.panel, line: t.line });
  out.push(captionBox(t, fx + 0.25, CONTENT.y + CONTENT.h - capH + 0.06, fw - 0.5, s.caption));
  if (hasPoints) {
    const px = leftFig ? fx + fw + 0.4 : CONTENT.x;
    const pw = CONTENT.w - fw - 0.4;
    out.push(...listBox(t, px, CONTENT.y + 0.1, pw, CONTENT.h - 0.2, undefined, s.points));
  }
  return out;
}

function comparisonBoxes(t: ThemeTokens, s: ComparisonSlide): Box[] {
  const w = (CONTENT.w - 0.4) / 2;
  const lists = [s.left, s.right].map((side, i) => listBox(t, CONTENT.x + i * (w + 0.4) + 0.35, CONTENT.y + 1.05, w - 0.7, CONTENT.h - 1.3, undefined, side.points)[0] as TextBox);
  // Both sides share one size and one card height, set by the fuller side.
  const size = Math.min(...lists.map((l) => l.size));
  const used = Math.max(...lists.map((l) => textHeight(l.paras, l.w, size, "Calibri", { paraSpaceAfter: Math.round(size * 0.55), lineSpacing: l.lineSpacing })));
  const h = Math.min(CONTENT.h, Math.max(2.8, used * 1.1 + 1.55));
  const out: Box[] = [];
  [s.left, s.right].forEach((side, i) => {
    const x = CONTENT.x + i * (w + 0.4);
    out.push(card(t, x, CONTENT.y, w, h));
    out.push({ type: "rect", x, y: CONTENT.y, w, h: 0.06, fill: i === 0 ? t.accent : t.series2 });
    out.push(text(t, { x: x + 0.35, y: CONTENT.y + 0.3, w: w - 0.7, h: 0.6, paras: [{ text: side.heading }], font: "Arial", size: 20, bold: true, color: t.heading, valign: "middle" }));
    out.push({ ...lists[i], size, paraSpaceAfter: Math.round(size * 0.55), h: h - 1.3 });
  });
  return out;
}

function processBoxes(t: ThemeTokens, s: ProcessSlide): Box[] {
  const n = s.steps.length;
  const gap = 0.3;
  const w = (CONTENT.w - (n - 1) * gap) / n;
  const out: Box[] = [{ type: "rect", x: CONTENT.x + w / 2, y: CONTENT.y + 0.62, w: CONTENT.w - w, h: 0.04, fill: t.line }];
  s.steps.forEach((st, i) => {
    const x = CONTENT.x + i * (w + gap);
    const d = 0.85;
    out.push({ type: "rect", x: x + (w - d) / 2, y: CONTENT.y + 0.22, w: d, h: d, fill: t.accent, ellipse: true });
    out.push(text(t, { x: x + (w - d) / 2, y: CONTENT.y + 0.22, w: d, h: d, paras: [{ text: pad2(i + 1) }], font: "Arial", size: 20, bold: true, color: t.onAccent, align: "center", valign: "middle" }));
    out.push(card(t, x, CONTENT.y + 1.35, w, CONTENT.h - 1.35));
    const lParas: Para[] = [{ text: st.label }];
    const lSize = fitSize(lParas, w - 0.4, 0.95, "Arial", 18, BODY_FLOOR_PT, { bold: true }) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: x + 0.2, y: CONTENT.y + 1.5, w: w - 0.4, h: 0.95, paras: lParas, font: "Arial", size: lSize, bold: true, color: t.heading }));
    if (st.detail) {
      const dParas: Para[] = [{ text: st.detail }];
      const dSize = fitSize(dParas, w - 0.4, CONTENT.h - 2.7, "Calibri", 17, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
      out.push(text(t, { x: x + 0.2, y: CONTENT.y + 2.5, w: w - 0.4, h: CONTENT.h - 2.7, paras: dParas, font: "Calibri", size: dSize }));
    }
  });
  return out;
}

function heroBoxes(t: ThemeTokens, label: string | undefined, title: string, lines: string[], big: boolean): Box[] {
  const out: Box[] = [
    { type: "decor", decor: "backdrop", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, name: "!!backdrop" },
    { type: "decor", decor: "arcs", x: SLIDE_W - 5.6, y: -1.4, w: 7.2, h: 7.2, name: "!!arcMotif" },
    { type: "rect", x: 0.8, y: 1.9, w: 0.6, h: 0.1, fill: t.accent, name: "!!kickerBar" },
  ];
  if (label) out.push(text(t, { x: 1.55, y: 1.75, w: 9, h: 0.4, paras: [{ text: label }], font: "Arial", size: 14, bold: true, color: t.accent, upper: true, charSpacing: 2, valign: "middle" }));
  const tParas: Para[] = [{ text: title }];
  // A report title is often 15 to 25 words: past 60 characters it is set as written, not in capitals
  // (capitals are about a fifth wider), and it may come down to 22 pt. Measured against 90% of the
  // box, because PowerPoint breaks lines at whole words a little earlier than the estimate.
  const upper = title.length <= 60;
  const tSize = fitSize(tParas, 9.8, 2.6 * 0.9, "Arial", big ? 80 : 54, upper ? (big ? 54 : 30) : 22, { bold: true, upper, lineSpacing: 1.0 }) ?? 22;
  out.push(text(t, { x: 0.8, y: 2.3, w: 9.8, h: 2.6, paras: tParas, font: "Arial", size: tSize, bold: true, color: t.heading, upper, valign: "middle", lineSpacing: 1.0, name: "!!slideTitle" }));
  if (lines.length) {
    out.push({ type: "rect", x: 0.8, y: 5.15, w: 4, h: 0.02, fill: t.line });
    const paras = lines.map((l) => ({ text: l }));
    const size = fitSize(paras, 9.8, 1.65, "Calibri", 20, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: 0.8, y: 5.35, w: 9.8, h: 1.65, paras, font: "Calibri", size }));
  }
  return out;
}

// ── Deck ──────────────────────────────────────────────────────────────

export function layoutDeck(specs: readonly SlideSpec[], theme: DeckTheme, media: MediaSizes): LaidSlide[] {
  const t = theme.tokens;
  const pages = paginate(specs);
  const total = pages.length;
  let figIndex = 0;
  return pages.map((s, i) => {
    const index = i + 1;
    let boxes: Box[];
    switch (s.kind) {
      case "cover":
        boxes = heroBoxes(t, s.subtitle, s.title, [s.presenter, s.supervisor, s.institution, s.date].filter((x): x is string => !!x), false);
        break;
      case "closing":
        boxes = heroBoxes(t, undefined, s.title, s.line ? [s.line] : [], true);
        break;
      case "section": {
        boxes = heroBoxes(t, s.line ? undefined : "Section", s.title, s.line ? [s.line] : [], false);
        boxes.splice(3, 0, text(t, { x: 0.8, y: 0.6, w: 4, h: 1.3, paras: [{ text: s.number }], font: "Arial", size: 72, bold: true, color: t.accent, valign: "middle" }));
        break;
      }
      case "contents":
        boxes = [...chrome(t, "Overview", "Contents", index, total), ...contentsBoxes(t, s)];
        break;
      case "bullets":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...bulletsBoxes(t, s)];
        break;
      case "objectives":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...objectivesBoxes(t, s)];
        break;
      case "kpi":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...kpiBoxes(t, s)];
        break;
      case "chart":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...chartBoxes(t, s)];
        break;
      case "table":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...tableBoxes(t, s)];
        break;
      case "figure":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...figureBoxes(t, s, media, figIndex++)];
        break;
      case "comparison":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...comparisonBoxes(t, s)];
        break;
      case "process":
        boxes = [...chrome(t, s.kicker, s.title, index, total), ...processBoxes(t, s)];
        break;
    }
    return { index, kind: s.kind, boxes, notes: s.notes };
  });
}

/** Boxes that leave the slide or the margins (decor excluded); for the checks. */
export function outOfBounds(slide: LaidSlide): Box[] {
  return slide.boxes.filter((b) => {
    if (b.type === "decor") return false;
    return b.x < MARGIN - 0.25 || b.y < 0.3 || b.x + b.w > SLIDE_W - MARGIN + 0.25 + 1e-6 || b.y + b.h > SLIDE_H - 0.3 + 1e-6;
  });
}

/** Text boxes whose text does not fit at the size chosen, or is below the floor. */
export function textProblems(slide: LaidSlide): string[] {
  const out: string[] = [];
  for (const b of slide.boxes) {
    if (b.type !== "text") continue;
    const isCaption = b.size === CAPTION_PT && b.color !== undefined && b.paras.length === 1 && b.h <= 0.45;
    const isLabel = b.size <= 14 && b.font === "Arial";
    if (!isCaption && !isLabel && b.size < BODY_FLOOR_PT) out.push(`text set at ${b.size} pt, below ${BODY_FLOOR_PT} pt`);
    const paras = b.inline ? [{ text: b.paras.map((p) => p.text).join("") }] : b.paras;
    const h = textHeight(paras, b.w, b.size, b.font, { bold: b.bold, upper: b.upper, lineSpacing: b.lineSpacing, paraSpaceAfter: b.paraSpaceAfter });
    if (h > b.h + 0.02) out.push(`"${b.paras.map((p) => p.text).join(" ").slice(0, 50)}" does not fit its box`);
  }
  return out;
}
