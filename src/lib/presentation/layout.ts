/**
 * Layout: slide specs + a theme → positioned boxes on a 13.333 × 7.5 in canvas.
 *
 * The EduCraft defence standard (founder, 7 Dec 2026), drawn from the decks that
 * worked: the Prince & Dave final defence (figure-led, the school badge small at
 * the top right of every slide, name and matric in the footer) and the IT
 * template (a full-bleed work photo under a dark overlay, a large bold title, a
 * spaced-caps label on an accent bar, a "01 / 12" page tab), with the General
 * Template's scenarios (picture + numbered points, picture grid, numbered
 * cards, process, statement, table, chart, section divider).
 *
 *   - Content slides are light and quiet: no boxes inside boxes, separation by
 *     space and type, an accent used sparingly.
 *   - The cover, section dividers and the closing are dark (the theme's dark
 *     twin), with the report's own best photo behind the cover and closing.
 *   - Type is large enough to read on a phone: body never below 20 pt.
 *
 * Text is fitted, never left to overflow: set as large as its kind allows and
 * shrunk to the floor; a list that still does not fit is split onto a
 * continuation slide before layout (`paginate`).
 *
 * Pure, browser-safe.
 */

import { deckTheme, type DeckTheme, type ThemeTokens } from "./themes";
import type {
  BulletsSlide,
  CardsSlide,
  ChartSlide,
  ComparisonSlide,
  ContentsSlide,
  FigureSlide,
  FiguresSlide,
  KpiSlide,
  ObjectivesSlide,
  ProcessSlide,
  SlideSpec,
  StatementSlide,
  TableSlide,
} from "./slide-types";
import { SLIDE_LIMITS } from "./slide-types";

/** 16:9 widescreen exactly: 12,192,000 EMU (PowerPoint's own 13.333 in). */
export const SLIDE_W = 12192000 / 914400;
export const SLIDE_H = 7.5;
export const MARGIN = 0.6;
/** Body text floor: a defence deck is read on phones and from the back of a room. */
export const BODY_FLOOR_PT = 20;
/** Tables and captions may go smaller than body text, never below this. */
export const TABLE_FLOOR_PT = 14;
export const CAPTION_PT = 14;

/** The logo's frame, top right of every content slide. */
export const LOGO = { w: 0.62, h: 0.62, x: SLIDE_W - MARGIN - 0.62, y: 0.32 };
/** The key a deck's school logo is given in the media map. */
export const LOGO_KEY = "school-logo";

/** Content area under the title chrome and above the footer. */
const CONTENT = { x: MARGIN, y: 1.95, w: SLIDE_W - MARGIN * 2, h: 4.7 };
const FOOTER_Y = 6.95;

export type FontFace = "Arial" | "Calibri";

export interface Para {
  text: string;
  bullet?: boolean;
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
  /** 0 opaque to 100 clear (the overlay on a cover photo). */
  transparency?: number;
}
export interface TextBox extends BoxBase {
  type: "text";
  paras: Para[];
  font: FontFace;
  size: number;
  bold?: boolean;
  italic?: boolean;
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
  /** "cover" fills the frame and crops the overflow (the full-bleed photo); default keeps the whole picture. */
  fit?: "contain" | "cover";
  /** The picture's own size, for a cover crop. */
  src?: { width: number; height: number };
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
  /** Kept on the plan for the defence prep document; never written into the PowerPoint. */
  notes?: string;
}

/** Picture sizes, so a figure is fitted whole (contain), never cropped. */
export type MediaSizes = ReadonlyMap<string, { width: number; height: number }>;

/** What every slide repeats: who is presenting, and the school's logo and the cover photo when there are. */
export interface DeckMeta {
  /** Footer, left: "Amina Yusuf · ENG/2019/0412". */
  footer?: string;
  /** The school, for the cover's label ("EDO STATE UNIVERSITY, IYAMHO"). */
  institution?: string;
  /** True when the media map holds the school logo under LOGO_KEY. */
  hasLogo?: boolean;
  /** The report's best photograph, behind the cover and the closing. */
  coverImageKey?: string;
}

// ── Text measurement ──────────────────────────────────────────────────

/** Average glyph width as a share of the point size. */
function emFor(font: FontFace, bold: boolean, upper: boolean): number {
  if (font === "Calibri") return bold ? 0.52 : 0.49;
  if (upper) return bold ? 0.7 : 0.64;
  return bold ? 0.57 : 0.52;
}

