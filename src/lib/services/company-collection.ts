/**
 * Collects a listed-company dataset for a Mode 5 study (12 Dec 2026, from
 * EC-00063): the specialist uploads the companies' annual reports, HQ reads the
 * figures out of each PDF, and holds the result for a person to check before
 * Chapter 4 is written from it.
 *
 * HQ can also choose the companies and find their accounts in the Nigerian
 * Exchange's filings by itself, but the Exchange's website terms forbid
 * automated collection without NGX Group's written consent. That path stays
 * off until the consent is recorded (EXCHANGE_CONSENT_SETTING).
 *
 * One row per project (CompanyDataCollection), worked on in slices by the
 * scheduler's tick, so a restart loses nothing.
 */

import crypto from "crypto";
import { promises as dns } from "dns";

import type { CompanyDataCollection, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { AnthropicError, callClaudeForJson, callClaudeWithWebSearch } from "@/lib/anthropic";
import { buildCompanyDataset, evidenceCsv, panelNeeds, type ReadingForPanel } from "@/lib/data-fetchers/company-panel";
import { annualYear, companyName, filingsUrl, isFilingUrl, MIN_COVERAGE, parseFilings, planSample, type CompanyCandidate, type CompanyPlan } from "@/lib/data-fetchers/company-filings";
import { identifyReport, pdfPages, readReport, READER_MODEL, ScannedReport, type ReadItems } from "@/lib/data-fetchers/company-report";
import { bestCopies, clientReportRequest, companyKey, documentLinks, sameCompanyKey, isPdf, isPublicAddress, keysOf, missingYears, onCompanyDomain, robotsAllows, siteDomain, yearsToRead, type ReportCopy } from "@/lib/data-fetchers/company-web";
import { uploadTemplateCsv } from "@/lib/data-fetchers/uploaded-dataset";
import type { ModelSpec } from "@/lib/data-fetchers/model-spec";
import { USER_AGENT } from "@/lib/data-fetchers/timed-fetch";
import { deleteStoredFile, putPrivateFile, readFileBytes } from "@/lib/files/storage";
import { buildPrivatePath, REPORT_TARGET } from "@/lib/files/paths";
import type { CheckedUpload } from "@/lib/files/register";
import { currentRunner } from "@/lib/generation/orchestrator-view";

export const COMPANY_DATA_SUBSYSTEM = "company_data";
export const COLLECTION_ACTIVE = ["PLANNING", "COLLECTING"] as const;
/** The most Claude may cost for one project's collection, in naira (a Setting, so it can be changed without code). */
export const COST_CAP_SETTING = "company_data_cap_naira";
const DEFAULT_COST_CAP = 5_000;
/** Where and when NGX Group agreed in writing to automated collection. Empty or absent: HQ never calls the Exchange's server. */
export const EXCHANGE_CONSENT_SETTING = "exchange_collection_consent";
const MAX_REPORTS = 200;
const CURSOR_SETTING = "exchange_filings_cursor";
const INDEX_FRESH_MS = 24 * 3_600_000;
const LEASE_MS = 8 * 60_000;
const SLICE_MS = 50_000;
const READ_AT_ONCE = 3;
const MAX_ATTEMPTS = 3;
const MAX_PDF_BYTES = 60 * 1024 * 1024;
/** A downloaded report is kept in the private store, whose limit for reports is 50 MB. */
const MAX_WEB_PDF_BYTES = 50 * 1024 * 1024;
/** A website's terms are checked again after this long. */
const SITE_FRESH_MS = 90 * 24 * 3_600_000;
const MAX_FIND_COMPANIES = 20;

/** What people read on the card (for the founder to review). */
export const COLLECTION_TEXT = {
  waitingFiles: "This study needs figures from the companies' audited annual reports. Download the reports from each company's website (investor relations) and upload them here. EduCraft reads the figures and works out every variable it can.",
  finding: "Choosing the companies and finding their annual reports on their own websites. Reports already read for another project are used again.",
  foundNone: "No annual report could be found on the companies' own websites. Upload the reports listed below, or supply the data with the template.",
  someMissing: "Some reports could not be found. Upload the ones listed below if you can get them (the client may have them), or press Use this data when enough figures are here.",
  noSample: "Chapter 3 does not say clearly enough which companies the study covers. Upload their annual reports, or supply the data with the template.",
  siteRefused: (site: string) => `${site} forbids automated downloads in its terms, so EduCraft does not download from it. Download its reports by hand and upload them.`,
  notThisCompany: "The file on the company's website is another company's report, or not a full-year annual report.",
  notAccounts: "EduCraft could not tell which company and year this is, or it is not a full-year annual report. Remove it, or supply its figures with the template.",
  fileGone: "The uploaded file could not be opened. Remove it and upload it again.",
  tooMany: `A project can hold ${MAX_REPORTS} annual reports.`,
  planning: "Choosing the companies and finding their audited accounts in the Nigerian Exchange's filings.",
  sourceDown: "The Nigerian Exchange's filing server is not answering. EduCraft keeps trying and carries on where it stopped. You can also supply the data yourself with the template.",
  tooFew: (n: number) =>
    `Only ${n} of the companies Chapter 3 describes ${n === 1 ? "has" : "have"} audited accounts for at least ${Math.round(MIN_COVERAGE * 100)}% of the period on the Nigerian Exchange. Supply the data yourself with the template, or change the sample or the period in Chapter 3.`,
  noCompanies: "None of the companies Chapter 3 describes was found among the Nigerian Exchange's filings. Supply the data yourself with the template.",
  costCap: (cap: number) => `Stopped at the reading limit of ₦${cap.toLocaleString("en-NG")} for one project. What was read so far is below; fill the rest in the file.`,
  ready: "Check the figures against the accounts. Add more reports, or press Use this data when the figures are right.",
  stopped: "Stopped. Press Collect again to carry on where it was.",
} as const;

/** A company of a sample found online: its former names and its own website. */
export interface SampleCompany extends CompanyPlan {
  aliases?: string[];
  domain?: string | null;
}

interface StoredPlan {
  /** Staff may upload annual reports (always so without the Exchange's consent). */
  uploaded?: boolean;
  /** The companies were chosen online, their reports are looked for on their own websites, and reports read for other projects are used again. */
  find?: boolean;
  /** Companies whose website has been searched. */
  searched?: string[];
  spec: ModelSpec;
  items: string[];
  companies: SampleCompany[];
  /** Filings to read, in order. */
  queue: { id: number; company: string; year: number }[];
  /** Companies of the population left out, named for the card. */
  leftOut: string[];
  /** Worked out by planOf in the finding mode: the company-years no report covers. */
  missing?: { company: string; years: number[] }[];
  /** Where each queued report came from (planOf, finding mode). */
  origin?: Record<number, "website" | "upload" | "shared">;
}

export async function exchangeCollectionAllowed(): Promise<boolean> {
  return Boolean((await db.setting.findUnique({ where: { key: EXCHANGE_CONSENT_SETTING }, select: { value: true } }))?.value.trim());
}

/** The Exchange's server is down: try again later, nothing is lost. */
class SourceDown extends Error {}

// ─── The Exchange's index ────────────────────────────────────────────────────

async function getFromExchange(url: string, timeoutMs: number): Promise<{ ok: boolean; status: number; bytes: Uint8Array }> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(timeoutMs), redirect: "error", cache: "no-store" });
    if (res.status >= 500 || res.status === 429) throw new SourceDown(`HTTP ${res.status}`);
    if (Number(res.headers.get("content-length")) > MAX_PDF_BYTES) return { ok: false, status: 413, bytes: new Uint8Array() };
    return { ok: res.ok, status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
  } catch (error) {
    throw error instanceof SourceDown ? error : new SourceDown((error as Error).message);
  }
}

