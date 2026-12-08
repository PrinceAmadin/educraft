/**
 * The publication format profile, against the founder's own §3.11
 * (`DATA/QUALITY CHECK SYSTEM/EDUCRAFT_STRUCTURAL_QUALITY_v1.1`) and his two calls of 26 Nov 2026.
 *
 * No database, no Word, no Claude. The load-bearing group is the last one: the two formats that
 * already shipped must come out of the profile exactly as the constants they were built from say,
 * or threading the profile through the assembly would change an existing report.
 *
 *   npm run check:publication
 */

import { isFinishedWork } from "../src/lib/deliverables";
import { finalAwaitingRelease } from "../src/lib/pipeline";
import {
  COLUMN_GAP,
  ENGINEERING_PROFILE,
  FORMAT_PROFILES,
  FORMAT_PROFILE_IDS,
  FORMAT_PROFILE_TEXT,
  FYP_PROFILE,
  PUBLICATION_COLUMN_WIDTH,
  PUBLICATION_MARGIN,
  PUBLICATION_PROFILE,
  PUBLICATION_TEXT_WIDTH,
  allowedSizes,
  equationCellWidth,
  equationNumberCellWidth,
  equationNumberText,
  equationReference,
  formatProfileFor,
} from "../src/lib/assembly/format-profile";
import { Packer } from "docx";
import JSZip from "jszip";

import {
  JOURNAL_LAYOUT,
  MAX_COLUMN_TABLE_COLUMNS,
  buildPublicationDocument,
  figureSpansPage,
  fitsInColumn,
  journalAuthors,
  journalCitations,
  journalReference,
} from "../src/lib/assembly/assemble-publication";
import { AssemblyError } from "../src/lib/assembly/errors";
import {
  defaultParagraphStyle,
  defaultParagraphStyleXml,
  finalizeDocx,
} from "../src/lib/assembly/finalize-docx";
import { HOUSE_HEADINGS } from "../src/lib/law/nalt";
import {
  LAYER_TOTALS,
  MAX_FAILURES,
  PASS_MARK,
  QUALITY_TOTAL,
} from "../src/lib/quality/score";
import {
  readDocxParts,
  runFormattingChecks,
} from "../src/lib/quality/formatting-checks";
import { packReport } from "../src/lib/assembly/assemble";
import { assemblyInput } from "./fixtures/assembly-fixture";
import { publicationInput } from "./fixtures/publication-fixture";

import {
  DOUBLE,
  FONT_NAME,
  FOOTNOTE_SIZE,
  FYP_STYLE_DEFAULTS,
  PAGE,
  SINGLE,
  SIZE,
  TEXT_WIDTH,
} from "../src/lib/assembly/styles";
import { intakeBasePrice } from "../src/lib/chapter-pricing";
import {
  MAX_PAPERS,
  PAPER_SHARES,
  PUBLICATION_PRICING_TEXT,
  isPublicationService,
  normalizePaperCount,
  paperCountLabel,
  paperPrice,
  publicationBreakdown,
} from "../src/lib/publication-pricing";
import { RETIRED_SERVICE_CODES, SERVICE_CATALOGUE } from "../prisma/catalogue";

const PUB_SERVICE = SERVICE_CATALOGUE.find((s) => s.serviceCode === "PUB");
const RETIRED = RETIRED_SERVICE_CODES as readonly string[];
if (!PUB_SERVICE)
  throw new Error("the PUB service is not in prisma/catalogue.ts");
const PUB_FIRST_PAPER = PUB_SERVICE.basePrice;
const PUB_VARIANT_NAME = PUB_SERVICE.variants?.[0]?.name ?? "";
const PUB_OUTSIDE_PREMIUM = PUB_SERVICE.variants?.[0]?.priceAddon ?? 0;

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail: unknown = "") {
  if (ok) passed++;
  else
    failures.push(
      `${label}${detail !== "" ? ` — ${JSON.stringify(detail)}` : ""}`,
    );
}

// ─── §3.11's own numbers ─────────────────────────────────────────────────────

check(
  "US Letter, 8.5 x 11 inches, in twips",
  PUBLICATION_PROFILE.page.size.width === 12240 &&
    PUBLICATION_PROFILE.page.size.height === 15840,
  PUBLICATION_PROFILE.page.size,
);
check(
  "0.70 inch margins on all four sides",
  PUBLICATION_MARGIN === 1008 &&
    ["top", "bottom", "left", "right"].every(
      (k) => PUBLICATION_PROFILE.page.margin[k] === 1008,
    ),
  PUBLICATION_PROFILE.page.margin,
);
check(
  "the text width follows from them",
  PUBLICATION_TEXT_WIDTH === 12240 - 2 * 1008 &&
    PUBLICATION_PROFILE.textWidth === PUBLICATION_TEXT_WIDTH,
  PUBLICATION_TEXT_WIDTH,
);
check(
  "two equal columns with a 0.25 inch gap",
  PUBLICATION_PROFILE.columns?.count === 2 &&
    COLUMN_GAP === 360 &&
    PUBLICATION_PROFILE.columns?.space === 360,
);
check(
  "each column is half of what is left after the gap",
  PUBLICATION_COLUMN_WIDTH === (PUBLICATION_TEXT_WIDTH - COLUMN_GAP) / 2 &&
    PUBLICATION_COLUMN_WIDTH === 4932,
  PUBLICATION_COLUMN_WIDTH,
);
check(
  "the two columns and the gap fill the text width exactly",
  2 * PUBLICATION_COLUMN_WIDTH + COLUMN_GAP === PUBLICATION_TEXT_WIDTH,
);

