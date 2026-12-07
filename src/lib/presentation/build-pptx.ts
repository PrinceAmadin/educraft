/**
 * The PowerPoint builder: laid-out slides → a .pptx with native charts and
 * tables, Arial + Calibri, the theme's backdrop, speaker notes, and a Morph
 * transition on every slide (inject-morph.ts). No build animations.
 *
 * Server only (pptxgenjs, resvg).
 */

import PptxGenJS from "pptxgenjs";
import type { DeckTheme } from "./themes";
import type { Box, LaidSlide, TableBox, TextBox } from "./layout";
import { SLIDE_H, SLIDE_W } from "./layout";
import { injectMorph } from "./inject-morph";

export interface DeckMedia {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

export interface BuildDeckInput {
  slides: LaidSlide[];
  theme: DeckTheme;
  media: ReadonlyMap<string, DeckMedia>;
  title: string;
  author?: string;
}

const LAYOUT_NAME = "EDUCRAFT_16x9";

function lighten(hex: string, amount: number): string {
  const n = parseInt(hex, 16);
  const ch = (shift: number) => {
    const v = (n >> shift) & 0xff;
    return Math.round(v + (255 - v) * amount);
  };
  return [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function darken(hex: string, amount: number): string {
  const n = parseInt(hex, 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 0xff) * (1 - amount));
  return [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** The backdrop: a soft lift of the base in one corner, a faint accent glow opposite. */
export function backdropSvg(theme: DeckTheme): string {
  const t = theme.tokens;
  const dark = theme.tone === "dark";
  const lift = dark ? lighten(t.base, 0.07) : darken(t.base, 0.02);
  const glow = dark ? 0.2 : 0.1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#${lift}"/>
      <stop offset="0.55" stop-color="#${t.base}"/>
      <stop offset="1" stop-color="#${t.base}"/>
    </linearGradient>
    <radialGradient id="r" cx="1" cy="1" r="0.75">
      <stop offset="0" stop-color="#${t.accent}" stop-opacity="${glow}"/>
      <stop offset="1" stop-color="#${t.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#g)"/>
  <rect width="1600" height="900" fill="url(#r)"/>
</svg>`;
}

/** The corner rings (arcMotif): concentric accent circles at low opacity. */
export function arcsSvg(theme: DeckTheme): string {
  const a = theme.tokens.accent;
  const op = theme.tone === "dark" ? 0.16 : 0.12;
  const rings = [140, 220, 300, 380]
    .map((r, i) => `<circle cx="420" cy="420" r="${r}" fill="none" stroke="#${a}" stroke-opacity="${(op * (1 - i * 0.18)).toFixed(3)}" stroke-width="${i === 0 ? 10 : 4}"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="840" viewBox="0 0 840 840">${rings}</svg>`;
}

async function svgToPng(svg: string, width: number): Promise<string> {
  const { Resvg } = await import("@resvg/resvg-js");
  const png = new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: false } }).render().asPng();
  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}

/** Keeps a number with its unit on one line ("8 °C", "500 kg", "2.4 kW"). */
export function keepUnits(text: string): string {
  const NBSP = String.fromCharCode(0xa0);
  return text.replace(/(\d) (°C|°F|%|kWh|kW|kHz|MHz|GHz|Hz|MPa|kN|kg|km|cm|mm|mg|ml|ha|dB|g|m|W|V|A|N|L|t)(?![A-Za-z])/g, `$1${NBSP}$2`);
}

function addText(slide: PptxGenJS.Slide, b: TextBox): void {
  const runs: PptxGenJS.TextProps[] = b.paras.map((p, i) => {
    const last = i === b.paras.length - 1;
    const text = keepUnits(b.upper ? p.text.toUpperCase() : p.text);
    return {
      text,
      options: {
        bullet: p.bullet ? { code: "25A0", indent: 22 } : undefined,
        breakLine: !b.inline && !last,
        color: p.color ?? b.color,
        bold: p.bold ?? b.bold,
        italic: b.italic,
        paraSpaceAfter: b.paraSpaceAfter,
      },
    };
  });
  slide.addText(runs, {
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    fontFace: b.font,
    fontSize: b.size,
    color: b.color,
    bold: b.bold,
    align: b.align,
    valign: b.valign,
    margin: 0,
    charSpacing: b.charSpacing,
    lineSpacingMultiple: b.lineSpacing ?? 1.15,
    fit: "none",
    isTextBox: true,
    objectName: b.name,
  });
}

function addTable(slide: PptxGenJS.Slide, b: TableBox, theme: DeckTheme): void {
  const t = theme.tokens;
  const border: PptxGenJS.BorderProps = { type: "solid", pt: 1, color: t.line };
  const head: PptxGenJS.TableCell[] = b.header.map((h) => ({
    text: h,
    options: { bold: true, color: t.heading, fill: { color: t.panel2 }, fontFace: "Arial", fontSize: Math.max(14, b.size - 1) },
  }));
  const body: PptxGenJS.TableCell[][] = b.rows.map((r, ri) =>
    r.map((c) => ({ text: c, options: { color: t.body, fill: { color: ri % 2 ? t.panel2 : t.panel }, fontFace: "Calibri", fontSize: b.size } })),
  );
  slide.addTable([head, ...body], {
    x: b.x,
    y: b.y,
    w: b.w,
    colW: b.colW,
    rowH: b.rowH,
    border: [border, border, border, border],
    valign: "middle",
    margin: [3, 6, 3, 6],
    autoPage: false,
  });
}

function addChart(pptx: PptxGenJS, slide: PptxGenJS.Slide, box: Extract<Box, { type: "chart" }>, theme: DeckTheme): void {
  const t = theme.tokens;
  const c = box.chart;
  const data = c.series.map((s) => ({ name: s.name, labels: c.categories, values: s.values }));
  const many = c.categories.length > 8;
  const decimals = c.series.some((s) => s.values.some((v) => !Number.isInteger(v)));
  const base: PptxGenJS.IChartOpts = {
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    showTitle: false,
    showLegend: c.series.length > 1 || c.chartType === "pie",
    legendPos: c.chartType === "pie" ? "r" : "b",
    legendColor: t.body,
    legendFontFace: "Calibri",
    legendFontSize: 13,
    catAxisLabelColor: t.mute,
    catAxisLabelFontFace: "Calibri",
    catAxisLabelFontSize: 12,
    valAxisLabelColor: t.mute,
    valAxisLabelFontFace: "Calibri",
    valAxisLabelFontSize: 12,
    catAxisLineShow: false,
    valAxisLineShow: false,
    valGridLine: { color: t.line, size: 0.75 },
    catGridLine: { style: "none" },
    showValue: !many,
    dataLabelColor: t.heading,
    dataLabelFontFace: "Calibri",
    dataLabelFontSize: 12,
    // The figures as the report gives them (2.94 stays 2.94).
    dataLabelFormatCode: decimals ? "General" : "#,##0",
    // Small scales (a 1-5 Likert mean) step in halves: a whole-number format would print "1 1 2 2".
    valAxisLabelFormatCode: decimals || Math.max(...c.series.flatMap((s) => s.values)) < 10 ? "General" : "#,##0",
    objectName: "chart",
  };
  if (c.chartType === "pie") {
    const shades = c.categories.map((_, i) => (i === 0 ? t.accent : i % 2 ? t.series2 : lighten(t.series2, 0.25 + (i % 4) * 0.1)));
    slide.addChart(pptx.ChartType.doughnut, data, { ...base, chartColors: shades, holeSize: 55, showValue: false, showPercent: true, dataLabelColor: t.heading });
    return;
  }
  const colors = [t.accent, t.series2];
  if (c.chartType === "line") {
    // A line carries its story in its shape: labels only when there are few points and one line.
    const labels = c.series.length === 1 && c.categories.length <= 6;
    slide.addChart(pptx.ChartType.line, data, { ...base, showValue: labels, chartColors: colors, lineSize: 3, lineDataSymbol: "circle", lineDataSymbolSize: 7 });
    return;
  }
  slide.addChart(pptx.ChartType.bar, data, { ...base, chartColors: colors, barDir: c.chartType === "bar" ? "bar" : "col", barGapWidthPct: 60 });
}

/** Builds the deck and returns the .pptx bytes, Morph injected. */
export async function buildDeckPptx(input: BuildDeckInput): Promise<Buffer> {
  const { theme } = input;
  const t = theme.tokens;
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: LAYOUT_NAME, width: SLIDE_W, height: SLIDE_H });
  pptx.layout = LAYOUT_NAME;
  pptx.title = input.title;
  pptx.author = input.author ?? "EduCraft";
  pptx.company = "EduCraft";
  pptx.theme = { headFontFace: "Arial", bodyFontFace: "Calibri" };

  const backdrop = await svgToPng(backdropSvg(theme), 1600);
  const arcs = await svgToPng(arcsSvg(theme), 840);

  for (const laid of input.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: t.base };
    for (const b of laid.boxes) {
      switch (b.type) {
        case "decor":
          slide.addImage({ data: b.decor === "backdrop" ? backdrop : arcs, x: b.x, y: b.y, w: b.w, h: b.h, objectName: b.name });
          break;
        case "rect":
          slide.addShape(b.ellipse ? pptx.ShapeType.ellipse : b.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            fill: { color: b.fill, transparency: b.transparency },
            line: b.line ? { color: b.line, width: 0.75 } : { type: "none" },
            rectRadius: b.radius ? Math.min(b.radius / Math.min(b.w, b.h), 0.5) : undefined,
            objectName: b.name,
          });
          break;
        case "text":
          addText(slide, b);
          break;
        case "image": {
          const m = input.media.get(b.key);
          if (!m) break;
          const data = `data:${m.mime};base64,${Buffer.from(m.data).toString("base64")}`;
          if (b.fit === "cover") {
            // pptxgenjs crops to the frame from the picture's own proportions (its w/h) and the frame (sizing).
            const ratio = (b.src?.height ?? m.height) / (b.src?.width ?? m.width);
            slide.addImage({ data, x: b.x, y: b.y, w: b.w, h: b.w * ratio, sizing: { type: "cover", w: b.w, h: b.h }, objectName: b.name });
          } else if (b.key === "school-logo") {
            // A logo keeps its own proportions inside its square, set against the slide's right edge.
            const w = Math.min(b.w, (b.h * m.width) / m.height);
            const h = (w * m.height) / m.width;
            slide.addImage({ data, x: b.x + b.w - w, y: b.y + (b.h - h) / 2, w, h, objectName: b.name });
          } else slide.addImage({ data, x: b.x, y: b.y, w: b.w, h: b.h, objectName: b.name });
          break;
        }
        case "chart":
          addChart(pptx, slide, b, theme);
          break;
        case "table":
          addTable(slide, b, theme);
          break;
      }
    }
    // No speaker notes in the file (founder, 7 Dec 2026): on a phone they read as clutter under every
    // slide. What to say lives in the defence prep document instead.
  }

  const raw = (await pptx.write({ outputType: "nodebuffer", compression: true })) as Buffer;
  return injectMorph(raw);
}