/** Brings HQ's copy of the filings up to date; at most once a day. Each page is saved as it arrives. */
export async function syncExchangeFilings(opts: { force?: boolean; print?: (line: string) => void } = {}): Promise<number> {
  if (!(await exchangeCollectionAllowed())) throw new Error("The Exchange's terms forbid automated collection without NGX Group's written consent, and none is recorded.");
  const row = await db.setting.findUnique({ where: { key: CURSOR_SETTING }, select: { value: true } });
  let cursor = { lastId: 0, at: 0, complete: false };
  try {
    if (row) cursor = { ...cursor, ...(JSON.parse(row.value) as typeof cursor) };
  } catch {
    // Start again from the first filing: rows already here are skipped.
  }
  if (opts.force || !cursor.complete || Date.now() - cursor.at > INDEX_FRESH_MS) {
    for (let page = 0; page < 60; page++) {
      const res = await getFromExchange(filingsUrl(cursor.lastId), 60_000);
      const xml = new TextDecoder().decode(res.bytes);
      if (!res.ok || !xml.includes("<feed")) throw new SourceDown(`unexpected answer (HTTP ${res.status})`);
      const filings = parseFilings(xml);
      const accounts = filings.map((f) => ({ f, year: annualYear(f) })).filter(({ f, year }) => year !== null && f.symbol && isFilingUrl(f.url) && !Number.isNaN(Date.parse(f.filedAt)));
      if (accounts.length) {
        await db.exchangeFiling.createMany({
          data: accounts.map(({ f, year }) => ({ id: f.id, symbol: f.symbol, company: companyName(f.company || f.symbol), title: f.title.slice(0, 300), url: f.url, filedAt: new Date(f.filedAt), financialYear: year })),
          skipDuplicates: true,
        });
      }
      const complete = filings.length === 0;
      cursor = { lastId: filings.length ? Math.max(...filings.map((f) => f.id)) : cursor.lastId, at: Date.now(), complete };
      const value = JSON.stringify(cursor);
      await db.setting.upsert({ where: { key: CURSOR_SETTING }, create: { key: CURSOR_SETTING, value }, update: { value } });
      opts.print?.(`page ${page + 1}: ${filings.length} filings, ${accounts.length} annual accounts, up to item ${cursor.lastId}`);
      if (complete) break;
    }
  }
  return db.exchangeFiling.count();
}

// ─── Starting and stopping ───────────────────────────────────────────────────

export async function startCompanyCollection(projectDbId: string, spec: ModelSpec, chapterThreeHash: string, actor: { userId: string; role: string }): Promise<CompanyDataCollection> {
  const needs = panelNeeds(spec);
  if (!needs) throw new Error("This model cannot be collected from companies' accounts.");
  const existing = await db.companyDataCollection.findUnique({ where: { projectId: projectDbId } });
  // Without NGX Group's consent: the companies' own websites, the shared library and uploads.
  const find = !(await exchangeCollectionAllowed());
  const before = existing?.plan as unknown as StoredPlan | null;
  const same = existing?.chapterThreeHash === chapterThreeHash && Boolean(before?.find) === find;
  if (existing && same && ["PLANNING", "COLLECTING", "READY"].includes(existing.status)) return existing;
  const carryOn = !find && Boolean(same && before?.queue?.length);
  const plan: StoredPlan = { spec, items: needs.items, companies: [], queue: [], leftOut: [], uploaded: find, find, searched: [] };
  const data = {
    chapterThreeHash,
    status: carryOn ? "COLLECTING" : "PLANNING",
    ...(carryOn ? {} : { plan: plan as unknown as Prisma.InputJsonValue }),
    note: carryOn ? null : find ? COLLECTION_TEXT.finding : COLLECTION_TEXT.planning,
    attempts: 0,
    runner: currentRunner(),
    lockedUntil: null,
    startedById: actor.userId,
    startedByRole: actor.role,
    finishedAt: null,
  };
  return db.companyDataCollection.upsert({ where: { projectId: projectDbId }, create: { projectId: projectDbId, ...data }, update: data });
}

export async function stopCompanyCollection(projectDbId: string): Promise<void> {
  await db.companyDataCollection.updateMany({ where: { projectId: projectDbId, status: { in: [...COLLECTION_ACTIVE] } }, data: { status: "STOPPED", note: COLLECTION_TEXT.stopped, lockedUntil: null } });
}

// ─── The uploaded reports ────────────────────────────────────────────────────

/** Why an annual report may not be uploaded to this project now, or null. */
export async function reportUploadRefusal(projectDbId: string): Promise<string | null> {
  const row = await db.companyDataCollection.findUnique({ where: { projectId: projectDbId }, select: { plan: true } });
  if (!(row?.plan as unknown as StoredPlan | null)?.uploaded) return "This project is not waiting for annual reports.";
  return (await db.exchangeFiling.count({ where: { projectId: projectDbId } })) >= MAX_REPORTS ? COLLECTION_TEXT.tooMany : null;
}

/** Uploaded reports join the project's collection, which is read (again) from the next tick. */
export async function addCompanyReports(projectDbId: string, files: Pick<CheckedUpload, "pathname" | "fileName">[]): Promise<void> {
  const held = new Set((await db.exchangeFiling.findMany({ where: { projectId: projectDbId }, select: { filePath: true } })).map((f) => f.filePath));
  await db.exchangeFiling.createMany({
    data: files
      .filter((f) => !held.has(f.pathname))
      .map((f) => ({ id: -crypto.randomInt(1, 2_147_483_647), source: "UPLOAD", symbol: "", company: "", title: f.fileName, url: "", filedAt: new Date(), projectId: projectDbId, filePath: f.pathname })),
  });
  // While the companies are still being chosen, the uploads wait for that to finish.
  await db.companyDataCollection.updateMany({ where: { projectId: projectDbId, status: { not: "PLANNING" } }, data: { status: "COLLECTING", note: null, attempts: 0, runner: currentRunner(), finishedAt: null } });
}

export async function removeCompanyReport(projectDbId: string, id: number): Promise<void> {
  const file = await db.exchangeFiling.findFirst({ where: { id, projectId: projectDbId }, select: { filePath: true } });
  if (!file) return;
  await db.exchangeFiling.deleteMany({ where: { id, projectId: projectDbId } });
  if (file.filePath) await deleteStoredFile(file.filePath).catch(() => undefined);
  const row = await db.companyDataCollection.findUnique({ where: { projectId: projectDbId }, select: { plan: true } });
  if (!(row?.plan as unknown as StoredPlan | null)?.find && !(await db.exchangeFiling.count({ where: { projectId: projectDbId } }))) {
    await db.companyDataCollection.updateMany({ where: { projectId: projectDbId }, data: { status: "WAITING_FILES", note: COLLECTION_TEXT.waitingFiles } });
  }
}