check(
  "body 10pt, title 14pt, captions and affiliation 9pt (half-points)",
  PUBLICATION_PROFILE.size === 20 &&
    PUBLICATION_PROFILE.titleSize === 28 &&
    PUBLICATION_PROFILE.captionSize === 18 &&
    PUBLICATION_PROFILE.affiliationSize === 18,
);
check(
  "single spaced, nothing before or after",
  PUBLICATION_PROFILE.spacing === SINGLE &&
    PUBLICATION_PROFILE.spacing.line === 240 &&
    PUBLICATION_PROFILE.spacing.before === 0 &&
    PUBLICATION_PROFILE.spacing.after === 0,
);
check(
  "Times New Roman, like every other EduCraft document",
  PUBLICATION_PROFILE.font === FONT_NAME,
);
check("three-line tables only", PUBLICATION_PROFILE.threeLineTables);
check(
  "no preliminary pages: a journal supplies its own front matter",
  PUBLICATION_PROFILE.prelims === false,
);
check(
  "Roman-and-letter headings (I. INTRODUCTION, A. Theoretical basis)",
  PUBLICATION_PROFILE.headingNumbering === "roman-letter" &&
    FYP_PROFILE.headingNumbering === "none",
);

// ─── The equation-numbering exception ────────────────────────────────────────

check(
  "a publication's equation numbers carry parentheses and run 1..N",
  (() => {
    const p = PUBLICATION_PROFILE.equationNumbers;
    return (
      p.parenthesised &&
      !p.perChapter &&
      equationNumberText(PUBLICATION_PROFILE, 3, 1) === "(1)" &&
      equationNumberText(PUBLICATION_PROFILE, 4, 7) === "(7)"
    );
  })(),
  equationNumberText(PUBLICATION_PROFILE, 3, 1),
);
check(
  "a report's do neither, and restart each chapter",
  (() => {
    const p = FYP_PROFILE.equationNumbers;
    return (
      !p.parenthesised &&
      p.perChapter &&
      equationNumberText(FYP_PROFILE, 3, 1) === "3.1" &&
      equationNumberText(FYP_PROFILE, 4, 2) === "4.2"
    );
  })(),
  equationNumberText(FYP_PROFILE, 3, 1),
);
check(
  "the prose reference follows the same rule",
  equationReference(FYP_PROFILE, 3, 1) === "Equation 3.1" &&
    equationReference(PUBLICATION_PROFILE, 3, 1) === "Eq. (1)",
);
check(
  "the exception is written down where a reader will find it",
  /documented exception/i.test(FORMAT_PROFILE_TEXT.equationException) &&
    /parentheses/i.test(FORMAT_PROFILE_TEXT.equationException),
);
check(
  "so is the page-inheritance trap, which is the riskiest part of a two-column paper",
  /do NOT inherit/.test(FORMAT_PROFILE_TEXT.pageInheritance) &&
    /every section/i.test(FORMAT_PROFILE_TEXT.pageInheritance),
);

// ─── An equation has to fit the COLUMN, not the page ─────────────────────────

check(
  "a report's equation table fills the text width",
  equationCellWidth(FYP_PROFILE) + equationNumberCellWidth(FYP_PROFILE) ===
    TEXT_WIDTH,
  [equationCellWidth(FYP_PROFILE), equationNumberCellWidth(FYP_PROFILE)],
);
check(
  "a publication's fills one column, which is far narrower",
  equationCellWidth(PUBLICATION_PROFILE) +
    equationNumberCellWidth(PUBLICATION_PROFILE) ===
    PUBLICATION_COLUMN_WIDTH &&
    equationCellWidth(PUBLICATION_PROFILE) < equationCellWidth(FYP_PROFILE),
);
check(
  "...which is the whole point: the page's width would overflow the column",
  PUBLICATION_TEXT_WIDTH > PUBLICATION_COLUMN_WIDTH * 2 - 1,
);
check(
  "the equation cell is the wider of the two in both formats",
  equationCellWidth(FYP_PROFILE) > equationNumberCellWidth(FYP_PROFILE) &&
    equationCellWidth(PUBLICATION_PROFILE) >
      equationNumberCellWidth(PUBLICATION_PROFILE),
);

// ─── The gate's size allow-set ───────────────────────────────────────────────

check(
  "a report allows one body size, and the footnote size only with footnotes",
  JSON.stringify(allowedSizes(FYP_PROFILE)) === JSON.stringify([SIZE]) &&
    JSON.stringify(allowedSizes(FYP_PROFILE, { footnotes: true })) ===
      JSON.stringify([FOOTNOTE_SIZE, SIZE]),
);
check(
  "a publication allows its three sizes",
  JSON.stringify(allowedSizes(PUBLICATION_PROFILE)) ===
    JSON.stringify([18, 20, 28]),
  allowedSizes(PUBLICATION_PROFILE),
);
check(
  "a publication's 10pt body collides with the footnote size, so footnotes must never be allowed in one",
  PUBLICATION_PROFILE.size === FOOTNOTE_SIZE &&
    allowedSizes(PUBLICATION_PROFILE, { footnotes: true }).length ===
      allowedSizes(PUBLICATION_PROFILE).length,
  { body: PUBLICATION_PROFILE.size, footnote: FOOTNOTE_SIZE },
);

// ─── Which profile a document gets ───────────────────────────────────────────

check(
  "a publication is picked by its own axis, not by a department",
  formatProfileFor({ documentFormat: "PUBLICATION" }) === PUBLICATION_PROFILE &&
    formatProfileFor({ section: "NURSING", documentFormat: "PUBLICATION" }) ===
      PUBLICATION_PROFILE,
);
check(
  "...in every department, which is why it cannot come from the section",
  ["ENGINEERING", "NURSING", "HUMANITIES", "LAW_DOCTRINAL", null].every(
    (section) =>
      formatProfileFor({ section, documentFormat: "PUBLICATION" }) ===
      PUBLICATION_PROFILE,
  ),
);
check(
  "an engineering report keeps its three-line tables",
  formatProfileFor({ section: "ENGINEERING" }) === ENGINEERING_PROFILE &&
    ENGINEERING_PROFILE.threeLineTables,
);
check(
  "every other report gets the standard format",
  ["NURSING", "BUSINESS", "HUMANITIES", null, undefined].every(
    (section) => formatProfileFor({ section }) === FYP_PROFILE,
  ),
);
check(
  "every id has a profile and every profile has its own id",
  FORMAT_PROFILE_IDS.every((id) => FORMAT_PROFILES[id]?.id === id) &&
    Object.keys(FORMAT_PROFILES).length === FORMAT_PROFILE_IDS.length,
);

