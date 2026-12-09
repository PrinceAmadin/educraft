/**
 * The ENT arm with no database and no Claude: the finance maths (every total, the balance sheet,
 * the student's capital as a hard constraint), the inputs validator, the brief, the cover, the
 * part plan, the table placement, the report's own checks, and a fixture report written in the
 * prompt's own output format, built by the real builder and read back from its XML rule by rule.
 *
 *   npm run check:ent                 (-- --out <dir> writes the fixture .docx)
 */

import fs from "fs";
import path from "path";
import { Packer } from "docx";
import JSZip from "jszip";

import { ARM_QUIET_MS, isQuietRun } from "../src/lib/arm-resume-rule";
import { ENT_LOGO_MAX_PX, imageInfo, logoBox } from "../src/lib/ent/ent-logo-image";
import { schoolLogoFor } from "../src/lib/presentation/school-logos";

import { buildEntDocument } from "../src/lib/assembly/assemble-ent";
import type { AssemblyInput } from "../src/lib/assembly/assemble";
import { finalizeDocx } from "../src/lib/assembly/finalize-docx";
import { ENT_PROFILE, formatProfileFor } from "../src/lib/assembly/format-profile";
import { entFormatChecks, readEntDocx } from "../src/lib/ent/ent-format";
import {
  ENT_INPUTS_TOOL,
  ENT_SECTIONS,
  ENT_TEXT,
  blockingInputProblems,
  capitalOf,
  checkEntReport,
  entCoverLines,
  entParts,
  headingsOf,
  isEntService,
  partProblem,
  placeTables,
  proseOf,
  readEntBrief,
  tableLabels,
  validateEntInputs,
  wordsIn,
  type EntBrief,
} from "../src/lib/ent/ent-rules";
import { computeEntModel, fitCapital, fundingAmounts, naira, nairaBoth, nairaInWords, parseNaira, tableSumProblems, type EntInputs, type EntModel } from "../src/lib/ent/finance";