/** The stored plan; for uploaded reports, the companies and the queue as the files stand now. */
async function planOf(row: Pick<CompanyDataCollection, "projectId" | "plan">): Promise<StoredPlan | null> {
  const plan = row.plan as unknown as StoredPlan | null;
  if (plan?.find) return findPlanOf(row.projectId, plan);
  if (!plan?.uploaded) return plan;
  const files = await db.exchangeFiling.findMany({ where: { projectId: row.projectId }, orderBy: [{ filedAt: "asc" }, { id: "asc" }] });
  const companies = new Map<string, CompanyPlan>();
  for (const f of files) {
    if (!f.company || !f.financialYear) continue;
    const c = companies.get(f.company) ?? { name: f.company, symbols: [], covered: 0, filings: {} };
    c.filings[f.financialYear] = f.id;
    c.covered = Object.keys(c.filings).length;
    companies.set(f.company, c);
  }
  return {
    ...plan,
    companies: [...companies.values()].sort((a, b) => a.name.localeCompare(b.name)),
    queue: files.map((f) => ({ id: f.id, company: f.company || f.title, year: f.financialYear ?? 0 })),
  };
}

/** Board, committee and auditor figures are printed for one year only; money figures come with last year's beside them. */
const needsEveryYear = (items: string[]) => items.some((i) => /^(?:auditor|audit_report_date|year_end|board_|audit_committee_)/.test(i));

/**
 * The finding mode: the sample's companies (and any other company a report was
 * uploaded for), the best copy of each of their reports wherever it came from
 * (a website, this project's uploads, or a report read for another project),
 * the reports to read, and the company-years nothing covers yet.
 */
async function findPlanOf(projectId: string, plan: StoredPlan): Promise<StoredPlan> {
  const { spec } = plan;
  const needs = panelNeeds(spec);
  const items = needs?.items ?? plan.items;
  const from = spec.period.start - (needs?.priorYear ? 1 : 0);
  const to = spec.period.end;
  const everyYear = needsEveryYear(items);
  const own = await db.exchangeFiling.findMany({ where: { projectId }, orderBy: [{ filedAt: "asc" }, { id: "asc" }], select: { id: true, company: true, companyKey: true, financialYear: true, title: true } });
  const companies: SampleCompany[] = plan.companies.map((c) => ({ ...c, filings: {}, covered: 0 }));
  for (const f of own) {
    if (f.company && f.companyKey && !companies.some((c) => keysOf(c).includes(f.companyKey))) companies.push({ name: f.company, symbols: [], filings: {}, covered: 0 });
  }
  const keys = companies.flatMap((c) => keysOf(c));
  const consent = await exchangeCollectionAllowed();
  const rows = keys.length
    ? await db.exchangeFiling.findMany({
        where: {
          companyKey: { in: keys },
          financialYear: { gte: from, lte: to + 1 },
          OR: [{ source: "WEB" }, { source: "UPLOAD", projectId }, { source: "UPLOAD", reading: { status: "READ" } }, ...(consent ? [{ source: "EXCHANGE" }] : [])],
        },
        select: { id: true, source: true, companyKey: true, financialYear: true, projectId: true, reading: { select: { status: true, attempts: true, asked: true } } },
      })
    : [];
  const copies: ReportCopy[] = rows.map((r) => ({
    id: r.id,
    source: r.source,
    companyKey: r.companyKey,
    financialYear: r.financialYear!,
    own: r.projectId === projectId,
    status: r.reading?.status ?? null,
    attempts: r.reading?.attempts ?? 0,
    asked: askedOf(r.reading),
  }));
  const best = bestCopies(copies, items);
  const origin: Record<number, "website" | "upload" | "shared"> = {};
  const queue: StoredPlan["queue"] = [];
  const missing: { company: string; years: number[] }[] = [];
  for (const c of companies) {
    for (let y = from; y <= to + 1; y++) {
      const copy = keysOf(c).map((k) => best.get(`${k}|${y}`)).find(Boolean);
      if (copy) c.filings[y] = copy.id;
    }
    // The year after the period is read only for a last year that has no report of its own.
    if (c.filings[to] !== undefined) delete c.filings[to + 1];
    const have = Object.keys(c.filings).map(Number);
    for (let y = spec.period.start; y <= to; y++) if (have.includes(y) || have.includes(y + 1)) c.covered++;
    for (const y of yearsToRead(have, everyYear)) {
      const id = c.filings[y];
      const copy = copies.find((x) => x.id === id)!;
      origin[id] = copy.source === "WEB" ? "website" : copy.own ? "upload" : "shared";
      queue.push({ id, company: c.name, year: y });
    }
    const gap = missingYears(have, from, to, everyYear);
    if (gap.length) missing.push({ company: c.name, years: gap });
  }
  // Uploads not yet identified are read first: they may fill a gap.
  const unknown = own.filter((f) => !f.companyKey || !f.financialYear).map((f) => ({ id: f.id, company: f.title, year: 0 }));
  return { ...plan, companies: companies.sort((a, b) => a.name.localeCompare(b.name)), queue: [...unknown, ...queue], missing, origin };
}

// ─── The slices ──────────────────────────────────────────────────────────────

/** Called by the scheduler's tick: carries on every collection of this server's that nobody is working on. */
export async function advanceCompanyCollections(): Promise<number> {
  const due = await db.companyDataCollection.findMany({
    where: { status: { in: [...COLLECTION_ACTIVE] }, runner: currentRunner(), OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
    orderBy: { updatedAt: "asc" },
    take: 1,
    select: { id: true },
  });
  for (const d of due) await advanceCollection(d.id);
  return due.length;
}

type Save = (data: Prisma.CompanyDataCollectionUpdateManyMutationInput) => Promise<{ count: number }>;

export async function advanceCollection(id: string): Promise<void> {
  const now = new Date();
  const lease = new Date(now.getTime() + LEASE_MS);
  const active = { in: [...COLLECTION_ACTIVE] };
  const got = await db.companyDataCollection.updateMany({ where: { id, status: active, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] }, data: { lockedUntil: lease } });
  if (got.count !== 1) return;
  const row = await db.companyDataCollection.findUniqueOrThrow({ where: { id } });
  // Every write checks the lease and the status: a person may have pressed Stop meanwhile.
  const save: Save = (data) => db.companyDataCollection.updateMany({ where: { id, lockedUntil: lease, status: active }, data });
  try {
    if (row.status === "PLANNING") await ((row.plan as unknown as StoredPlan | null)?.find ? planOnline(row, save) : planCollection(row, save));
    else await collectSlice(row, save);
  } catch (error) {
    if (error instanceof SourceDown) await save({ note: COLLECTION_TEXT.sourceDown });
    else {
      console.error("[company-data]", row.projectId, error);
      const last = row.attempts + 1 >= MAX_ATTEMPTS;
      await save({ attempts: { increment: 1 }, note: (error as Error).message.slice(0, 500), ...(last ? { status: "FAILED", finishedAt: new Date() } : {}) });
    }
  } finally {
    await db.companyDataCollection.updateMany({ where: { id, lockedUntil: lease }, data: { lockedUntil: null } }).catch(() => {});
  }
}

export const SELECT_TEXT = {
  system: "You pick the companies a Nigerian study samples from a list of companies whose audited accounts are on file.",
  instruction: (population: string, named: string[]) =>
    [
      `The study's sample: ${population || "companies listed on the Nigerian Exchange"}.`,
      named.length
        ? `It names these: ${named.join("; ")}. Pick only these, under whatever name or symbol the list has them.`
        : "Pick every company on the list that belongs to that sample. Leave out funds, government and corporate bond issuers, and companies of any other sector.",
      "A company may appear under two or more symbols after a change of name or a move to a holding company (GUARANTY and GTCO; ACCESS and ACCESSCORP; WAPIC and CORONATION). Give all its symbols together, once, under its latest name. Join two symbols only when you are sure they are the same business.",
      "Use the record_companies tool. Each line of the list is: symbol | name | financial years on file.",
    ].join("\n"),
} as const;