/** Lines one paragraph takes at a size in a width (inches). */
export function linesFor(text: string, widthIn: number, size: number, font: FontFace, bold = false, upper = false): number {
  // 92% of the width: PowerPoint wraps on whole words and its glyphs run wider than the average
  // (measured: a 66 pt box needed 70 pt, a 197 pt statement 208 pt, at the full width).
  const perLine = Math.max(1, Math.floor((widthIn * 0.92 * 72) / (size * emFor(font, bold, upper))));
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
  // 6% slack: PowerPoint's line boxes run a little taller than size x spacing (measured on a statement
  // slide: 203 pt needed where 193 pt was estimated).
  return (pts * 1.06) / 72 + 0.04;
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

/** A numbered row of points: room for the number column. */
const POINTS_W = CONTENT.w - 1.2;

function pointsFit(lead: string | undefined, items: string[], width = POINTS_W, height = CONTENT.h): boolean {
  const leadH = lead ? textHeight([{ text: lead }], width + 1.2, 24, "Calibri") + 0.3 : 0;
  const rowH = (height - leadH) / Math.max(1, items.length);
  return items.every((it) => textHeight([{ text: it }], width, BODY_FLOOR_PT, "Calibri") <= rowH - 0.18);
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
      const cap = s.kind === "bullets" ? SLIDE_LIMITS.bullets : SLIDE_LIMITS.objectives;
      const chunks: string[][] = [];
      let cur: string[] = [];
      let first = true;
      for (const it of items) {
        const trial = [...cur, it];
        if (cur.length && (trial.length > cap || !pointsFit(first ? lead : undefined, trial))) {
          chunks.push(cur);
          cur = [it];
          first = false;
        } else cur = trial;
      }
      if (cur.length) chunks.push(cur);
      // The first slide carries the lead, so it keeps what fitted there; the rest are balanced
      // (7 points after a long lead: 3, then 4), and paginating twice gives the same slides.
      // An even split is used when it fits with the lead (6 objectives: 3 + 3, not 5 + 1).
      const even = balance(items, chunks.length);
      const runs =
        chunks.length < 2 || even.every((c, i) => pointsFit(i ? undefined : lead, c))
          ? even
          : [chunks[0], ...balance(items.slice(chunks[0].length), chunks.length - 1)];
      let done = 0;
      runs.forEach((c, i) => {
        // Numbering carries on across the continuation (01, 02 then 03, 04).
        const startAt = (s.startAt ?? 1) + done;
        done += c.length;
        if (s.kind === "bullets") out.push({ ...s, title: i ? continued(s.title) : s.title, lead: i ? undefined : s.lead, bullets: c, notes: i ? undefined : s.notes, startAt });
        else out.push({ ...s, title: i ? continued(s.title) : s.title, aim: i ? undefined : s.aim, items: c, notes: i ? undefined : s.notes, startAt });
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

// ── Pieces ────────────────────────────────────────────────────────────

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function text(
  t: ThemeTokens,
  partial: Omit<TextBox, "type" | "color" | "align" | "valign"> & Partial<Pick<TextBox, "color" | "align" | "valign">>,
): TextBox {
  return { type: "text", color: t.body, align: "left", valign: "top", ...partial };
}

/** A picture fitted whole inside a frame, centred. */
function contained(key: string, media: MediaSizes, frame: { x: number; y: number; w: number; h: number }): ImageBox | null {
  const dims = media.get(key);
  if (!dims || dims.width <= 0 || dims.height <= 0) return null;
  const r = Math.min(frame.w / dims.width, frame.h / dims.height);
  const w = dims.width * r;
  const h = dims.height * r;
  return { type: "image", key, x: frame.x + (frame.w - w) / 2, y: frame.y + (frame.h - h) / 2, w, h };
}

/** Title, label, page tab, logo and footer: the same on every content slide, so Morph glides between them. */
function chrome(t: ThemeTokens, meta: DeckMeta, kicker: string, title: string, index: number, total: number): Box[] {
  const titleW = LOGO.x - 2.0 - MARGIN;
  const titleParas: Para[] = [{ text: title }];
  const upper = title.length <= 42;
  const size = fitSize(titleParas, titleW, 1.0, "Arial", 36, 24, { bold: true, upper, lineSpacing: 1.0 }) ?? 24;
  const tabX = LOGO.x - 0.2 - 1.5;
  const out: Box[] = [
    { type: "rect", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: t.base, name: "!!backdrop" },
    { type: "rect", x: MARGIN, y: 0.5, w: 0.42, h: 0.07, fill: t.accent, name: "!!kickerBar" },
    text(t, { x: MARGIN + 0.55, y: 0.36, w: tabX - MARGIN - 0.7, h: 0.34, paras: [{ text: kicker }], font: "Arial", size: 13, bold: true, color: t.accent, upper: true, charSpacing: 3, valign: "middle" }),
    text(t, { x: MARGIN, y: 0.78, w: titleW, h: 1.0, paras: titleParas, font: "Arial", size, bold: true, color: t.heading, upper, valign: "middle", lineSpacing: 1.0, name: "!!slideTitle" }),
    {
      type: "text",
      x: tabX,
      y: 0.42,
      w: 1.5,
      h: 0.4,
      paras: [{ text: pad2(index), color: t.accent, bold: true }, { text: ` / ${pad2(total)}`, color: t.mute }],
      font: "Arial",
      size: 14,
      color: t.mute,
      align: "right",
      valign: "middle",
      inline: true,
      name: "!!idxTab",
    },
  ];
  if (meta.hasLogo) out.push({ type: "image", key: LOGO_KEY, x: LOGO.x, y: LOGO.y, w: LOGO.w, h: LOGO.h, name: "!!schoolLogo" });
  if (meta.footer) out.push(text(t, { x: MARGIN, y: FOOTER_Y + 0.06, w: 9, h: 0.36, paras: [{ text: meta.footer }], font: "Calibri", size: 12, color: t.mute, valign: "middle" }));
  return out;
}

/** A numbered list: a large accent number, then the point; a faint rule between rows, no boxes. */
function numberedRows(t: ThemeTokens, x: number, y: number, w: number, h: number, items: string[], start = 1, floor = BODY_FLOOR_PT): Box[] {
  const out: Box[] = [];
  const n = items.length;
  const rowH = h / Math.max(1, n);
  const tw = w - 1.0;
  const size = Math.min(...items.map((it) => fitSize([{ text: it }], tw, rowH - 0.18, "Calibri", 26, floor) ?? floor));
  items.forEach((it, i) => {
    const ry = y + i * rowH;
    out.push(text(t, { x, y: ry, w: 0.85, h: rowH, paras: [{ text: pad2(start + i) }], font: "Arial", size: Math.min(30, Math.max(20, Math.round(rowH * 26))), bold: true, color: t.accent, valign: "middle" }));
    out.push(text(t, { x: x + 1.0, y: ry + 0.06, w: tw, h: rowH - 0.12, paras: [{ text: it }], font: "Calibri", size, color: t.heading, valign: "middle", lineSpacing: 1.1 }));
  });
  return out;
}

function captionBox(t: ThemeTokens, x: number, y: number, w: number, caption: string, align: "left" | "center" = "left"): TextBox {
  const size = fitSize([{ text: caption }], w, 0.5, "Calibri", CAPTION_PT, 11) ?? 11;
  return text(t, { x, y, w, h: 0.5, paras: [{ text: caption }], font: "Calibri", size, italic: true, color: t.mute, align, valign: "top" });
}

// ── Per kind ──────────────────────────────────────────────────────────

function bulletsBoxes(t: ThemeTokens, s: BulletsSlide): Box[] {
  const out: Box[] = [];
  let y = CONTENT.y;
  if (s.lead) {
    const paras: Para[] = [{ text: s.lead }];
    const size = fitSize(paras, CONTENT.w, 1.1, "Calibri", 26, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    const h = Math.min(1.2, textHeight(paras, CONTENT.w, size, "Calibri") + 0.05);
    out.push(text(t, { x: CONTENT.x, y, w: CONTENT.w, h, paras, font: "Calibri", size, color: t.body }));
    y += h + 0.25;
  }
  out.push(...numberedRows(t, CONTENT.x, y, CONTENT.w, CONTENT.y + CONTENT.h - y, s.bullets, s.startAt));
  return out;
}

function statementBoxes(t: ThemeTokens, s: StatementSlide): Box[] {
  const w = 10.2;
  const paras: Para[] = [{ text: s.statement }];
  const size = fitSize(paras, w, 3.2, "Arial", 40, 24, { lineSpacing: 1.1 }) ?? 24;
  const h = Math.min(3.4, textHeight(paras, w, size, "Arial", { lineSpacing: 1.1 }) + 0.1);
  const top = CONTENT.y + (CONTENT.h - h - (s.support ? 1.0 : 0)) / 2;
  const out: Box[] = [
    { type: "rect", x: CONTENT.x, y: top + 0.08, w: 0.1, h: h - 0.16, fill: t.accent },
    text(t, { x: CONTENT.x + 0.45, y: top, w, h, paras, font: "Arial", size, color: t.heading, lineSpacing: 1.1, valign: "middle" }),
  ];
  if (s.support) {
    const sp: Para[] = [{ text: s.support }];
    const ss = fitSize(sp, w, 0.8, "Calibri", 22, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: CONTENT.x + 0.45, y: top + h + 0.25, w, h: 0.8, paras: sp, font: "Calibri", size: ss, color: t.mute }));
  }
  return out;
}

function objectivesBoxes(t: ThemeTokens, s: ObjectivesSlide): Box[] {
  const out: Box[] = [];
  let y = CONTENT.y;
  if (s.aim) {
    const aimParas: Para[] = [{ text: s.aim }];
    const w = CONTENT.w - 1.6;
    const size = fitSize(aimParas, w, 1.05, "Calibri", 24, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push({ type: "rect", x: CONTENT.x, y, w: CONTENT.w, h: 1.25, fill: t.accent });
    out.push(text(t, { x: CONTENT.x + 0.3, y, w: 1.0, h: 1.25, paras: [{ text: "AIM" }], font: "Arial", size: 20, bold: true, color: t.onAccent, valign: "middle", charSpacing: 2 }));
    out.push(text(t, { x: CONTENT.x + 1.35, y: y + 0.1, w, h: 1.05, paras: aimParas, font: "Calibri", size, color: t.onAccent, valign: "middle" }));
    y += 1.5;
  }
  out.push(...numberedRows(t, CONTENT.x, y, CONTENT.w, CONTENT.y + CONTENT.h - y, s.items, s.startAt));
  return out;
}

function contentsBoxes(t: ThemeTokens, s: ContentsSlide): Box[] {
  const out: Box[] = [];
  const cols = s.items.length > 4 ? 2 : 1;
  const perCol = Math.ceil(s.items.length / cols);
  const colW = (CONTENT.w - (cols - 1) * 0.6) / cols;
  const rowH = Math.min(1.1, CONTENT.h / perCol);
  s.items.forEach((item, i) => {
    const c = Math.floor(i / perCol);
    const r = i % perCol;
    const x = CONTENT.x + c * (colW + 0.6);
    const y = CONTENT.y + r * rowH;
    const paras: Para[] = [{ text: item }];
    const size = fitSize(paras, colW - 1.4, rowH - 0.15, "Calibri", 26, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x, y, w: 1.2, h: rowH, paras: [{ text: pad2(i + 1) }], font: "Arial", size: 34, bold: true, color: t.accent, valign: "middle" }));
    out.push(text(t, { x: x + 1.3, y, w: colW - 1.4, h: rowH, paras, font: "Calibri", size, color: t.heading, valign: "middle" }));
    out.push({ type: "rect", x: x + 1.3, y: y + rowH - 0.006, w: colW - 1.4, h: 0.012, fill: t.line });
  });
  return out;
}

function kpiBoxes(t: ThemeTokens, s: KpiSlide): Box[] {
  const out: Box[] = [];
  const n = s.stats.length;
  const w = CONTENT.w / n;
  const top = CONTENT.y + 0.4;
  s.stats.forEach((st, i) => {
    const x = CONTENT.x + i * w;
    const vParas: Para[] = [{ text: st.value }];
    // A figure is never broken across lines ("+5dB" / "m"): the largest size at which it sits on one.
    let vSize = 28;
    for (let sz = 66; sz >= 28; sz--) {
      if (linesFor(st.value, w - 0.6, sz, "Arial", true) === 1 && textHeight(vParas, w - 0.6, sz, "Arial", { bold: true }) <= 1.4) {
        vSize = sz;
        break;
      }
    }
    out.push(text(t, { x: x + 0.3, y: top, w: w - 0.6, h: 1.4, paras: vParas, font: "Arial", size: vSize, bold: true, color: t.accent, valign: "bottom" }));
    const lParas: Para[] = [{ text: st.label }];
    const lSize = fitSize(lParas, w - 0.6, 1.2, "Calibri", 22, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: x + 0.3, y: top + 1.5, w: w - 0.6, h: 1.2, paras: lParas, font: "Calibri", size: lSize, color: t.body }));
  });
  if (s.note) {
    const nParas: Para[] = [{ text: s.note }];
    const size = fitSize(nParas, CONTENT.w, 1.2, "Calibri", 22, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: CONTENT.x, y: CONTENT.y + 3.4, w: CONTENT.w, h: 1.2, paras: nParas, font: "Calibri", size, color: t.heading, valign: "middle" }));
  }
  return out;
}

