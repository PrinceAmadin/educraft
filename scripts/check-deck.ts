/**
 * check:deck — the presentation engine against the house standard, with no
 * database and no Claude: the twelve themes, the slide limits, text fitting and
 * splitting, nothing off the slide, and a built fixture deck read back
 * (Morph on every slide, no build animation, native charts, notes, anchors).
 *
 *   npm run check:deck
 *   npm run check:deck -- --out <dir>   also writes the fixture in two themes
 */

import { buildTemplateDeck, SAMPLE } from "../src/lib/presentation/template/build";
import { all, NS, parseXml, PptxPackage } from "../src/lib/presentation/template/package";
import { TEMPLATES } from "../src/lib/presentation/template/registry";
import { SlideShapes } from "../src/lib/presentation/template/shapes";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import {
  ACCENT_MIN_CONTRAST,
  ACCENT_MIN_PANEL_CONTRAST,
  allThemes,
  clientColourTheme,
  contrastRatio,
  customThemeKey,
  deckTheme,
  deckThemeFromHex,
  isThemeKey,
  normalizeHex,
  recommendTheme,
  THEME_KEYS,
  type ThemeKey,
} from "../src/lib/presentation/themes";
import { slideShapeProblems, SLIDE_KINDS, type SlideSpec } from "../src/lib/presentation/slide-types";
import { BODY_FLOOR_PT, layoutDeck, outOfBounds, paginate, textProblems } from "../src/lib/presentation/layout";
import { buildDeckPptx, type DeckMedia } from "../src/lib/presentation/build-pptx";
import { morphReport, withMorph } from "../src/lib/presentation/inject-morph";
import { DECK_FIXTURE, FIXTURE_FIGURE_KEY } from "./fixtures/deck-fixture";
import { hasDeckTab, isStandaloneSlidesOrder } from "../src/lib/presentation/deck-plan";
import { planOverrun, checkDeckRange, contentsFrom, deckEligible, isSlidesOrder, middleBudget, picturesIn, rangeLabel, reportKindFor, spineFor, toSlideSpec, validateDeckPlan } from "../src/lib/presentation/deck-plan";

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

  // ── The client's own colour (8 Dec 2026) ──
  check("#0d9488 reads as 0D9488", normalizeHex("#0d9488") === "0D9488");
  check("three digits widen", normalizeHex("#0d9") === "00DD99");
  check("a colour name is not a hex", normalizeHex("teal") === null && normalizeHex("") === null && normalizeHex(null) === null);
  check("the theme key is custom:RRGGBB", customThemeKey("#0d9488") === "custom:0D9488");
  check("a custom key is a theme key", isThemeKey("custom:0D9488") && !isThemeKey("custom:0d9488") && !isThemeKey("custom:12345") && !isThemeKey("custom:"));
  check("house keys are still theme keys", THEME_KEYS.every((k) => isThemeKey(k)) && !isThemeKey("teal"));
  check("WCAG contrast: black on white is 21", Math.abs(contrastRatio("000000", "FFFFFF") - 21) < 0.01);
  check("WCAG contrast: same colour is 1", Math.abs(contrastRatio("0D9488", "0D9488") - 1) < 0.001);
  // Every awkward client colour still gives a readable deck, in both twins.
  const awkward = ["0D9488", "FFE600", "FFFFFF", "000000", "1B1F3A", "FF00FF", "7F7F7F", "00FF00", "3B9EFF", "8B0000", "F5F5DC"];
  for (const hex of awkward) {
    for (const tone of ["dark", "white"] as const) {
      const t = deckThemeFromHex(hex, tone);
      const tk = t.tokens;
      check(`#${hex} ${tone}: every token a 6-digit hex`, Object.values(tk).every((v) => /^[0-9A-F]{6}$/.test(v)), tk);
      check(`#${hex} ${tone}: accent reads on the slide`, contrastRatio(tk.accent, tk.base) >= ACCENT_MIN_CONTRAST, contrastRatio(tk.accent, tk.base));
      check(`#${hex} ${tone}: accent reads on a card`, contrastRatio(tk.accent, tk.panel) >= ACCENT_MIN_PANEL_CONTRAST, contrastRatio(tk.accent, tk.panel));
      check(`#${hex} ${tone}: text on the accent reads`, contrastRatio(tk.onAccent, tk.accent) >= 3, [tk.onAccent, tk.accent]);
      check(`#${hex} ${tone}: body text reads`, contrastRatio(tk.body, tk.base) >= 4.5 && contrastRatio(tk.heading, tk.base) >= 7, [tk.body, tk.heading, tk.base]);
      check(`#${hex} ${tone}: the same as deckTheme(custom:…)`, JSON.stringify(deckTheme(`custom:${hex}` as ThemeKey, tone).tokens) === JSON.stringify(tk));
    }
  }
  check("a colour that already reads is kept as it is", deckThemeFromHex("0D9488", "white").tokens.accent === "0D9488" || contrastRatio("0D9488", "FFFFFF") < ACCENT_MIN_CONTRAST);
  check("a dark-twin accent keeps its hue (a teal stays teal)", /^[0-9A-F]{6}$/.test(deckThemeFromHex("0D9488", "dark").tokens.accent) && deckThemeFromHex("0D9488", "dark").tokens.accent !== "FFFFFF");
  check("the white twin is on white", deckThemeFromHex("8B0000", "white").tokens.base === "FFFFFF");
  check("the client's colour is picked from their form", clientColourTheme([null, { colorScheme: "blue and white" }, { colorScheme: "#8b0000" }, { colorScheme: "#0d9488" }]) === "custom:8B0000");
  check("no colour on any form means HQ's own pick", clientColourTheme([{}, null, { colorScheme: "" }]) === null);

  // ── Standalone slides orders ──
  check("a slides order with no report of ours is standalone", isStandaloneSlidesOrder("PPT-FYP", null) && isStandaloneSlidesOrder("ppt-pg", undefined));
  check("a linked slides order is not", !isStandaloneSlidesOrder("PPT-FYP", "parent-id"));
  check("a report is not a slides order", !isStandaloneSlidesOrder("FYP-FULL", null));
  check("a standalone slides order shows the Presentation tab", hasDeckTab("PPT-FYP", "design_presentation", null));
  check("so does a linked one, and every report", hasDeckTab("PPT-FYP", "design_presentation", "p") && hasDeckTab("FYP-FULL", "academic_fyp", null));
  check("a paper or a CV does not", !hasDeckTab("PUB", "academic_publication", null) && !hasDeckTab("CV-STD", "career_cv", null));

  // ── Slide limits ──
  check("fixture uses every slide kind", SLIDE_KINDS.every((k) => k === "method" || k === "diagram" || DECK_FIXTURE.some((s) => s.kind === k)));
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
  check("an overfull list keeps what fits beside the lead, then splits the rest evenly", ["4+3", "3+4"].includes(bulletsPages.map((p) => (p.kind === "bullets" ? p.bullets.length : 0)).join("+")), bulletsPages.map((p) => (p.kind === "bullets" ? p.bullets.length : 0)).join("+"));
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
  // A real report title is often long: it must still fit the cover (set as written, not in capitals).
  const longCover = { ...(DECK_FIXTURE[0] as Extract<SlideSpec, { kind: "cover" }>), title: "Mobile Money Adoption and the Performance of Market Traders in Lagos State: A Study of Selected Markets in Ikeja and Oshodi" };
  for (const th of [deckTheme("midnight_gold", "dark"), deckTheme("ink_azure", "white")]) {
    const cover = layoutDeck([longCover], th, sizes)[0];
    check(`${th.name}: a long report title fits the cover`, textProblems(cover).length === 0, textProblems(cover));
    const titleBox = cover.boxes.find((b) => b.type === "text" && b.name === "!!slideTitle");
    check(`${th.name}: a long title is not set in capitals`, titleBox?.type === "text" && !titleBox.upper);
  }
  const laid = layoutDeck(DECK_FIXTURE, deckTheme("graphite_amber", "dark"), sizes);
  const figSlide = laid.find((s) => s.kind === "figure")!;
  const img = figSlide.boxes.find((b) => b.type === "image");
  check("the figure is placed", !!img);
  if (img) check("the figure keeps its shape (contain, not crop)", Math.abs(img.w / img.h - 900 / 500) < 0.01);
  check("every content slide carries the title anchor", laid.filter((s) => !["cover", "closing", "section"].includes(s.kind)).every((s) => s.boxes.some((b) => b.name === "!!slideTitle")));
  // Body text on content slides: captions (italic), the footer (12 pt) and the cover's small print are not body text.
  const bodySizes = laid.flatMap((s) => (["cover", "section", "closing", "process"].includes(s.kind) ? [] : s.boxes.flatMap((b) => (b.type === "text" && b.font === "Calibri" && b.size !== 12 && !b.italic ? [b.size] : []))));
  check(`no body text below ${BODY_FLOOR_PT} pt`, bodySizes.every((x) => x >= BODY_FLOOR_PT), Math.min(...bodySizes));

  // ── Morph placement ──
  const plain = `<p:sld><p:cSld/><p:clrMapOvr/></p:sld>`;
  const once = withMorph(plain);
  check("Morph is inserted before </p:sld>", once.includes("p159:morph") && once.indexOf("p159:morph") < once.indexOf("</p:sld>"));
  check("Morph injection is idempotent", withMorph(once) === once);
  check("build animations are removed", !withMorph(`<p:sld><p:cSld/><p:timing><p:tnLst/></p:timing></p:sld>`).includes("p:timing"));
  const withExt = withMorph(`<p:sld><p:cSld/><p:clrMapOvr/><p:extLst><p:ext/></p:extLst></p:sld>`);
  check("Morph goes before p:extLst", withExt.indexOf("p159:morph") < withExt.indexOf("<p:extLst>"));

  // ── The plan ──
  check("FYP is a project deck", reportKindFor("FYP-FULL") === "PROJECT" && reportKindFor("SEM") === "SEMINAR" && reportKindFor("IT-3M") === "IT");
  check("every report is eligible", deckEligible("FYP-FULL", "academic_fyp") && deckEligible("SEM", "academic_seminar") && deckEligible("COMBO-RS", "academic_fyp_combo") && deckEligible("ENT-PROJ", "academic_termpaper") && deckEligible("THESIS", "academic_fyp"));
  check("papers, slides and CVs are not", !deckEligible("PUB", "academic_publication") && !deckEligible("PPT-FYP", "design_presentation") && !deckEligible("CV", "career_cv"));
  check("a slides order needs a parent", isSlidesOrder("PPT-FYP", "x") && !isSlidesOrder("PPT-FYP", null) && !isSlidesOrder("FYP-FULL", "x"));
  check("range label", rangeLabel({ from: 1, to: 3, of: 5 }) === "Chapters 1 to 3" && rangeLabel({ from: 4, to: 4, of: 5 }) === "Chapter 4" && rangeLabel({ from: 1, to: 5, of: 5 }) === "the whole report");
  check("a single chapter is a valid range", checkDeckRange([1, 2, 3], 5, 2, 2).ok);
  check("an unwritten chapter is refused", !checkDeckRange([1, 2, 3], 5, 1, 4).ok);
  check("a backwards range is refused", !checkDeckRange([1, 2, 3], 5, 3, 1).ok);
  const proposal = spineFor("PROJECT", { from: 1, to: 3, of: 5 }).join(" ");
  check("a Ch1-3 deck closes on what comes next, no results", /expected outcomes/.test(proposal) && !/The results/.test(proposal) && !/conclusion, recommendations/.test(proposal));
  const fullSpine = spineFor("PROJECT", { from: 1, to: 5, of: 5 }).join(" ");
  check("a whole-report deck has results and conclusion", /The results/.test(fullSpine) && /conclusion/.test(fullSpine) && !/expected outcomes/.test(fullSpine));
  check("a Ch4-5 deck starts at the results", !/aim and objectives/.test(spineFor("PROJECT", { from: 4, to: 5, of: 5 }).join(" ")));
  const ug = middleBudget("PROJECT", "UNDERGRADUATE", { from: 1, to: 5, of: 5 });
  check("undergraduate whole deck: 15-20 with cover, contents, closing", ug.min === 12 && ug.max === 17, ug);
  const ms = middleBudget("PROJECT", "MASTERS", { from: 1, to: 5, of: 5 });
  check("master's gets more slides", ms.max > ug.max, ms);
  const part = middleBudget("PROJECT", "UNDERGRADUATE", { from: 1, to: 3, of: 5 });
  check("a partial range gets fewer slides, never under 6", part.max < ug.max && part.min >= 6, part);
  const pics = picturesIn(["text", "[IMAGE: media/image3.png | 800x600]", "Figure 3.1: Block diagram of the system", "more"].join("\n"));
  check("pictures are read with their caption", pics.length === 1 && pics[0].key === "media/image3.png" && pics[0].width === 800 && /Block diagram/.test(pics[0].caption ?? ""), pics);
  check("a cover from Claude is refused", typeof toSlideSpec({ kind: "cover", title: "x" }) === "string");
  check("an unknown kind is refused", typeof toSlideSpec({ kind: "poster" }) === "string");
  const bullets = toSlideSpec({ kind: "bullets", kicker: "Background", title: "The problem", bullets: ["- one", "- two"].join("\n") });
  check("bullets sent as one string are read as a list", typeof bullets !== "string" && bullets.kind === "bullets" && bullets.bullets.length === 2, bullets);
  const source = "Table 4.2 shows 42 respondents (63.5%) agreed and 11.2% disagreed. The mean was 3.84.";
  const sec = { kind: "section", number: "01", title: "Results" };
  const ok = validateDeckPlan({ slides: [sec, sec, sec, { kind: "kpi", kicker: "Results", title: "Headline", stats: [{ value: "63.5%", label: "agreed" }, { value: "3.84", label: "mean" }] }, sec, sec] }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("a plan using the report's numbers passes", ok.problems.length === 0, ok.problems);
  const bad = validateDeckPlan({ slides: [sec, sec, sec, { kind: "kpi", kicker: "Results", title: "Headline", stats: [{ value: "71.4%", label: "agreed" }, { value: "3.84", label: "mean" }] }, sec, sec] }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("an invented number sends the plan back", bad.problems.some((p) => p.includes("71.4")), bad.problems);
  const badLater = validateDeckPlan({ slides: [sec, sec, sec, { kind: "kpi", kicker: "Results", title: "Headline", stats: [{ value: "71.4%", label: "agreed" }, { value: "3.84", label: "mean" }] }, sec, sec] }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 2 });
  check("after two refusals a number fault is kept for the specialist", badLater.problems.length === 0 && badLater.soft.length === 1, badLater);
  const pic = validateDeckPlan({ slides: [sec, sec, sec, sec, sec, { kind: "figure", kicker: "Design", title: "Block diagram", imageKey: "media/image9.png", caption: "Figure 3.1", points: [] }] }, { sourceText: source, pictureKeys: new Set(["media/image3.png"]), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("a picture the report does not have is refused", pic.problems.some((p) => p.includes("media/image9.png")), pic.problems);
  const labelled = validateDeckPlan({ slides: [{ kind: "section", number: "03", title: "Results" }, { kind: "bullets", title: "What we found", bullets: ["one", "two"] }] }, { sourceText: source, pictureKeys: new Set(), budget: { min: 1, max: 10 }, refusalsSoFar: 0 });
  const unlabelled = labelled.slides[1];
  check("a slide with no label takes its section's title", unlabelled?.kind === "bullets" && unlabelled.kicker === "Results", unlabelled);
  const over = (n: number) => validateDeckPlan({ slides: Array.from({ length: n }, (_, i) => ({ kind: "section", number: String(i + 1).padStart(2, "0"), title: `Part ${i + 1}` })) }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("a few slides over the budget are kept", !over(13).problems.some((p) => p.startsWith("Plan ")), over(13).problems);
  check("the overrun allowance is 30%", planOverrun(10) === 3 && planOverrun(17) === 6);
  check("a far longer plan goes back", over(14).problems.some((p) => p.startsWith("Plan 6 to 10")), over(14).problems);
  // Cosmetic slips are repaired, never a reason to send a plan back (EC-00032's three runs, 7 Dec).
  const sloppy = validateDeckPlan(
    {
      slides: [
        sec, sec, sec, sec,
        { kind: "table", kicker: "Results", title: "Model scores", header: ["Model", "Accuracy"], rows: [["LR", "63.5"], ["RF"]], caption: "", sourceTable: "Table 4.2" },
        { kind: "kpi", kicker: "Results", title: "Headline", stats: [{ value: "63.5%", label: "Share of respondents who agreed with every statement in the scale" }, { value: "3.84", label: "mean" }] },
      ],
    },
    { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 },
  );
  check("a table with no caption takes its source table's name", sloppy.problems.length === 0 && sloppy.slides[4]?.kind === "table" && sloppy.slides[4].caption === "Table 4.2", sloppy.problems);
  const kpiFixed = sloppy.slides[5];
  check("a long figure label is cut at a word", kpiFixed?.kind === "kpi" && kpiFixed.stats[0].label.length <= 48 && !kpiFixed.stats[0].label.endsWith(" "), kpiFixed);
  check("a short table row is padded to the header", sloppy.slides[4]?.kind === "table" && sloppy.slides[4].rows[1].length === 2);
  const asText = validateDeckPlan({ slides: JSON.stringify([sec, sec, sec, sec, sec, sec]) }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("a slide list sent as text is read", asText.slides.length === 6 && asText.problems.length === 0, asText.problems);
  const wrapped = validateDeckPlan(JSON.stringify({ slides: [sec, sec, sec, sec, sec, sec] }), { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("a whole reply sent as text is read", wrapped.slides.length === 6, wrapped.problems);
  const few = validateDeckPlan({ slides: [sec] }, { sourceText: source, pictureKeys: new Set(), budget: { min: 6, max: 10 }, refusalsSoFar: 0 });
  check("too few slides are refused", few.problems.some((p) => p.includes("Plan 6 to 10")), few.problems);
  check("contents is built from three or more sections", contentsFrom([{ kind: "section", number: "01", title: "A" }, { kind: "section", number: "02", title: "B" }, { kind: "section", number: "03", title: "C" }])?.kind === "contents" && contentsFrom([{ kind: "section", number: "01", title: "A" }]) === null);

  // ── Built deck ──
  const media = new Map([[FIXTURE_FIGURE_KEY, figure]]);
  const builds: Array<[ThemeKey, "dark" | "white"]> = [["graphite_amber", "dark"], ["midnight_gold", "white"], ["custom:0D9488", "dark"], ["custom:FFE600", "white"]];
  for (const [key, tone] of builds) {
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
      const file = path.join(outDir, `fixture-${key.replace(":", "-")}-${tone}.pptx`);
      fs.writeFileSync(file, buf);
      console.log(`wrote ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
    }
  }
  if (outDir) {
    // The long-title cover, for a look in PowerPoint.
    const theme = deckTheme("ink_azure", "dark");
    const buf = await buildDeckPptx({ slides: layoutDeck([longCover, ...DECK_FIXTURE.slice(1, 3)], theme, sizes), theme, media, title: "Long title", author: "EduCraft" });
    const file = path.join(outDir, "fixture-long-title.pptx");
    fs.writeFileSync(file, buf);
    console.log(`wrote ${file}`);
  }

  await templateChecks(media, outDir);

  console.log(`\ncheck:deck — ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

/** EduCraft's own templates: every slot exists, and a filled deck keeps none of the template's samples. */
async function templateChecks(media: ReadonlyMap<string, { data: Uint8Array; mime: string; width: number; height: number }>, outDir: string | null): Promise<void> {
  for (const tpl of Object.values(TEMPLATES)) {
    const base = await PptxPackage.open(fs.readFileSync(path.join("assets", "deck-templates", tpl.file)));
    const slides = base.slides();
    const missing: string[] = [];
    for (const l of tpl.layouts) {
      const s = new SlideShapes(parseXml(base.text(slides[tpl.index[l.slide] - 1])));
      const ids = [l.title?.id, ...l.photos, ...(l.drop ?? []), ...Object.keys(l.move ?? {}).map(Number), ...Object.values(l.region?.proto ?? {}), l.para?.text, l.para?.head, l.frame?.pic, l.table?.id, l.chart?.id];
      for (const id of ids) {
        if (!id) continue;
        try {
          s.get(id);
        } catch {
          missing.push(`${l.id}:${id}`);
        }
      }
    }
    check(`${tpl.key}: every slot is in the prepared file`, !missing.length, missing);

    const grey = { data: new Uint8Array(await sharp({ create: { width: 1600, height: 1000, channels: 3, background: "#8899aa" } }).jpeg().toBuffer()), mime: "image/jpeg", width: 1600, height: 1000 };
    const extra: SlideSpec[] = [
      { kind: "method", kicker: "x", title: "Random forest", points: [{ heading: "How it works", text: "Many trees vote." }, { heading: "Settings", text: "300 trees, depth three." }], flow: { layers: [{ name: "", boxes: [{ id: "a", label: "Data" }] }, { name: "", boxes: [{ id: "b", label: "Tree 1" }, { id: "c", label: "Tree 2" }] }, { name: "", boxes: [{ id: "d", label: "Vote" }] }], links: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }, { from: "c", to: "d" }] } },
      { kind: "method", kicker: "x", title: "Validation", points: [{ heading: "How it works", text: "Train on all but one case." }, { heading: "Why", text: "The sample is small." }], equation: "LOOCV = (1/n)∑_{i = 1}^{n}s_{i}", source: "Collins et al. (2024)" },
      { kind: "diagram", kicker: "x", title: "System architecture", layers: [{ name: "Client", boxes: [{ id: "u", label: "User" }, { id: "w", label: "Web page" }] }, { name: "Server", boxes: [{ id: "s", label: "Service" }] }], links: [{ from: "u", to: "w" }, { from: "w", to: "s" }], caption: "Two layers" },
    ];
    const specs = [...DECK_FIXTURE.slice(0, -1), ...extra, ...DECK_FIXTURE.slice(-1)];
    for (const [how, photos] of [["with photographs", new Map([["*", [grey]], ["work", [grey, grey, grey, grey]]])], ["without photographs", new Map([["*", [grey]]])]] as const) {
      const deck = await buildTemplateDeck({ template: tpl, slides: specs, media, photos, logo: grey, accent: "1F5FA8", title: "Fixture", author: "EduCraft" });
      const out = await PptxPackage.open(deck.buffer);
      const parts = out.slides();
      const words = parts.flatMap((p) => all(parseXml(out.text(p)), NS.p, "sp").map((sp) => ({ name: all(sp, NS.p, "cNvPr")[0].getAttribute("name") ?? "", text: all(sp, NS.a, "t").map((t) => t.textContent).join("").trim() })));
      check(`${tpl.key} ${how}: no sample words left`, !words.some((w) => SAMPLE.test(w.text) && !/^(Number|Heading|Slide number)/.test(w.name)), words.filter((w) => SAMPLE.test(w.text)));
      check(`${tpl.key} ${how}: no speaker notes`, !out.names().some((n) => n.includes("notesSlide")));
      check(`${tpl.key} ${how}: every link in the file leads somewhere`, parts.every((p) => out.relsOf(p).every((r) => r.external || out.has(r.target))));
      const close = deck.slides.filter((s, i) => ["points", "statement"].includes(s.content.role) && s.family !== "plain" && deck.slides.slice(Math.max(0, i - 3), i).some((b) => b.family === s.family));
      check(`${tpl.key} ${how}: no look comes back within three slides`, !close.length, close.map((s) => s.title));
      check(`${tpl.key} ${how}: nothing set below the reading size`, !deck.notes.some((n) => /below/.test(n)), deck.notes);
      if (outDir) fs.writeFileSync(path.join(outDir, `template-${tpl.key}-${how.replace(/ /g, "-")}.pptx`), deck.buffer);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