async function planCollection(row: CompanyDataCollection, save: Save): Promise<void> {
  const plan = row.plan as unknown as StoredPlan;
  const { spec } = plan;
  const needs = panelNeeds(spec)!;
  try {
    await syncExchangeFilings();
  } catch (error) {
    // An older copy of the index is good enough to plan from, once it has been read to the end before.
    const held = await db.setting.findUnique({ where: { key: CURSOR_SETTING }, select: { value: true } });
    if (!(error instanceof SourceDown) || !held?.value.includes('"complete":true')) throw error;
  }
  const filings = await db.exchangeFiling.findMany({
    where: { financialYear: { gte: spec.period.start - 1, lte: spec.period.end + 1 } },
    select: { id: true, symbol: true, company: true, financialYear: true, filedAt: true },
  });
  const listed = new Map<string, { name: string; at: number; years: Set<number> }>();
  for (const f of filings) {
    const e = listed.get(f.symbol) ?? { name: f.company, at: 0, years: new Set<number>() };
    if (f.filedAt.getTime() > e.at) {
      e.name = f.company;
      e.at = f.filedAt.getTime();
    }
    e.years.add(f.financialYear!);
    listed.set(f.symbol, e);
  }
  const lines = [...listed].sort(([a], [b]) => a.localeCompare(b)).map(([s, e]) => `${s} | ${e.name} | ${[...e.years].sort().join(" ")}`);
  const raw = await callClaudeForJson<{ companies?: { name?: unknown; symbols?: unknown }[] }>({
    system: SELECT_TEXT.system,
    user: `${SELECT_TEXT.instruction(spec.panel!.population, spec.panel!.entities)}\n\n${lines.join("\n")}`,
    toolName: "record_companies",
    toolDescription: "Record the companies in the study's sample, each with every symbol it is listed under.",
    inputSchema: {
      type: "object",
      properties: { companies: { type: "array", items: { type: "object", properties: { name: { type: "string" }, symbols: { type: "array", items: { type: "string" } } }, required: ["name", "symbols"] } } },
      required: ["companies"],
    },
    maxTokens: 6000,
    timeoutMs: 90_000,
    usage: { projectId: row.projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "choose_companies", chapterNumber: 3 },
  });
  const used = new Set<string>();
  const candidates: CompanyCandidate[] = (Array.isArray(raw.companies) ? raw.companies : []).flatMap((c) => {
    const symbols = (Array.isArray(c.symbols) ? c.symbols : []).map((s) => String(s).toUpperCase().trim()).filter((s) => listed.has(s) && !used.has(s));
    symbols.forEach((s) => used.add(s));
    const name = String(c.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    return symbols.length && name ? [{ name: companyName(name), symbols }] : [];
  });
  if (!candidates.length) {
    await save({ status: "FAILED", note: COLLECTION_TEXT.noCompanies, finishedAt: new Date() });
    return;
  }
  const size = spec.panel!.sampleSize ?? (spec.panel!.entities.length || null);
  const { chosen, left } = planSample(candidates, filings, spec.period, { size, priorYear: needs.priorYear });
  if (chosen.length < 3) {
    await save({ status: "FAILED", note: COLLECTION_TEXT.tooFew(chosen.length), finishedAt: new Date() });
    return;
  }
  // Boards, committees and the auditor are printed for one year only; money figures come with last year's beside them.
  const everyYear = needsEveryYear(needs.items);
  const queue = chosen.flatMap((c) => yearsToRead(Object.keys(c.filings).map(Number), everyYear).map((y) => ({ id: c.filings[y], company: c.name, year: y })));
  const next: StoredPlan = { spec, items: needs.items, companies: chosen, queue, leftOut: left.map((c) => c.name) };
  await save({ status: "COLLECTING", plan: next as unknown as Prisma.InputJsonValue, note: null, attempts: 0 });
}

// ─── Finding the reports online ──────────────────────────────────────────────

export const FIND_TEXT = {
  sampleSystem: "You identify the companies a Nigerian academic study samples, with each company's own official website. You search the web to confirm them.",
  sampleInstruction: (population: string, named: string[], size: number, period: { start: number; end: number }) =>
    [
      `The study covers ${period.start} to ${period.end}. Its sample: ${population || "companies listed on the Nigerian Exchange"}.`,
      named.length
        ? `It names these companies: ${named.join("; ")}. Give only these.`
        : `It names no companies. Give up to ${size} companies of that population that were listed on the Nigerian Exchange for the whole period, the best known first.`,
      "For each company give its current name, any former names it filed accounts under during the period (a move to a holding company, a change of name), and the domain of its own official website (for example zenithbank.com), never a news, data or exchange website. Leave the website empty when you cannot confirm it.",
      "Use the record_companies tool.",
    ].join("\n"),
  findSystem: "You find where a Nigerian company publishes its audited annual reports on its own website. You search only that website.",
  findInstruction: (company: SampleCompany, domain: string, years: number[], checkTerms: boolean) =>
    [
      `Company: ${company.name}${company.aliases?.length ? ` (formerly ${company.aliases.join("; ")})` : ""}. Website: ${domain}.`,
      `Find the page or pages of the website that list its annual reports or audited financial statements (often under investor relations), for the financial years ${years.join(", ")}. Give their addresses as pages.`,
      "If a search result is itself the PDF of an audited full-year annual report of one of those years, give it under reports with its year. Never a half-year, quarterly or interim report, and never an address you have not seen.",
      checkTerms
        ? "Also find the website's terms of use. terms_forbid is yes ONLY when they expressly forbid automated access to the website (scraping, crawling, robots, spiders, data harvesting or mining); a general copyright notice or a ban on copying or republishing the content is not that, so answer no. not_found when there are no terms. When yes, quote the sentence."
        : "Set terms_forbid to not_checked.",
      "Use at most three searches, then the record_reports tool.",
    ].join("\n"),
  pdfInstruction: (company: SampleCompany, domain: string, years: number[]) =>
    [
      `Company: ${company.name}${company.aliases?.length ? ` (formerly ${company.aliases.join("; ")})` : ""}. Website: ${domain}.`,
      `Search the website for the PDF of its audited full-year annual report or audited financial statements for each of these years: ${years.join(", ")} (for example: annual report ${years[0]} pdf).`,
      "Give only PDF addresses that a search returned, each with its financial year. Never a half-year, quarterly or interim report. Use at most four searches, then the record_reports tool.",
    ].join("\n"),
  matchSystem: "You match the links on a Nigerian company's investor-relations page to its audited annual reports.",
  matchInstruction: (company: SampleCompany, years: number[]) =>
    [
      `Company: ${company.name}${company.aliases?.length ? ` (formerly ${company.aliases.join("; ")})` : ""}.`,
      `For each of the financial years ${years.join(", ")}, give the number of the link that is its audited full-year annual report or audited financial statements. Never a half-year, quarterly, interim or unaudited one, a sustainability report or a presentation. Leave a year out when no link is clearly it.`,
      "Each line is: number | link text | address. Use the record_reports tool.",
    ].join("\n"),
} as const;

/** Picks the sample's companies and their websites from Chapter 3, searching the web. */
async function planOnline(row: CompanyDataCollection, save: Save): Promise<void> {
  const plan = row.plan as unknown as StoredPlan;
  const panel = plan.spec.panel;
  const named = panel?.entities ?? [];
  const size = Math.min(MAX_FIND_COMPANIES, Math.max(3, panel?.sampleSize || named.length || 12));
  let companies: SampleCompany[] = [];
  if (named.length || panel?.population) {
    const res = await callClaudeWithWebSearch<{ companies?: { name?: unknown; former_names?: unknown; website?: unknown }[] }>({
      system: FIND_TEXT.sampleSystem,
      user: FIND_TEXT.sampleInstruction(panel?.population ?? "", named, size, plan.spec.period),
      toolName: "record_companies",
      toolDescription: "Record the companies of the study's sample with their own websites.",
      inputSchema: {
        type: "object",
        properties: {
          companies: { type: "array", items: { type: "object", properties: { name: { type: "string" }, former_names: { type: "array", items: { type: "string" } }, website: { type: "string" } }, required: ["name", "former_names", "website"] } },
        },
        required: ["companies"],
      },
      maxTokens: 4000,
      webSearch: { maxUses: 4 },
      timeoutMs: 100_000,
      usage: { projectId: row.projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "choose_companies", chapterNumber: 3 },
    });
    const seen = new Set<string>();
    companies = (Array.isArray(res.record?.companies) ? res.record!.companies : []).flatMap((c) => {
      const name = companyName(String(c.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80));
      const key = companyKey(name);
      if (name.length < 2 || !key || seen.has(key)) return [];
      seen.add(key);
      const aliases = (Array.isArray(c.former_names) ? c.former_names : []).map((a) => String(a).replace(/\s+/g, " ").trim().slice(0, 80)).filter((a) => a.length > 1).slice(0, 4);
      return [{ name, aliases, domain: siteDomain(String(c.website ?? "")), symbols: [], filings: {}, covered: 0 }];
    }).slice(0, MAX_FIND_COMPANIES);
  }
  const next: StoredPlan = { ...plan, companies, searched: [], leftOut: [] };
  const uploads = await db.exchangeFiling.count({ where: { projectId: row.projectId } });
  if (!companies.length && !uploads) {
    await save({ status: "WAITING_FILES", plan: next as unknown as Prisma.InputJsonValue, note: COLLECTION_TEXT.noSample, finishedAt: new Date() });
    return;
  }
  await save({ status: "COLLECTING", plan: next as unknown as Prisma.InputJsonValue, note: null, attempts: 0 });
}

/** The registrable part of a host: "ir.zenithbank.com" -> "zenithbank.com", "www.aiicoplc.com.ng" -> "aiicoplc.com.ng". */
function baseDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  const n = parts.length >= 3 && parts[parts.length - 1].length === 2 && parts[parts.length - 2].length <= 3 ? 3 : 2;
  return parts.slice(-n).join(".");
}

