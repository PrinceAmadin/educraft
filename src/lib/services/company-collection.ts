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

import type { CompanyDataCollection, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { AnthropicError, callClaudeForJson } from "@/lib/anthropic";
import { buildCompanyDataset, evidenceCsv, panelNeeds, type ReadingForPanel } from "@/lib/data-fetchers/company-panel";
import { annualYear, companyName, filingsUrl, isFilingUrl, MIN_COVERAGE, parseFilings, planSample, type CompanyCandidate, type CompanyPlan } from "@/lib/data-fetchers/company-filings";
import { identifyReport, pdfPages, readReport, ScannedReport, type ReadItems } from "@/lib/data-fetchers/company-report";
import { uploadTemplateCsv } from "@/lib/data-fetchers/uploaded-dataset";
import type { ModelSpec } from "@/lib/data-fetchers/model-spec";
import { USER_AGENT } from "@/lib/data-fetchers/timed-fetch";
import { deleteStoredFile, readFileBytes } from "@/lib/files/storage";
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

/** What people read on the card (for the founder to review). */
export const COLLECTION_TEXT = {
  waitingFiles: "This study needs figures from the companies' audited annual reports. Download the reports from each company's website (investor relations) and upload them here. EduCraft reads the figures and works out every variable it can.",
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

interface StoredPlan {
  /** The companies and the queue come from the reports staff uploaded, worked out afresh each time (planOf). */
  uploaded?: boolean;
  spec: ModelSpec;
  items: string[];
  companies: CompanyPlan[];
  /** Filings to read, in order. */
  queue: { id: number; company: string; year: number }[];
  /** Companies of the population left out, named for the card. */
  leftOut: string[];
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
  const uploaded = !(await exchangeCollectionAllowed());
  const before = existing?.plan as unknown as StoredPlan | null;
  const same = existing?.chapterThreeHash === chapterThreeHash && Boolean(before?.uploaded) === uploaded;
  if (existing && same && ["WAITING_FILES", "PLANNING", "COLLECTING", "READY"].includes(existing.status)) return existing;
  const carryOn = uploaded ? (await db.exchangeFiling.count({ where: { projectId: projectDbId } })) > 0 : Boolean(same && before?.queue?.length);
  const plan: StoredPlan = { spec, items: needs.items, companies: [], queue: [], leftOut: [], uploaded };
  const data = {
    chapterThreeHash,
    status: carryOn ? "COLLECTING" : uploaded ? "WAITING_FILES" : "PLANNING",
    ...(carryOn && !uploaded ? {} : { plan: plan as unknown as Prisma.InputJsonValue }),
    note: carryOn ? null : uploaded ? COLLECTION_TEXT.waitingFiles : COLLECTION_TEXT.planning,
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
      .map((f) => ({ id: -crypto.randomInt(1, 2_147_483_647), symbol: "", company: "", title: f.fileName, url: "", filedAt: new Date(), projectId: projectDbId, filePath: f.pathname })),
  });
  await db.companyDataCollection.updateMany({ where: { projectId: projectDbId }, data: { status: "COLLECTING", note: null, attempts: 0, runner: currentRunner(), finishedAt: null } });
}

export async function removeCompanyReport(projectDbId: string, id: number): Promise<void> {
  const file = await db.exchangeFiling.findFirst({ where: { id, projectId: projectDbId }, select: { filePath: true } });
  if (!file) return;
  await db.exchangeFiling.deleteMany({ where: { id, projectId: projectDbId } });
  if (file.filePath) await deleteStoredFile(file.filePath).catch(() => undefined);
  if (!(await db.exchangeFiling.count({ where: { projectId: projectDbId } }))) {
    await db.companyDataCollection.updateMany({ where: { projectId: projectDbId }, data: { status: "WAITING_FILES", note: COLLECTION_TEXT.waitingFiles } });
  }
}

/** The stored plan; for uploaded reports, the companies and the queue as the files stand now. */
async function planOf(row: Pick<CompanyDataCollection, "projectId" | "plan">): Promise<StoredPlan | null> {
  const plan = row.plan as unknown as StoredPlan | null;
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
    if (row.status === "PLANNING") await planCollection(row, save);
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
  const everyYear = needs.items.some((i) => /^(?:auditor|audit_report_date|year_end|board_|audit_committee_)/.test(i));
  const queue = chosen.flatMap((c) => {
    const years = Object.keys(c.filings).map(Number).sort((a, b) => b - a);
    const read: number[] = [];
    for (const y of years) if (everyYear || !read.includes(y + 1)) read.push(y);
    return read.map((y) => ({ id: c.filings[y], company: c.name, year: y }));
  });
  const next: StoredPlan = { spec, items: needs.items, companies: chosen, queue, leftOut: left.map((c) => c.name) };
  await save({ status: "COLLECTING", plan: next as unknown as Prisma.InputJsonValue, note: null, attempts: 0 });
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
  const plan = (await planOf(row))!;
  const began = Date.now();
  const cap = await costCap();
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
    const results = await Promise.allSettled(batch.map((q) => readOne(q, plan.items, row.projectId, plan.spec.panel?.entities ?? [])));
    for (const r of results) if (r.status === "rejected") throw r.reason;
    if ((await save({ note: null, attempts: 0 })).count !== 1) return; // stopped meanwhile
  }
  if (!capped && todo.length) return;
  // A filing that failed is tried again on the next slice, up to its limit.
  if (!capped) {
    const failed = await db.companyReportReading.count({ where: { filingId: { in: plan.queue.map((q) => q.id) }, status: "FAILED", attempts: { lt: MAX_ATTEMPTS } } });
    if (failed) return;
    // A report uploaded while this slice was reading.
    const queue = (await planOf(row))!.queue;
    if (queue.some((q) => !plan.queue.some((x) => x.id === q.id))) return;
  }
  await save({ status: "READY", note: capped ? COLLECTION_TEXT.costCap(cap) : COLLECTION_TEXT.ready, finishedAt: new Date() });
}

