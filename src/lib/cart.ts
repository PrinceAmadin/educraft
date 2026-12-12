/**
 * The cart (8 Dec 2026): a client ticks several services on /services, steps up
 * a quantity where a service allows it, fills their details once and pays once.
 *
 * Pure (no DB): shared by the services page, the /order form, the payment start
 * (`initializeCartPayment`) and `npm run check:cart`.
 *
 * Founder's rules (8 Dec 2026):
 *   - Different services = different projects, sharing one `orderGroupId`.
 *   - Quantity on a service = each copy is its OWN project (2 CVs = 2 projects).
 *     Publication is the exception: N papers live inside ONE project on the
 *     ladder price, so its "quantity" is the paper count, never copies.
 *   - Pay only for what starts now. Papers drawn from a dissertation in the same
 *     order wait for it: created unpaid, they bill their own downpayment once
 *     the dissertation is approved.
 *   - The multi-service saving (replaces the combos, 8 Dec 2026): every service
 *     after the first takes ₦X off the order (the old `combo_discount_naira`
 *     Setting, ₦3,000 today). It lowers the PRICE of the lines that start now,
 *     dearest first, so commissions run on what the client really pays.
 */

import { intakeBasePrice, isChapterService, normalizeChapters } from "@/lib/chapter-pricing";
import { isPublicationService, MAX_PAPERS, normalizePaperCount } from "@/lib/publication-pricing";
import { computePrice } from "@/lib/pricing";

export const MAX_CART_LINES = 6;
/** The most copies of one service, whatever the service says (a guard, not a price). */
export const MAX_COPIES = 10;

/** One ticked service. One line per service: repeats are its quantity. */
export interface CartLine {
  serviceCode: string;
  /** The chosen option (blank = the base). */
  variantId?: string;
  /** Copies (each its own project). Always 1 for publication. */
  quantity: number;
  /** Chapter-based orders only. */
  chapters?: number[];
  /** Publication only: papers inside the one project. */
  papers?: number;
  /** Publication only: the service code of the report line it is drawn from (it waits for it). */
  after?: string;
}

/** What the cart needs to know about a service (a subset of the public service row). */
export interface CartService {
  serviceCode: string;
  serviceName: string;
  basePrice: number;
  pricingModel: string;
  intakeFormTemplate: string;
  downpaymentPercentage: number;
  allowsQuantity: boolean;
  maxQuantity: number;
  variants: { id: string; name: string; priceAddon: number }[];
}

/** One project the order will create: a line, or one copy of a line. */
export interface CartUnit {
  serviceCode: string;
  serviceName: string;
  variantId: string;
  chapters: number[];
  papers: number;
  /** 1-based copy number and the copies of its line (1 of 1 for most). */
  copy: number;
  of: number;
  /** Index (in the unit list) of the report this unit waits for; null = starts now. */
  afterIndex: number | null;
  /** The multi-service saving taken off this unit's price (already out of `total`). */
  saving: number;
  total: number;
  downpayment: number;
}

export interface CartTotals {
  units: CartUnit[];
  /** The multi-service saving on the whole order. */
  saving: number;
  total: number;
  /** The downpayments of the units that start now: the one charge at checkout. */
  dueNow: number;
  /** The downpayments of the units that wait for a report in this order. */
  dueLater: number;
}

/** A report a publication line may wait for: a full final-year / dissertation order. */
export function isReportService(s: Pick<CartService, "intakeFormTemplate" | "serviceCode">): boolean {
  return s.intakeFormTemplate === "academic_fyp" && !isChapterService(s.serviceCode);
}

/** A service the cart can hold: fixed-price (a variable price is agreed on WhatsApp, one at a time). */
export function isCartable(s: Pick<CartService, "pricingModel" | "basePrice" | "intakeFormTemplate">): boolean {
  if (s.pricingModel === "VARIABLE" && s.basePrice === 0) return false;
  // Per-page formatting is priced from the client's own file, one order at a time (11 Dec 2026).
  if (s.intakeFormTemplate === "formatting") return false;
  // A topic package and a project registration are deposits with their own form, one at a time.
  return s.intakeFormTemplate !== "academic_topic" && s.intakeFormTemplate !== "project_registration";
}

/** The most copies a client may order of this service. */
export function maxCopies(s: Pick<CartService, "serviceCode" | "allowsQuantity" | "maxQuantity">): number {
  if (isPublicationService(s.serviceCode) || !s.allowsQuantity) return 1;
  return Math.max(1, Math.min(MAX_COPIES, Math.floor(s.maxQuantity || 1)));
}

/** Tidies a line against its service: options that exist, counts in range. */
export function normalizeLine(line: CartLine, service: CartService): CartLine {
  const variantId = service.variants.some((v) => v.id === line.variantId) ? line.variantId : undefined;
  const out: CartLine = {
    serviceCode: service.serviceCode,
    quantity: Math.max(1, Math.min(maxCopies(service), Math.floor(Number(line.quantity) || 1))),
  };
  if (variantId) out.variantId = variantId;
  if (isChapterService(service.serviceCode)) out.chapters = normalizeChapters(line.chapters, service.serviceCode);
  if (isPublicationService(service.serviceCode)) {
    out.papers = normalizePaperCount(line.papers);
    if (line.after) out.after = line.after;
  }
  return out;
}

