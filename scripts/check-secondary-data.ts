/**
 * Phase D5 checks: the secondary data fetcher, with no database, no network
 * and no Claude call. The indicator catalogue, the World Bank and CBN answer
 * parsers (from the shapes seen live on 27 Sept), the 8-second timeout and the
 * request log, the World Bank concurrency cap, the fallback chain (primary →
 * alternate → saved copy → missing), the CSV, EViews-style statistics and
 * correlations, reading the model from Chapter 3, and the private-store rules.
 *
 *   npm run check:secondary
 */
import { CATALOGUE_KEYS, INDICATOR_CATALOGUE, catalogueKeysForDomains, indicatorFor, indicatorsForDomains, sourceNamesForDomains } from "../src/lib/data-fetchers/indicator-catalogue";
import { DEPARTMENT_DOMAINS, DOMAINS, domainsForEntry, routeDepartment, routingKey } from "../src/lib/data-fetchers/domain-map";
import { DEPARTMENTS } from "../src/lib/generation/department-map";
import { SOURCE_NAMES, SOURCE_REGISTRY, seriesCacheKey, sourceCode } from "../src/lib/data-fetchers/source-registry";
import { parseWorldBank, worldBankUrl, WORLD_BANK_CONCURRENCY } from "../src/lib/data-fetchers/sources/world-bank";
import { cbnAnnual, cbnSeries, parseCbnMonthly } from "../src/lib/data-fetchers/sources/cbn";
import { imfUrl, parseImf } from "../src/lib/data-fetchers/sources/imf";
import { dhsUrl, parseDhs } from "../src/lib/data-fetchers/sources/dhs";
import { owidUrl, parseOwid } from "../src/lib/data-fetchers/sources/owid";
import { nasaPowerUrl, parseNasaPower } from "../src/lib/data-fetchers/sources/nasa-power";
import { parseCsv } from "../src/lib/data-fetchers/csv";
import { MAX_UPLOAD_CHARS, parseUploadedDataset, UploadedDatasetError, uploadTemplateCsv } from "../src/lib/data-fetchers/uploaded-dataset";
import { annualYear, isFilingUrl, parseFilings, planSample } from "../src/lib/data-fetchers/company-filings";
import { buildCompanyDataset } from "../src/lib/data-fetchers/company-panel";
import { checkFigures, isScanned } from "../src/lib/data-fetchers/company-report";
import { estimateDataset, estimationText } from "../src/lib/data-fetchers/estimation";
import { canUpload, contentTypeFor, maxBytesFor } from "../src/lib/files/policy";
import { buildPrivatePath, parsePrivatePath, parseStoredPath, REPORT_TARGET } from "../src/lib/files/paths";
import { changesWithUnit, itemsNeeded, parseFormula } from "../src/lib/data-fetchers/firm-measures";
import { bestCopies, clientReportRequest, companyKey, documentLinks, isPdf, isPublicAddress, keysOf, missingYears, onCompanyDomain, robotsAllows, sameCompanyKey, siteDomain, yearList, yearsToRead, type ReportCopy } from "../src/lib/data-fetchers/company-web";
import { obtainableDataNote } from "../src/lib/data-fetchers/obtainable";
import { isOpenLicence, wdiCandidates } from "../src/lib/data-fetchers/wdi-search";
import { FETCH_TIMEOUT_MS, FetchFailure, limiter, timedGetJson, type FetchLike, type RequestLogEntry } from "../src/lib/data-fetchers/timed-fetch";
import { correlationMatrix, datasetCsv, datasetNotes, describeColumn, isPermanentMissing, MISSING_CODE_LABELS, panelKey, pearson, rowKeys, statsTableText, yearRanges, type Dataset } from "../src/lib/data-fetchers/dataset-csv";
import { catalogueForPrompt, lastCompleteYear, modelSpecTool, MODEL_SPEC_TEXT, relevantSections, statedPeriods, validateSpec, ModelSpecError, type ModelSpec } from "../src/lib/data-fetchers/model-spec";
import { fetchSecondaryData, MISSING_TEXT, type CachedSeries, type SeriesCache } from "../src/lib/data-fetchers/secondary-data-fetcher";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failures.push(`${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}
async function throwsAsync(name: string, run: () => Promise<unknown>, pattern: RegExp) {
  try {
    await run();
    check(name, false, "no error");
  } catch (error) {
    check(name, pattern.test((error as Error).message), (error as Error).message);
  }
}
function throws(name: string, run: () => unknown, pattern: RegExp) {
  try {
    run();
    check(name, false, "no error");
  } catch (error) {
    check(name, pattern.test((error as Error).message), (error as Error).message);
  }
}

// ─── Fixtures: the shapes the live APIs sent on 27 Sept (values made up) ─────

function wbAnswer(code: string, start: number, end: number, value: (year: number) => number | null, country = "NGA") {
  const rows = [];
  for (let y = end; y >= start; y--) {
    rows.push({ indicator: { id: code, value: "x" }, country: { id: "NG", value: "Nigeria" }, countryiso3code: country, date: String(y), value: value(y), unit: "", obs_status: "", decimal: 1 });
  }
  return [{ page: 1, pages: 1, per_page: 100, total: rows.length, sourceid: "2", lastupdated: "2026-07-13" }, rows];
}
function cbnInflation() {
  const rows = [];
  for (let y = 2026; y >= 2003; y--) {
    for (let m = 12; m >= 1; m--) {
      if (y === 2026 && m > 8) continue;
      rows.push({ id: rows.length, tyear: y, tmonth: m, period: `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`, allItemsYearOn: "10.00", allItemsAverage: (y - 2000 + m / 100).toFixed(2), foodYearOn: "12.00", foodAverage: "11.00" });
    }
  }
  return rows;
}
function cbnMoneyMarket() {
  const rows = [];
  for (let y = 2026; y >= 2006; y--) {
    for (let m = 12; m >= 1; m--) {
      if (y === 2026 && m > 8) continue;
      rows.push({ id: rows.length, tyear: y, tmonth: m, period: `M${m} ${y}`, interBankCallRate: "20.00", mrr: "", mpr: y === 2006 && m < 12 ? "0.00" : String(10 + m), treasuryBill: "8.00", primeLending: "17.00", maxLending: "25.00" });
    }
  }
  return rows;
}

/** The live IMF shape: every country, Nigeria among them, running to 2031. */
function imfAnswer(indicator: string, value: (year: number) => number) {
  const nga: Record<string, number> = {};
  for (let y = 1991; y <= 2031; y++) nga[y] = value(y);
  return { values: { [indicator]: { SDN: { 2000: 8.4 }, NGA: nga, GHA: { 2000: 3.7 } } }, api: { version: "1", "output-method": "json" } };
}

/** A row as the live DHS API sends it. */
function dhsRow(indicator: string, survey: string, year: number, preferred: 0 | 1, value: number, type = "DHS") {
  return { IndicatorId: indicator, SurveyId: survey, SurveyYear: year, SurveyType: type, CharacteristicCategory: "Total", CharacteristicLabel: "Total", IsPreferred: preferred, Value: value, DHS_CountryCode: survey.slice(0, 2) };
}
/** The live NDHS shape for skilled delivery (29 Sept 2026): a preferred and non-preferred estimate per survey, 1990 outside most periods. */
function dhsAnswer(indicator: string) {
  const preferred: [string, number, number][] = [["NG1990DHS", 1990, 31.8], ["NG2003DHS", 2003, 37], ["NG2008DHS", 2008, 40], ["NG2013DHS", 2013, 40.2], ["NG2018DHS", 2018, 45.3], ["NG2024DHS", 2024, 45.7]];
  const Data = preferred.flatMap(([s, y, v]) => [dhsRow(indicator, s, y, 0, v - 1), dhsRow(indicator, s, y, 1, v)]);
  return { TotalPages: 1, Data, RecordsReturned: Data.length, Page: 1, RecordCount: Data.length };
}

type Route = (url: string, signal: AbortSignal) => Promise<{ status: number; body: string }>;
function fakeFetch(route: Route, seen: string[] = []): FetchLike {
  return async (url, init) => {
    seen.push(url);
    const r = await route(url, init.signal);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body };
  };
}
/**
 * Never answers; rejects when the timeout signal fires, like fetch does. A real
 * request keeps Node running through its open socket; this stand-in holds a timer
 * instead, because AbortSignal.timeout alone does not keep the process alive.
 */
const hang = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const keepAlive = setInterval(() => {}, 1_000);
    signal.addEventListener("abort", () => {
      clearInterval(keepAlive);
      reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    });
  });
const json = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
const quiet = () => {};

async function main() {
  // ─── The catalogue ─────────────────────────────────────────────────────────
  check("catalogue keys are unique", new Set(CATALOGUE_KEYS).size === CATALOGUE_KEYS.length);
  check("catalogue has the core Mode 5 variables", ["gdp_current_usd", "inflation", "exchange_rate", "monetary_policy_rate", "lending_rate", "treasury_bill_rate"].every((k) => CATALOGUE_KEYS.includes(k)));
  check("every entry has a source, a positive scale and 0–4 decimals", INDICATOR_CATALOGUE.every((i) => i.sources.length > 0 && i.scale > 0 && i.decimals >= 0 && i.decimals <= 4));
  check("World Bank codes look like WDI codes", INDICATOR_CATALOGUE.every((i) => i.sources.every((s) => s.source !== "WB" || /^[A-Z]{2}(\.[A-Z0-9]+){2,5}$/.test(s.code))));
  check("CBN endpoints are the two verified ones only", INDICATOR_CATALOGUE.every((i) => i.sources.every((s) => s.source !== "CBN" || s.endpoint === "GetAllInflationRates" || s.endpoint === "GetAllMoneyMarketIndicators")));
  const allCodes = INDICATOR_CATALOGUE.flatMap((i) => i.sources.map((s) => (s.source === "WB" ? s.code : s.source === "CBN" ? s.endpoint : sourceCode(s))));
  check("series that were null for Nigeria are not offered", !["NE.TRD.GNFS.ZS", "NE.EXP.GNFS.ZS", "NE.IMP.GNFS.ZS", "NE.GDI.FTOT.ZS", "NE.CON.GOVT.ZS", "GC.TAX.TOTL.GD.ZS", "DT.DOD.DECT.CD"].some((c) => allCodes.includes(c)));
  check("the CBN exchange-rate feed (9.2 s) is not used", !allCodes.includes("GetAllExchangeRates" as never));
  check("the exchange rate comes from the World Bank official rate", indicatorFor("exchange_rate")?.sources[0].source === "WB" && (indicatorFor("exchange_rate")?.sources[0] as { code: string }).code === "PA.NUS.FCRF");
  const inf = indicatorFor("inflation")!;
  check("inflation: World Bank first, then the CBN", inf.sources[0].source === "WB" && inf.sources[1]?.source === "CBN");
  check("the MPR treats 0.00 as not in use", (indicatorFor("monetary_policy_rate")!.sources[0] as { zeroIsMissing?: boolean }).zeroIsMissing === true);
  check("cache keys name the exact series", seriesCacheKey(inf.sources[0]) === "secondary_data_cache:WB:FP.CPI.TOTL.ZG" && seriesCacheKey(inf.sources[1]) === "secondary_data_cache:CBN:GetAllInflationRates:allItemsAverage:december");
  {
    // The model reader offers Claude the department's entries only.
    const enumFor = (dept: string) => {
      const keys = catalogueKeysForDomains(routeDepartment(dept).domains);
      const tool = modelSpecTool(keys);
      return { keys, dep: tool.inputSchema.properties.dependent.properties.catalogueKey.enum, ind: tool.inputSchema.properties.independents.items.properties.catalogueKey.enum };
    };
    const econ = enumFor("Economics");
    check("the tool's enum is exactly the offered keys plus none (dependent and independents)", JSON.stringify(econ.dep) === JSON.stringify([...econ.keys, "none"]) && JSON.stringify(econ.ind) === JSON.stringify(econ.dep));
    check("Economics is offered every economics entry", ["exchange_rate", "monetary_policy_rate", "treasury_bill_rate", "fdi_usd"].every((k) => econ.keys.includes(k)));
    const nursing = enumFor("Nursing");
    check("Nursing is not offered money-market rates", !nursing.keys.includes("monetary_policy_rate") && !nursing.keys.includes("treasury_bill_rate") && !nursing.keys.includes("exchange_rate"), nursing.keys);
    check("…but keeps health spending and the macro controls", nursing.keys.includes("health_expenditure_gdp") && nursing.keys.includes("gdp_per_capita_usd"));
    const history = enumFor("History");
    check("a department with no automatic source is offered none only", history.keys.length === 0 && JSON.stringify(history.dep) === JSON.stringify(["none"]));
    check("the prompt says so, rather than listing entries", catalogueForPrompt([]) === "" && /set every catalogueKey to "none"/.test(MODEL_SPEC_TEXT.instruction("", [])));
    check("the prompt names the department's domains above the list", /for this department \(health\)/.test(MODEL_SPEC_TEXT.instruction(catalogueForPrompt(["HEALTH"]), ["HEALTH"])));
    check("the system prompt names the department", /secondary data project in Nursing /.test(MODEL_SPEC_TEXT.system("Nursing")) && !/ in /.test(MODEL_SPEC_TEXT.system(null).split("project")[0]));
  }

  // ─── The source registry ───────────────────────────────────────────────────
  check("every registered module carries its own name", SOURCE_NAMES.every((n) => SOURCE_REGISTRY[n].name === n), SOURCE_NAMES);
  check("every source the catalogue names has a module", INDICATOR_CATALOGUE.every((i) => i.sources.every((s) => SOURCE_NAMES.includes(s.source))));
  check("every module caps its requests and has a retry policy", SOURCE_NAMES.every((n) => SOURCE_REGISTRY[n].concurrency >= 1 && ["none", "transient", "transient-or-empty"].includes(SOURCE_REGISTRY[n].retry)));
  check("modules sharing a payload through once() never retry (the payload is fetched once per run)", SOURCE_REGISTRY.CBN.retry === "none");
  check("cache keys are unique per series across the catalogue", (() => {
    const keys = new Map<string, string>();
    for (const i of INDICATOR_CATALOGUE) for (const s of i.sources) {
      const k = seriesCacheKey(s);
      const code = sourceCode(s);
      if (keys.has(k) && keys.get(k) !== code) return false;
      keys.set(k, code);
    }
    return true;
  })());

  // ─── Department → domains ──────────────────────────────────────────────────
  check("every catalogue entry belongs to at least one known domain", INDICATOR_CATALOGUE.every((i) => i.domains.length > 0 && i.domains.every((d) => (DOMAINS as readonly string[]).includes(d))));
  check("every domain offers at least one entry", DOMAINS.every((d) => indicatorsForDomains([d]).length > 0), DOMAINS.map((d) => [d, indicatorsForDomains([d]).length]));
  check("the macro controls are offered to every domain", DOMAINS.every((d) => ["gdp_growth", "gdp_per_capita_usd", "inflation", "unemployment", "population"].every((k) => catalogueKeysForDomains([d]).includes(k))));
  const unrouted = DEPARTMENTS.filter((e) => domainsForEntry(e) === null).map((e) => e.name);
  check("every Table A department routes to a domain list (a row with no section has an exception)", unrouted.length === 0, unrouted);
  const tableNames = new Set(DEPARTMENTS.map((e) => e.name));
  const orphans = Object.keys(DEPARTMENT_DOMAINS).filter((n) => !tableNames.has(n));
  check("every routing exception names a real Table A department", orphans.length === 0, orphans);
  const routes = (dept: string | null) => routeDepartment(dept).domains.join("+");
  check("Accounting (locked to Mode 5) routes to economics and finance", routes("Accounting") === "MACRO_FINANCE");
  check("Banking and Finance, and the alias Banking, route to economics and finance", routes("Banking and Finance") === "MACRO_FINANCE" && routes("Banking") === "MACRO_FINANCE");
  check("Cyber Security (and the alias Cybersecurity) routes to technology", routes("Cyber Security") === "TECH_CYBER" && routes("Cybersecurity") === "TECH_CYBER" && routes("Computer Science") === "TECH_CYBER");
  check("Nursing and Public Health route to health", routes("Nursing") === "HEALTH" && routes("Public Health") === "HEALTH");
  check("Agronomy and Civil Engineering route to science, environment and agriculture", routes("Agronomy") === "SCIENCE_ENV_AG" && routes("Civil Engineering") === "SCIENCE_ENV_AG");
  check("a pure science reaches science first, then health", routes("Chemistry") === "SCIENCE_ENV_AG+HEALTH");
  check("Agricultural Economics reaches economics and agriculture", routes("Agricultural Economics") === "MACRO_FINANCE+SCIENCE_ENV_AG");
  check("Education (a Mode 5 report is an economics study) routes to economics", routes("Education") === "MACRO_FINANCE" && routes("Economics Education") === "MACRO_FINANCE");
  check("History and Law have no automatic source", routes("History") === "" && routes("Law") === "" && /specialist supplies the data/.test(routeDepartment("History").basis));
  check("a social science filed under Humanities routes to economics", routes("International Relations") === "MACRO_FINANCE");
  check("an unknown department falls back to economics and says why", routes("Underwater Basket Weaving") === "MACRO_FINANCE" && /not in the department table/.test(routeDepartment("Underwater Basket Weaving").basis));
  check("no department recorded falls back to economics", routes(null) === "MACRO_FINANCE" && /No department is recorded/.test(routeDepartment(null).basis));
  check("routing keys ignore order", routingKey(["HEALTH", "MACRO_FINANCE"]) === routingKey(["MACRO_FINANCE", "HEALTH"]) && routingKey([]) === "none");

  // ─── World Bank ────────────────────────────────────────────────────────────
  const url = worldBankUrl("NY.GDP.MKTP.CD", 2000, 2023);
  check("World Bank URL: Nigeria, the code, the period, JSON, one page", url === "https://api.worldbank.org/v2/country/NGA/indicator/NY.GDP.MKTP.CD?format=json&date=2000:2023&per_page=100", url);
  const wb = parseWorldBank(wbAnswer("FP.CPI.TOTL.ZG", 2000, 2023, (y) => (y === 2001 ? null : y - 1990)), "FP.CPI.TOTL.ZG", 2000, 2023);
  check("World Bank: 23 values (the null year left out)", Object.keys(wb.values).length === 23 && wb.values[2001] === undefined && wb.values[2023] === 33);
  check("World Bank: last updated read from the meta", wb.lastUpdated === "2026-07-13");
  check("World Bank: years outside the period dropped", Object.keys(parseWorldBank(wbAnswer("X.Y.Z", 1995, 2023, () => 1), "X.Y.Z", 2000, 2023).values).length === 24);
  throws("World Bank: another country's series is refused", () => parseWorldBank(wbAnswer("X.Y.Z", 2000, 2001, () => 1, "GHA"), "X.Y.Z", 2000, 2001), /other than Nigeria/);
  throws("World Bank: another indicator is refused", () => parseWorldBank(wbAnswer("A.B.C", 2000, 2001, () => 1), "X.Y.Z", 2000, 2001), /other than Nigeria/);
  throws("World Bank: a bad code's message is a failure", () => parseWorldBank([{ message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }] }], "BAD", 2000, 2001), /refused the indicator BAD/);

  // ─── CBN ───────────────────────────────────────────────────────────────────
  const infMonths = parseCbnMonthly(cbnInflation());
  check("CBN: months parsed (Jan 2003 to Aug 2026)", infMonths.length === 23 * 12 + 8, infMonths.length);
  const decAvg = cbnAnnual(infMonths, "allItemsAverage", "december");
  check("CBN inflation: the December 12-month average is the year's figure", decAvg[2023] === 23.12 && decAvg[2003] === 3.12, decAvg[2023]);
  check("CBN inflation: a year without December (2026) is left out", decAvg[2026] === undefined);
  const mm = parseCbnMonthly(cbnMoneyMarket());
  const mpr = cbnAnnual(mm, "mpr", "mean", true);
  check("CBN MPR: 2006 has only December (0.00 = not in use), so the mean year is left out", mpr[2006] === undefined);
  check("CBN MPR: a full year is the mean of 12 months", mpr[2010] === 16.5, mpr[2010]);
  check("CBN: an empty string is missing, not zero", Object.keys(cbnAnnual(mm, "mrr", "mean")).length === 0);
  const tb = cbnSeries(mm, "treasuryBill", "mean", false, 2000, 2023);
  check("CBN series kept to the period and dated", Object.keys(tb.values).length === 18 && tb.lastUpdated === "data to M8 2026", tb.lastUpdated);
  throws("CBN: an answer with no months is a failure", () => parseCbnMonthly([]), /no months/);

  // ─── IMF (World Economic Outlook, DataMapper) ───────────────────────────────
  check("IMF URL names the indicator and Nigeria", imfUrl("NGDP_RPCH") === "https://www.imf.org/external/datamapper/api/v1/NGDP_RPCH/NGA");
  const imf = parseImf(imfAnswer("NGDP_RPCH", (y) => y - 2000), "NGDP_RPCH", 2000, 2023);
  check("IMF: Nigeria picked from an every-country answer, kept to the period (projections to 2031 dropped)", Object.keys(imf.values).length === 24 && imf.values[2023] === 23 && imf.values[2031] === undefined, Object.keys(imf.values).length);
  check("IMF: a multiplier turns US$ billions into dollars", parseImf(imfAnswer("NGDPD", () => 487.347), "NGDPD", 2023, 2023, 1e9).values[2023] === 487.347e9);
  check("IMF: an indicator with no Nigeria row is an empty series, not a failure", Object.keys(parseImf({ values: { LUR: { SDN: { 2020: 1 } } } }, "LUR", 2000, 2023).values).length === 0);
  throws("IMF: an unknown indicator (a country list, no values) is a failure", () => parseImf({ countries: { ABW: { label: "Aruba" } } }, "NOT_A_CODE", 2000, 2023), /does not publish the indicator NOT_A_CODE/);
  check("IMF: fallback entries keep the World Bank first", ["gdp_growth", "gdp_current_usd", "gdp_per_capita_usd", "population", "current_account_gdp"].every((k) => indicatorFor(k)!.sources[0].source === "WB" && indicatorFor(k)!.sources.some((s) => s.source === "IMF")));

  // ─── DHS Program (NDHS) ─────────────────────────────────────────────────────
  check("DHS URL: Nigeria, the indicator, the national figures", dhsUrl("CN_NUTS_C_HA2") === "https://api.dhsprogram.com/rest/dhs/data?countryIds=NG&indicatorIds=CN_NUTS_C_HA2&breakdown=national&perpage=1000&f=json");
  const dhs = parseDhs(dhsAnswer("RH_DELA_C_SKP"), "RH_DELA_C_SKP", 2000, 2025);
  check("DHS: one preferred national value per survey, in the period", JSON.stringify(dhs.values) === JSON.stringify({ 2003: 37, 2008: 40, 2013: 40.2, 2018: 45.3, 2024: 45.7 }), dhs.values);
  check("DHS: a DHS beats an MIS in the same year", parseDhs({ Data: [dhsRow("X", "NG2010DHS", 2010, 1, 5), dhsRow("X", "NG2010MIS", 2010, 1, 9, "MIS")] }, "X", 2000, 2025).values[2010] === 5);
  throws("DHS: two different national values for one survey year is refused", () => parseDhs({ Data: [dhsRow("X", "NG2010DHS", 2010, 1, 5), dhsRow("X", "NG2010DHS", 2010, 1, 6)] }, "X", 2000, 2025), /more than one national value for 2010/);
  throws("DHS: another country's survey is refused", () => parseDhs({ Data: [dhsRow("X", "GH2014DHS", 2014, 1, 5)] }, "X", 2000, 2025), /other than Nigeria's/);
  check("DHS: no rows is an empty series", Object.keys(parseDhs({ Data: [] }, "X", 2000, 2025).values).length === 0);
  throws("DHS: an answer with no Data is a failure", () => parseDhs({ error: "x" }, "X", 2000, 2025), /unexpected answer/);
  check("DHS falls in after the World Bank on the survey entries", ["stunting", "wasting", "skilled_birth_attendance", "contraceptive_prevalence"].every((k) => indicatorFor(k)!.sources[0].source === "WB" && indicatorFor(k)!.sources[1]?.source === "DHS"));
  check("Nursing is offered the NDHS measures", ["facility_delivery", "antenatal_4plus", "fully_vaccinated_children", "maternal_mortality_ratio", "life_expectancy"].every((k) => catalogueKeysForDomains(routeDepartment("Nursing").domains).includes(k)));

  // ─── CSV reader and Our World in Data ──────────────────────────────────────
  check("CSV: quoted commas, doubled quotes, CRLF, a BOM and blank lines", JSON.stringify(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,\n')) === JSON.stringify([["a", "b"], ["x, y", 'say "hi"'], ["1", ""]]));
  check("OWID URL: the chart's full CSV with short column names", owidUrl("co-emissions-per-capita") === "https://ourworldindata.org/grapher/co-emissions-per-capita.csv?v=1&csvType=full&useColumnShortNames=true");
  const owidCsv = ["entity,code,year,emissions_total_per_capita,note", "Ghana,GHA,2020,0.6,", '"Korea, North",PRK,2020,2.1,', "Nigeria,NGA,1999,0.5,", "Nigeria,NGA,2000,0.51,x", "Nigeria,NGA,2001,,", "Nigeria,NGA,2023,0.58,"].join("\n");
  const owid = parseOwid(owidCsv, "emissions_total_per_capita", 2000, 2023);
  check("OWID: Nigeria's rows only, in the period, an empty cell left out", JSON.stringify(owid.values) === JSON.stringify({ 2000: 0.51, 2023: 0.58 }), owid.values);
  throws("OWID: a column the chart no longer has is a failure", () => parseOwid(owidCsv, "gone", 2000, 2023), /no longer has the column gone/);
  throws("OWID: a CSV without code and year is a failure", () => parseOwid("a,b\n1,2", "b", 2000, 2023), /without code and year/);
  check("OWID: every chart names its origin for the notes", INDICATOR_CATALOGUE.every((i) => i.sources.every((s) => s.source !== "OWID" || s.origin.length > 10)));
  check("OWID: no chart from a non-commercial or proprietary origin is offered", !INDICATOR_CATALOGUE.some((i) => i.sources.some((s) => s.source === "OWID" && /cereal-yield|forest-area|per-capita-energy-use|share-electricity-renewables|electricity-generation/.test(s.slug))));
  check("Copernicus data carries the attribution its licence asks for", indicatorFor("temperature_anomaly")!.sources.some((s) => s.source === "OWID" && /Contains modified Copernicus Climate Change Service information/.test(s.origin) && /neither the European Commission nor ECMWF/.test(s.origin)));
  check("FAO crop series cite FAO's licence", ["maize_production", "rice_production", "cassava_production", "cocoa_production"].every((k) => indicatorFor(k)!.sources.some((s) => s.source === "OWID" && /FAO, FAOSTAT .*CC BY 4\.0/.test(s.origin))));
  check("Agricultural Economics is offered crop output (the agric-growth studies)", ["maize_production", "cassava_production"].every((k) => catalogueKeysForDomains(routeDepartment("Agricultural Economics").domains).includes(k)));
  check("Agronomy is offered crop, climate and land series", ["cereal_yield", "annual_precipitation", "temperature_anomaly", "arable_land", "co2_emissions_per_capita"].every((k) => catalogueKeysForDomains(routeDepartment("Agronomy").domains).includes(k)));
  check("Economics can still use CO2 (the growth–environment studies)", catalogueKeysForDomains(routeDepartment("Economics").domains).includes("co2_emissions_per_capita"));
  check("Cyber Security is offered the ICT series", ["internet_users", "mobile_subscriptions", "secure_internet_servers", "fixed_broadband"].every((k) => catalogueKeysForDomains(routeDepartment("Cyber Security").domains).includes(k)));

  // ─── NASA POWER ────────────────────────────────────────────────────────────
  check("NASA POWER URL: the monthly endpoint at the centre of Nigeria, from 1981 at the earliest", nasaPowerUrl("T2M", 1970, 2023) === "https://power.larc.nasa.gov/api/temporal/monthly/point?parameters=T2M&community=AG&longitude=8.6753&latitude=9.082&start=1981&end=2023&format=JSON");
  const power = parseNasaPower(
    { type: "Feature", properties: { parameter: { T2M: { "200001": 26.9, "200013": 24.72, "200113": 24.59, "200213": -999, "202313": 26.23, "202413": 26.05 } } } },
    "T2M",
    2000,
    2023
  );
  check("NASA POWER: month 13 is the year's value; months and -999 are left out; kept to the period", JSON.stringify(power.values) === JSON.stringify({ 2000: 24.72, 2001: 24.59, 2023: 26.23 }), power.values);
  throws("NASA POWER: a parameter it did not send is a failure", () => parseNasaPower({ properties: { parameter: { T2M: {} } } }, "RH2M", 2000, 2023), /does not publish the parameter RH2M/);
  throws("NASA POWER: a web page or error body is a failure", () => parseNasaPower({ messages: ["x"] }, "T2M", 2000, 2023), /unexpected answer/);
  check("NASA POWER series say they are one point, not a national average", indicatorFor("power_temperature_mean")!.name.includes("central Nigeria") && /not a national average/.test(SOURCE_REGISTRY.NASA_POWER.note({ source: "NASA_POWER", parameter: "T2M" }, { values: {}, lastUpdated: null }) ?? ""));

  // ─── The 8-second request ──────────────────────────────────────────────────
  check("the timeout is 20 seconds", FETCH_TIMEOUT_MS === 20_000);
  {
    const log: RequestLogEntry[] = [];
    const t0 = Date.now();
    await throwsAsync("a source that never answers fails at the timeout", () => timedGetJson("World Bank", "https://api.worldbank.org/x", log, { fetchImpl: fakeFetch((_, s) => hang(s)), timeoutMs: 60, print: quiet }), /did not answer within/);
    check("…and stops on time", Date.now() - t0 < 1_000, Date.now() - t0);
    check("…and is logged as timed out", log.length === 1 && log[0].timedOut && log[0].status === null && !log[0].ok);
  }
  {
    const log: RequestLogEntry[] = [];
    await throwsAsync("a 500 is a failure", () => timedGetJson("CBN", "https://www.cbn.gov.ng/api/x", log, { fetchImpl: fakeFetch(async () => ({ status: 500, body: "oops" })), print: quiet }), /answered 500/);
    check("…logged with its status", log[0]?.status === 500 && !log[0].timedOut);
    await throwsAsync("HTML instead of JSON is a failure", () => timedGetJson("CBN", "https://www.cbn.gov.ng/api/y", log, { fetchImpl: fakeFetch(async () => ({ status: 200, body: "<html>" })), print: quiet }), /did not send JSON/);
    const ok = await timedGetJson("CBN", "https://www.cbn.gov.ng/api/z", log, { fetchImpl: fakeFetch(async () => json([1])), print: quiet });
    check("a good answer is parsed and logged ok", Array.isArray(ok) && log[2]?.ok === true && log[2].bytes === 3);
  }
  {
    const slot = limiter(WORLD_BANK_CONCURRENCY);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 10 }, () =>
        slot(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 10));
          active--;
        })
      )
    );
    check("World Bank requests run at most three at a time", WORLD_BANK_CONCURRENCY === 3 && peak === 3, peak);
  }

  // ─── The orchestrator and its fallbacks ────────────────────────────────────
  const spec = (vars: [string, string | null][], start = 2000, end = 2023): ModelSpec => ({
    variables: vars.map(([symbol, key], i) => ({ symbol, name: symbol, measure: "", role: i === 0 ? "dependent" : "independent", catalogueKey: key })),
    equation: "GDP = b0 + b1INF + b2EXR + e",
    period: { start, end },
    frequency: "annual",
    technique: "ARDL",
    sourcesNamed: [],
    notes: [],
  });
  const memoryCache = (): SeriesCache & { store: Map<string, CachedSeries> } => {
    const store = new Map<string, CachedSeries>();
    return { store, get: async (k) => store.get(k) ?? null, set: async (k, v) => void store.set(k, v) };
  };
  const wbRoute = (value: (code: string, y: number) => number | null): Route => async (u) => {
    const code = /indicator\/([^?]+)/.exec(u)![1];
    const [, s, e] = /date=(\d+):(\d+)/.exec(u)!;
    return json(wbAnswer(decodeURIComponent(code), Number(s), Number(e), (y) => value(code, y)));
  };
  {
    const seen: string[] = [];
    const cache = memoryCache();
    const r = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"], ["EXR", "exchange_rate"]]), {
      cache,
      fetchImpl: fakeFetch(wbRoute((code, y) => (code === "NY.GDP.MKTP.CD" ? 69_448_756_000 + (y - 2000) * 1e9 : y - 1990)), seen),
      print: quiet,
    });
    check("GDP, INF, EXR: three World Bank requests, all to Nigeria", seen.length === 3 && seen.every((u) => u.startsWith("https://api.worldbank.org/v2/country/NGA/indicator/")), seen);
    check("…for the right indicator codes", ["NY.GDP.MKTP.CD", "FP.CPI.TOTL.ZG", "PA.NUS.FCRF"].every((c) => seen.some((u) => u.includes(`/${c}?`))));
    check("…every column complete, nothing missing", r.dataset.columns.every((c) => Object.keys(c.values).length === 24) && r.missing.length === 0);
    check("…GDP scaled to US$ billion with 2 decimals", r.dataset.columns[0].values[2000] === 69.45 && r.dataset.columns[0].unit === "US$ billion", r.dataset.columns[0].values[2000]);
    check("…each good series saved as the fallback copy", cache.store.size === 3 && cache.store.has("secondary_data_cache:WB:NY.GDP.MKTP.CD"));
    check("…the request log has one line per request", r.requests.length === 3 && r.requests.every((q) => q.ok && q.status === 200));
    const csv = datasetCsv(r.dataset);
    check("CSV: header of Year and the model's symbols", csv.split("\n")[0] === "Year,GDP,INF,EXR");
    check("CSV: one row per year, 2000–2023", csv.trim().split("\n").length === 25 && csv.split("\n")[1] === "2000,69.45,10.00,10.00" && csv.trim().split("\n")[24].startsWith("2023,"), csv.split("\n")[1]);
  }
  {
    // Inflation: the World Bank times out twice (first try and retry), the CBN answers (from 2003 only).
    const seen: string[] = [];
    const t0 = Date.now();
    const r = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"]]), {
      fetchImpl: fakeFetch(async (u, signal) => (u.includes("FP.CPI.TOTL.ZG") ? hang(signal) : u.includes("cbn.gov.ng") ? json(cbnInflation()) : wbRoute(() => 5e9)(u, signal)), seen),
      timeoutMs: 800,
      print: quiet,
    });
    const elapsed = Date.now() - t0;
    const col = r.dataset.columns[1];
    check("fallback: a World Bank series that times out twice falls to the CBN", col.source === "Central Bank of Nigeria" && col.code === "GetAllInflationRates.allItemsAverage", col.source);
    check("…and the years the CBN lacks are listed as missing", r.missing.some((m) => m.symbol === "INF" && /2000–2002/.test(m.reason)), r.missing);
    const infTries = r.requests.filter((q) => q.url.includes("FP.CPI.TOTL.ZG"));
    check("…both timed-out attempts are in the request log", infTries.length === 2 && infTries.every((q) => q.timedOut), infTries.map((q) => q.ms));
    check("…the first try gets 5/8 of the budget and the retry the rest", infTries[0].ms >= 480 && infTries[0].ms < 650 && infTries[0].ms + infTries[1].ms < 900, infTries.map((q) => q.ms));
    check("…and the whole World Bank series stays within its 8 s budget (800 ms here)", elapsed < 1_100, elapsed);
  }
  {
    // A hang on the first try, an answer on the retry: the series still comes from the World Bank.
    const calls = new Map<string, number>();
    const r = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["EXR", "exchange_rate"]]), {
      fetchImpl: fakeFetch(async (u, signal) => {
        const n = (calls.get(u) ?? 0) + 1;
        calls.set(u, n);
        return u.includes("PA.NUS.FCRF") && n === 1 ? hang(signal) : wbRoute(() => 100)(u, signal);
      }),
      timeoutMs: 800,
      print: quiet,
    });
    const exr = r.requests.filter((q) => q.url.includes("PA.NUS.FCRF"));
    check("retry: a first try that times out, then an answer, keeps the World Bank series", r.dataset.columns[1].source === "World Bank, World Development Indicators" && Object.keys(r.dataset.columns[1].values).length === 24);
    check("…logged as one timeout and one success", exr.length === 2 && exr[0].timedOut && exr[1].ok, exr);
    check("…and the healthy series was asked once only", r.requests.filter((q) => q.url.includes("NY.GDP.MKTP.CD")).length === 1);
  }
  {
    // An answer with no values, then one with values.
    const calls = new Map<string, number>();
    const r = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"]]), {
      fetchImpl: fakeFetch(async (u, signal) => {
        const n = (calls.get(u) ?? 0) + 1;
        calls.set(u, n);
        return wbRoute((code) => (code === "FP.CPI.TOTL.ZG" && n === 1 ? null : 7))(u, signal);
      }),
      timeoutMs: 800,
      print: quiet,
    });
    check("retry: an empty World Bank answer is asked once more", r.requests.filter((q) => q.url.includes("FP.CPI.TOTL.ZG")).length === 2 && r.dataset.columns[1].source === "World Bank, World Development Indicators");
  }
  {
    // 503 then an answer: retried. 404: not.
    const calls = new Map<string, number>();
    const r = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["EXR", "exchange_rate"]]), {
      fetchImpl: fakeFetch(async (u, signal) => {
        const n = (calls.get(u) ?? 0) + 1;
        calls.set(u, n);
        if (u.includes("NY.GDP.MKTP.CD") && n === 1) return { status: 503, body: "busy" };
        if (u.includes("PA.NUS.FCRF")) return { status: 404, body: "gone" };
        return wbRoute(() => 5e9)(u, signal);
      }),
      timeoutMs: 800,
      print: quiet,
    });
    check("retry: a 503 is asked once more and then succeeds", r.requests.filter((q) => q.url.includes("NY.GDP.MKTP.CD")).length === 2 && r.dataset.columns[0].source !== null);
    check("retry: a 404 is not retried", r.requests.filter((q) => q.url.includes("PA.NUS.FCRF")).length === 1);
  }
  {
    // A refused indicator code: the same answer again would change nothing.
    const seen: string[] = [];
    await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"]]), {
      fetchImpl: fakeFetch(async (u, signal) =>
        u.includes("FP.CPI.TOTL.ZG") ? json([{ message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }] }]) : u.includes("cbn.gov.ng") ? json(cbnInflation()) : wbRoute(() => 5e9)(u, signal),
      seen),
      timeoutMs: 800,
      print: quiet,
    });
    check("retry: a refused World Bank code is not retried", seen.filter((u) => u.includes("FP.CPI.TOTL.ZG")).length === 1, seen);
  }
  {
    // Both sources fail: the saved copy is used, and says so.
    const cache = memoryCache();
    await cache.set("secondary_data_cache:WB:FP.CPI.TOTL.ZG", { values: { 2000: 6.93, 2001: 18.87, 2023: 24.66 }, savedAt: "2026-09-27T10:00:00Z", lastUpdated: "2026-07-13" });
    const r = await fetchSecondaryData(spec([["INF", "inflation"], ["EXR", "exchange_rate"]]), {
      cache,
      fetchImpl: fakeFetch(async (u, signal) => (u.includes("PA.NUS.FCRF") ? wbRoute(() => 100)(u, signal) : { status: 503, body: "down" })),
      print: quiet,
    });
    const col = r.dataset.columns[0];
    check("fallback: with both sources down, the saved copy is used", col.values[2023] === 24.66 && /saved copy of 27 Sept 2026/.test(col.sourceNote ?? ""), col.sourceNote);
  }
  {
    const r = await fetchSecondaryData(spec([["INF", "inflation"], ["NSE", null]]), { fetchImpl: fakeFetch(async () => ({ status: 503, body: "down" })), print: quiet });
    check("fallback: nothing live and nothing saved → missing, with the reason", r.dataset.columns[0].source === null && r.missing.some((m) => m.symbol === "INF" && /Could not be fetched/.test(m.reason)));
    check("a variable outside the catalogue is an empty column for the specialist", r.dataset.columns[1].source === null && r.missing.some((m) => m.symbol === "NSE" && /specialist supplies it/.test(m.reason)));
  }

  // ─── Why a variable is missing (the codes) ─────────────────────────────────
  {
    const code = (r: { missing: { symbol: string; code?: string; sources?: string[] }[] }, symbol: string) => r.missing.find((m) => m.symbol === symbol);
    const down = fakeFetch(async () => ({ status: 503, body: "down" }));
    // Sources failed (a 503 on World Bank and CBN).
    const failedRun = await fetchSecondaryData(spec([["INF", "inflation"], ["NSE", null]]), { fetchImpl: down, timeoutMs: 400, print: quiet });
    const infSources = indicatorFor("inflation")!.sources.map((x) => SOURCE_REGISTRY[x.source].shortName);
    check("ALL_SOURCES_FAILED: its sources did not answer, each named in catalogue order", code(failedRun, "INF")?.code === "ALL_SOURCES_FAILED" && code(failedRun, "INF")?.sources?.join() === infSources.join(), code(failedRun, "INF"));
    const econSources = sourceNamesForDomains(["MACRO_FINANCE"]).map((n) => SOURCE_REGISTRY[n].shortName);
    check(
      "NO_CATALOGUE_MATCH: an unmatched variable names the department's sources",
      code(failedRun, "NSE")?.code === "NO_CATALOGUE_MATCH" && failedRun.missing.find((m) => m.symbol === "NSE")!.reason.includes(`None of the sources for this department (${econSources.join(", ")})`) && econSources.includes("CBN"),
      failedRun.missing
    );
    check("…both are sentences with no source-specific jargon about the World Bank or CBN only", !failedRun.missing.some((m) => /Not available from the World Bank or the CBN automatically/.test(m.reason)));
    // No automatic source for the department at all.
    const history = await fetchSecondaryData(spec([["X", null], ["Y", null]]), { routing: routeDepartment("History"), fetchImpl: down, print: quiet });
    check("NO_SOURCE_FOR_DOMAIN: every variable of a History project, naming the department", history.missing.length === 2 && history.missing.every((m) => m.code === "NO_SOURCE_FOR_DOMAIN" && /covers History/.test(m.reason)) && history.requests.length === 0, history.missing);
    // Every source answered with nothing for the period (the World Bank twice, as its policy retries an empty answer).
    const emptyRun = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["EXR", "exchange_rate"]]), {
      fetchImpl: fakeFetch(wbRoute((c) => (c === "PA.NUS.FCRF" ? null : 5e9))),
      timeoutMs: 400,
      print: quiet,
    });
    check("FETCHED_EMPTY: every source answered, with no value for the period", code(emptyRun, "EXR")?.code === "FETCHED_EMPTY" && /World Bank answered, but holds no value for Nigeria for 2000–2023/.test(emptyRun.missing.find((m) => m.symbol === "EXR")!.reason), emptyRun.missing);
    // One source empty, the other failing: worth another try, so not "empty".
    const mixed = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"]]), {
      fetchImpl: fakeFetch(async (u, signal) => (u.includes("cbn.gov.ng") ? { status: 503, body: "down" } : wbRoute((c) => (c === "FP.CPI.TOTL.ZG" ? null : 5e9))(u, signal))),
      timeoutMs: 400,
      print: quiet,
    });
    check("an empty answer plus a failure is ALL_SOURCES_FAILED (a later fetch could work)", code(mixed, "INF")?.code === "ALL_SOURCES_FAILED", mixed.missing);
    // Some years only.
    const gaps = await fetchSecondaryData(spec([["GDP", "gdp_current_usd"], ["INF", "inflation"]]), {
      fetchImpl: fakeFetch(wbRoute((c, y) => (c === "FP.CPI.TOTL.ZG" && y < 2003 ? null : 7))),
      print: quiet,
    });
    const gap = gaps.missing.find((m) => m.symbol === "INF");
    check("YEARS_MISSING: a fetched series with gaps lists its years", gap?.code === "YEARS_MISSING" && gap.years?.join() === "2000,2001,2002" && /2000–2002/.test(gap.reason), gap);
    check("the first two codes are permanent, the others are not", isPermanentMissing("NO_SOURCE_FOR_DOMAIN") && isPermanentMissing("NO_CATALOGUE_MATCH") && !isPermanentMissing("FETCHED_EMPTY") && !isPermanentMissing("ALL_SOURCES_FAILED") && !isPermanentMissing("YEARS_MISSING") && !isPermanentMissing(undefined));
    check("every code has a label for the card", Object.keys(MISSING_CODE_LABELS).length === 5 && Object.values(MISSING_CODE_LABELS).every((l) => l.length > 0));
    check("every reason sentence is plain text for the founder to review", typeof MISSING_TEXT.NO_CATALOGUE_MATCH([]) === "string" && /No automatic source publishes/.test(MISSING_TEXT.NO_CATALOGUE_MATCH([])));
  }
  {
    const seen: string[] = [];
    await fetchSecondaryData(spec([["MPR", "monetary_policy_rate"], ["TBR", "treasury_bill_rate"], ["INT", "interbank_rate"]], 2007, 2023), {
      fetchImpl: fakeFetch(async () => json(cbnMoneyMarket()), seen),
      print: quiet,
    });
    check("one CBN request serves every variable on that endpoint", seen.length === 1 && seen[0] === "https://www.cbn.gov.ng/api/GetAllMoneyMarketIndicators", seen);
  }
  {
    const imfRoute: Route = async (u) => (u.includes("worldbank") ? { status: 503, body: "down" } : json(imfAnswer(decodeURIComponent(/v1\/([^/]+)\//.exec(u)![1]), (y) => y / 100)));
    const r = await fetchSecondaryData(spec([["GRW", "gdp_growth"], ["DEBT", "government_debt_gdp"]]), { fetchImpl: fakeFetch(imfRoute), timeoutMs: 400, print: quiet });
    check("IMF: when the World Bank is down, growth comes whole from the IMF", r.dataset.columns[0].source === "International Monetary Fund, World Economic Outlook" && r.dataset.columns[0].code === "NGDP_RPCH" && Object.keys(r.dataset.columns[0].values).length === 24, r.dataset.columns[0]);
    check("IMF: the note warns the latest years can be estimates", /IMF estimates/.test(r.dataset.columns[0].sourceNote ?? ""));
    check("IMF: government debt (null at the World Bank) comes from the IMF", r.dataset.columns[1].code === "GGXWDG_NGDP" && r.missing.length === 0, r.missing);
  }

  // ─── The specialist's own dataset (the last resort) ───────────────────────
  {
    const model = spec([["INCID", null], ["AWARE", null], ["GDP", "gdp_current_usd"]], 2019, 2023);
    const fetched: Dataset = {
      start: 2019,
      end: 2023,
      frequency: "annual",
      columns: [
        { symbol: "INCID", name: "INCID", role: "dependent", catalogueKey: null, unit: null, decimals: 2, source: null, code: null, sourceNote: null, values: {} },
        { symbol: "AWARE", name: "AWARE", role: "independent", catalogueKey: null, unit: null, decimals: 2, source: null, code: null, sourceNote: null, values: {} },
        { symbol: "GDP", name: "GDP", role: "independent", catalogueKey: "gdp_current_usd", unit: "US$ billion", decimals: 2, source: "World Bank, World Development Indicators", code: "NY.GDP.MKTP.CD", sourceNote: "last updated 2026-07-13", values: { 2019: 448.12, 2020: 432.2, 2021: 440.83, 2022: 477.39, 2023: 363.85 } },
      ],
    };
    const template = uploadTemplateCsv(model, fetched);
    check("upload template: Year and the model's symbols, one row per year, fetched values filled in", template.split("\n")[0] === "Year,INCID,AWARE,GDP" && template.split("\n")[1] === "2019,,,448.12" && template.trim().split("\n").length === 6, template);
    const filled = template
      .replace("2019,,,", "2019,12,3.5,")
      .replace("2020,,,", "2020,15,3.9,")
      .replace("2021,,,", "2021,,4.10,")
      .replace("2022,,,", "2022,\"1,021\",n/a,")
      .replace("2023,,,", "2023,30,4.8,");
    const up = parseUploadedDataset(filled, model, { sourceDescription: "NBS Cybersecurity Survey 2024", previous: fetched });
    const col = (s: string) => up.dataset.columns.find((c) => c.symbol === s)!;
    check("upload: values read, a quoted thousands separator understood, n/a and empty cells left empty", JSON.stringify(col("INCID").values) === JSON.stringify({ 2019: 12, 2020: 15, 2022: 1021, 2023: 30 }) && col("AWARE").values[2022] === undefined && col("AWARE").values[2021] === 4.1, col("INCID").values);
    check("upload: decimals follow the data (4.10 → 2 places)", col("AWARE").decimals === 2 && col("INCID").decimals === 0);
    check("upload: a column changed by the specialist is cited to what they say", col("INCID").source === "NBS Cybersecurity Survey 2024" && col("INCID").sourceNote === "supplied by the specialist" && col("INCID").code === null);
    check("upload: a column left exactly as fetched keeps its own source", col("GDP").source === "World Bank, World Development Indicators" && col("GDP").code === "NY.GDP.MKTP.CD");
    check("upload: gaps are listed as YEARS_MISSING", up.missing.some((m) => m.symbol === "INCID" && m.code === "YEARS_MISSING" && /2021/.test(m.reason)) && up.missing.some((m) => m.symbol === "AWARE" && /2022/.test(m.reason)));
    check("upload: the CSV it becomes is the model's, in model order", datasetCsv(up.dataset).split("\n")[0] === "Year,INCID,AWARE,GDP");
    const changedGdp = parseUploadedDataset(filled.replace("448.12", "450.00"), model, { sourceDescription: "CBN Statistical Bulletin 2023", previous: fetched });
    check("upload: a fetched column edited by hand becomes the specialist's", changedGdp.dataset.columns[2].source === "CBN Statistical Bulletin 2023");
    check("upload: columns in any order and any letter case", parseUploadedDataset("year,gdp,aware,incid\n2019,1,2,3\n", model, { sourceDescription: "X source" }).dataset.columns.map((c) => c.values[2019]).join() === "3,2,1");
    const problems = (text: string) => {
      try {
        parseUploadedDataset(text, model, { sourceDescription: "X source" });
        return [];
      } catch (e) {
        return e instanceof UploadedDatasetError ? e.problems : [String(e)];
      }
    };
    check("upload refused: a column for a variable that is not in the model, and one that is missing", (() => {
      const p = problems("Year,INCID,AWARE,FOO\n2019,1,2,3\n");
      return p.some((x) => /"FOO" is not a variable in Chapter 3's model/.test(x)) && p.some((x) => /no column for GDP/.test(x));
    })());
    check("upload refused: the first column is not Year", problems("Date,INCID,AWARE,GDP\n2019,1,2,3\n").some((x) => /first column must be "Year"/.test(x)));
    check("upload refused: a year outside the period, a year twice, a word for a number", (() => {
      const p = problems("Year,INCID,AWARE,GDP\n2018,1,2,3\n2019,1,2,3\n2019,1,2,3\n2020,one,2,3\n");
      return p.some((x) => /2018 is outside the model's period, 2019–2023/.test(x)) && p.some((x) => /2019 appears twice/.test(x)) && p.some((x) => /Row 5 \(2020\), INCID: "one" is not a number/.test(x));
    })());
    check("upload refused: a column with no values at all", problems("Year,INCID,AWARE,GDP\n2019,,2,3\n").some((x) => /INCID has no values/.test(x)));
    check("upload refused: an empty file, a file too large", problems("Year,INCID,AWARE,GDP\n").some((x) => /no data rows/.test(x)) && problems("x".repeat(MAX_UPLOAD_CHARS + 1)).some((x) => /too large/.test(x)));
    check("upload refused: every problem is reported at once (up to 20)", problems(["Year,INCID,AWARE,GDP", ...Array.from({ length: 30 }, (_, i) => `${1990 + i},1,2,3`)].join("\n")).length === 21);
  }

  // ─── Statistics (EViews formulas) ──────────────────────────────────────────
  const s = describeColumn("X", [1, 2, 3, 4, 5]);
  const near = (a: number | null, b: number, eps = 1e-4) => a !== null && Math.abs(a - b) < eps;
  check("mean, median, max, min", s.mean === 3 && s.median === 3 && s.maximum === 5 && s.minimum === 1);
  check("Std. Dev. with N−1", near(s.stdDev, 1.58114), s.stdDev);
  check("skewness 0 and kurtosis 1.7 (population σ)", near(s.skewness, 0) && near(s.kurtosis, 1.7), [s.skewness, s.kurtosis]);
  check("Jarque-Bera and its probability", near(s.jarqueBera, 0.352083) && near(s.probability, 0.838593), [s.jarqueBera, s.probability]);
  check("median of an even count", describeColumn("X", [4, 1, 3, 2]).median === 2.5);
  check("a constant series has no skewness", describeColumn("X", [2, 2, 2]).skewness === null);
  check("Pearson: perfect and inverse", near(pearson([1, 2, 3, 4], [2, 4, 6, 8]), 1) && near(pearson([1, 2, 3, 4], [8, 6, 4, 2]), -1));
  check("Pearson: fewer than three pairs is not computed", pearson([1, 2], [3, 4]) === null);
  const ds: Dataset = {
    start: 2000,
    end: 2004,
    frequency: "annual",
    columns: [
      { symbol: "Y", name: "y", role: "dependent", catalogueKey: "gdp_current_usd", unit: "US$ billion", decimals: 2, source: "World Bank, World Development Indicators", code: "NY.GDP.MKTP.CD", sourceNote: "last updated 2026-07-13", values: { 2000: 1, 2001: 2, 2002: 3, 2003: 4, 2004: 5 } },
      { symbol: "X", name: "x", role: "independent", catalogueKey: "inflation", unit: "%", decimals: 2, source: "Central Bank of Nigeria", code: "GetAllInflationRates.allItemsAverage", sourceNote: null, values: { 2001: 4, 2002: 6, 2003: 8, 2004: 10 } },
      { symbol: "Z", name: "z", role: "independent", catalogueKey: null, unit: null, decimals: 2, source: null, code: null, sourceNote: null, values: {} },
    ],
  };
  check("CSV: a missing value is an empty cell", datasetCsv(ds).split("\n")[1] === "2000,1.00,,");
  const corr = correlationMatrix(ds);
  check("correlations use the years both have, and skip unfetched columns", corr.symbols.join() === "Y,X" && near(corr.matrix[0][1], 1));
  const notes = datasetNotes(ds);
  check("notes: source, code, date and gaps per column", notes[1].includes("Source: World Bank, World Development Indicators (NY.GDP.MKTP.CD), last updated 2026-07-13") && notes[2].includes("No value for 2000.") && notes[3].includes("Not fetched"), notes);
  check("the statistics table has the EViews rows", /^Statistic \| Y \| X/.test(statsTableText([describeColumn("Y", [1, 2, 3]), describeColumn("X", [4, 6, 8])])) && statsTableText([describeColumn("Y", [1, 2, 3])]).includes("Jarque-Bera"));
  check("year ranges read naturally", yearRanges([2003, 2000, 2001, 2002, 2007]) === "2000–2003, 2007");

  // ─── Reading the model from Chapter 3 ──────────────────────────────────────
  const CH3 = [
    "[H1] CHAPTER THREE",
    "[H1] RESEARCH METHODOLOGY",
    "[H2] 3.1 Research Design",
    "The study adopts an ex post facto design. Ade (2019) used data from 1981 to 2016.",
    "[H2] 3.2 Sources of Data",
    "Annual time series data for Nigeria covering the period 2000 to 2023 were obtained from the World Bank World Development Indicators and the CBN Statistical Bulletin.",
    "[H3] 3.2.1 Description of Variables",
    "Gross domestic product (GDP) is measured in current US dollars. Inflation rate (INF) is the annual percentage change in consumer prices. Exchange rate (EXR) is the official naira to US dollar rate.",
    "[H2] 3.3 Model Specification",
    "GDP = β0 + β1INF + β2EXR + μ",
    "[H2] 3.4 Ethical Considerations",
    "Secondary data raise no ethical concerns.",
  ].join("\n");
  const excerpt = relevantSections(CH3 + "\n" + "x ".repeat(120));
  check("the excerpt keeps the data and model sections with their sub-sections", excerpt.includes("3.2 Sources of Data") && excerpt.includes("3.2.1 Description of Variables") && excerpt.includes("3.3 Model Specification"));
  check("…and leaves out the rest", !excerpt.includes("3.1 Research Design") && !excerpt.includes("Ethical"));
  check("a chapter with no headings is sent whole", relevantSections("plain text ".repeat(40)) === "plain text ".repeat(40));
  check("stated periods: both ranges found", JSON.stringify(statedPeriods(CH3)) === JSON.stringify([{ start: 1981, end: 2016 }, { start: 2000, end: 2023 }]));
  check("stated periods: 'between … and …' and dashes", statedPeriods("between 1990 and 2020").length === 1 && statedPeriods("2000–2023").length === 1 && statedPeriods("2000-2003").length === 0);
  const now = new Date("2026-09-27T12:00:00Z");
  check("the last complete year is last year", lastCompleteYear(now) === 2025);
  const good = validateSpec(
    {
      dependent: { symbol: "GDP", name: "Gross domestic product", measure: "current US$", catalogueKey: "gdp_current_usd" },
      independents: [
        { symbol: "INF", name: "Inflation rate", measure: "annual %", catalogueKey: "inflation" },
        { symbol: "lnEXR", name: "Exchange rate", measure: "naira per US$", catalogueKey: "exchange_rate" },
        { symbol: "INF", name: "Inflation rate", measure: "", catalogueKey: "inflation" },
        { symbol: "FDI", name: "Foreign direct investment", measure: "", catalogueKey: "fdi_usd" },
        { symbol: "UNR", name: "Unemployment", measure: "", catalogueKey: "made_up_key" },
      ],
      equation: "GDP = β0 + β1INF + β2EXR + μ",
      periodStart: 2000,
      periodEnd: 2023,
      frequency: "annual",
      technique: "ARDL",
      sourcesNamed: ["World Bank WDI", "CBN Statistical Bulletin"],
    },
    CH3 + " UNR",
    now
  );
  check("spec: GDP dependent, INF and EXR independent (log prefix removed)", good.variables.map((v) => `${v.symbol}:${v.role}:${v.catalogueKey}`).join() === "GDP:dependent:gdp_current_usd,INF:independent:inflation,EXR:independent:exchange_rate,UNR:independent:null", good.variables);
  check("spec: a duplicate and an invented variable are noted", good.notes.some((n) => /INF was listed twice/.test(n)) && good.notes.some((n) => /FDI .* is not in Chapter 3/.test(n)), good.notes);
  check("spec: an unknown catalogue key becomes unmatched", good.variables.find((v) => v.symbol === "UNR")?.catalogueKey === null);
  const healthOnly = validateSpec(
    { dependent: { symbol: "GDP", catalogueKey: "gdp_current_usd" }, independents: [{ symbol: "INF", catalogueKey: "inflation" }, { symbol: "EXR", catalogueKey: "exchange_rate" }], periodStart: 2000, periodEnd: 2023 },
    CH3,
    now,
    catalogueKeysForDomains(["HEALTH"])
  );
  check("spec: a real catalogue key the department is not offered becomes unmatched", healthOnly.variables.find((v) => v.symbol === "EXR")?.catalogueKey === null && healthOnly.variables.find((v) => v.symbol === "INF")?.catalogueKey === "inflation", healthOnly.variables);
  check("spec: period and technique kept", good.period.start === 2000 && good.period.end === 2023 && good.technique === "ARDL" && good.sourcesNamed.length === 2);
  const fixed = validateSpec({ dependent: { symbol: "GDP", catalogueKey: "gdp_current_usd" }, independents: JSON.stringify({ independents: [{ symbol: "INF", catalogueKey: "inflation" }] }), periodStart: 2001, periodEnd: 2022, frequency: "quarterly" }, CH3.replace("1981 to 2016", "earlier years"), now);
  check("spec: a list sent as a JSON string is unwrapped", fixed.variables.length === 2);
  check("spec: the period the chapter states wins over a misread one", fixed.period.start === 2000 && fixed.period.end === 2023 && fixed.notes.some((n) => /chapter's period is used/.test(n)), fixed.notes);
  check("spec: quarterly data is flagged (the dataset is annual)", fixed.frequency === "quarterly" && fixed.notes.some((n) => /dataset is annual/.test(n)));
  const future = validateSpec({ dependent: { symbol: "GDP", catalogueKey: "gdp_current_usd" }, independents: [{ symbol: "INF", catalogueKey: "inflation" }], periodStart: 2005, periodEnd: 2027 }, "GDP INF over 2005 to 2027 " + "x".repeat(200), now);
  check("spec: years not yet complete are cut, with a note", future.period.end === 2025 && future.notes.some((n) => /last complete year/.test(n)));
  throws("spec: no dependent variable is refused", () => validateSpec({ dependent: { symbol: "", catalogueKey: "none" }, independents: [], periodStart: 2000, periodEnd: 2023 }, CH3, now), /dependent variable/);
  throws("spec: no explanatory variable is refused", () => validateSpec({ dependent: { symbol: "GDP", catalogueKey: "gdp_current_usd" }, independents: [], periodStart: 2000, periodEnd: 2023 }, CH3, now), /explanatory variable/);
  throws("spec: no period is refused", () => validateSpec({ dependent: { symbol: "GDP" }, independents: [{ symbol: "INF" }] }, "GDP and INF " + "x".repeat(300), now), /period of the data/);
  check("spec errors are ModelSpecError", (() => {
    try {
      validateSpec({}, CH3, now);
      return false;
    } catch (e) {
      return e instanceof ModelSpecError;
    }
  })());

  // ─── Company studies (12 Dec 2026) ─────────────────────────────────────────
  const filed = (title: string, filedAt = "2022-03-30", type = "Financial Statements", url = "https://doclib.ngxgroup.com/Financial_NewsDocs/a.pdf") => annualYear({ title, filedAt, type, url });
  check("filings: audited annual accounts and their year", filed("ZENITH BANK PLC- AUDITED FINANCIAL STATEMENT FOR 2021") === 2021 && filed("AIICO INSURANCE AUDITED DEC 2013", "2014-07-11") === 2013);
  check("filings: no year in the title is the year before it was filed", filed("AUDITED FINANCIAL STATEMENT FOR") === 2021);
  check("filings: QUARTER 5 is the audited year", filed("ZENITH BANK PLC- QUARTER 5 - FINANCIAL STATEMENT FOR 2023", "2024-04-08") === 2023);
  check("filings: half-years, quarters, unaudited accounts and notices are not", ["UNAUDITED ACCOUNTS 2021", "AUDITED HALF YEAR 2021", "QUARTER 4 FINANCIAL STATEMENT 2021", "NOTICE OF DELAY AUDITED 2021", "AUDITED JUNE 2022"].every((t) => filed(t) === null));
  check("filings: only the Exchange's own PDFs are opened", isFilingUrl("https://doclib.ngxgroup.com/x/a.pdf") && !isFilingUrl("https://doclib.ngxgroup.com.evil.test/a.pdf") && !isFilingUrl("http://doclib.ngxgroup.com/a.pdf"));
  const entry = parseFilings('<feed><entry><d:Id m:type="Edm.Int32">7</d:Id><d:Type_of_Submission>Financial Statements</d:Type_of_Submission><d:CompanySymbol>nem</d:CompanySymbol><d:CompanyName>A &amp; B PLC</d:CompanyName><d:Description>AUDITED 2020</d:Description><d:Url>https://doclib.ngxgroup.com/a b.pdf</d:Url><d:Created>2021-03-01T00:00:00Z</d:Created></entry></feed>');
  check("filings: the index is read", entry.length === 1 && entry[0].id === 7 && entry[0].symbol === "NEM" && entry[0].company === "A & B PLC" && entry[0].url.endsWith("a%20b.pdf"), entry);
  const yearsOf = (symbol: string, years: number[], from: number) => years.map((y, i) => ({ id: from + i, symbol, financialYear: y, filedAt: `${y + 1}-03-01` }));
  const sample = planSample(
    [{ name: "One", symbols: ["OLD", "NEW"] }, { name: "Two", symbols: ["TWO"] }, { name: "Thin", symbols: ["THIN"] }],
    [...yearsOf("OLD", [2013, 2014, 2015], 1), ...yearsOf("NEW", [2016, 2017, 2018], 10), ...yearsOf("TWO", [2014, 2015, 2017, 2018], 20), ...yearsOf("THIN", [2018], 30)],
    { start: 2014, end: 2018 },
    { priorYear: true }
  );
  check("sample: a renamed company is one company, with the year before the period", sample.chosen[0].name === "One" && Object.keys(sample.chosen[0].filings).length === 6, sample);
  check("sample: a missing year is covered by the next accounts; too few years leaves a company out", sample.chosen[1].covered === 5 && sample.left.map((c) => c.name).join() === "Thin", sample);

  const page = "Statements of financial position As at 31 December 2021 Total assets 1,182,685 1,102,921 Total liabilities 1,063,127 Loss for the year (2,500)";
  const read = checkFigures(
    [
      { item: "total_assets", year: 2021, printed: "1,182,685", page: 1, multiplier: 1000 },
      { item: "total_assets", year: 2020, printed: "1,102,921", page: 1, multiplier: 1000 },
      { item: "total_liabilities", year: 2021, printed: "1,063,128", page: 1, multiplier: 1000 },
      { item: "profit_after_tax", year: 2021, printed: "(2,500)", page: 1, multiplier: 1000 },
      { item: "revenue", year: 2015, printed: "1,182,685", page: 1, multiplier: 1000 },
    ],
    [page, "other page"],
    [0, 1],
    ["total_assets", "total_liabilities", "profit_after_tax", "revenue"],
    2021
  );
  check("accounts: a figure is kept in full naira, with last year's", read.items[2021].total_assets.value === 1_182_685_000 && read.items[2020].total_assets.value === 1_102_921_000, read);
  check("accounts: a bracketed figure is negative", read.items[2021].profit_after_tax.value === -2_500_000);
  check("accounts: a figure that is not printed on the page, or is of another year, is thrown away", !read.items[2021].total_liabilities && !read.items[2015] && read.refused.length === 2, read.refused);
  const footer = checkFigures([{ item: "total_assets", year: 2021, printed: "1,182,685", page: 1, multiplier: 1 }], ["nothing here", page], [0, 1], ["total_assets"], 2021);
  check("accounts: a footer number is corrected to the page the figure is on", footer.items[2021]?.total_assets.page === 2, footer);
  const swapped = checkFigures([{ item: "total_assets", year: 2021, printed: "1,182,685", page: 1, multiplier: 1 }, { item: "total_liabilities", year: 2021, printed: "1,182,685", page: 1, multiplier: 1 }], [page], [0], ["total_assets", "total_liabilities"], 2021);
  check("accounts: equity and liabilities is never read as liabilities", !swapped.items[2021].total_liabilities);

  check("formula: what it needs is read, derived measures unpacked", itemsNeeded([parseFormula("total_liabilities / total_assets")!, parseFormula("big4")!]).sort().join() === "auditor,total_assets,total_liabilities");
  check("formula: anything not on the list is refused", ["share_price * 2", "ln(total_assets", "constructor", "total_assets; 1"].every((f) => parseFormula(f) === null));

  check("annual reports: staff upload PDFs up to 50 MB, a client never does", canUpload("WORKER", "report") && canUpload("ADMIN", "report") && !canUpload("CLIENT", "report", { ownsProject: true, activeDataPause: true }) && contentTypeFor("report", "a.pdf") === "application/pdf" && contentTypeFor("report", "a.docx") === null && maxBytesFor("report") === 50 * 1024 * 1024);
  const reportPath = buildPrivatePath({ projectDbId: "c".repeat(25), purpose: "report", targetId: REPORT_TARGET, random: "a".repeat(24), ext: "pdf" });
  check("annual reports: their path is one an upload may use", parsePrivatePath(reportPath)?.targetId === REPORT_TARGET && parseStoredPath(reportPath)?.purpose === "report");

  const inMoney = (f: string) => changesWithUnit(parseFormula(f)!);
  check("formula: an amount of money is told from a ratio", inMoney("ln(total_assets)") && inMoney("profit_after_tax") && !inMoney("total_liabilities / total_assets") && !inMoney("delta(revenue) / lag(total_assets)") && !inMoney("big4"));
  check("accounts: the rubbish behind a bad scan counts as a picture", isScanned(Array(10).fill("5sn5snn5555 ccccc nsnss 35e11e1".repeat(20))) && !isScanned(Array(10).fill("Total assets of the Group 1,234 ".repeat(20))));

  const firmSpec = {
    panel: { unit: "Company", listedCompanies: true, entities: [], population: "banks", sampleSize: null },
    variables: [
      { symbol: "ROA", name: "Return on assets", measure: "", role: "dependent", catalogueKey: null, formula: "profit_after_tax / total_assets" },
      { symbol: "LEV", name: "Leverage", measure: "", role: "independent", catalogueKey: null, formula: "total_liabilities / total_assets" },
      { symbol: "TQ", name: "Tobin's Q", measure: "", role: "independent", catalogueKey: null, formula: null },
    ],
    equation: "",
    period: { start: 2014, end: 2018 },
    frequency: "annual",
    technique: "Panel least squares",
    sourcesNamed: [],
    notes: [],
  } as unknown as ModelSpec;
  const plans = ["A", "B", "C", "D"].map((name, c) => ({ name, symbols: [name], covered: 5, filings: Object.fromEntries([2014, 2015, 2016, 2017, 2018].map((y, t) => [y, c * 10 + t])) }));
  const figure = (value: number) => ({ value, page: 1, printed: String(value) });
  const readings = plans.flatMap((p, c) =>
    [2014, 2015, 2016, 2017, 2018].map((y, t) => ({
      filingId: c * 10 + t,
      financialYear: y,
      currency: "NGN",
      items: { [y]: { total_assets: figure(c === 0 && y === 2016 ? 1_000_000 : 1000), total_liabilities: figure(400 + 37 * c + 11 * ((t * 3 + c) % 5)), profit_after_tax: figure(90 - 9 * ((t * 3 + c) % 5) + 5 * c + (t % 2)) }, ...(c === 0 && y === 2017 ? { 2016: { total_assets: figure(1000) } } : {}) },
    }))
  );
  const firm = buildCompanyDataset(firmSpec, plans, readings);
  check("company dataset: one row per company per year, worked out from the accounts", rowKeys(firm.dataset).length === 20 && firm.dataset.columns[1].values[panelKey(1, 2014)] === 0.448, firm.dataset.columns[1].values);
  check("company dataset: a figure a thousand times off next year's comparative is not used, and is named", firm.dataset.columns[0].values[panelKey(0, 2016)] === undefined && firm.warnings.some((w) => /A 2016: Total assets/.test(w)), firm.warnings);
  const derived = buildCompanyDataset(firmSpec, plans, readings.map((r) => ({ ...r, items: Object.fromEntries(Object.entries(r.items).map(([y, v]) => { const { total_liabilities: tl, ...rest } = v as Record<string, { value: number; page: number; printed: string }>; return [y, tl ? { ...rest, total_equity: { ...tl, value: Number(rest.total_assets.value) - tl.value } } : rest]; })) })));
  check("company dataset: liabilities not printed are assets less equity", derived.dataset.columns[1].values[panelKey(1, 2014)] === 0.448 && derived.evidence.some((e) => /assets less total equity/.test(e.printed)));
  const dollars = buildCompanyDataset({ ...firmSpec, variables: [...firmSpec.variables, { symbol: "SIZE", name: "Firm size", measure: "", role: "control", catalogueKey: null, formula: "ln(total_assets)" }] } as ModelSpec, plans, readings.map((r) => (r.filingId >= 30 ? { ...r, currency: "USD" } : r))).dataset.columns;
  check("company dataset: a dollar reporter keeps its ratios and loses its money amounts", dollars[3].values[panelKey(3, 2015)] === undefined && dollars[3].values[panelKey(2, 2015)] !== undefined && dollars[1].values[panelKey(3, 2015)] !== undefined);
  check("company dataset: a measure the accounts do not hold is the specialist's", firm.missing.some((m) => m.symbol === "TQ" && m.code === "NO_CATALOGUE_MATCH"));
  const est = estimateDataset(firm.dataset, firmSpec);
  check("estimation: pooled, fixed and random effects on the complete rows", est.results?.regressions.length === 3 && est.results.regressions[0].observations === 19 && est.results.selected !== null, est);
  check("estimation: leverage has the sign the figures were built with", (est.results?.regressions[1].coefficients.find((c) => c.name === "LEV")?.coefficient ?? 1) < 0);
  check("estimation: the missing variable is named in the notes", est.results!.notes.some((n) => /TQ has no data/.test(n)));
  check("estimation: the chapter's tables carry the results", /Hausman/.test(estimationText(est.results!)) && /LEV \| -/.test(estimationText(est.results!)));
  check("company csv: the company comes first, then the year", datasetCsv(firm.dataset).split("\n")[0] === "Company,Year,ROA,LEV,TQ");
  const back = parseUploadedDataset(uploadTemplateCsv(firmSpec, firm.dataset).replace(/^(\w,20\d\d,[^,]*,[^,]*),$/gm, "$1,1.5").replace(/^(D,2018,[^,]*,[^,]*),1.5$/m, "$1,2.5"), firmSpec, { sourceDescription: "Annual reports", previous: firm.dataset });
  check("company csv: the completed template comes back as the same table", back.dataset.panel?.entities.length === 4 && back.dataset.columns[2].values[panelKey(3, 2018)] === 2.5 && back.dataset.columns[1].source === firm.dataset.columns[1].source, back);

  // ─── The World Bank's whole list ───────────────────────────────────────────
  const wdi = [
    { code: "NE.TRD.GNFS.ZS", name: "Trade (% of GDP)", note: "" },
    { code: "SE.SEC.ENRR", name: "School enrollment, secondary (% gross)", note: "" },
    { code: "SP.POP.TOTL", name: "Population, total", note: "" },
  ];
  check("World Bank search: British and Nigerian names find the series", wdiCandidates(wdi, { name: "Trade openness", measure: "exports plus imports, % of GDP" })[0]?.code === "NE.TRD.GNFS.ZS" && wdiCandidates(wdi, { name: "Secondary school enrolment", measure: "" })[0]?.code === "SE.SEC.ENRR");
  check("World Bank search: nothing alike is no candidate", wdiCandidates(wdi, { name: "Tobin's Q", measure: "" }).length === 0);
  check("World Bank search: only CC BY 4.0 series are used", isOpenLicence([{ id: "License_Type", value: "CC BY-4.0" }]) && !isOpenLicence([{ id: "License_Type", value: "Restricted" }]));
  check("Chapter 3 is told what can be collected", /Audited annual reports|audited annual reports/.test(obtainableDataNote("Accounting")) && /Trade|GDP/.test(obtainableDataNote("Economics")) && !/market price of shares can/.test(obtainableDataNote("Accounting")));

  // ─── The private store ─────────────────────────────────────────────────────
  check("a dataset CSV may be stored under source", contentTypeFor("source", "a.csv") === "text/csv" && contentTypeFor("source", "a.pdf") === "application/pdf");
  const p = buildPrivatePath({ projectDbId: "ckprojectid0000000000000", purpose: "source", targetId: "secondary-data", random: "a".repeat(24), ext: "csv" });
  check("the dataset path is a valid stored path", parseStoredPath(p)?.purpose === "source");
  check("…that no upload can use", parsePrivatePath(p) === null);

  // ─── Company reports on the companies' own websites, and the shared library (14 Dec 2026) ───
  check("a holding company and its bank share a key", companyKey("Guaranty Trust Holding Company Plc") === companyKey("GUARANTY TRUST BANK PLC"), [companyKey("Guaranty Trust Holding Company Plc"), companyKey("GUARANTY TRUST BANK PLC")]);
  check("Access Bank and Access Holdings share a key", companyKey("Access Bank Plc") === "access" && companyKey("Access Holdings Plc") === "access");
  check("insurers keep the word insurance", companyKey("AIICO Insurance Plc") === "aiico insurance");
  check("& is and, punctuation goes", companyKey("Cadbury Nigeria Plc.") === "cadbury" && companyKey("A & B Co.") === companyKey("A and B Company"));
  check("a name of filler words alone keeps them", companyKey("The Bank Plc") === "the bank plc");
  check("former names give more keys", keysOf({ name: "Access Holdings Plc", aliases: ["Diamond Bank Plc"] }).join("|") === "access|diamond");
  check("same company under a longer name", sameCompanyKey("zenith", "zenith international"));
  check("…whole words only", !sameCompanyKey("fidelity", "fid") && !sameCompanyKey("", "x") && !sameCompanyKey("union", "unity"));
  check("website from a full address", siteDomain("https://www.ZenithBank.com/investors") === "zenithbank.com" && siteDomain("aiicoplc.com.ng") === "aiicoplc.com.ng");
  check("no website from junk or an IP", siteDomain("") === null && siteDomain("not a site") === null && siteDomain("http://10.0.0.1/x") === null);
  check("a report on the company's own site or subdomain", onCompanyDomain("https://ir.zenithbank.com/a.pdf", "zenithbank.com") && onCompanyDomain("https://www.zenithbank.com/a.pdf", "zenithbank.com"));
  check("…never another site, http, a look-alike or a port", !onCompanyDomain("https://zenithbank.com.evil.io/a.pdf", "zenithbank.com") && !onCompanyDomain("http://zenithbank.com/a.pdf", "zenithbank.com") && !onCompanyDomain("https://notzenithbank.com/a.pdf", "zenithbank.com") && !onCompanyDomain("https://zenithbank.com:8443/a.pdf", "zenithbank.com") && !onCompanyDomain("https://u:p@zenithbank.com/a.pdf", "zenithbank.com"));
  check("private and loopback addresses are refused", ["127.0.0.1", "10.2.3.4", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"].every((a) => !isPublicAddress(a)));
  check("public addresses pass", ["41.58.1.1", "8.8.8.8", "172.32.0.1", "2a00:1450:4001::1"].every(isPublicAddress));
  check("a PDF is told by its first bytes", isPdf(new TextEncoder().encode("%PDF-1.7 x")) && !isPdf(new TextEncoder().encode("<html>")));
  const robots = "User-agent: *\nDisallow: /private/\nAllow: /private/reports/\nDisallow: /*.zip$\n\nUser-agent: BadBot\nDisallow: /";
  check("robots.txt: allowed outside the rules", robotsAllows(robots, "/investors/ar2019.pdf"));
  check("robots.txt: a disallowed folder", !robotsAllows(robots, "/private/x.pdf"));
  check("robots.txt: the longer Allow wins", robotsAllows(robots, "/private/reports/ar.pdf"));
  check("robots.txt: wildcards and $", !robotsAllows(robots, "/files/a.zip") && robotsAllows(robots, "/files/a.zip.pdf"));
  check("robots.txt: another bot's group is not ours", robotsAllows("User-agent: BadBot\nDisallow: /", "/a.pdf"));
  check("robots.txt: our own group wins over *", !robotsAllows("User-agent: *\nAllow: /\n\nUser-agent: EduCraft\nDisallow: /reports/", "/reports/a.pdf"));
  check("robots.txt: an empty file allows everything", robotsAllows("", "/a.pdf"));
  const copy = (c: Partial<ReportCopy>): ReportCopy => ({ id: 1, source: "WEB", companyKey: "zenith", financialYear: 2019, own: false, status: null, attempts: 0, asked: [], ...c });
  const pick = (cs: ReportCopy[], items = ["total_assets"]) => bestCopies(cs, items).get("zenith|2019")?.id;
  check("a copy already read with every item wins", pick([copy({ id: 1 }), copy({ id: 2, source: "UPLOAD", own: true }), copy({ id: 3, status: "READ", asked: ["total_assets"] })]) === 3);
  check("…over one read with only some", pick([copy({ id: 4, status: "READ", asked: ["x"] }), copy({ id: 5, status: "READ", asked: ["total_assets"] })]) === 5);
  check("this project's upload beats a website copy", pick([copy({ id: 6 }), copy({ id: 7, source: "UPLOAD", own: true })]) === 7);
  check("scanned and spent copies are left out", pick([copy({ id: 8, status: "SCANNED" }), copy({ id: 9, status: "FAILED", attempts: 3 })]) === undefined);
  check("a copy that failed once is tried again", pick([copy({ id: 10, status: "FAILED", attempts: 1 })]) === 10);
  check("every year read when board figures are needed", yearsToRead([2019, 2020, 2021], true).join() === "2021,2020,2019");
  check("money only: every other year, the comparatives cover the rest", yearsToRead([2018, 2019, 2020, 2021], false).join() === "2021,2019");
  check("a gap the next report covers is not missing", missingYears([2016, 2018], 2014, 2018, false).join() === "2014");
  check("…unless every year is needed", missingYears([2016, 2018], 2014, 2018, true).join() === "2014,2015,2017");
  check("years written as ranges", yearList([2014, 2015, 2016, 2019, 2021, 2022]) === "2014 to 2016, 2019, 2021, 2022");
  const ask = clientReportRequest("EC-00063", [{ company: "Zenith Bank Plc", years: [2014, 2015, 2016] }, { company: "Wema Bank Plc", years: [] }]);
  check("the client request names the project, company and years", Boolean(ask?.includes("EC-00063") && ask.includes("Zenith Bank Plc: 2014 to 2016") && !ask.includes("Wema")));
  check("…in plain words, nothing about automation", Boolean(ask && !/(AI|Claude|automat|robot|scrap)/i.test(ask)));
  const irPage = `<a href="/investors/AR-2019.pdf">2019 Annual Report</a> <a href='https://ir.x.com/fs2018.pdf?v=1'><span>Audited Financial Statements 2018</span></a> <a href="/about">About us</a> <a href="javascript:void(0)">x</a> <a href="http://x.com/old.pdf">old</a> <a href="/investors/AR-2019.pdf">again</a> <a href="/dl?id=7">Download 2017 annual report</a>`;
  const links = documentLinks(irPage, "https://www.x.com/investors/reports");
  check("report links read off a page, resolved, deduplicated", links.map((l) => l.url).join(" ") === "https://www.x.com/investors/AR-2019.pdf https://ir.x.com/fs2018.pdf?v=1 https://www.x.com/dl?id=7", links);
  check("…with their text, tags removed", links[1]?.text === "Audited Financial Statements 2018");
  check("…never plain http, scripts or ordinary pages", !links.some((l) => /about|javascript|http:/.test(l.url)));
  check("no request when nothing is missing", clientReportRequest("EC-1", [{ company: "X", years: [] }]) === null);

  if (failures.length) {
    console.error(`${failures.length} FAILED:\n  - ${failures.join("\n  - ")}`);
    console.error(`${passed} passed.`);
    process.exit(1);
  }
  console.log(`${passed} checks passed. The Phase D5 secondary data rules hold.`);
}

// If a stand-in ever leaves nothing pending, Node would exit quietly with 0 mid-run: make that a failure.
let finished = false;
process.on("exit", (code) => {
  if (!finished && code === 0) {
    console.error("check:secondary stopped before it finished (a pending promise with nothing keeping Node alive).");
    process.exitCode = 1;
  }
});

main()
  .then(() => {
    finished = true;
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