/** Reads one set of accounts. The Exchange being down, or Claude, is thrown (try again later); a bad document is written down. */
export async function readOne(q: { id: number; company: string; year: number }, items: string[], projectId: string, named: string[] = []): Promise<void> {
  const filing = await db.exchangeFiling.findUnique({ where: { id: q.id }, select: { url: true, filePath: true, company: true, financialYear: true, reading: true } });
  if (!filing || (!filing.filePath && !isFilingUrl(filing.url))) return;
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
  if (filing.filePath) {
    const bytes = await readFileBytes(filing.filePath, MAX_PDF_BYTES);
    if (!bytes) return void (await write({ status: "FAILED", error: COLLECTION_TEXT.fileGone, failed: true }));
    doc = { ok: true, status: 200, bytes };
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
    if (filing.filePath && (!company || !year)) {
      const known = (await db.exchangeFiling.findMany({ where: { projectId, company: { not: "" } }, distinct: ["company"], select: { company: true } })).map((f) => f.company);
      const found = await identifyReport(pages, doc.bytes, [...new Set([...known, ...named])], { projectId, subsystem: COMPANY_DATA_SUBSYSTEM, step: "identify_report", chapterNumber: 3 });
      if (!found) return void (await write({ status: "FAILED", pageCount: pages.length, error: COLLECTION_TEXT.notAccounts, final: true }));
      company = companyName(found.company);
      year = found.year;
      await db.exchangeFiling.update({ where: { id: q.id }, data: { company, financialYear: year } });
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
  const files = takesFiles
    ? await db.exchangeFiling.findMany({ where: { projectId: projectDbId }, orderBy: [{ company: "asc" }, { financialYear: "asc" }], select: { id: true, title: true, company: true, financialYear: true, reading: { select: { status: true, attempts: true, error: true } } } })
    : [];
  const rows = built ? built.dataset.panel!.entities.length * (built.dataset.end - built.dataset.start + 1) : 0;
  return {
    status: row.status,
    takesFiles,
    files: files.map((f) => {
      const r = f.reading;
      const failed = r?.status === "SCANNED" || (r?.status === "FAILED" && r.attempts >= MAX_ATTEMPTS);
      return { id: f.id, name: f.title, company: f.company || null, year: f.financialYear, state: r?.status === "READ" ? ("read" as const) : failed ? ("failed" as const) : ("waiting" as const), error: failed ? (r!.error ?? null) : null };
    }),
    note: row.note,
    companies: built?.plan.companies.map((c) => c.name) ?? [],
    leftOut: built?.plan.leftOut ?? [],
    read: takesFiles ? files.filter((f) => f.reading?.status === "READ").length : (built?.read ?? 0),
    total: takesFiles ? files.length : (built?.plan.queue.length ?? 0),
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