function chartBoxes(t: ThemeTokens, s: ChartSlide): Box[] {
  const side = !!s.takeaway;
  const cw = side ? 8.3 : CONTENT.w;
  const out: Box[] = [{ type: "chart", x: CONTENT.x, y: CONTENT.y, w: cw, h: CONTENT.h - 0.55, chart: s }, captionBox(t, CONTENT.x, CONTENT.y + CONTENT.h - 0.5, cw, s.caption)];
  if (side && s.takeaway) {
    const sx = CONTENT.x + cw + 0.5;
    const sw = CONTENT.w - cw - 0.5;
    out.push({ type: "rect", x: sx, y: CONTENT.y + 0.3, w: 0.08, h: CONTENT.h - 1.1, fill: t.accent });
    const paras: Para[] = [{ text: s.takeaway }];
    const size = fitSize(paras, sw - 0.35, CONTENT.h - 1.1, "Calibri", 26, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: sx + 0.35, y: CONTENT.y + 0.3, w: sw - 0.35, h: CONTENT.h - 1.1, paras, font: "Calibri", size, color: t.heading, valign: "middle" }));
  }
  return out;
}

function tableBoxes(t: ThemeTokens, s: TableSlide): Box[] {
  const lens = s.header.map((h, i) => Math.max(h.length, ...s.rows.map((r) => (r[i] ?? "").length), 4));
  const total = lens.reduce((a, b) => a + b, 0);
  let colW = lens.map((l) => Math.max(1.2, (l / total) * CONTENT.w));
  const scale = CONTENT.w / colW.reduce((a, b) => a + b, 0);
  colW = colW.map((w) => w * scale);
  const rows = s.rows.length + 1;
  const rowH = Math.min(0.62, (CONTENT.h - 0.6) / rows);
  let size = 20;
  for (; size > TABLE_FLOOR_PT; size--) {
    const ok = [s.header, ...s.rows].every((r) => r.every((c, i) => textHeight([{ text: c }], colW[i] - 0.2, size, "Calibri") <= rowH * 1.9));
    if (ok) break;
  }
  return [
    { type: "table", x: CONTENT.x, y: CONTENT.y, w: CONTENT.w, h: rowH * rows, header: s.header, rows: s.rows, colW, size, rowH },
    captionBox(t, CONTENT.x, Math.min(CONTENT.y + rowH * rows + 0.15, FOOTER_Y - 0.55), CONTENT.w, s.caption),
  ];
}