/** GET from a company's own website: https only, public addresses only, redirects only within the website, a size limit. */
async function getFromCompanySite(url: string, domain: string, maxBytes: number, timeoutMs: number): Promise<{ status: number; bytes: Uint8Array }> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    if (!onCompanyDomain(current, domain)) throw new Error("The address leaves the company's own website.");
    const host = new URL(current).hostname;
    const addresses = await dns.lookup(host, { all: true });
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) throw new Error("The website's address is not a public one.");
    const res = await fetch(current, { headers: { "User-Agent": USER_AGENT, Accept: "application/pdf,text/plain,*/*" }, redirect: "manual", signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, current).toString();
      continue;
    }
    if (Number(res.headers.get("content-length")) > maxBytes) return { status: 413, bytes: new Uint8Array() };
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.byteLength > maxBytes ? { status: 413, bytes: new Uint8Array() } : { status: res.status, bytes };
  }
  throw new Error("The website sent the request round too many times.");
}

const robotsCache = new Map<string, { text: string; at: number }>();

/** Whether the website's robots.txt lets HQ open this address. A website without one allows it. */
async function robotsLetUs(url: string): Promise<boolean> {
  const u = new URL(url);
  const held = robotsCache.get(u.host);
  let text = held && Date.now() - held.at < 3_600_000 ? held.text : null;
  if (text === null) {
    try {
      const res = await getFromCompanySite(`https://${u.host}/robots.txt`, baseDomain(u.hostname), 500_000, 20_000);
      text = res.status === 200 ? new TextDecoder().decode(res.bytes) : "";
    } catch {
      text = "";
    }
    robotsCache.set(u.host, { text, at: Date.now() });
  }
  return robotsAllows(text, u.pathname + u.search);
}

/**
 * Finds one company's reports for `years` on its own website, cheaply: a short
 * search (Haiku, three searches, that website only) finds the page that lists
 * its annual reports and checks its terms once; HQ reads the links off that page
 * itself; Haiku then matches the years to those links (no search). Every report
 * is recorded as a shared copy, read later. A website whose terms forbid
 * automated downloads, or whose robots.txt does, is never downloaded from.
 */