// ─── The load-bearing group: the shipped formats are UNMOVED ─────────────────
//
// Everything above describes a document EduCraft has never built. These assert that the two it has
// built come out of the profile exactly as the constants they were built from say. If one of these
// fails, threading the profile through the assembly would silently change a real report.

check(
  "the standard profile IS the shipped constants, not a copy of their values",
  FYP_PROFILE.size === SIZE &&
    FYP_PROFILE.font === FONT_NAME &&
    FYP_PROFILE.spacing === DOUBLE &&
    FYP_PROFILE.page === PAGE &&
    FYP_PROFILE.textWidth === TEXT_WIDTH &&
    FYP_PROFILE.footnoteSize === FOOTNOTE_SIZE,
);
check(
  "12pt double spaced on A4 with 1 inch margins, as every report has been",
  FYP_PROFILE.size === 24 &&
    FYP_PROFILE.spacing.line === 480 &&
    FYP_PROFILE.page.size.width === 11906 &&
    FYP_PROFILE.page.margin.left === 1440,
);
check(
  "one column, preliminary pages, no three-line tables",
  FYP_PROFILE.columns === null &&
    FYP_PROFILE.prelims &&
    !FYP_PROFILE.threeLineTables,
);
// Not a transcription of the house rules but the house rules themselves: `HOUSE_HEADINGS` is what
// the gate reads for every non-NALT report, so a report's format cannot disagree with its gate.
check(
  "the house heading rules themselves, not a copy of them",
  FYP_PROFILE.headings === HOUSE_HEADINGS,
);
check(
  "centred capitals, Title Case, sentence case",
  JSON.stringify(FYP_PROFILE.headings) ===
    JSON.stringify({ h1: "upper", h2: "title", h3: "sentence" }),
);
// A paper's major headings are capitals (I. INTRODUCTION) and its lettered subheads Title Case
// (A. Theoretical basis) — which is NALT's shape, arrived at independently, so assert the values.
check(
  "a paper: capitals for the major headings, Title Case for the lettered subheads",
  JSON.stringify(PUBLICATION_PROFILE.headings) ===
    JSON.stringify({ h1: "upper", h2: "upper", h3: "title" }),
);
check(
  "the engineering profile differs from the standard in exactly one thing",
  (() => {
    const differing = (
      Object.keys(FYP_PROFILE) as (keyof typeof FYP_PROFILE)[]
    ).filter(
      (k) =>
        JSON.stringify(FYP_PROFILE[k]) !==
        JSON.stringify(ENGINEERING_PROFILE[k]),
    );
    return (
      differing.length === 2 &&
      differing.includes("id") &&
      differing.includes("threeLineTables")
    );
  })(),
  (Object.keys(FYP_PROFILE) as (keyof typeof FYP_PROFILE)[]).filter(
    (k) =>
      JSON.stringify(FYP_PROFILE[k]) !== JSON.stringify(ENGINEERING_PROFILE[k]),
  ),
);
check(
  "a report's equation widths are the integers the assembly already uses",
  equationCellWidth(FYP_PROFILE) === Math.round(TEXT_WIDTH * 0.85) &&
    equationCellWidth(ENGINEERING_PROFILE) === Math.round(TEXT_WIDTH * 0.85),
);

// ─── The pricing ladder, against the founder's own figures ───────────────────
//
// The founder's words, 26 Nov 2026: "for report we write, the pricing should be,
// 20K for first paper, 17k for 2nd paper, 15k for 3rd paper, while 13k for
// fourth paper, while for those we didn't write, add increment of 5K".
// These assertions are those four numbers and that one increment. The shares in
// `publication-pricing.ts` must reproduce them from the live `PUB` base price,
// so a price the founder changes on Settings > Services moves the whole ladder.

const FIRST = PUB_FIRST_PAPER; // the PUB service's basePrice in prisma/catalogue.ts
const PREMIUM = PUB_OUTSIDE_PREMIUM; // its variant's priceAddon

check(
  "the catalogue's PUB first paper is the founder's N20,000",
  FIRST === 20_000,
  FIRST,
);
check(
  "its one variant is the outside-report premium at N5,000 per paper",
  PREMIUM === 5_000,
  PREMIUM,
);
check(
  "the variant is named exactly as the pricing module expects, so the premium is applied per paper",
  PUB_VARIANT_NAME === PUBLICATION_PRICING_TEXT.outsideReportVariant,
  [PUB_VARIANT_NAME, PUBLICATION_PRICING_TEXT.outsideReportVariant],
);
check(
  "the premium must never read as a data-analysis option, which would change what the client is asked for",
  !/data analysis/i.test(PUB_VARIANT_NAME),
  PUB_VARIANT_NAME,
);

const ours = [1, 2, 3, 4].map((n) => paperPrice(n, FIRST, 0));
check(
  "a report EduCraft wrote: 20,000 / 17,000 / 15,000 / 13,000",
  JSON.stringify(ours) === JSON.stringify([20_000, 17_000, 15_000, 13_000]),
  ours,
);
const outside = [1, 2, 3, 4].map((n) => paperPrice(n, FIRST, PREMIUM));
check(
  "a report EduCraft did not write: each rung plus 5,000",
  JSON.stringify(outside) === JSON.stringify([25_000, 22_000, 20_000, 18_000]),
  outside,
);
check(
  "the premium is the only difference, at every rung",
  ours.every((v, i) => outside[i] - v === PREMIUM),
);