/** One report picture large, with up to three numbered points beside it; the side alternates. */
/** The picture side of a figure slide: 7.6 in wide and the full height of the slide, edge to edge. */
const FIG_SIDE_W = 7.6;
const SIDE_FLOOR_PT = 16;

/** The text column beside a half-slide picture. */
function figureColumn(figIndex: number): { x: number; w: number; left: boolean } {
  const left = figIndex % 2 === 0;
  const w = SLIDE_W - FIG_SIDE_W - 0.5 - MARGIN;
  return { x: left ? FIG_SIDE_W + 0.5 : MARGIN, w, left };
}

/**
 * A picture with points (founder, 7 Dec 2026): the picture takes one whole side of the slide, edge to
 * edge and top to bottom, so a screenshot or a circuit can be read; the title and points sit on the
 * other side. Sides alternate from one figure slide to the next.
 */
function figureSideBoxes(t: ThemeTokens, meta: DeckMeta, s: FigureSlide, media: MediaSizes, figIndex: number, index: number, total: number): Box[] {
  const col = figureColumn(figIndex);
  const px = col.left ? 0 : SLIDE_W - FIG_SIDE_W;
  const out: Box[] = [
    { type: "rect", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: t.base, name: "!!backdrop" },
    { type: "rect", x: px, y: 0, w: FIG_SIDE_W, h: SLIDE_H, fill: t.panel, name: "!!figurePanel" },
  ];
  // The logo keeps its top-right corner on every slide; a picture on the right starts below it.
  const top = meta.hasLogo && !col.left ? 1.15 : 0.3;
  const img = contained(s.imageKey, media, { x: px + 0.3, y: top, w: FIG_SIDE_W - 0.6, h: SLIDE_H - 0.75 - top });
  if (img) out.push(img);
  out.push(captionBox(t, px + 0.3, SLIDE_H - 0.65, FIG_SIDE_W - 0.6, s.caption, "center"));
  const tabW = 1.2;
  const colRight = col.left && meta.hasLogo ? col.x + col.w - LOGO.w - 0.2 : col.x + col.w;
  out.push(
    { type: "rect", x: col.x, y: 0.5, w: 0.42, h: 0.07, fill: t.accent, name: "!!kickerBar" },
    text(t, { x: col.x + 0.55, y: 0.36, w: colRight - col.x - 0.55 - tabW, h: 0.34, paras: [{ text: s.kicker }], font: "Arial", size: 12, bold: true, color: t.accent, upper: true, charSpacing: 3, valign: "middle" }),
    {
      type: "text",
      x: colRight - tabW,
      y: 0.36,
      w: tabW,
      h: 0.34,
      paras: [{ text: pad2(index), color: t.accent, bold: true }, { text: ` / ${pad2(total)}`, color: t.mute }],
      font: "Arial",
      size: 13,
      color: t.mute,
      align: "right",
      valign: "middle",
      inline: true,
      name: "!!idxTab",
    },
  );
  const tParas: Para[] = [{ text: s.title }];
  const upper = s.title.length <= 30;
  const tSize = fitSize(tParas, col.w, 1.3, "Arial", 30, 20, { bold: true, upper, lineSpacing: 1.0 }) ?? 20;
  out.push(text(t, { x: col.x, y: 0.85, w: col.w, h: 1.3, paras: tParas, font: "Arial", size: tSize, bold: true, color: t.heading, upper, valign: "top", lineSpacing: 1.0, name: "!!slideTitle" }));
  if (meta.hasLogo) out.push({ type: "image", key: LOGO_KEY, x: LOGO.x, y: LOGO.y, w: LOGO.w, h: LOGO.h, name: "!!schoolLogo" });
  const bottom = s.source ? 6.2 : 6.6;
  // The column beside a whole-side picture is narrow: its points may go down to 16 pt.
  out.push(...numberedRows(t, col.x, 2.35, col.w, bottom - 2.35, s.points, 1, SIDE_FLOOR_PT));
  return out;
}