async function findOnWebsite(company: SampleCompany, years: number[], projectId: string): Promise<void> {
  const domain = company.domain;
  if (!domain || !years.length) return;
  const usage = (step: string) => ({ projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step, chapterNumber: 3 });
  const site = await db.companyWebsite.findUnique({ where: { domain } });
  const fresh = Boolean(site && Date.now() - site.checkedAt.getTime() < SITE_FRESH_MS);
  if (fresh && site!.verdict === "REFUSED") return;
  const res = await callClaudeWithWebSearch<{ pages?: unknown; reports?: { year?: unknown; url?: unknown }[]; terms_url?: unknown; terms_forbid?: unknown; terms_quote?: unknown }>({
    system: FIND_TEXT.findSystem,
    user: FIND_TEXT.findInstruction(company, domain, years, !fresh),
    toolName: "record_reports",
    toolDescription: "Record the page(s) listing the company's annual reports, any report PDFs found, and what its terms say about automated downloads.",
    inputSchema: {
      type: "object",
      properties: {
        pages: { type: "array", items: { type: "string" } },
        reports: { type: "array", items: { type: "object", properties: { year: { type: "integer" }, url: { type: "string" } }, required: ["year", "url"] } },
        terms_url: { type: "string" },
        terms_forbid: { type: "string", enum: ["yes", "no", "not_found", "not_checked"] },
        terms_quote: { type: "string" },
      },
      required: ["pages", "reports", "terms_url", "terms_forbid", "terms_quote"],
    },
    maxTokens: 2000,
    model: READER_MODEL,
    webSearch: { maxUses: 3, allowedDomains: [domain] },
    timeoutMs: 90_000,
    usage: usage("find_reports"),
  });
  const record = res.record;
  if (!fresh) {
    const forbid = String(record?.terms_forbid ?? "");
    const verdict = forbid === "yes" ? "REFUSED" : forbid === "no" ? "ALLOWED" : "UNKNOWN";
    const termsUrl = String(record?.terms_url ?? "").slice(0, 500) || null;
    const reason = verdict === "REFUSED" ? String(record?.terms_quote ?? "").slice(0, 1_000) || "Its terms forbid automated downloads." : null;
    const data = { company: company.name, verdict, reason, termsUrl: termsUrl && onCompanyDomain(termsUrl, domain) ? termsUrl : null };
    await db.companyWebsite.upsert({ where: { domain }, create: { domain, ...data }, update: data });
    if (verdict === "REFUSED") return;
  }
  const found = new Map<number, string>();
  for (const r of Array.isArray(record?.reports) ? record!.reports : []) {
    const year = Number(r.year);
    const url = String(r.url ?? "").trim().slice(0, 1_000);
    if (years.includes(year) && onCompanyDomain(url, domain) && /\.pdf(?:$|[?#])/i.test(url)) found.set(year, url);
  }
  // The links on the reports page(s), read by HQ itself: no address is ever made up.
  // Many websites give each year its own page, so the report pages they link to are opened too (one level).
  const links: { url: string; text: string }[] = [];
  const opened = new Set<string>();
  const readPage = async (page: string) => {
    if (opened.has(page) || opened.size >= 9 || !(await robotsLetUs(page))) return [];
    opened.add(page);
    try {
      const got = await getFromCompanySite(page, domain, 3_000_000, 30_000);
      return got.status === 200 ? documentLinks(new TextDecoder().decode(got.bytes), page).filter((l) => onCompanyDomain(l.url, domain)) : [];
    } catch {
      return []; // A page that does not open: the search's own finds still count.
    }
  };
  const isPdfLink = (u: string) => /\.pdf(?:$|[?#])/i.test(u);
  const pages = (Array.isArray(record?.pages) ? record!.pages : []).map((p) => String(p).trim()).filter((p) => onCompanyDomain(p, domain)).slice(0, 3);
  const sub: string[] = [];
  for (const page of pages) {
    for (const l of await readPage(page)) {
      if (!links.some((x) => x.url === l.url)) links.push(l);
      if (!isPdfLink(l.url) && /annual|financial|report|result|statement/i.test(`${l.text} ${l.url}`)) sub.push(l.url);
    }
  }
  for (const page of sub.slice(0, 6)) for (const l of await readPage(page)) if (!links.some((x) => x.url === l.url)) links.push(l);
  let wanted = years.filter((y) => !found.has(y));
  if (links.length && wanted.length) {
    const list = links.slice(0, 250).map((l, i) => `${i + 1} | ${l.text || "(no text)"} | ${l.url}`);
    const raw = await callClaudeForJson<{ reports?: { year?: unknown; link?: unknown }[] }>({
      system: FIND_TEXT.matchSystem,
      user: `${FIND_TEXT.matchInstruction(company, wanted)}\n\n${list.join("\n")}`,
      toolName: "record_reports",
      toolDescription: "Record which link is the audited annual report of which financial year.",
      inputSchema: { type: "object", properties: { reports: { type: "array", items: { type: "object", properties: { year: { type: "integer" }, link: { type: "integer" } }, required: ["year", "link"] } } }, required: ["reports"] },
      model: READER_MODEL,
      maxTokens: 1500,
      timeoutMs: 60_000,
      usage: usage("match_reports"),
    });
    for (const r of Array.isArray(raw.reports) ? raw.reports : []) {
      const year = Number(r.year);
      const link = links[Number(r.link) - 1];
      if (wanted.includes(year) && link) found.set(year, link.url);
    }
  }
  // Still missing several years: one more short search, straight for those years' PDFs.
  wanted = years.filter((y) => !found.has(y));
  if (wanted.length >= 2) {
    const again = await callClaudeWithWebSearch<{ reports?: { year?: unknown; url?: unknown }[] }>({
      system: FIND_TEXT.findSystem,
      user: FIND_TEXT.pdfInstruction(company, domain, wanted),
      toolName: "record_reports",
      toolDescription: "Record the annual report PDFs found on the company's website.",
      inputSchema: { type: "object", properties: { reports: { type: "array", items: { type: "object", properties: { year: { type: "integer" }, url: { type: "string" } }, required: ["year", "url"] } } }, required: ["reports"] },
      maxTokens: 1500,
      model: READER_MODEL,
      webSearch: { maxUses: 4, allowedDomains: [domain] },
      timeoutMs: 90_000,
      usage: usage("find_reports_again"),
    });
    for (const r of Array.isArray(again.record?.reports) ? again.record!.reports : []) {
      const year = Number(r.year);
      const url = String(r.url ?? "").trim().slice(0, 1_000);
      // Only an address a search actually returned: none is ever made up.
      if (wanted.includes(year) && onCompanyDomain(url, domain) && isPdfLink(url) && again.results.some((x) => x.url === url)) found.set(year, url);
    }
  }
  const key = companyKey(company.name);
  for (const [year, url] of found) {
    if (!(await robotsLetUs(url))) continue;
    if (await db.exchangeFiling.findFirst({ where: { source: "WEB", url }, select: { id: true } })) continue;
    await db.exchangeFiling.create({
      data: { id: -crypto.randomInt(1, 2_147_483_647), source: "WEB", symbol: "", company: company.name, companyKey: key, title: `${company.name} annual report ${year}`.slice(0, 300), url, filedAt: new Date(), financialYear: year },
    });
  }
}

async function costOf(projectId: string, since: Date): Promise<number> {
  const sum = await db.aiUsageLog.aggregate({ where: { projectId, subsystem: COMPANY_DATA_SUBSYSTEM, createdAt: { gte: since } }, _sum: { costNaira: true } });
  return Number(sum._sum.costNaira ?? 0);
}

async function costCap(): Promise<number> {
  const n = Number((await db.setting.findUnique({ where: { key: COST_CAP_SETTING }, select: { value: true } }))?.value);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_COST_CAP;
}

const askedOf = (r: { asked: Prisma.JsonValue } | null | undefined): string[] => (Array.isArray(r?.asked) ? (r!.asked as string[]) : []);

async function collectSlice(row: CompanyDataCollection, save: Save): Promise<void> {
  let plan = (await planOf(row))!;
  const began = Date.now();
  const cap = await costCap();
  if (plan.find) {
    // Each company's website is searched once for the years nothing covers yet.
    const stored = row.plan as unknown as StoredPlan;
    const searched = new Set(stored.searched ?? []);
    for (const c of stored.companies) {
      if (searched.has(c.name)) continue;
      if (Date.now() - began >= SLICE_MS) return;
      if ((await costOf(row.projectId, row.createdAt)) >= cap) break;
      const gap = plan.missing?.find((m) => m.company === c.name)?.years ?? [];
      if (c.domain && gap.length) await findOnWebsite(c, gap, row.projectId);
      searched.add(c.name);
      if ((await save({ plan: { ...stored, searched: [...searched] } as unknown as Prisma.InputJsonValue, note: null, attempts: 0 })).count !== 1) return;
    }
    plan = (await planOf({ ...row, plan: { ...stored, searched: [...searched] } as unknown as Prisma.JsonValue }))!;
  }
  const readings = await db.companyReportReading.findMany({ where: { filingId: { in: plan.queue.map((q) => q.id) } }, select: { filingId: true, status: true, attempts: true, asked: true } });
  const byId = new Map(readings.map((r) => [r.filingId, r]));
  const todo = plan.queue.filter((q) => {
    const r = byId.get(q.id);
    if (!r) return true;
    if (r.status === "SCANNED" || r.attempts >= MAX_ATTEMPTS) return false;
    return r.status !== "READ" || plan.items.some((i) => !askedOf(r).includes(i));
  });
  let capped = false;
  while (todo.length && Date.now() - began < SLICE_MS) {
    if ((await costOf(row.projectId, row.createdAt)) >= cap) {
      capped = true;
      break;
    }
    // Uploaded reports go one at a time: each takes the names the ones before it were given.
    const batch = todo.splice(0, plan.uploaded ? 1 : READ_AT_ONCE);
    const named = [...new Set([...(plan.spec.panel?.entities ?? []), ...plan.companies.flatMap((c) => [c.name, ...((c as SampleCompany).aliases ?? [])])])];
    const results = await Promise.allSettled(batch.map((q) => readOne(q, plan.items, row.projectId, named)));
    for (const [i, r] of results.entries()) {
      if (r.status === "fulfilled") continue;
      // Claude not answering stops the slice (try again later); anything else is this one report's problem.
      if (r.reason instanceof AnthropicError) throw r.reason;
      console.warn("[company-data] report", batch[i].id, (r.reason as Error)?.message);
      const error = `The report could not be read: ${String((r.reason as Error)?.message ?? r.reason).slice(0, 300)}`;
      await db.companyReportReading.upsert({ where: { filingId: batch[i].id }, create: { filingId: batch[i].id, status: "FAILED", attempts: 1, error }, update: { status: "FAILED", attempts: { increment: 1 }, error } });
    }
    if ((await save({ note: null, attempts: 0 })).count !== 1) return; // stopped meanwhile
  }
  if (!capped && todo.length) return;
  // A filing that failed is tried again on the next slice, up to its limit.
  if (!capped) {
    const failed = await db.companyReportReading.count({ where: { filingId: { in: plan.queue.map((q) => q.id) }, status: "FAILED", attempts: { lt: MAX_ATTEMPTS } } });
    if (failed) return;
    // A report uploaded while this slice was reading.
    const latest = (await db.companyDataCollection.findUnique({ where: { id: row.id }, select: { plan: true } }))?.plan;
    const queue = (await planOf({ ...row, plan: latest ?? row.plan }))!.queue;
    if (queue.some((q) => !plan.queue.some((x) => x.id === q.id))) return;
  }
  if (plan.find && !capped) {
    const read = await db.companyReportReading.count({ where: { filingId: { in: plan.queue.map((q) => q.id) }, status: "READ" } });
    if (!read) {
      await save({ status: "WAITING_FILES", note: COLLECTION_TEXT.foundNone, finishedAt: new Date() });
      return;
    }
  }
  const note = capped ? COLLECTION_TEXT.costCap(cap) : plan.find && plan.missing?.length ? COLLECTION_TEXT.someMissing : COLLECTION_TEXT.ready;
  await save({ status: "READY", note, finishedAt: new Date() });
}

/** Reads one set of accounts. The Exchange being down, or Claude, is thrown (try again later); a bad document is written down. */
export async function readOne(q: { id: number; company: string; year: number }, items: string[], projectId: string, named: string[] = []): Promise<void> {
  const filing = await db.exchangeFiling.findUnique({ where: { id: q.id }, select: { url: true, filePath: true, source: true, company: true, companyKey: true, financialYear: true, reading: true } });
  const web = filing?.source === "WEB";
  if (!filing || (!filing.filePath && !web && !isFilingUrl(filing.url))) return;
  const before = filing.reading;
  const asked = before?.status === "READ" ? askedOf(before) : [];
  const want = items.filter((i) => !asked.includes(i));
  const write = (d: { status: string; asked?: string[]; items?: ReadItems; pageCount?: number; currency?: string | null; error?: string; failed?: boolean; final?: boolean }) => {
    const body = {
      status: d.status,
      ...(d.asked ? { asked: d.asked } : {}),
      ...(d.items ? { items: d.items as unknown as Prisma.InputJsonValue } : {}),
      ...(d.pageCount !== undefined ? { pageCount: d.pageCount } : {}),
      ...(d.currency ? { currency: d.currency } : {}),
      error: d.error?.slice(0, 500) ?? null,
    };
    return db.companyReportReading.upsert({
      where: { filingId: q.id },
      create: { filingId: q.id, ...body, attempts: d.final ? MAX_ATTEMPTS : d.failed ? 1 : 0 },
      update: { ...body, ...(d.final ? { attempts: MAX_ATTEMPTS } : d.failed ? { attempts: { increment: 1 } } : {}) },
    });
  };
  let doc: { ok: boolean; status: number; bytes: Uint8Array };
  /** A report just downloaded from a website: check it is the company's, for the year, before reading it. */
  let downloaded = false;
  if (filing.filePath) {
    const bytes = await readFileBytes(filing.filePath, MAX_PDF_BYTES);
    if (!bytes) return void (await write({ status: "FAILED", error: COLLECTION_TEXT.fileGone, failed: true }));
    doc = { ok: true, status: 200, bytes };
  } else if (web) {
    try {
      const got = await getFromCompanySite(filing.url, baseDomain(new URL(filing.url).hostname), MAX_WEB_PDF_BYTES, 120_000);
      doc = { ok: got.status === 200, status: got.status, bytes: got.bytes };
    } catch (error) {
      return void (await write({ status: "FAILED", error: `The report could not be downloaded from the company's website: ${(error as Error).message}`, failed: true }));
    }
    // A missing page will not come back; a busy server may.
    if (doc.status === 404 || doc.status === 410 || doc.status === 403 || doc.status === 413 || (doc.ok && !isPdf(doc.bytes))) {
      return void (await write({ status: "FAILED", error: doc.ok ? "The address on the company's website is not a PDF." : `The report could not be downloaded from the company's website (HTTP ${doc.status}).`, final: true }));
    }
    if (doc.ok) {
      const path = buildPrivatePath({ projectDbId: projectId, purpose: "report", targetId: REPORT_TARGET, random: crypto.randomBytes(12).toString("hex"), ext: "pdf" });
      downloaded = true;
      // Kept for later projects; if the store does not answer now, the report is still read and downloaded again when needed.
      try {
        await putPrivateFile(path, doc.bytes, "application/pdf");
        await db.exchangeFiling.update({ where: { id: q.id }, data: { filePath: path } });
      } catch (error) {
        console.warn("[company-data] a downloaded report could not be stored", q.id, (error as Error).message);
      }
    }
  } else doc = await getFromExchange(filing.url, 120_000);
  if (!doc.ok) return void (await write({ status: "FAILED", error: `The document could not be opened (HTTP ${doc.status}).`, failed: true }));
  let pages: string[];
  try {
    if (doc.bytes.byteLength > MAX_PDF_BYTES) throw new Error("the document is too large");
    pages = await pdfPages(doc.bytes);
  } catch (error) {
    return void (await write({ status: "FAILED", error: `The PDF could not be read: ${(error as Error).message}`, failed: true }));
  }
  try {
    let { company, financialYear: year } = filing;
    if (downloaded) {
      // Asked about this one company only: a long list of names invites the wrong one.
      const found = await identifyReport(pages, doc.bytes, [company], { projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "identify_report", chapterNumber: 3 });
      if (!found || !sameCompanyKey(companyKey(found.company), filing.companyKey)) return void (await write({ status: "FAILED", pageCount: pages.length, error: COLLECTION_TEXT.notThisCompany, final: true }));
      if (found.year !== year) {
        year = found.year;
        await db.exchangeFiling.update({ where: { id: q.id }, data: { financialYear: year, title: `${company} annual report ${year}`.slice(0, 300) } });
      }
    } else if (filing.filePath && (!company || !year)) {
      const known = (await db.exchangeFiling.findMany({ where: { projectId, company: { not: "" } }, distinct: ["company"], select: { company: true } })).map((f) => f.company);
      const found = await identifyReport(pages, doc.bytes, [...new Set([...known, ...named])], { projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "identify_report", chapterNumber: 3 });
      if (!found) return void (await write({ status: "FAILED", pageCount: pages.length, error: COLLECTION_TEXT.notAccounts, final: true }));
      // Under the sample's own name when it is the same company.
      company = named.find((n) => sameCompanyKey(companyKey(n), companyKey(found.company))) ?? companyName(found.company);
      year = found.year;
      await db.exchangeFiling.update({ where: { id: q.id }, data: { company, companyKey: companyKey(company), financialYear: year } });
    }
    const read = await readReport({ company, year: year!, pages, bytes: doc.bytes, items: want, usage: { projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "read_accounts", chapterNumber: 3 } });
    const merged: ReadItems = before?.status === "READ" ? { ...(before.items as unknown as ReadItems) } : {};
    for (const [y, v] of Object.entries(read.items)) merged[y] = { ...merged[y], ...v };
    await write({ status: "READ", asked: [...new Set([...asked, ...want])], items: merged, pageCount: pages.length, currency: read.currency });
  } catch (error) {
    if (error instanceof AnthropicError) throw error;
    if (error instanceof ScannedReport) return void (await write({ status: "SCANNED", pageCount: pages.length, error: "The accounts were filed as scanned pictures that could not be opened." }));
    await write({ status: "FAILED", error: (error as Error).message, failed: true });
  }
}

// ─── What was collected ──────────────────────────────────────────────────────

/** The dataset as the readings stand now (also while collecting), with every figure's page. */
export async function collectedDataset(row: Pick<CompanyDataCollection, "projectId" | "plan">) {
  const plan = await planOf(row);
  if (!plan?.companies.length) return null;
  const rows = await db.companyReportReading.findMany({
    where: { filingId: { in: plan.queue.map((q) => q.id) } },
    select: { filingId: true, status: true, items: true, currency: true, error: true, filing: { select: { financialYear: true, url: true, title: true } } },
  });
  const readings: ReadingForPanel[] = rows
    .filter((r) => r.status === "READ" && r.filing.financialYear)
    .map((r) => ({ filingId: r.filingId, financialYear: r.filing.financialYear!, items: r.items as unknown as ReadItems, currency: r.currency }));
  const built = buildCompanyDataset(plan.spec, plan.companies, readings);
  const unread = plan.queue.flatMap((q) => {
    const r = rows.find((x) => x.filingId === q.id);
    return r && r.status !== "READ" ? [`${q.company} ${q.year}: ${r.error ?? "not read"}`] : [];
  });
  return { ...built, unread, urls: new Map(rows.map((r) => [r.filingId, r.filing.url || r.filing.title])), plan, read: rows.length };
}

export interface CollectionView {
  status: string;
  /** Staff upload the annual reports (the Exchange is not read automatically). */
  takesFiles: boolean;
  /** The reports are looked for on the companies' own websites and in the shared library. */
  finds: boolean;
  /** The company-years no report covers yet (finding mode). */
  missing: { company: string; years: number[] }[];
  /** A message to send the client for the missing reports. */
  clientRequest: string | null;
  /** How many of the reports used came from websites, this project's uploads and other projects. */
  found: { website: number; upload: number; shared: number };
  /** Companies whose website forbids automated downloads. */
  refusedSites: string[];
  files: { id: number; name: string; company: string | null; year: number | null; state: "waiting" | "read" | "failed"; error: string | null }[];
  note: string | null;
  companies: string[];
  leftOut: string[];
  read: number;
  total: number;
  /** Per variable: how many of the company-years have a value. */
  coverage: { symbol: string; name: string; filled: number; rows: number }[];
  warnings: string[];
  unread: string[];
  /** The collected values as a CSV, to correct and upload. */
  csv: string | null;
}

export async function collectionView(projectDbId: string): Promise<CollectionView | null> {
  const row = await db.companyDataCollection.findUnique({ where: { projectId: projectDbId } });
  if (!row) return null;
  const built = await collectedDataset(row);
  const takesFiles = Boolean((row.plan as unknown as StoredPlan | null)?.uploaded);
  const plan = built?.plan ?? (await planOf(row));
  const finds = Boolean(plan?.find);
  const missing = finds ? (plan?.missing ?? []) : [];
  const found = { website: 0, upload: 0, shared: 0 };
  for (const o of Object.values(plan?.origin ?? {})) found[o]++;
  const domains = finds ? (plan?.companies ?? []).flatMap((c) => ((c as SampleCompany).domain ? [{ name: c.name, domain: (c as SampleCompany).domain! }] : [])) : [];
  const refused = domains.length ? await db.companyWebsite.findMany({ where: { domain: { in: domains.map((d) => d.domain) }, verdict: "REFUSED" }, select: { domain: true } }) : [];
  const project = missing.length ? await db.project.findUnique({ where: { id: projectDbId }, select: { projectId: true } }) : null;
  const files = takesFiles
    ? await db.exchangeFiling.findMany({ where: { projectId: projectDbId }, orderBy: [{ company: "asc" }, { financialYear: "asc" }], select: { id: true, title: true, company: true, financialYear: true, reading: { select: { status: true, attempts: true, error: true } } } })
    : [];
  const rows = built ? built.dataset.panel!.entities.length * (built.dataset.end - built.dataset.start + 1) : 0;
  return {
    status: row.status,
    takesFiles,
    finds,
    missing,
    clientRequest: project ? clientReportRequest(project.projectId, missing) : null,
    found,
    refusedSites: domains.filter((d) => refused.some((x) => x.domain === d.domain)).map((d) => COLLECTION_TEXT.siteRefused(d.name)),
    files: files.map((f) => {
      const r = f.reading;
      const failed = r?.status === "SCANNED" || (r?.status === "FAILED" && r.attempts >= MAX_ATTEMPTS);
      return { id: f.id, name: f.title, company: f.company || null, year: f.financialYear, state: r?.status === "READ" ? ("read" as const) : failed ? ("failed" as const) : ("waiting" as const), error: failed ? (r!.error ?? null) : null };
    }),
    note: row.note,
    companies: built?.plan.companies.map((c) => c.name) ?? [],
    leftOut: built?.plan.leftOut ?? [],
    read: finds ? await db.companyReportReading.count({ where: { filingId: { in: (plan?.queue ?? []).map((q) => q.id) }, status: "READ" } }) : takesFiles ? files.filter((f) => f.reading?.status === "READ").length : (built?.read ?? 0),
    total: finds ? (plan?.queue.length ?? 0) : takesFiles ? files.length : (built?.plan.queue.length ?? 0),
    coverage: built?.dataset.columns.map((c) => ({ symbol: c.symbol, name: c.name, filled: Object.keys(c.values).length, rows })) ?? [],
    warnings: built?.warnings ?? [],
    unread: takesFiles ? [] : (built?.unread ?? []),
    csv: built && built.read > 0 ? uploadTemplateCsv(built.plan.spec, built.dataset) : null,
  };
}

/** Every figure with its page and document, for checking by hand. */
export async function collectionEvidenceCsv(projectDbId: string): Promise<string | null> {
  const row = await db.companyDataCollection.findUnique({ where: { projectId: projectDbId } });
  const built = row ? await collectedDataset(row) : null;
  return built ? evidenceCsv(built.evidence, built.urls) : null;
}