let passed = 0;
const failures: string[] = [];
function check(label: string, ok: boolean, detail: unknown = "") {
  if (ok) passed++;
  else failures.push(detail ? `${label} — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : label);
}

// ── A fixture business, shaped like the founder's AgroRoute sample (a ₦2,500,000 grant) ──
const INPUTS: EntInputs = {
  subtitle: "A Business to Business Farm to Retail Logistics Enterprise",
  capitalItems: [
    { item: "Delivery van, used", description: "Compact panel van for predawn routes", amount: 850_000, kind: "ASSET", usefulLifeYears: 5 },
    { item: "Tricycles, two units", description: "Cargo tricycles for short routes", amount: 560_000, kind: "ASSET", usefulLifeYears: 4 },
    { item: "Sorting hub equipment", description: "Washing tables, shelving, scales", amount: 395_000, kind: "ASSET", usefulLifeYears: 5 },
    { item: "Chest freezers", description: "Two units for leafy vegetables", amount: 180_000, kind: "ASSET", usefulLifeYears: 5 },
    { item: "Registration and permits", description: "CAC, local permits", amount: 55_000, kind: "STARTUP", usefulLifeYears: null },
    { item: "Branding and uniforms", description: "Vehicle wraps, uniforms, signage", amount: 60_000, kind: "STARTUP", usefulLifeYears: null },
    { item: "Working capital reserve", description: "Produce, fuel and salaries for the first weeks", amount: 400_000, kind: "WORKING_CAPITAL", usefulLifeYears: null },
  ],
  funding: [{ source: "Grant", kind: "GRANT", sharePct: 100, interestRatePct: null, tenorYears: null }],
  streams: [
    { name: "Produce delivery subscription", unit: "delivery", unitPrice: 8_750, unitsPerYear: [2_080, 6_240, 11_440, 16_640, 21_840] },
    { name: "Grade B produce to bukas", unit: "crate", unitPrice: 4_500, unitsPerYear: [300, 700, 1_200, 1_600, 2_000] },
  ],
  priceGrowthPct: 5,
  cogsPct: 55,
  staff: [
    { role: "Operations Manager", duties: "Runs the business and signs the large contracts.", headcount: [1, 1, 1, 1, 1], monthlySalary: 80_000 },
    { role: "Hub Supervisor", duties: "Runs the hub, grading and routes.", headcount: [1, 1, 2, 2, 3], monthlySalary: 75_000 },
    { role: "Sourcing Agent", duties: "Buys at farm gates.", headcount: [1, 1, 2, 2, 3], monthlySalary: 65_000 },
    { role: "Delivery Driver", duties: "Drives the predawn routes.", headcount: [1, 2, 3, 4, 5], monthlySalary: 60_000 },
    { role: "Tricycle Rider", duties: "Short runs in dense areas.", headcount: [2, 2, 3, 4, 4], monthlySalary: 45_000 },
  ],
  salaryGrowthPct: 8,
  runningCosts: [
    { item: "Hub rent", monthly: 40_000 },
    { item: "Fuel and vehicle upkeep", monthly: 60_000 },
    { item: "Power and data", monthly: 20_000 },
    { item: "Marketing", monthly: 15_000 },
  ],
  costGrowthPct: 7,
  market: { unit: "restaurants", potentialYear1: 400, growthPct: 6, existingSupplyYear1: 60, supplyGrowthPct: 4, customersPerYear: [40, 120, 220, 320, 420] },
  capacity: { perYear: 25_000, basis: "about 80 deliveries a day, 312 days a year" },
  scale: "SMALL",
  workingCapitalMonths: 3,
};

// ── Naira in words ──
check("2,500,000 in words", nairaInWords(2_500_000) === "Two Million, Five Hundred Thousand Naira", nairaInWords(2_500_000));
check("18,200,000 in words", nairaInWords(18_200_000) === "Eighteen Million, Two Hundred Thousand Naira", nairaInWords(18_200_000));
check("125,000,000 in words", nairaInWords(125_000_000) === "One Hundred and Twenty Five Million Naira", nairaInWords(125_000_000));
check("1,234,567 in words", nairaInWords(1_234_567) === "One Million, Two Hundred and Thirty Four Thousand, Five Hundred and Sixty Seven Naira", nairaInWords(1_234_567));
check("2,005 in words", nairaInWords(2_005) === "Two Thousand and Five Naira", nairaInWords(2_005));
check("naira formats a loss in brackets", naira(-150_000) === "(150,000)" && parseNaira("(150,000)") === -150_000);
check("a share is not summed", parseNaira("12.5%") === null);

// ── The finance model ──
const model = computeEntModel(INPUTS, { capital: 2_500_000 });
check("the capital totals the student's ₦2,500,000 exactly", model.capitalTotal === 2_500_000, model.capitalTotal);
check("every table adds up", tableSumProblems(model.tables).length === 0, tableSumProblems(model.tables));
check("nine tables", model.tables.length === 9, model.tables.map((t) => t.id));
check("the balance sheet balances every year", model.balance.totalAssets.every((a, y) => a === model.balance.totalLiabilitiesEquity[y]));
check("gross profit = revenue - cost of goods sold", model.grossProfit.every((g, y) => g === model.revenue[y] - model.cogs[y]));
check("net profit = EBITDA - depreciation - interest", model.netProfit.every((n, y) => n === model.ebitda[y] - model.depreciation[y] - model.interest[y]));
check("revenue = units x price, summed", model.revenue[0] === 2_080 * 8_750 + 300 * 4_500, model.revenue[0]);
check("start-up costs are spent in Year 1 only", model.startupExpense[0] === 115_000 && model.startupExpense.slice(1).every((x) => x === 0));
check("depreciation never exceeds the assets' cost", model.depreciation.reduce((a, b) => a + b, 0) <= 1_985_000);
check("a break-even year is found", model.breakEvenYear !== null, model.netProfit);
const income = model.tables.find((t) => t.id === "income")!;
check("the income statement's revenue row is the demand schedule's revenue", income.rows[0].slice(1).every((c, y) => parseNaira(c) === model.revenue[y]));
const funding = model.tables.find((t) => t.id === "funding")!;
check("sources of funds total the capital and 100.0%", funding.rows[funding.rows.length - 1][2] === "2,500,000" && funding.rows[funding.rows.length - 1][3] === "100.0%");

// Fitting capital: exact for awkward targets and odd shares.
for (const target of [2_500_000, 1_000_001, 7_333_000, 950_000]) {
  const fit = fitCapital(INPUTS.capitalItems, target);
  check(`capital items fit ₦${naira(target)} exactly`, fit.items.reduce((a, i) => a + i.amount, 0) === target);
}
check("funding amounts total the capital with uneven shares", fundingAmounts([{ source: "A", kind: "EQUITY", sharePct: 33.3 }, { source: "B", kind: "LOAN", sharePct: 33.3, interestRatePct: 18, tenorYears: 3 }, { source: "C", kind: "GRANT", sharePct: 33.4 }], 1_000_001).reduce((a, b) => a + b, 0) === 1_000_001);

// A loan: interest charged, principal repaid, the sheet still balances.
const loanInputs: EntInputs = { ...INPUTS, funding: [{ source: "Personal savings", kind: "EQUITY", sharePct: 40 }, { source: "Bank loan", kind: "LOAN", sharePct: 60, interestRatePct: 20, tenorYears: 3 }] };
const loanModel = computeEntModel(loanInputs, { capital: 2_500_000 });
check("a loan is charged interest in Year 1", loanModel.interest[0] === 300_000, loanModel.interest);
check("a three-year loan is gone by Year 3", loanModel.balance.loan[2] === 0 && loanModel.balance.loan[0] === 1_000_000, loanModel.balance.loan);
check("with a loan every table still adds up", tableSumProblems(loanModel.tables).length === 0, tableSumProblems(loanModel.tables));
const noCap = computeEntModel(INPUTS, { capital: null });
check("with no capital given, the items' own total stands", noCap.capitalTotal === INPUTS.capitalItems.reduce((a, i) => a + i.amount, 0));

// A printed cell changed by hand is caught.
const tampered = JSON.parse(JSON.stringify(model.tables)) as EntModel["tables"];
tampered.find((t) => t.id === "capital")!.rows[0][2] = "900,000";
check("a changed capital cell fails the sums", tableSumProblems(tampered).some((p) => p.includes("Total capital requirement")), tableSumProblems(tampered));
const tamperedIncome = JSON.parse(JSON.stringify(model.tables)) as EntModel["tables"];
tamperedIncome.find((t) => t.id === "income")!.rows[2][1] = "1";
check("a changed gross profit fails the sums", tableSumProblems(tamperedIncome).length > 0);

// ── The inputs validator ──
const good = validateEntInputs(INPUTS, { capital: 2_500_000, fundingSources: ["Grant"] });
check("the fixture inputs pass", good.hard.length === 0 && good.soft.length === 0, [...good.hard, ...good.soft]);
check("the tool schema requires every input", ENT_INPUTS_TOOL.input_schema.required.length === 15);
const shortYears = validateEntInputs({ ...INPUTS, streams: [{ ...INPUTS.streams[0], unitsPerYear: [1, 2, 3] }] }, { capital: null, fundingSources: [] });
check("a stream with three years is refused", shortYears.hard.some((h) => h.includes("5 figures")), shortYears.hard);
const overCapacity = validateEntInputs({ ...INPUTS, capacity: { perYear: 10_000, basis: "x" } }, { capital: 2_500_000, fundingSources: [] });
check("output above capacity is refused", overCapacity.hard.some((h) => h.includes("installed capacity")), overCapacity.hard);
const wrongSource = validateEntInputs({ ...INPUTS, funding: [{ source: "Venture capital", kind: "EQUITY", sharePct: 100 }] }, { capital: 2_500_000, fundingSources: ["Grant"] });
check("a source the student did not name is refused", wrongSource.hard.some((h) => h.includes("not one of the student's sources")), wrongSource.hard);
const offCapital = validateEntInputs(INPUTS, { capital: 5_000_000, fundingSources: [] });
check("items far off the student's capital: soft, refused once", offCapital.soft.length === 1 && blockingInputProblems(offCapital, 0).length === 1 && blockingInputProblems(offCapital, 1).length === 0, offCapital.soft);
check("…and the model still totals the student's figure", offCapital.model?.capitalTotal === 5_000_000);
const broke = validateEntInputs({ ...INPUTS, staff: INPUTS.staff.map((s) => ({ ...s, monthlySalary: 900_000 })) }, { capital: 2_500_000, fundingSources: [] });
check("cash below zero is refused", broke.hard.some((h) => h.includes("Cash falls")), broke.hard);
const tooMany = validateEntInputs({ ...INPUTS, market: { ...INPUTS.market, customersPerYear: [40, 120, 220, 320, 4_200] } }, { capital: 2_500_000, fundingSources: [] });
check("more customers than the market is refused", tooMany.hard.some((h) => h.includes("whole market")), tooMany.hard);
check("a malformed reply is refused, not thrown", validateEntInputs(null, { capital: null, fundingSources: [] }).hard.length > 5);

// ── The brief ──
const fullOrder = {
  projectTitle: null,
  specialInstructions: null,
  matricNumber: "ENG/CIE/20001944",
  additionalData: {
    entCoverWording: "PROPOSAL",
    businessName: "AgroRoute",
    businessIdea: "Buy produce at farm gates and deliver it to restaurants before dawn.",
    businessOffer: "Fresh produce subscriptions for restaurants, hotels and caterers",
    businessCity: "Benin City",
    entCapital: 2_500_000,
    entFundingSources: ["Grant"],
    entPrices: "About ₦8,750 a delivery",
  },
  client: { fullName: "Sedenu Ziyad", department: "Civil Engineering", faculty: "Engineering", university: { name: "Edo State University Iyamho" } },
};
const { brief, missing } = readEntBrief(fullOrder);
check("a full ENT order lacks nothing", missing.length === 0, missing);
check("the capital and the sources are read", brief.capital === 2_500_000 && brief.fundingSources[0] === "Grant");
check("lower-case cover wording is read too", readEntBrief({ ...fullOrder, additionalData: { ...fullOrder.additionalData, entCoverWording: "feasibility" } }).brief.coverWording === "FEASIBILITY");
const old = readEntBrief({ projectTitle: "A laundry business for students", specialInstructions: "Pick-up from hostels", matricNumber: null, additionalData: null, client: { fullName: "Ada Obi", department: "Accounting", faculty: null, university: { name: "UNIBEN" } } });
check("an old order: the idea falls back to the title and instructions", old.brief.idea === "A laundry business for students. Pick-up from hostels", old.brief.idea);
check("an old order: name, matric and cover wording are asked for, never guessed", ["businessName", "matricNumber", "coverWording"].every((f) => old.missing.includes(f as never)) && old.brief.businessName === "" && old.brief.matricNumber === "", old.missing);
check("capital typed as text is read", capitalOf("₦2,500,000") === 2_500_000 && capitalOf("2.5m") === 2_500_000 && capitalOf("about two million") === null);
check("ENT-PROJ and BIZ-PROP are ENT orders", isEntService("BIZ-PROP") && isEntService("ENT-PROJ") && !isEntService("PUB"));

// ── The cover ──
const cover = entCoverLines(brief, INPUTS.subtitle, new Date(2026, 5, 15));
const expected = [
  "A BUSINESS PROPOSAL",
  "ON",
  "AGROROUTE: A BUSINESS TO BUSINESS FARM TO RETAIL LOGISTICS ENTERPRISE",
  "PREPARED BY",
  "SEDENU ZIYAD",
  "(ENG/CIE/20001944)",
  "DEPARTMENT OF CIVIL ENGINEERING",
  "EDO STATE UNIVERSITY IYAMHO",
  "JUNE, 2026",
];
check("the cover reads exactly as the AgroRoute sample", JSON.stringify(cover) === JSON.stringify(expected), cover);
check("a feasibility cover says so", entCoverLines({ ...brief, coverWording: "FEASIBILITY" }, "x", new Date())[0] === "A FEASIBILITY REPORT");
check("a department already called 'Department of…' is not doubled", entCoverLines({ ...brief, department: "Department of Accounting" }, "x", new Date())[6] === "DEPARTMENT OF ACCOUNTING");

// ── The part plan ──
const parts = entParts();
check("four parts", parts.length === 4);
check("the parts cover the template once each, in order", JSON.stringify(parts.flat().map((s) => s.code)) === JSON.stringify(ENT_SECTIONS.map((s) => s.code)));
check("thirty template sections", ENT_SECTIONS.length === 30);
const labels = tableLabels();
check("table numbers by chapter", labels.get("capital") === "2.1" && labels.get("workingCapital") === "2.3" && labels.get("balance") === "6.2" && labels.get("prices") === "1.1");
check("every table has a section", labels.size === 9);

// ── A fixture report, in the prompt's own output format ──
const SENTENCES = [
  "We keep the work simple so that a small team can run it well from the first week.",
  "Our customers tell us that late supply costs them more than a slightly higher price.",
  "We buy directly, sort the stock ourselves and deliver on a fixed route every morning.",
  "The kitchens we spoke with want the same quality every day and a price they can plan around.",
  "We grow slowly at the start, learn the routes properly and only then add a second hub.",
  "Each new client on an existing route adds revenue without adding much to our costs.",
];
function prose(words: number, seed: number, figures: string[] = []): string {
  const out: string[] = [];
  let n = 0;
  let k = seed;
  while (n < words) {
    const para: string[] = [];
    for (let i = 0; i < 5; i++) para.push(SENTENCES[k++ % SENTENCES.length]);
    if (figures.length && out.length === 0) para.splice(1, 0, ...figures);
    const p = para.join(" ");
    n += wordsIn(p);
    out.push(p);
  }
  return out.join("\n\n");
}
const headline = [
  `The capital we need is ${nairaBoth(model.capitalTotal)}, all of it from a grant.`,
  `In Year 1 we expect revenue of ${nairaBoth(model.revenue[0])}, rising to ${nairaBoth(model.revenue[4])} by Year 5.`,
];
const fixtureText = ENT_SECTIONS.map((sec, i) => {
  const head = `${sec.level === 1 ? "[H1]" : "[H2]"} ${sec.heading}`;
  const body = prose(Math.max(80, sec.words - 20), i, sec.code === "ES" ? headline : sec.code === "2.1" ? [`The van is the largest item at ₦${naira(850_000)}.`] : []);
  const markers = sec.tables.map((t) => `[TABLE: ${t}]`);
  // The writer forgets the balance-sheet marker: placeTables must still put it in 6.2.
  return [head, body, ...markers.filter((m) => m !== "[TABLE: balance]"), ...(sec.code === "2.1" ? ["[TABLE: capital]", "[TABLE: nonsense]"] : [])].join("\n\n");
}).join("\n\n");

check("the parts' text passes the part check", partProblem(fixtureText.split("[H1] 2.0")[0], parts[0]) === null, partProblem(fixtureText.split("[H1] 2.0")[0], parts[0]));
check("a part missing a heading is refused", partProblem(fixtureText.split("[H1] 2.0")[0].replace("[H2] 1.3 ECONOMIES OF BUSINESS", ""), parts[0])?.includes("1.3") === true);
check("a part far too short is refused", partProblem(parts[0].map((s) => `${s.level === 1 ? "[H1]" : "[H2]"} ${s.heading}\n\nShort.`).join("\n\n"), parts[0])?.includes("words") === true);

const placed = placeTables(fixtureText, model.tables);
check("every table placed once", (placed.text.match(/^Table \d+\.\d+:/gm) ?? []).length === 9, placed.text.match(/^Table \d+\.\d+:/gm));
check("an unmarked table goes to the end of its section", /\[H2\] 6\.2 BALANCE SHEET[\s\S]*Table 6\.2:[\s\S]*\[H1\] 7\.0/.test(placed.text) && placed.notes.some((n) => n.includes("6.2")), placed.notes);
check("a table marked twice is shown once, an unknown marker dropped", placed.notes.some((n) => n.includes("marked twice")) && placed.notes.some((n) => n.includes("unknown")), placed.notes);
check("the headings survive placement", headingsOf(placed.text).length === 30);

const items = checkEntReport({ placedText: placed.text, model, inputs: INPUTS });
const status = (id: string) => items.find((c) => c.id === id)?.status;
for (const id of ["ENT1", "ENT2", "ENT3", "ENT4", "ENT5", "ENT6", "ENT7", "VOICE"]) check(`the fixture report passes ${id}`, status(id) === "PASS", items.find((c) => c.id === id));
check("the fixture is in the samples' length", wordsIn(proseOf(placed.text)) >= 4000);

const withStray = placed.text.replace("All of it from a grant.", "") + "\n\nWe also expect ₦9,999,999 from consulting.";
check("a naira figure no table gives fails ENT4", checkEntReport({ placedText: withStray, model, inputs: INPUTS }).find((c) => c.id === "ENT4")?.status === "FAIL");
const wrongWords = placed.text.replace("(Two Million, Five Hundred Thousand Naira)", "(Two Million Naira)");
check("words that disagree with the figure fail ENT5", checkEntReport({ placedText: wrongWords, model, inputs: INPUTS }).find((c) => c.id === "ENT5")?.status === "FAIL");
const cited = placed.text.replace("We keep the work simple", "Okafor (2023) found, and we agree (Okafor, 2023), that we keep the work simple");
check("a citation fails ENT7", checkEntReport({ placedText: cited, model, inputs: INPUTS }).find((c) => c.id === "ENT7")?.status === "FAIL");
const noSection = placed.text.replace("[H1] 9.0 INFORMATION AND TECHNOLOGY", "");
check("a missing section fails ENT1", checkEntReport({ placedText: noSection, model, inputs: INPUTS }).find((c) => c.id === "ENT1")?.status === "FAIL");
// A model read back from Postgres JSONB has its keys in another order: that is not a change.
const reordered = JSON.parse(JSON.stringify(model, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v))) as EntModel;
check("a stored model with its keys re-ordered still passes ENT3", checkEntReport({ placedText: placed.text, model: reordered, inputs: INPUTS }).find((c) => c.id === "ENT3")?.status === "PASS");
const editedModel: EntModel = { ...model, tables: tampered };
check("tables that no longer match the inputs fail ENT3", checkEntReport({ placedText: placed.text, model: editedModel, inputs: INPUTS }).find((c) => c.id === "ENT3")?.status === "FAIL");

// ── The prompt pieces ──
const figures = ENT_TEXT.figures(model, INPUTS, labels);
check("THE FIGURES carry every table with its marker", [...labels.keys()].every((id) => figures.includes(`[TABLE: ${id}]`)));
check("THE FIGURES give the capital in words", figures.includes("Two Million, Five Hundred Thousand Naira"));
check("the brief states the fixed capital", ENT_TEXT.brief(brief as EntBrief).includes("₦2,500,000. This is fixed"));

// ── The Word file, built and read back ──
async function main() {
  check("ENT is its own format", formatProfileFor({ documentFormat: "ENT" }).id === "ENT" && ENT_PROFILE.spacing.line === 360);
  const input: AssemblyInput = {
    projectCode: "EC-TEST",
    title: "AgroRoute",
    student: { name: brief.studentName, matric: brief.matricNumber },
    university: brief.university,
    faculty: "",
    department: brief.department,
    supervisor: null,
    hod: null,
    submission: new Date(2026, 5, 15),
    dedication: { type: null, details: null },
    acknowledgementNote: null,
    mode: null,
    section: null,
    documentFormat: "ENT",
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: [{ number: 1, text: placed.text }],
    references: [],
    includePrelims: false,
  };
  const { doc, report } = buildEntDocument(input, cover);
  const buffer = await finalizeDocx(await Packer.toBuffer(doc), ENT_PROFILE);
  const xml = await readEntDocx(buffer);
  const fmt = entFormatChecks(xml, cover);
  for (const c of fmt) check(`the built report passes ${c.id} ${c.title}`, c.status === "PASS", c.details);
  check("nine tables built", report.chapters[0].tables === 9 && (xml.document.match(/<w:tbl>/g) ?? []).length === 9, report.chapters[0].tables);
  check("no builder warnings", report.chapters[0].warnings.length === 0, report.chapters[0].warnings);
  check("the summary is centred, a numbered heading set left", /<w:jc w:val="center"\/>[\s\S]{0,400}EXECUTIVE SUMMARY/.test(xml.document) && !/<w:jc w:val="center"\/>(?:(?!<\/w:p>)[\s\S])*1\.0 BACKGROUND/.test(xml.document));
  check("the capital row is in the Word file", xml.document.includes("2,500,000"));
  check("the cover has no page number (its own section, no footer)", (xml.document.match(/<w:footerReference/g) ?? []).length === 1);
  check("numbering starts at 1 after the cover", /<w:pgNumType w:start="1"/.test(xml.document));

  // Breaking the file breaks the rules that read it.
  const broken = { ...xml, document: xml.document.replace(/<w:cantSplit\/>/, "").replace('w:left="1440"', 'w:left="1800"') };
  const brokenChecks = entFormatChecks(broken, cover);
  check("a row that may split fails EF6", brokenChecks.find((c) => c.id === "EF6")?.status === "FAIL");
  check("a wrong margin fails EF3", brokenChecks.find((c) => c.id === "EF3")?.status === "FAIL");
  check("a cover out of order fails EF8", entFormatChecks(xml, [...cover].reverse()).find((c) => c.id === "EF8")?.status === "FAIL");

  // ── The school logo on the cover ──
  const png = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public", "school-logos", "esui.png")));
  const pngInfo = imageInfo(png);
  check("a PNG's size is read from its header", pngInfo?.type === "png" && pngInfo.width === 229 && pngInfo.height === 228, pngInfo);
  // A JPEG header: SOI, an APP0 segment, then SOF0 with height 300 and width 450.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0xc2, 0x03, 0x01, 0x22, 0x00]);
  check("a JPEG's size is read from its frame header", JSON.stringify(imageInfo(jpeg)) === JSON.stringify({ type: "jpg", width: 450, height: 300 }), imageInfo(jpeg));
  check("a file that is not a picture is refused", imageInfo(new TextEncoder().encode("%PDF-1.7 not a logo at all")) === null);
  check("the logo is drawn 1.7 inches on its longest side, its shape kept", JSON.stringify(logoBox(450, 300)) === JSON.stringify({ width: ENT_LOGO_MAX_PX, height: 109 }) && logoBox(229, 228).width === ENT_LOGO_MAX_PX);
  check("Edo University Iyamho takes the ESUI logo", schoolLogoFor("Edo University Iyamho")?.file === "/school-logos/esui.png" && schoolLogoFor("Edo State University Iyamho")?.file === "/school-logos/esui.png");
  check("Edo State University Uzairue and other schools do not", schoolLogoFor("Edo State University Uzairue") === null && schoolLogoFor("University of Benin") === null);
  check("ABUAD keeps its logo", schoolLogoFor("Afe Babalola University, Ado-Ekiti")?.file === "/school-logos/abuad.png");

  const withLogo = buildEntDocument(input, cover, { data: png, type: "png", width: 229, height: 228, source: "built-in", label: "esui.png" });
  const logoBuffer = await finalizeDocx(await Packer.toBuffer(withLogo.doc), ENT_PROFILE);
  const logoXml = await readEntDocx(logoBuffer);
  const logoFmt = entFormatChecks(logoXml, cover, { logo: true });
  for (const c of logoFmt) check(`with a logo, the built report passes ${c.id} ${c.title}`, c.status === "PASS", c.details);
  check("EF9 is checked only when there is a logo", logoFmt.some((c) => c.id === "EF9") && !fmt.some((c) => c.id === "EF9"));
  check("the picture is in the Word file", (await JSZip.loadAsync(logoBuffer)).file(/^word\/media\//).length === 1);
  check("a report expected to carry a logo but without one fails EF9", entFormatChecks(xml, cover, { logo: true }).find((c) => c.id === "EF9")?.status === "FAIL");

  // ── The tick carries on quiet runs ──
  const t = Date.parse("2026-12-09T10:00:00Z");
  const ago = (ms: number) => new Date(t - ms);
  const active = ["PENDING", "MODELLING", "WRITING"];
  check("a run quiet for 3 minutes with no lease is carried on", isQuietRun({ status: "WRITING", lockedUntil: null, updatedAt: ago(180_000) }, active, t));
  check("a run whose lease expired is carried on", isQuietRun({ status: "MODELLING", lockedUntil: ago(1_000), updatedAt: ago(ARM_QUIET_MS + 1) }, active, t));
  check("a run being worked on (lease held) is left alone", !isQuietRun({ status: "WRITING", lockedUntil: new Date(t + 60_000), updatedAt: ago(600_000) }, active, t));
  check("a run written to a minute ago is left alone", !isQuietRun({ status: "WRITING", lockedUntil: null, updatedAt: ago(60_000) }, active, t));
  check("a finished or stopped run is never restarted", !isQuietRun({ status: "COMPLETED", lockedUntil: null, updatedAt: ago(86_400_000) }, active, t) && !isQuietRun({ status: "FAILED", lockedUntil: null, updatedAt: ago(86_400_000) }, active, t));

  const outAt = process.argv.indexOf("--out");
  if (outAt > 0 && process.argv[outAt + 1]) {
    const dir = process.argv[outAt + 1];
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "ent-fixture.docx"), buffer);
    console.log(`wrote ${path.join(dir, "ent-fixture.docx")}`);
    fs.writeFileSync(path.join(dir, "ent-fixture-logo.docx"), logoBuffer);
    console.log(`wrote ${path.join(dir, "ent-fixture-logo.docx")}`);
  }

  if (failures.length) {
    console.error(`check:ent — ${failures.length} failed, ${passed} passed:`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`check:ent — all ${passed} checks passed`);
}

void main();