function figureBoxes(t: ThemeTokens, s: FigureSlide, media: MediaSizes, figIndex: number): Box[] {
  const hasPoints = s.points.length > 0;
  const fw = hasPoints ? 7.5 : CONTENT.w;
  const leftFig = !hasPoints || figIndex % 2 === 0;
  const fx = leftFig ? CONTENT.x : CONTENT.x + CONTENT.w - fw;
  const capH = 0.5;
  const frame = { x: fx, y: CONTENT.y, w: fw, h: CONTENT.h - capH - 0.05 };
  const out: Box[] = [{ type: "rect", x: frame.x, y: frame.y, w: frame.w, h: frame.h, fill: t.panel, radius: 0.08 }];
  const img = contained(s.imageKey, media, { x: frame.x + 0.15, y: frame.y + 0.15, w: frame.w - 0.3, h: frame.h - 0.3 });
  if (img) out.push(img);
  out.push(captionBox(t, fx, CONTENT.y + CONTENT.h - capH, fw, s.caption, hasPoints ? "left" : "center"));
  if (hasPoints) {
    const px = leftFig ? fx + fw + 0.45 : CONTENT.x;
    const pw = CONTENT.w - fw - 0.45;
    out.push(...numberedRows(t, px, CONTENT.y, pw, CONTENT.h, s.points));
  }
  return out;
}

/** Two to four report pictures side by side, each captioned (a), (b), as in the Prince & Dave deck. */
function figuresBoxes(t: ThemeTokens, s: FiguresSlide, media: MediaSizes): Box[] {
  const out: Box[] = [];
  let y = CONTENT.y;
  if (s.takeaway) {
    const paras: Para[] = [{ text: s.takeaway }];
    const size = fitSize(paras, CONTENT.w, 0.8, "Calibri", 24, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x: CONTENT.x, y, w: CONTENT.w, h: 0.8, paras, font: "Calibri", size, color: t.heading, valign: "middle" }));
    y += 0.95;
  }
  const n = s.images.length;
  const gap = 0.3;
  const cw = (CONTENT.w - (n - 1) * gap) / n;
  const capH = 0.55;
  const ch = CONTENT.y + CONTENT.h - y - capH;
  s.images.forEach((im, i) => {
    const x = CONTENT.x + i * (cw + gap);
    out.push({ type: "rect", x, y, w: cw, h: ch, fill: t.panel, radius: 0.06 });
    const img = contained(im.imageKey, media, { x: x + 0.1, y: y + 0.1, w: cw - 0.2, h: ch - 0.2 });
    if (img) out.push(img);
    const label = /^\([a-d]\)/i.test(im.caption) ? im.caption : `(${"abcd"[i]}) ${im.caption}`;
    out.push(captionBox(t, x, y + ch + 0.05, cw, label, "center"));
  });
  return out;
}