check(
  "every rung is cheaper than the one before it",
  ours.every((v, i) => i === 0 || v < ours[i - 1]),
  ours,
);
check(
  "the first paper is the full price, and nothing is free",
  PAPER_SHARES[0].percent === 100 && PAPER_SHARES.every((s) => s.percent > 0),
);
check(
  "the shares are the ladder, so the base price drives it",
  (() => {
    // Double the first paper's price and every rung doubles with it.
    const doubled = [1, 2, 3, 4].map((n) => paperPrice(n, FIRST * 2, 0));
    return JSON.stringify(doubled) === JSON.stringify(ours.map((v) => v * 2));
  })(),
);

check(
  "a fifth paper holds the last rung rather than walking the price down",
  paperPrice(5, FIRST, 0) === 13_000 && paperPrice(6, FIRST, 0) === 13_000,
);
check(
  "the paper count is clamped to 1..MAX_PAPERS",
  normalizePaperCount(0) === 1 &&
    normalizePaperCount(-3) === 1 &&
    normalizePaperCount(99) === MAX_PAPERS &&
    normalizePaperCount(2.7) === 2,
);
check(
  "a missing or broken count is one paper, never zero",
  normalizePaperCount(undefined) === 1 &&
    normalizePaperCount(null) === 1 &&
    normalizePaperCount(Number.NaN) === 1,
);

check(
  "three papers from our own report total 52,000",
  publicationBreakdown(3, FIRST, 0).total === 52_000,
  publicationBreakdown(3, FIRST, 0).total,
);
check(
  "three papers from an outside report total 67,000",
  publicationBreakdown(3, FIRST, PREMIUM).total === 67_000,
  publicationBreakdown(3, FIRST, PREMIUM).total,
);
check(
  "one paper is just the first rung",
  publicationBreakdown(1, FIRST, 0).total === 20_000 &&
    publicationBreakdown(1, FIRST, PREMIUM).total === 25_000,
);
check(
  "the total is its lines added up, every time",
  [1, 2, 3, 4, 5, 6].every((n) => {
    const b = publicationBreakdown(n, FIRST, PREMIUM);
    return (
      b.lines.length === n &&
      b.total === b.lines.reduce((s, l) => s + l.amount, 0)
    );
  }),
);
check(
  "each line shows the rung and the premium separately, so the client sees what the premium is for",
  (() => {
    const b = publicationBreakdown(2, FIRST, PREMIUM);
    return (
      b.lines.every((l) => l.amount === l.ladderAmount + l.premium) &&
      b.lines[1].ladderAmount === 17_000 &&
      b.lines[1].premium === 5_000
    );
  })(),
);
check(
  "'one more paper' is quoted at the next rung, and stops at the cap",
  publicationBreakdown(1, FIRST, 0).nextPaperAmount === 17_000 &&
    publicationBreakdown(MAX_PAPERS, FIRST, 0).nextPaperAmount === null,
);
check(
  "the label counts papers in plain English",
  paperCountLabel(1) === "1 paper" && paperCountLabel(3) === "3 papers",
);

// `intakeBasePrice` is the one function the intake form, the Paystack checkout,
// the submit path, the coupon quote and the reprice dialog all call. If it and
// the breakdown ever disagree, the price shown is not the price charged.
check(
  "intakeBasePrice prices a publication order by the ladder, not base + addon",
  (() => {
    const shown = publicationBreakdown(3, FIRST, PREMIUM).total;
    const charged = intakeBasePrice({
      serviceCode: "PUB",
      basePrice: FIRST,
      variantAddon: PREMIUM,
      papers: 3,
    });
    return shown === charged && charged === 67_000;
  })(),
  intakeBasePrice({
    serviceCode: "PUB",
    basePrice: FIRST,
    variantAddon: PREMIUM,
    papers: 3,
  }),
);
check(
  "the variant addon is applied PER PAPER, so it can never be added just once",
  intakeBasePrice({
    serviceCode: "PUB",
    basePrice: FIRST,
    variantAddon: PREMIUM,
    papers: 3,
  }) -
    intakeBasePrice({
      serviceCode: "PUB",
      basePrice: FIRST,
      variantAddon: 0,
      papers: 3,
    }) ===
    3 * PREMIUM,
);
check(
  "a publication order with no paper count is priced as one paper, never as zero",
  intakeBasePrice({ serviceCode: "PUB", basePrice: FIRST, variantAddon: 0 }) ===
    20_000,
);
check(
  "every other service is priced exactly as before: base plus the option",
  (() => {
    const full = intakeBasePrice({
      serviceCode: "FYP-FULL",
      basePrice: 70_000,
      variantAddon: 20_000,
    });
    const thesis = intakeBasePrice({
      serviceCode: "THESIS",
      basePrice: 120_000,
      variantAddon: 40_000,
    });
    const chapters = intakeBasePrice({
      serviceCode: "FYP-CHAPTERS",
      basePrice: 70_000,
      variantAddon: 0,
      chapters: [1, 2],
    });
    // A stray `papers` on a non-publication order changes nothing.
    const ignored = intakeBasePrice({
      serviceCode: "FYP-FULL",
      basePrice: 70_000,
      variantAddon: 20_000,
      papers: 4,
    });
    return (
      full === 90_000 &&
      thesis === 160_000 &&
      chapters === 21_000 &&
      ignored === 90_000
    );
  })(),
);
check(
  "only PUB takes the publication path",
  isPublicationService("PUB") &&
    !isPublicationService("FYP-FULL") &&
    !isPublicationService("THESIS") &&
    !isPublicationService("PUB-X"),
);

