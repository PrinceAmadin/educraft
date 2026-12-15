/**
 * Draws a DOT graph as a PNG: Graphviz (compiled to WebAssembly, @viz-js/viz) lays it
 * out as SVG, resvg rasterises it with Tinos, the free typeface with Times New
 * Roman's metrics (assets/fonts, SIL Open Font Licence), so a diagram's lettering
 * matches the report around it. No browser, no system fonts, nothing fetched.
 */
import path from "node:path";
import { cleanDot, DotRejected, figureSize, TOO_WIDE, turnedTopToBottom } from "./diagram-rules";
import { SequenceRejected, sequenceSvg, stickFigure } from "./sequence";

type VizInstance = Awaited<ReturnType<typeof import("@viz-js/viz").instance>>;
let vizPromise: Promise<VizInstance> | null = null;
const viz = () => (vizPromise ??= import("@viz-js/viz").then((m) => m.instance()));

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");
/** Rasterised at this width (or the drawing's own, if narrower ×2), so it stays sharp when printed. */
const RASTER_WIDTH = 1800;

export interface DrawnDiagram {
  png: Uint8Array;
  /** The size it is set at on the page (96-dpi pixels, as docx pictures are sized). */
  width: number;
  height: number;
  /** What it was drawn from, kept so it can be redrawn: DOT, or a sequence diagram's JSON. */
  dot: string;
}

/**
 * A node written with class="actor" becomes a UML stick figure with its name under it.
 * Graphviz has no such shape, so the node's box is taken out of the SVG and the figure
 * is drawn in its place (cleanDot gives actor nodes room for it).
 */
export function drawActors(svg: string): string {
  return svg.replace(/<g id="[^"]*" class="node actor">[\s\S]*?<\/g>/g, (g) => {
    const points = /<polygon[^>]*points="([^"]+)"[^>]*\/>/.exec(g);
    if (!points) return g;
    const xy = points[1].trim().split(/\s+/).map((p) => p.split(",").map(Number));
    const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
    return g.replace(points[0], stickFigure((Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys)));
  });
}

/** Throws DotRejected (with Graphviz's own message) when the DOT cannot be laid out. */
async function layOut(dot: string): Promise<{ svg: string; w: number; h: number }> {
  const result = (await viz()).render(dot, { format: "svg" });
  if (result.status !== "success") {
    const message = result.errors.map((e) => e.message).join(" ").trim() || "Graphviz could not lay it out.";
    throw new DotRejected(message.slice(0, 400));
  }
  const svg = result.output;
  // Graphviz can drop a labelled line between two shapes on one rank with only a warning: the figure would be wrong.
  const lost = result.errors.map((e) => e.message).filter((m) => /\blost\b.*\bedge\b/i.test(m));
  if (lost.length) throw new DotRejected(`${lost.join(" ").slice(0, 300)} Do not put two shapes joined by a labelled line on the same rank.`);
  const w = /<svg[^>]*\bwidth="([\d.]+)pt"/.exec(svg);
  const h = /<svg[^>]*\bheight="([\d.]+)pt"/.exec(svg);
  if (!w || !h) throw new DotRejected("Graphviz returned a drawing with no size.");
  return { svg, w: Number(w[1]), h: Number(h[1]) };
}

export async function drawDot(raw: string): Promise<DrawnDiagram> {
  let dot = cleanDot(raw);
  let laid = await layOut(dot);
  // Far wider than tall: shrunk to the page, its lettering would be unreadable. Lay it out top to bottom.
  const turned = laid.w / laid.h > TOO_WIDE ? turnedTopToBottom(dot) : null;
  if (turned) {
    const again = await layOut(turned).catch(() => null);
    if (again && Math.abs(Math.log(again.w / again.h / 1.4)) < Math.abs(Math.log(laid.w / laid.h / 1.4))) {
      laid = again;
      dot = turned;
    }
  }
  if (laid.w < 10 || laid.h < 10) throw new DotRejected("The drawing came out empty.");
  return { ...(await rasterise(drawActors(laid.svg), laid.w, laid.h)), dot };
}

/** A UML sequence diagram from its recorded participants and messages. Throws DotRejected when it is not one. */
export async function drawSequence(raw: unknown): Promise<DrawnDiagram> {
  try {
    const { svg, width, height } = sequenceSvg(raw);
    return { ...(await rasterise(svg, width, height)), dot: JSON.stringify(raw) };
  } catch (error) {
    throw error instanceof SequenceRejected ? new DotRejected(error.message) : error;
  }
}

async function rasterise(svg: string, naturalW: number, naturalH: number): Promise<{ png: Uint8Array; width: number; height: number }> {
  return { png: await drawnPng(svg, Math.min(RASTER_WIDTH, Math.max(600, Math.round(naturalW * 2.5)))), ...figureSize(naturalW, naturalH) };
}

/** An SVG as a PNG, lettered in Tinos so it matches a report's own text. */
export async function drawnPng(svg: string, width: number): Promise<Uint8Array> {
  const { Resvg } = await import("@resvg/resvg-js");
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    background: "white",
    font: {
      loadSystemFonts: false,
      fontFiles: ["Tinos-Regular.ttf", "Tinos-Bold.ttf", "Tinos-Italic.ttf"].map((f) => path.join(FONT_DIR, f)),
      defaultFontFamily: "Tinos",
      serifFamily: "Tinos",
      sansSerifFamily: "Tinos",
    },
  })
    .render()
    .asPng();
  return new Uint8Array(png);
}