function cardsBoxes(t: ThemeTokens, s: CardsSlide): Box[] {
  const out: Box[] = [];
  const n = s.cards.length;
  const gap = 0.4;
  const w = (CONTENT.w - (n - 1) * gap) / n;
  s.cards.forEach((c, i) => {
    const x = CONTENT.x + i * (w + gap);
    out.push(text(t, { x, y: CONTENT.y, w, h: 1.0, paras: [{ text: pad2(i + 1) }], font: "Arial", size: 48, bold: true, color: t.accent, valign: "bottom" }));
    const hp: Para[] = [{ text: c.heading }];
    const hs = fitSize(hp, w - 0.1, 0.95, "Arial", 24, 20, { bold: true }) ?? 20;
    out.push(text(t, { x, y: CONTENT.y + 1.3, w: w - 0.1, h: 0.95, paras: hp, font: "Arial", size: hs, bold: true, color: t.heading }));
    const tp: Para[] = [{ text: c.text }];
    const ts = fitSize(tp, w - 0.1, CONTENT.h - 2.4, "Calibri", 22, BODY_FLOOR_PT) ?? BODY_FLOOR_PT;
    out.push(text(t, { x, y: CONTENT.y + 2.3, w: w - 0.1, h: CONTENT.h - 2.4, paras: tp, font: "Calibri", size: ts, color: t.body }));
  });
  return out;
}

function comparisonBoxes(t: ThemeTokens, s: ComparisonSlide): Box[] {
  const gap = 0.7;
  const w = (CONTENT.w - gap) / 2;
  const out: Box[] = [];
  [s.left, s.right].forEach((side, i) => {
    const x = CONTENT.x + i * (w + gap);
    out.push(text(t, { x, y: CONTENT.y, w, h: 0.65, paras: [{ text: side.heading }], font: "Arial", size: 24, bold: true, color: t.heading, valign: "middle" }));
    out.push({ type: "rect", x, y: CONTENT.y + 0.72, w, h: 0.05, fill: i === 0 ? t.accent : t.series2 });
    const paras: Para[] = side.points.map((p) => ({ text: p, bullet: true }));
    const size = fitSize(paras, w - 0.4, CONTENT.h - 1.0, "Calibri", 24, BODY_FLOOR_PT, { paraSpaceAfter: 10 }) ?? BODY_FLOOR_PT;
    out.push(text(t, { x, y: CONTENT.y + 0.95, w, h: CONTENT.h - 1.0, paras, font: "Calibri", size, color: t.heading, paraSpaceAfter: Math.round(size * 0.55) }));
  });
  return out;
}

function processBoxes(t: ThemeTokens, s: ProcessSlide): Box[] {
  const n = s.steps.length;
  const gap = 0.3;
  const w = (CONTENT.w - (n - 1) * gap) / n;
  const d = 0.9;
  const out: Box[] = [{ type: "rect", x: CONTENT.x + w / 2, y: CONTENT.y + 0.43, w: CONTENT.w - w, h: 0.04, fill: t.line }];
  s.steps.forEach((st, i) => {
    const x = CONTENT.x + i * (w + gap);
    out.push({ type: "rect", x: x + (w - d) / 2, y: CONTENT.y, w: d, h: d, fill: t.accent, ellipse: true });
    out.push(text(t, { x: x + (w - d) / 2, y: CONTENT.y, w: d, h: d, paras: [{ text: pad2(i + 1) }], font: "Arial", size: 22, bold: true, color: t.onAccent, align: "center", valign: "middle" }));
    const lParas: Para[] = [{ text: st.label }];
    const lSize = fitSize(lParas, w - 0.1, 1.0, "Arial", 22, BODY_FLOOR_PT, { bold: true }) ?? BODY_FLOOR_PT;
    out.push(text(t, { x, y: CONTENT.y + 1.15, w, h: 1.0, paras: lParas, font: "Arial", size: lSize, bold: true, color: t.heading, align: "center" }));
    if (st.detail) {
      const dParas: Para[] = [{ text: st.detail }];
      const dSize = fitSize(dParas, w - 0.1, CONTENT.h - 2.3, "Calibri", 20, 16) ?? 16;
      out.push(text(t, { x, y: CONTENT.y + 2.25, w, h: CONTENT.h - 2.3, paras: dParas, font: "Calibri", size: dSize, color: t.body, align: "center" }));
    }
  });
  return out;
}