/**
 * Why this cart cannot go to checkout, in plain words; null = it can.
 * The server runs this again on every payment start.
 */
export function cartProblem(lines: CartLine[], services: CartService[]): string | null {
  if (lines.length === 0) return "Choose at least one service.";
  if (lines.length > MAX_CART_LINES) return `You can order up to ${MAX_CART_LINES} services at once.`;
  const byCode = new Map(services.map((s) => [s.serviceCode, s]));
  const seen = new Set<string>();
  for (const line of lines) {
    const s = byCode.get(line.serviceCode);
    if (!s) return "One of the services you chose is no longer available.";
    if (seen.has(line.serviceCode)) return `${s.serviceName} is in your order twice. Use its quantity instead.`;
    seen.add(line.serviceCode);
    if (!isCartable(s)) return `${s.serviceName} cannot be combined with other services. Order it on its own.`;
    const n = Math.floor(Number(line.quantity));
    if (!(n >= 1) || n > maxCopies(s)) {
      return maxCopies(s) === 1
        ? `${s.serviceName} is one per order.`
        : `You can order up to ${maxCopies(s)} of ${s.serviceName}.`;
    }
    if (line.variantId && !s.variants.some((v) => v.id === line.variantId)) {
      return `An option you chose for ${s.serviceName} is no longer available.`;
    }
    if (isChapterService(s.serviceCode) && normalizeChapters(line.chapters, s.serviceCode).length === 0) {
      return `Choose at least one chapter for ${s.serviceName}.`;
    }
    if (isPublicationService(s.serviceCode)) {
      const p = Math.floor(Number(line.papers ?? 1));
      if (!(p >= 1) || p > MAX_PAPERS) return `You can order 1 to ${MAX_PAPERS} papers.`;
    }
    if (line.after) {
      if (!isPublicationService(s.serviceCode)) return `${s.serviceName} cannot wait for another service.`;
      const parent = byCode.get(line.after);
      const inCart = lines.some((l) => l.serviceCode === line.after);
      if (!parent || !inCart || !isReportService(parent)) return "Papers can only wait for a full report in the same order.";
      if (lines.find((l) => l.serviceCode === line.after)!.quantity !== 1) {
        return "Papers can only wait for a single report. Order one copy of the report.";
      }
      // The papers come from our report, so the outside-report premium never applies.
      if (line.variantId) return "Papers drawn from the report in this order are priced as our own report.";
    }
  }
  return null;
}

/** The saving for picking `services` different services: ₦perExtra for each after the first. */
export function cartSaving(services: number, perExtra: number): number {
  const n = Math.floor(services);
  const each = Math.max(0, Math.round(perExtra || 0));
  return n > 1 ? (n - 1) * each : 0;
}

/**
 * Spreads a saving over the units that start now, dearest first (ties in order),
 * never taking a price below zero. Returns each unit's share (0 for the units
 * that wait). The services page and the payment start both call this, so the
 * figure shown is the figure charged.
 */
export function spreadSaving(saving: number, units: { startsNow: boolean; price: number }[]): number[] {
  const shares = units.map(() => 0);
  let left = Math.max(0, Math.round(saving));
  const order = units
    .map((u, i) => ({ i, price: u.price, startsNow: u.startsNow }))
    .filter((u) => u.startsNow)
    .sort((a, b) => b.price - a.price || a.i - b.i);
  for (const u of order) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, Math.floor(u.price)));
    shares[u.i] = take;
    left -= take;
  }
  return shares;
}

/**
 * The projects a cart creates, priced, in order. Assumes `cartProblem` passed.
 * `perExtra` = the multi-service saving per extra service (0 = none).
 */