// ─── The two lists deliberately overlap, and that nearly undid a decision ────
//
// A retired code keeps its catalogue entry (its prices are history, and existing
// projects point at it), so the two lists overlap on purpose. The sync's
// catalogue loop sets `isActive: true` on everything it writes, which meant the
// twelve services the founder retired on 26 Nov 2026 would have come back to
// life on the very next `--apply`. These assertions hold the data side of the
// fix: the services EduCraft sells must not be in the retired list at all.

check(
  "the publication service EduCraft sells is not in the retired list",
  !RETIRED.includes("PUB"),
);
check(
  "nor is anything else the business is specialising on",
  [
    "FYP-FULL",
    "FYP-PROP",
    "FYP-CHAPTERS",
    "FYP-CH4",
    "THESIS",
    "SEM",
    "BIZ-PROP",
    "PPT-FYP",
    "PPT-PG",
  ].every((c) => !RETIRED.includes(c)),
  [
    "FYP-FULL",
    "FYP-PROP",
    "FYP-CHAPTERS",
    "FYP-CH4",
    "THESIS",
    "SEM",
    "BIZ-PROP",
    "PPT-FYP",
    "PPT-PG",
  ].filter((c) => RETIRED.includes(c)),
);
check(
  "every retired code is named once",
  new Set(RETIRED).size === RETIRED.length,
);
check(
  "the overlap is exactly the twelve services retired on 26 Nov 2026 and the eight of 8 Dec 2026 (combos, PPT-FULL, ENT-PROJ), so a live service cannot be retired by accident",
  (() => {
    const overlap = SERVICE_CATALOGUE.filter((s) =>
      RETIRED.includes(s.serviceCode),
    )
      .map((s) => s.serviceCode)
      .sort();
    const expected = [
      "ASSIGN",
      "CASE",
      "COMBO-PFRS",
      "COMBO-PR",
      "COMBO-PR-DA",
      "COMBO-PRDS",
      "COMBO-RS",
      "COMBO-RS-DA",
      "EDIT-IT",
      "ENT-PROJ",
      "ESSAY",
      "IT-3M",
      "IT-6M",
      "IT-PPT",
      "LTR-APP",
      "LTR-FORM",
      "LTR-INF",
      "MINI",
      "PPT-FULL",
      "TERM",
    ];
    return JSON.stringify(overlap) === JSON.stringify(expected);
  })(),
  SERVICE_CATALOGUE.filter((s) => RETIRED.includes(s.serviceCode))
    .map((s) => s.serviceCode)
    .sort(),
);

// What the client is told, and what EduCraft does not promise.
check(
  "the manuscript-only limit is written down where a reader will find it",
  /does not submit it for you/i.test(PUBLICATION_PRICING_TEXT.manuscriptOnly) &&
    /cannot promise/i.test(PUBLICATION_PRICING_TEXT.manuscriptOnly),
);
check(
  "the PDF figure limit is stated honestly rather than implied",
  /cannot be lifted out of a PDF/i.test(PUBLICATION_PRICING_TEXT.sourceFormat),
);
// The house rule, not a stricter one of my own: `check:client-copy` owns the
// list and now scans `publication-pricing.ts` itself. This asserts the two
// words a publication order is most likely to leak.
check(
  "no client-facing sentence here mentions AI or Claude",
  (() => {
    const banned = /\bAI\b|\b(claude|anthropic)\b/i;
    return Object.values(PUBLICATION_PRICING_TEXT).every(
      (s) => !banned.test(s),
    );
  })(),
);

// `styles.ts` declares the FYP figures its styles need separately, so the dependency stays one way
// (format-profile reads styles, never the reverse). Both are built from the same constants, and
// these assertions are what stops them drifting if one is ever edited alone.
for (const field of [
  "font",
  "size",
  "captionSize",
  "footnoteSize",
  "textWidth",
] as const) {
  check(
    `styles.ts's own FYP default for ${field} is the same as FYP_PROFILE's`,
    FYP_STYLE_DEFAULTS[field] === FYP_PROFILE[field],
    `${String(FYP_STYLE_DEFAULTS[field])} vs ${String(FYP_PROFILE[field])}`,
  );
}
check(
  "styles.ts's own FYP line spacing is the same as FYP_PROFILE's",
  FYP_STYLE_DEFAULTS.spacing.line === FYP_PROFILE.spacing.line,
);