/** The cover, section dividers and the closing: dark, with the report's photo behind the cover and closing. */
function heroBoxes(
  h: ThemeTokens,
  meta: DeckMeta,
  media: MediaSizes,
  o: { label?: string; title: string; lines: string[]; big?: boolean; number?: string; photo: boolean; pill?: string },
): Box[] {
  const out: Box[] = [];
  const photo = o.photo && meta.coverImageKey ? media.get(meta.coverImageKey) : undefined;
  if (photo && meta.coverImageKey) {
    out.push({ type: "image", key: meta.coverImageKey, x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fit: "cover", src: photo, name: "!!heroPhoto" });
    out.push({ type: "rect", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: h.base, transparency: 22, name: "!!heroShade" });
  } else {
    out.push({ type: "decor", decor: "backdrop", x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, name: "!!backdrop" });
    // A clean accent edge, as in the house templates (founder: no rings or spirals).
    out.push({ type: "rect", x: 0, y: 0, w: 0.16, h: SLIDE_H, fill: h.accent, name: "!!accentEdge" });
  }
  if (meta.hasLogo) out.push({ type: "image", key: LOGO_KEY, x: SLIDE_W - MARGIN - 1.0, y: 0.45, w: 1.0, h: 1.0, name: "!!schoolLogo" });
  let y = 1.55;
  if (o.number) {
    out.push(text(h, { x: 0.8, y: 0.75, w: 4, h: 1.7, paras: [{ text: o.number }], font: "Arial", size: 96, bold: true, color: h.accent, valign: "bottom" }));
    y = 2.6;
  }
  if (o.label) {
    out.push({ type: "rect", x: 0.8, y: y + 0.13, w: 0.55, h: 0.08, fill: h.accent, name: "!!kickerBar" });
    // Spaced capitals run wider than the measure assumes: fit against 85% of the width, then two lines.
    const lParas: Para[] = [{ text: o.label }];
    const oneLine = fitSize(lParas, 9.5 * 0.85, 0.4, "Arial", 15, 12, { bold: true, upper: true });
    const lSize = oneLine ?? 12;
    const lH = oneLine ? 0.4 : Math.max(0.4, textHeight(lParas, 9.5 * 0.85, lSize, "Arial", { bold: true, upper: true }));
    out.push(text(h, { x: 1.5, y, w: 9.5, h: lH, paras: lParas, font: "Arial", size: lSize, bold: true, color: h.accent, upper: true, charSpacing: 3, valign: "middle" }));
    y += lH + 0.15;
  }
  const tParas: Para[] = [{ text: o.title }];
  // A report title is often 15 to 25 words: past 60 characters it is set as written, not in capitals.
  const upper = o.title.length <= 60;
  const titleH = o.lines.length ? 2.5 : 3.2;
  const tSize = fitSize(tParas, 10.4, titleH * 0.9, "Arial", o.big ? 88 : 60, upper ? (o.big ? 54 : 32) : 24, { bold: true, upper, lineSpacing: 1.0 }) ?? 24;
  out.push(text(h, { x: 0.8, y, w: 10.4, h: titleH, paras: tParas, font: "Arial", size: tSize, bold: true, color: h.heading, upper, valign: "top", lineSpacing: 1.0, name: "!!slideTitle" }));
  y += titleH + 0.15;
  if (o.lines.length) {
    const [first, ...rest] = o.lines;
    const fParas: Para[] = [{ text: first }];
    const fOne = fitSize(fParas, 10.4, 0.5, "Arial", 22, 16, { bold: true });
    const fSize = fOne ?? 18;
    const fH = fOne ? 0.5 : textHeight(fParas, 10.4, fSize, "Arial", { bold: true });
    out.push(text(h, { x: 0.8, y, w: 10.4, h: fH, paras: fParas, font: "Arial", size: fSize, bold: true, color: h.heading, valign: "middle" }));
    y += fH + 0.05;
    if (rest.length) {
      const paras = rest.map((l) => ({ text: l }));
      const size = fitSize(paras, 10.4, 1.0, "Calibri", 18, 14) ?? 14;
      out.push(text(h, { x: 0.8, y, w: 10.4, h: 1.0, paras, font: "Calibri", size, color: h.body }));
      y += 1.05;
    }
  }
  if (o.pill) {
    // Spaced 14 pt capitals: about 0.17 in a character with the 2 pt spacing.
    const pw = Math.min(9, 0.7 + o.pill.length * 0.17);
    const py = Math.min(y + 0.1, SLIDE_H - 0.95);
    out.push({ type: "rect", x: 0.8, y: py, w: pw, h: 0.55, fill: h.accent, radius: 0.27 });
    out.push(text(h, { x: 0.8, y: py, w: pw, h: 0.55, paras: [{ text: o.pill }], font: "Arial", size: 14, bold: true, color: h.onAccent, upper: true, charSpacing: 2, align: "center", valign: "middle" }));
  }
  return out;
}

// ── Deck ──────────────────────────────────────────────────────────────

