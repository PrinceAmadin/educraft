/**
 * Draws a DOT graph as a PNG: Graphviz (compiled to WebAssembly, @viz-js/viz) lays it
 * out as SVG, resvg rasterises it with Tinos, the free typeface with Times New
 * Roman's metrics (assets/fonts, SIL Open Font Licence), so a diagram's lettering
 * matches the report around it. No browser, no system fonts, nothing fetched.
 */
import path from "node:path";
import { cleanDot, DotRejected, figureSize, TOO_WIDE, turnedTopToBottom } from "./diagram-rules";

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
  dot: string;
}

/** Throws DotRejected (with Graphviz's own message) when the DOT cannot be laid out. */
async function layOut(dot: string): Promise<{ svg: string; w: number; h: number }> {
  const result = (await viz()).render(dot, { format: "svg" });
  if (result.status !== "success") {
    const message = result.errors.map((e) => e.message).join(" ").trim() || "Graphviz could not lay it out.";
    throw new DotRejected(message.slice(0, 400));
  }
  const svg = result.output;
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
  const { svg } = laid;
  const naturalW = laid.w;
  const naturalH = laid.h;
  if (naturalW < 10 || naturalH < 10) throw new DotRejected("The drawing came out empty.");

  const { Resvg } = await import("@resvg/resvg-js");
  const rasterWidth = Math.min(RASTER_WIDTH, Math.max(600, Math.round(naturalW * 2.5)));
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: rasterWidth },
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
  return { png: new Uint8Array(png), ...figureSize(naturalW, naturalH), dot };
}
