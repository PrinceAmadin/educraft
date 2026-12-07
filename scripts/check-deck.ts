/**
 * check:deck — the presentation engine against the house standard, with no
 * database and no Claude: the twelve themes, the slide limits, text fitting and
 * splitting, nothing off the slide, and a built fixture deck read back
 * (Morph on every slide, no build animation, native charts, notes, anchors).
 *
 *   npm run check:deck
 *   npm run check:deck -- --out <dir>   also writes the fixture in two themes
 */

import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { allThemes, deckTheme, recommendTheme, THEME_KEYS } from "../src/lib/presentation/themes";
import { slideShapeProblems, SLIDE_KINDS } from "../src/lib/presentation/slide-types";
import { BODY_FLOOR_PT, layoutDeck, outOfBounds, paginate, textProblems } from "../src/lib/presentation/layout";
import { buildDeckPptx, type DeckMedia } from "../src/lib/presentation/build-pptx";
import { morphReport, withMorph } from "../src/lib/presentation/inject-morph";
import { DECK_FIXTURE, FIXTURE_FIGURE_KEY } from "./fixtures/deck-fixture";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
}

async function figurePng(): Promise<DeckMedia> {
  const { Resvg } = await import("@resvg/resvg-js");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500"><rect width="900" height="500" fill="#fff"/>${[0, 1, 2, 3]
    .map((i) => `<rect x="${40 + i * 220}" y="200" width="160" height="100" fill="none" stroke="#333" stroke-width="4"/>`)
    .join("")}${[0, 1, 2].map((i) => `<line x1="${200 + i * 220}" y1="250" x2="${260 + i * 220}" y2="250" stroke="#333" stroke-width="4"/>`).join("")}</svg>`;
  const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
  return { data: new Uint8Array(png), mime: "image/png", width: 900, height: 500 };
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outDir = outIdx > 0 ? process.argv[outIdx + 1] : null;

  // ── Themes ──
  const themes = allThemes();
  check("twelve themes", themes.length === 12, themes.length);
  for (const th of themes) {
    for (const [k, v] of Object.entries(th.tokens)) check(`${th.name} ${k} is 6-digit hex`, /^[0-9A-F]{6}$/.test(v), v);
    if (th.tone === "white") check(`${th.name} text is dark`, th.tokens.heading === "1A1F28" && th.tokens.body === "4C5663");
    else check(`${th.name} text is light`, th.tokens.heading === "FFFFFF");
  }
  check("finance → Midnight & Gold", recommendTheme("BUSINESS", "Accounting").key === "midnight_gold");
  check("electrical engineering → Ink & Azure", recommendTheme("ENGINEERING", "Electrical/Electronic Engineering").key === "ink_azure");
  check("civil engineering → Charcoal & Crimson", recommendTheme("ENGINEERING", "Civil Engineering").key === "charcoal_crimson");
  check("mechanical → Graphite & Amber", recommendTheme("ENGINEERING", "Mechanical Engineering").key === "graphite_amber");
  check("nursing → Carbon & Emerald", recommendTheme("NURSING", "Nursing Science").key === "carbon_emerald");
  check("law → Charcoal & Crimson", recommendTheme("LAW_DOCTRINAL", "Law").key === "charcoal_crimson");
  check("unknown → Slate & Violet", recommendTheme(null, "Theatre Arts").key === "slate_violet");
  check("default tone is dark", recommendTheme(null, null).tone === "dark");
  check("all theme keys resolve", THEME_KEYS.every((k) => deckTheme(k, "dark").name && deckTheme(k, "white").name));

  // ── Slide limits ──
  check("fixture uses every slide kind", SLIDE_KINDS.every((k) => DECK_FIXTURE.some((s) => s.kind === k)));
  const shapeIssues = DECK_FIXTURE.flatMap((s, i) => slideShapeProblems(s, i + 1));
  check("fixture slides are within the limits", shapeIssues.length === 0, shapeIssues);
  check(
    "a chart whose values do not match its categories is refused",
    slideShapeProblems({ kind: "chart", kicker: "R", title: "T", chartType: "column", categories: ["a", "b"], series: [{ name: "x", values: [1] }], caption: "c" }, 1).length > 0,
  );
  check("a pie chart with two series is refused", slideShapeProblems({ kind: "chart", kicker: "R", title: "T", chartType: "pie", categories: ["a"], series: [{ name: "x", values: [1] }, { name: "y", values: [2] }], caption: "c" }, 1).length > 0);
  check("a 7-column table is refused", slideShapeProblems({ kind: "table", kicker: "R", title: "T", header: ["1", "2", "3", "4", "5", "6", "7"], rows: [["1", "2", "3", "4", "5", "6", "7"]], caption: "c" }, 1).length > 0);
  check("five KPI figures are refused", slideShapeProblems({ kind: "kpi", kicker: "R", title: "T", stats: Array.from({ length: 5 }, () => ({ value: "1", label: "x" })) }, 1).length > 0);

  // ── Pagination ──
  const pages = paginate(DECK_FIXTURE);
  const bulletsPages = pages.filter((p) => p.kind === "bullets" && /^The problem/.test(p.title));
  check("an overfull list is split onto a continuation slide", bulletsPages.length >= 2, bulletsPages.length);
  check("the continuation is titled (continued)", bulletsPages.slice(1).every((p) => p.kind === "bullets" && p.title.endsWith("(continued)")));
  check("the lead stays on the first slide only", bulletsPages.slice(1).every((p) => p.kind === "bullets" && !p.lead));
  check("no point is lost in the split", bulletsPages.reduce((n, p) => n + (p.kind === "bullets" ? p.bullets.length : 0), 0) === 7);
  const tablePages = pages.filter((p) => p.kind === "table");
  check("a 10-row table is split evenly (5 + 5)", tablePages.length === 2 && tablePages.every((p) => p.kind === "table" && p.rows.length === 5));
  check("an overfull list is split evenly (4 + 3)", bulletsPages.map((p) => (p.kind === "bullets" ? p.bullets.length : 0)).join("+") === "4+3");
  check("pagination is stable", JSON.stringify(paginate(pages)) === JSON.stringify(pages));

  // ── Layout across all twelve themes ──
  const figure = await figurePng();
  const sizes = new Map([[FIXTURE_FIGURE_KEY, { width: figure.width, height: figure.height }]]);
  for (const th of themes) {
    const laid = layoutDeck(DECK_FIXTURE, th, sizes);
    check(`${th.name}: one laid slide per page`, laid.length === pages.length);
    for (const s of laid) {
      const oob = outOfBounds(s);
      check(`${th.name} slide ${s.index} (${s.kind}) stays inside the margins`, oob.length === 0, oob.map((b) => `${b.type} @ ${b.x.toFixed(2)},${b.y.toFixed(2)} ${b.w.toFixed(2)}x${b.h.toFixed(2)}`));
      const tp = textProblems(s);
      check(`${th.name} slide ${s.index} (${s.kind}) text fits`, tp.length === 0, tp);
    }
  }
  const laid = layoutDeck(DECK_FIXTURE, deckTheme("graphite_amber", "dark"), sizes);
  const figSlide = laid.find((s) => s.kind === "figure")!;
  const img = figSlide.boxes.find((b) => b.type === "image");
  check("the figure is placed", !!img);
  if (img) check("the figure keeps its shape (contain, not crop)", Math.abs(img.w / img.h - 900 / 500) < 0.01);
  check("every content slide carries the title anchor", laid.filter((s) => !["cover", "closing", "section"].includes(s.kind)).every((s) => s.boxes.some((b) => b.name === "!!slideTitle")));
  const bodySizes = laid.flatMap((s) => s.boxes.flatMap((b) => (b.type === "text" && b.font === "Calibri" && b.size !== 12 ? [b.size] : [])));
  check(`no body text below ${BODY_FLOOR_PT} pt`, bodySizes.every((x) => x >= BODY_FLOOR_PT), Math.min(...bodySizes));

  // ── Morph placement ──
  const plain = `<p:sld><p:cSld/><p:clrMapOvr/></p:sld>`;
  const once = withMorph(plain);
  check("Morph is inserted before </p:sld>", once.includes("p159:morph") && once.indexOf("p159:morph") < once.indexOf("</p:sld>"));
  check("Morph injection is idempotent", withMorph(once) === once);
  check("build animations are removed", !withMorph(`<p:sld><p:cSld/><p:timing><p:tnLst/></p:timing></p:sld>`).includes("p:timing"));
  const withExt = withMorph(`<p:sld><p:cSld/><p:clrMapOvr/><p:extLst><p:ext/></p:extLst></p:sld>`);
  check("Morph goes before p:extLst", withExt.indexOf("p159:morph") < withExt.indexOf("<p:extLst>"));

  // ── Built deck ──
  const media = new Map([[FIXTURE_FIGURE_KEY, figure]]);
  for (const [key, tone] of [["graphite_amber", "dark"], ["midnight_gold", "white"]] as const) {
    const theme = deckTheme(key, tone);
    const slides = layoutDeck(DECK_FIXTURE, theme, sizes);
    const buf = await buildDeckPptx({ slides, theme, media, title: "Fixture deck", author: "EduCraft" });
    const morph = await morphReport(buf);
    check(`${theme.name}: slide count`, morph.slides === pages.length, morph);
    check(`${theme.name}: Morph on every slide`, morph.withMorph === morph.slides, morph);
    check(`${theme.name}: no build animation`, morph.withTiming === 0, morph);
    const zip = await JSZip.loadAsync(buf);
    const files = Object.keys(zip.files);
    check(`${theme.name}: native charts`, files.filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f)).length === 2, files.filter((f) => f.includes("chart")));
    check(`${theme.name}: speaker notes written`, files.some((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f)));
    const s3 = await zip.file("ppt/slides/slide4.xml")!.async("string");
    check(`${theme.name}: Morph anchors named`, s3.includes('name="!!slideTitle"') && s3.includes('name="!!kickerBar"'));
    check(`${theme.name}: Arial and Calibri only`, !/typeface="(?!Arial|Calibri)[^"+]/.test(s3), s3.match(/typeface="[^"]+"/g));
    const pres = await zip.file("ppt/presentation.xml")!.async("string");
    check(`${theme.name}: 13.333 × 7.5 in`, pres.includes('cx="12192000"') && pres.includes('cy="6858000"'), pres.match(/<p:sldSz[^>]*>/)?.[0]);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, `fixture-${key}-${tone}.pptx`);
      fs.writeFileSync(file, buf);
      console.log(`wrote ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
    }
  }

  console.log(`\ncheck:deck — ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