export function layoutDeck(specs: readonly SlideSpec[], theme: DeckTheme, media: MediaSizes, meta: DeckMeta = {}): LaidSlide[] {
  // Content slides are light; the cover, sections and closing are the theme's dark twin.
  const t = deckTheme(theme.key, "white").tokens;
  const h = deckTheme(theme.key, theme.tone === "white" ? "white" : "dark").tokens;
  const pages = paginate(specs);
  const total = pages.length;
  let figIndex = 0;
  return pages.map((s, i) => {
    const index = i + 1;
    const ch = (kicker: string, title: string) => chrome(t, meta, kicker, title, index, total);
    let boxes: Box[];
    switch (s.kind) {
      case "cover":
        boxes = heroBoxes(h, meta, media, {
          label: meta.institution ?? s.institution,
          title: s.title,
          lines: [s.presenter, s.institution, s.supervisor].filter((x): x is string => !!x),
          photo: true,
          pill: s.subtitle ? [s.subtitle, s.date].filter(Boolean).join(" · ") : s.date,
        });
        break;
      case "closing":
        boxes = heroBoxes(h, meta, media, { title: s.title, lines: s.line ? [s.line] : [], big: true, photo: true });
        break;
      case "section":
        boxes = heroBoxes(h, meta, media, { number: s.number, title: s.title, lines: s.line ? [s.line] : [], photo: false });
        break;
      case "contents":
        boxes = [...ch("Overview", "Contents"), ...contentsBoxes(t, s)];
        break;
      case "bullets":
        boxes = [...ch(s.kicker, s.title), ...bulletsBoxes(t, s)];
        break;
      case "statement":
        boxes = [...ch(s.kicker, s.title), ...statementBoxes(t, s)];
        break;
      case "objectives":
        boxes = [...ch(s.kicker, s.title), ...objectivesBoxes(t, s)];
        break;
      case "kpi":
        boxes = [...ch(s.kicker, s.title), ...kpiBoxes(t, s)];
        break;
      case "chart":
        boxes = [...ch(s.kicker, s.title), ...chartBoxes(t, s)];
        break;
      case "table":
        boxes = [...ch(s.kicker, s.title), ...tableBoxes(t, s)];
        break;
      case "figure":
        boxes = s.points.length ? figureSideBoxes(t, meta, s, media, figIndex, index, total) : [...ch(s.kicker, s.title), ...figureBoxes(t, s, media, figIndex)];
        figIndex++;
        break;
      case "figures":
        boxes = [...ch(s.kicker, s.title), ...figuresBoxes(t, s, media)];
        break;
      case "cards":
        boxes = [...ch(s.kicker, s.title), ...cardsBoxes(t, s)];
        break;
      case "comparison":
        boxes = [...ch(s.kicker, s.title), ...comparisonBoxes(t, s)];
        break;
      case "process":
        boxes = [...ch(s.kicker, s.title), ...processBoxes(t, s)];
        break;
      // Drawn on EduCraft's templates only (template/build.ts); this older design shows their words.
      case "method":
        boxes = [...ch(s.kicker, s.title), ...cardsBoxes(t, { ...s, kind: "cards", cards: s.points })];
        break;
      case "diagram":
        boxes = [...ch(s.kicker, s.title), ...bulletsBoxes(t, { ...s, kind: "bullets", bullets: s.layers.map((l) => `${l.name}: ${l.boxes.map((b) => b.label).join(", ")}`) })];
        break;
    }
    // References at the foot of the slide (founder: always required where the slide cites work).
    if ("source" in s && s.source) {
      const side = s.kind === "figure" && s.points.length ? figureColumn(figIndex - 1) : null;
      const sx = side ? side.x : MARGIN;
      const sw = side ? side.w : SLIDE_W - MARGIN * 2;
      const sp: Para[] = [{ text: s.source }];
      const ss = fitSize(sp, sw, 0.42, "Calibri", 13, 10) ?? 10;
      boxes.push(text(t, { x: sx, y: side ? 6.25 : 6.6, w: sw, h: 0.42, paras: sp, font: "Calibri", size: ss, italic: true, color: t.mute, valign: "bottom" }));
    }
    return { index, kind: s.kind, boxes, notes: s.notes };
  });
}

/** Boxes that leave the slide or the margins (full-bleed backgrounds excluded); for the checks. */
export function outOfBounds(slide: LaidSlide): Box[] {
  return slide.boxes.filter((b) => {
    if (b.type === "decor") return false;
    if (b.x === 0 && b.y === 0 && b.w >= SLIDE_W - 1e-6 && b.h >= SLIDE_H - 1e-6) return false;
    // Edge-to-edge on purpose: the accent edge of the dark slides and a figure slide's picture side.
    if (b.type === "rect" && b.y === 0 && b.h >= SLIDE_H - 1e-6) return false;
    if (slide.boxes.some((x) => x.name === "!!figurePanel")) return b.x < 0.25 || b.y < 0.25 || b.x + b.w > SLIDE_W - 0.25 + 1e-6 || b.y + b.h > SLIDE_H - 0.1 + 1e-6;
    return b.x < MARGIN - 0.25 || b.y < 0.3 || b.x + b.w > SLIDE_W - MARGIN + 0.25 + 1e-6 || b.y + b.h > SLIDE_H - 0.1 + 1e-6;
  });
}

/** Text boxes whose text does not fit at the size chosen, or is below the floor. */
export function textProblems(slide: LaidSlide): string[] {
  const out: string[] = [];
  for (const b of slide.boxes) {
    if (b.type !== "text") continue;
    const isCaption = !!b.italic;
    const isLabel = b.font === "Arial" && (b.inline || ((b.upper || b.size <= 15) && b.paras.length === 1 && b.h <= 0.6));
    const isFooter = b.size === 12 && b.font === "Calibri";
    const isDetail = (slide.kind === "process" || slide.boxes.some((x) => x.name === "!!figurePanel")) && b.font === "Calibri" && b.size >= 16;
    const isHeroSmall = ["cover", "section", "closing"].includes(slide.kind);
    if (!isCaption && !isLabel && !isFooter && !isDetail && !isHeroSmall && b.size < BODY_FLOOR_PT) out.push(`text set at ${b.size} pt, below ${BODY_FLOOR_PT} pt`);
    const paras = b.inline ? [{ text: b.paras.map((p) => p.text).join("") }] : b.paras;
    const h = textHeight(paras, b.w, b.size, b.font, { bold: b.bold, upper: b.upper, lineSpacing: b.lineSpacing, paraSpaceAfter: b.paraSpaceAfter });
    if (h > b.h + 0.02) out.push(`"${b.paras.map((p) => p.text).join(" ").slice(0, 50)}" does not fit its box`);
  }
  return out;
}