export function cartTotals(lines: CartLine[], services: CartService[], perExtra = 0): CartTotals {
  const byCode = new Map(services.map((s) => [s.serviceCode, s]));
  const units: CartUnit[] = [];
  const firstIndex = new Map<string, number>();
  for (const line of lines) {
    const s = byCode.get(line.serviceCode);
    if (!s) continue;
    const variantAddon = s.variants.find((v) => v.id === line.variantId)?.priceAddon ?? 0;
    const chapters = isChapterService(s.serviceCode) ? normalizeChapters(line.chapters, s.serviceCode) : [];
    const papers = isPublicationService(s.serviceCode) ? normalizePaperCount(line.papers) : 1;
    const price = computePrice({
      basePrice: intakeBasePrice({ serviceCode: s.serviceCode, basePrice: s.basePrice, variantAddon, chapters, papers }),
      downpaymentPercentage: s.downpaymentPercentage,
    });
    const of = Math.max(1, Math.floor(line.quantity));
    firstIndex.set(s.serviceCode, units.length);
    for (let copy = 1; copy <= of; copy++) {
      units.push({
        serviceCode: s.serviceCode,
        serviceName: s.serviceName,
        variantId: line.variantId ?? "",
        chapters,
        papers,
        copy,
        of,
        afterIndex: null,
        saving: 0,
        total: price.total,
        downpayment: price.downpaymentAmount,
      });
    }
  }
  // Waiting lines point at the report's unit (resolved after every unit exists).
  for (const line of lines) {
    if (!line.after) continue;
    const at = firstIndex.get(line.serviceCode);
    const parent = firstIndex.get(line.after);
    if (at != null && parent != null) units[at].afterIndex = parent;
  }
  // The multi-service saving, on the dearest lines that start now.
  const distinct = new Set(lines.filter((l) => byCode.has(l.serviceCode)).map((l) => l.serviceCode)).size;
  const shares = spreadSaving(
    cartSaving(distinct, perExtra),
    units.map((u) => ({ startsNow: u.afterIndex == null, price: u.total }))
  );
  for (const [i, share] of shares.entries()) {
    if (share <= 0) continue;
    const s = byCode.get(units[i].serviceCode)!;
    const p = computePrice({ basePrice: units[i].total - share, downpaymentPercentage: s.downpaymentPercentage });
    units[i] = { ...units[i], saving: share, total: p.total, downpayment: p.downpaymentAmount };
  }
  const saving = shares.reduce((n, x) => n + x, 0);
  const total = units.reduce((n, u) => n + u.total, 0);
  const dueNow = units.filter((u) => u.afterIndex == null).reduce((n, u) => n + u.downpayment, 0);
  const dueLater = units.filter((u) => u.afterIndex != null).reduce((n, u) => n + u.downpayment, 0);
  return { units, saving, total, dueNow, dueLater };
}

/** How a unit is named to the client: "CV (2 of 2)", "Publication (3 papers)". */
export function unitLabel(u: Pick<CartUnit, "serviceName" | "copy" | "of" | "papers" | "serviceCode">): string {
  if (isPublicationService(u.serviceCode)) return `${u.serviceName} (${u.papers} paper${u.papers === 1 ? "" : "s"})`;
  return u.of > 1 ? `${u.serviceName} (${u.copy} of ${u.of})` : u.serviceName;
}

// ── The cart in the URL (no browser storage) ───────────────────────────────

/** `/order?cart=<this>`. Short and readable: CODE*q*variant*chapters*papers*after, lines joined by "~". */
export function encodeCart(lines: CartLine[]): string {
  return lines
    .map((l) =>
      [
        l.serviceCode,
        l.quantity,
        l.variantId ?? "",
        (l.chapters ?? []).join("."),
        l.papers ?? "",
        l.after ?? "",
      ].join("*")
    )
    .join("~");
}

/** Reads `encodeCart` back. Anything that does not parse is dropped, never guessed. */
export function decodeCart(raw: string | null | undefined): CartLine[] {
  if (!raw) return [];
  const lines: CartLine[] = [];
  for (const part of raw.split("~").slice(0, MAX_CART_LINES)) {
    const [serviceCode, q, variantId, chapters, papers, after] = part.split("*");
    if (!serviceCode || !/^[A-Z0-9-]{1,40}$/i.test(serviceCode)) continue;
    const line: CartLine = { serviceCode, quantity: Math.max(1, Math.floor(Number(q) || 1)) };
    if (variantId) line.variantId = variantId;
    if (chapters) line.chapters = chapters.split(".").map(Number).filter((n) => Number.isInteger(n));
    if (papers) line.papers = Math.floor(Number(papers) || 1);
    if (after && /^[A-Z0-9-]{1,40}$/i.test(after)) line.after = after;
    lines.push(line);
  }
  return lines;
}

// ── Waiting lines (papers drawn from a report in the same order) ────────────

/** The report's statuses at or after QA approval: from here its papers may be paid for. */
export const PARENT_READY_STATUSES = [
  "APPROVED",
  "BALANCE_VERIFIED",
  "DELIVERED",
  "SUPERVISOR_CORRECTIONS",
  "COMPLETED",
] as const;

/**
 * Why a waiting line's downpayment cannot be taken yet, in plain words; null =
 * it can. A line that does not wait is never held here. The same rule holds
 * for Paystack (the client) and for staff recording a bank transfer by hand.
 */
export function waitingLineHold(
  project: {
    waitsForParent: boolean;
    parent: { projectId: string; status: string } | null;
  },
  audience: "client" | "staff" = "client"
): string | null {
  if (!project.waitsForParent) return null;
  if (!project.parent) return null; // the report was removed: nothing left to wait for
  if ((PARENT_READY_STATUSES as readonly string[]).includes(project.parent.status)) return null;
  return audience === "staff"
    ? `This order waits for ${project.parent.projectId}. Its downpayment can be recorded once ${project.parent.projectId} is approved.`
    : `This starts once ${project.parent.projectId} is approved. You can pay for it then.`;
}