// ── The paper as a Word document ────────────────────────────────────────────
// Everything above is arithmetic. This group builds the fixture paper for real and reads its own
// XML back, the way check:assembly reads a report back - because the layout decisions that matter
// (two real columns, one page size on EVERY section, running numbering, a float across the page)
// are only observable in the finished document.
void (async () => {
  const { doc, report } = buildPublicationDocument(publicationInput());
  const buffer = await finalizeDocx(
    await Packer.toBuffer(doc),
    PUBLICATION_PROFILE,
  );
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file("word/document.xml")!.async("string");
  const styles = await zip.file("word/styles.xml")!.async("string");

  const sectPrs = xml.match(/<w:sectPr[\s\S]*?<\/w:sectPr>/g) ?? [];
  const pageSizes = new Set(
    sectPrs.map((sp) => /<w:pgSz[^>]*\/>/.exec(sp)?.[0] ?? "none"),
  );
  const margins = new Set(
    sectPrs.map((sp) => /<w:pgMar[^>]*\/>/.exec(sp)?.[0] ?? "none"),
  );

  check(
    "the paper is built as several sections",
    sectPrs.length >= 3,
    `${sectPrs.length}`,
  );
  // The single most important assertion in this file. Page settings do NOT inherit between Word
  // sections, so a section that leaves them out silently comes out A4 - and the gate margin rules
  // read every section, so they would see a mixture.
  check(
    "ONE page size across every section, US Letter",
    pageSizes.size === 1 &&
      [...pageSizes][0].includes('w:w="12240"') &&
      [...pageSizes][0].includes('w:h="15840"'),
    [...pageSizes].join(" | "),
  );
  check(
    "ONE set of margins across every section, 0.70 inch",
    margins.size === 1 &&
      [...margins][0].includes(`w:left="${PUBLICATION_MARGIN}"`) &&
      [...margins][0].includes(`w:right="${PUBLICATION_MARGIN}"`),
    [...margins].join(" | "),
  );

  const twoColumn = sectPrs.filter((sp) => /<w:cols[^>]*w:num="2"/.test(sp));
  const oneColumn = sectPrs.filter((sp) => !/<w:cols[^>]*w:num="2"/.test(sp));
  check(
    "the body is laid in two real Word columns",
    twoColumn.length >= 1,
    `${twoColumn.length}`,
  );
  check(
    "the columns are equal and 0.25 inch apart",
    twoColumn.every(
      (sp) => /w:space="360"/.test(sp) && /w:equalWidth="true"/.test(sp),
    ),
    twoColumn[0] ?? "",
  );
  // The title block, plus one section for the wide table the fixture carries.
  check(
    "the title block and the full-width float are one column",
    oneColumn.length === 2,
    `${oneColumn.length}`,
  );
  check(
    "every section after the first is continuous",
    (xml.match(/<w:type w:val="continuous"\/>/g) ?? []).length ===
      sectPrs.length - 1,
  );
  check(
    // Word balances the columns at the continuous section break; a forced column break left the right
    // column empty above the float (EC-00035 in Word, 3 Dec 2026).
    "no forced column break before the full-width float (Word balances the columns itself)",
    !xml.includes('<w:br w:type="column"/>'),
  );

  check(
    "the title is set at the title size",
    new RegExp(`w:val="${PUBLICATION_PROFILE.titleSize}"`).test(xml),
  );
  check(
    "the affiliation is 9pt italic",
    new RegExp(`w:val="${PUBLICATION_PROFILE.affiliationSize}"`).test(xml) &&
      xml.includes("University of Lagos"),
  );
  check(
    "the corresponding author is named",
    xml.includes("Corresponding author"),
  );
  check(
    "the abstract and keywords are in the front block",
    xml.includes("ABSTRACT: ") && xml.includes("KEYWORDS: "),
  );

  // Numbering runs through the paper, not per chapter: I..V once each, Table 1 and 2, Figure 1,
  // and the two equations in ONE sequence although they sit in different sections.
  const sections = [
    ["I", "INTRODUCTION"],
    ["II", "METHOD"],
    ["III", "RESULTS"],
    ["IV", "DISCUSSION"],
    ["V", "CONCLUSION"],
  ] as const;
  for (const [n, title] of sections)
    check(
      `section ${n} is numbered and in capitals`,
      xml.includes(`${n}. ${title}`),
      title,
    );
  check(
    "the lettered subhead is A. in Title Case",
    xml.includes("A. Study Context"),
  );
  check(
    "equations are numbered (1) and (2) in one sequence",
    xml.includes("(1)") && xml.includes("(2)") && !xml.includes(">3.1<"),
  );
  check(
    "tables and figures are numbered straight through",
    xml.includes("Table 1.") &&
      xml.includes("Table 2.") &&
      xml.includes("Figure 1.") &&
      !xml.includes("Table 1:"),
  );
  check(
    "the paper has no CHAPTER heading anywhere",
    !/CHAPTER (ONE|TWO|THREE|FOUR|FIVE)/.test(xml),
  );

  check("the reference list closes the paper", xml.includes("REFERENCES"));

  // The founder's accepted papers (3 Dec 2026): spaced paragraphs, column-sized figures, captions with
  // a full stop, a numbered [1] reference list in their own form, "and" in citations, no DOI links.
  check("paragraphs are spaced (6pt after the body text)", xml.includes(`w:after="${JOURNAL_LAYOUT.body.after}"`));
  check("major headings have space above them", xml.includes(`w:before="${JOURNAL_LAYOUT.major.before}"`));
  {
    // A wide picture the report set at the full 6.25 inch page width (600 px), as EC-00035's were: in a
    // 3.4 inch column it could not be read, so it goes across the page (3 Dec 2026). A tall one stays in
    // its column.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const input = publicationInput();
    input.chapters = [
      {
        number: 1,
        text: `${input.chapters[0].text}\n\n[IMAGE: word/media/wide.png | 600x364]\nFigure 9: A picture set at the full page width\n\nThe chart below is tall.\n\n[IMAGE: word/media/tall.png | 300x500]\nFigure 10: A tall chart`,
      },
    ];
    input.media = new Map([
      ["word/media/wide.png", { data: new Uint8Array(png), type: "png" as const }],
      ["word/media/tall.png", { data: new Uint8Array(png), type: "png" as const }],
    ]);
    const built = await Packer.toBuffer(buildPublicationDocument(input).doc);
    const body = await (await JSZip.loadAsync(built)).file("word/document.xml")!.async("string");
    const extents = [...body.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => [Number(m[1]) / 914400, Number(m[2]) / 914400]);
    const shown = extents.map(([w, h]) => `${w.toFixed(2)}x${h.toFixed(2)}in`).join(", ");
    check("a wide picture goes across the page, readable", extents.length === 2 && extents[0][0] >= 4 && extents[0][0] <= 6.5, shown);
    check("its shape is kept", extents.length === 2 && Math.abs(extents[0][0] / extents[0][1] - 600 / 364) < 0.02);
    check("a tall picture stays inside its column", extents.length === 2 && extents[1][0] <= 3.43, shown);
    const picAt = body.indexOf("word/media") >= 0 ? body.indexOf("<wp:extent") : -1;
    const sectBefore = [...body.slice(0, picAt).matchAll(/<w:cols[^>]*\/>|<w:cols[^>]*>/g)].pop()?.[0] ?? "";
    const sectAfter = /<w:cols[^>]*\/?>/.exec(body.slice(picAt))?.[0] ?? "";
    check("the wide picture sits in a one-column section between two-column ones", /w:num="2"/.test(sectBefore) && !/w:num="2"/.test(sectAfter), `${sectBefore} | ${sectAfter}`);
    check("its caption reads Figure N. with a full stop", /Figure \d+\. A picture set at the full page width\./.test(body));
    const fig = (w: number, h: number) => ({ kind: "figure" as const, placeholder: "", caption: null, source: null, image: { key: "k", width: w, height: h } });
    check(
      "figureSpansPage: wide yes; square, tall, small or no picture no",
      figureSpansPage(fig(600, 364)) && !figureSpansPage(fig(500, 480)) && !figureSpansPage(fig(300, 500)) && !figureSpansPage(fig(300, 120)) &&
        !figureSpansPage({ kind: "figure", placeholder: "[FIGURE PLACEHOLDER: x]", caption: null, source: null }),
    );
  }
  const numberingXml = await zip.file("word/numbering.xml")?.async("string") ?? "";
  check("the reference list is numbered [1], [2]", numberingXml.includes('w:val="[%1]"'));
  check("no DOI link is printed in the reference list", !/REFERENCES[\s\S]*doi\.org/.test(xml));
  check("in-text citations say and, not &", journalCitations("(Holma & Toskala, 2010) and Lee & Park (2019)") === "(Holma and Toskala, 2010) and Lee and Park (2019)");
  check("a company name in prose keeps its &", journalCitations("Johnson & Johnson sells it.") === "Johnson & Johnson sells it.");
  check("authors: two joined by and", journalAuthors("Holma, H.; Toskala, A.") === "Holma, H. and Toskala, A.");
  check("authors: several joined by semicolons, the last by and", journalAuthors("Cho, Y. J.; Kim, K. H.; Park, S. O.") === "Cho, Y. J.; Kim, K. H. and Park, S. O.");
  check("authors: the report's et al. is kept once, never as '& et al.'", journalAuthors("Collins, G. S.; Liu, X.; & et al.") === "Collins, G. S.; Liu, X. et al.");
  {
    const segs = journalReference({ title: "A survey of cellular signal boosters", proposedTitle: "", authors: "Onwuka, E. N.; Aibinu, A. M.", year: 2018, journal: "Nigerian Journal of Technology, 37(1), 240-248", doi: "10.4314/njt.v37i1.31" });
    const text = segs.map((x) => x.text).join("");
    check("a reference reads in the accepted papers' form", text === "Onwuka, E. N. and Aibinu, A. M. (2018). A survey of cellular signal boosters. Nigerian Journal of Technology, 37(1), 240-248.", text);
    check("only the journal name is italic", segs.filter((x) => x.italics).map((x) => x.text).join("|") === "Nigerian Journal of Technology");
  }
  check(
    "only the works it cites are listed",
    report.references.listed === 3 && report.references.leftOut === 1,
    `${report.references.listed}/${report.references.leftOut}`,
  );
  check(
    "no preliminary page was built",
    !xml.includes("DECLARATION") &&
      !xml.includes("CERTIFICATION") &&
      !xml.includes("TABLE OF CONTENTS"),
  );
  // `docx` writes an empty <w:pgNumType/> into every section regardless, so what matters is that
  // it carries no format and no starting number: the journal numbers the pages when it typesets.
  // This is also WHY the gate treats PN2-PN4 as not applicable to a paper - PN2 looks for
  // w:fmt="decimal" and PN3 for w:start="1", and an honest paper has neither.
  check(
    "no page numbering is set on any section",
    !/<w:pgNumType[^>]*w:(fmt|start)=/.test(xml),
  );

  check(
    "the body style is 10pt single spaced",
    styles.includes(`w:val="${PUBLICATION_PROFILE.size}"`) &&
      styles.includes(`w:line="${PUBLICATION_PROFILE.spacing.line}"`),
  );
  // The WPS fix: a real Normal style, carrying the PAPER figures rather than the report ones.
  // (`docx` writes no Normal style at all, so WPS substitutes its own single-spaced left-aligned
  // one; `finalizeDocx` injects it. Asserting the exact string proves the injection reached the
  // document AND that it was built from the paper profile.)
  check(
    "the injected default paragraph style is the paper one, exactly",
    defaultParagraphStyle(styles) ===
      defaultParagraphStyleXml(PUBLICATION_PROFILE),
    defaultParagraphStyle(styles) ?? "none",
  );
  check(
    "and it is NOT the report one",
    defaultParagraphStyle(styles) !== defaultParagraphStyleXml(FYP_PROFILE),
  );

  check(
    "the wide table was reported as laid across the page",
    report.chapters.some((c) =>
      c.warnings.some((w) => w.includes("too wide for a column")),
    ),
  );
  check(
    "every section of the paper was reported",
    report.chapters.length === 5,
    `${report.chapters.length}`,
  );

  // ── The gate judges the paper it was just handed ──────────────────────────
  // The assertion the whole seam exists for: a paper built by `assemble-publication.ts` is judged
  // by the SAME 73 formatting rules as a report, with each number read off the format rather than
  // written in. If any inverted rule were still reading a report figure, it would fail here.
  const parts = await readDocxParts(buffer);
  const formatting = runFormattingChecks(parts, {
    input: publicationInput(),
    report,
    profile: "PUBLICATION",
    chapterScope: false,
  });
  const byId = (id: string) => formatting.find((c) => c.id === id);
  const failedIds = formatting
    .filter((c) => c.status === "FAIL")
    .map((c) => c.id);
  const naIds = formatting.filter((c) => c.status === "NA").map((c) => c.id);

  check(
    "the gate returns every formatting rule for a paper",
    formatting.length === LAYER_TOTALS.formatting,
    `${formatting.length} of ${LAYER_TOTALS.formatting}`,
  );
  check(
    "the built paper fails NO formatting rule",
    failedIds.length === 0,
    failedIds.join(", "),
  );

  // The two rules a paper adds, and the reason PUB2 is CRITICAL rather than MAJOR.
  check(
    "PUB1 passes: two equal columns",
    byId("PUB1")?.status === "PASS",
    byId("PUB1")?.summary ?? "",
  );
  check(
    "PUB2 passes: one page size and one set of margins",
    byId("PUB2")?.status === "PASS",
    byId("PUB2")?.summary ?? "",
  );

  // The inverted rules, each judged against the paper figures rather than the report ones. T2 and
  // T3 are here rather than among the N/A rules because a paper uses three-line tables ALWAYS
  // (section 3.11), so `threeLineTables` is true for it as it is for an engineering report - the
  // rule is applicable and must PASS, not be waived. The rule says so itself: its own N/A sentence
  // reads "Engineering reports and journal papers only".
  const inverted = [
    "F2",
    "F3",
    "S1",
    "S4",
    "MG1",
    "MG2",
    "MG3",
    "MG4",
    "EQ3",
    "EQ4",
    "H1",
    "AL2",
    "T2",
    "T3",
  ];
  for (const id of inverted) {
    check(
      `${id} passes on the paper, read off its own format`,
      byId(id)?.status === "PASS",
      `${id}: ${byId(id)?.status} ${byId(id)?.summary ?? ""}`,
    );
  }

  // Not applicable to a paper, each for a stated reason: the preliminary rules have no pages to
  // read (a paper sets `includePrelims: false`, so they are N/A for free) and a journal sets the
  // page numbers itself when it typesets the issue.
  const waived = ["PN1", "PN2", "PN3", "PN4", "TOC1", "LF1", "LT1", "LA1"];
  for (const id of waived) {
    check(
      `${id} is not applicable to a paper`,
      naIds.includes(id),
      `${id}: ${byId(id)?.status}`,
    );
  }

  // And the bar did not move: a paper is still allowed at most MAX_FAILURES failures, because NA
  // counts as passed. Adding PUB1 and PUB2 raised the total and the pass mark together.
  check(
    "the pass mark is the total less the founder four failures",
    PASS_MARK === QUALITY_TOTAL - MAX_FAILURES && MAX_FAILURES === 4,
  );

  // The same rules on a REPORT must still mark the two new ones not applicable - proved against
  // the real report fixture, not asserted about it.
  const reportParts = await readDocxParts(
    await packReport(assemblyInput(false)).then((r) => r.buffer),
  );
  const reportChecks = runFormattingChecks(reportParts, {
    input: assemblyInput(false),
    report,
    profile: "FYP_STANDARD",
    chapterScope: false,
  });
  const reportPub = reportChecks.filter(
    (c) => c.id === "PUB1" || c.id === "PUB2",
  );
  check(
    "a report is not judged by the two paper rules",
    reportPub.length === 2 && reportPub.every((c) => c.status === "NA"),
    reportPub.map((c) => `${c.id}:${c.status}`).join(" "),
  );

  // How wide is too wide, and the three ways a paper cannot be built.
  check(
    "a column holds at most seven table columns",
    MAX_COLUMN_TABLE_COLUMNS === Math.floor(PUBLICATION_COLUMN_WIDTH / 700),
  );
  check(
    "a two-column table fits",
    fitsInColumn({
      kind: "table",
      caption: null,
      header: ["a", "b"],
      rows: [["1", "2"]],
      source: null,
    }),
  );
  check(
    "an eight-column table does not",
    !fitsInColumn({
      kind: "table",
      caption: null,
      header: "abcdefgh".split(""),
      rows: [],
      source: null,
    }),
  );

  const refusal = (input: Parameters<typeof buildPublicationDocument>[0]) => {
    try {
      buildPublicationDocument(input);
    } catch (e) {
      return e instanceof AssemblyError ? e.code : "wrong error";
    }
    return "no error";
  };
  check(
    "a paper with no title block is refused",
    refusal({ ...publicationInput(), paper: null }) === "PAPER_DETAILS_MISSING",
  );
  check(
    "a report is refused by the paper builder",
    refusal({ ...publicationInput(), documentFormat: "REPORT" }) ===
      "NOT_A_PUBLICATION",
  );
  check(
    "a paper with no sections written is refused",
    refusal({ ...publicationInput(), chapters: [] }) === "NO_SECTIONS",
  );

  // A publication order's papers are its finished work (EC-00035 stayed at "Writing" with its paper
  // released, 4 Dec 2026): they move the project into QA, wait for QA before release, and delivery waits
  // for every one of them.
  check("a paper is finished work", isFinishedWork({ kind: "OTHER", key: "paper2" }));
  check("the complete document is finished work", isFinishedWork({ kind: "FINAL", key: "final" }));
  check("a chapter, the proposal slot or another extra is not", !isFinishedWork({ kind: "CHAPTER", key: "ch1" }) && !isFinishedWork({ kind: "OTHER", key: "slides" }) && !isFinishedWork({ kind: "OTHER", key: "paperwork" }));
  const r = (n: number | null) => ({ releaseNo: n });
  check("delivery waits while any uploaded paper is unreleased", finalAwaitingRelease([{ versions: [r(1)] }, { versions: [r(null)] }]));
  check("delivery is open once every uploaded paper is released", !finalAwaitingRelease([{ versions: [r(1)] }, { versions: [r(2)] }]));
  check("one complete document: the old answer (uploaded, not released, waits)", finalAwaitingRelease([{ versions: [r(null)] }]) && !finalAwaitingRelease([{ versions: [r(null), r(1)] }]) && !finalAwaitingRelease([{ versions: [] }]));

  if (failures.length) {
    console.error(
      `check:publication — ${failures.length} failed, ${passed} passed:`,
    );
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:publication — all ${passed} checks passed`);
})();
