/**
 * Service pricing rules: how one service's price follows others.
 *
 * Pure (no DB): shared by the engine (`services/pricing-engine.ts`), the
 * Settings > Services screen (to show the worked-out price and preview a save)
 * and `npm run check:pricing`.
 *
 * The rule lives on the service (`Service.pricingRule`); the worked-out price
 * is still written into `basePrice`, the options' `priceAddon` and
 * `expressDeliverySurcharge`, so nothing that reads a price has to know rules
 * exist. A project keeps the price it was sold at.
 *
 * Rules (founder, 7 Dec 2026):
 *   BUNDLE   the parts added up (with a named option, e.g. "With Data
 *            Analysis"), minus the shared combo discount or its own amount
 *   SHARE    a percentage of another service, base and matching options,
 *            to the nearest ₦500
 *   SAME_AS  another service's base and matching options
 * Express fee: one figure per group (final-year / general); a service with no
 * group keeps its own fee.
 */

export type PartRef = { code: string; variant?: string };

export type PricingRule =
  | { kind: "BUNDLE"; parts: PartRef[]; discount: "SHARED" | number }
  | { kind: "SHARE"; of: string; percent: number }
  | { kind: "SAME_AS"; of: string };

export type RuleKind = PricingRule["kind"];

export const EXPRESS_GROUPS = ["FINAL_YEAR", "GENERAL"] as const;
export type ExpressGroup = (typeof EXPRESS_GROUPS)[number];

export const PRICING_SETTING_KEYS = {
  comboDiscount: "combo_discount_naira",
  expressFee: (g: ExpressGroup) => `express_fee:${g}`,
} as const;

export interface PricingSettings {
  /** The shared combo discount, in naira. */
  comboDiscount: number;
  /** One express fee per group; null = that group offers no express. */
  expressFees: Record<ExpressGroup, number | null>;
}

export interface PricedVariant {
  id?: string;
  name: string;
  priceAddon: number;
  isActive: boolean;
}

export interface PricedService {
  id?: string;
  code: string;
  name: string;
  isActive: boolean;
  basePrice: number;
  express: number | null;
  expressGroup: ExpressGroup | null;
  rule: PricingRule | null;
  variants: PricedVariant[];
}

export type PriceField = "base" | "express" | { variant: string };

export interface PriceChange {
  code: string;
  name: string;
  field: PriceField;
  from: number | null;
  to: number | null;
}

/** Every sentence a person reads about pricing rules. */
export const PRICING_TEXT = {
  kinds: {
    OWN: "Its own price",
    BUNDLE: "A bundle of other services",
    SHARE: "A percentage of another service",
    SAME_AS: "The same as another service",
  } as Record<RuleKind | "OWN", string>,
  express: {
    FINAL_YEAR: "The final-year express fee",
    GENERAL: "The general express fee",
    OWN: "Its own express fee",
  } as Record<ExpressGroup | "OWN", string>,
  chip: {
    BUNDLE: "Bundle",
    SAME_AS: (of: string) => `Same as ${of}`,
    SHARE: (percent: number, of: string) => `${percent}% of ${of}`,
  },
  errors: {
    unknown: (code: string) => `There is no service ${code}.`,
    self: "A service cannot be priced from itself.",
    inactive: (code: string) => `${code} is switched off, so it cannot set another service's price.`,
    cycle: (path: string) => `These prices would depend on each other in a circle: ${path}.`,
    noParts: "A bundle needs at least two services.",
    noVariant: (code: string, variant: string) => `${code} has no option called "${variant}".`,
    percent: "The percentage must be more than 0 and at most 100.",
    negative: (code: string) => `${code} would cost less than nothing. Lower the discount.`,
    discount: "The discount must be 0 or more.",
  },
  rounding: "Rounded to the nearest ₦500.",
  frozen: "Orders already placed keep the price they were sold at.",
};

// ── Parsing ──────────────────────────────────────────────────────────

/** Read a stored rule; anything malformed counts as "own price". */
export function parseRule(raw: unknown): PricingRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === "BUNDLE" && Array.isArray(r.parts)) {
    const parts: PartRef[] = [];
    for (const p of r.parts) {
      if (!p || typeof p !== "object" || typeof (p as PartRef).code !== "string") return null;
      const v = (p as PartRef).variant;
      parts.push(v ? { code: (p as PartRef).code, variant: v } : { code: (p as PartRef).code });
    }
    const discount = r.discount === "SHARED" ? "SHARED" : typeof r.discount === "number" ? r.discount : null;
    if (discount === null) return null;
    return { kind: "BUNDLE", parts, discount };
  }
  if (r.kind === "SHARE" && typeof r.of === "string" && typeof r.percent === "number") {
    return { kind: "SHARE", of: r.of, percent: r.percent };
  }
  if (r.kind === "SAME_AS" && typeof r.of === "string") return { kind: "SAME_AS", of: r.of };
  return null;
}

export function parseExpressGroup(raw: unknown): ExpressGroup | null {
  return EXPRESS_GROUPS.includes(raw as ExpressGroup) ? (raw as ExpressGroup) : null;
}

export function sourcesOf(rule: PricingRule | null): string[] {
  if (!rule) return [];
  return rule.kind === "BUNDLE" ? [...new Set(rule.parts.map((p) => p.code))] : [rule.of];
}

export function roundTo500(n: number): number {
  return Math.round(n / 500) * 500;
}

export function ruleChip(rule: PricingRule | null): string | null {
  if (!rule) return null;
  if (rule.kind === "BUNDLE") return PRICING_TEXT.chip.BUNDLE;
  if (rule.kind === "SHARE") return PRICING_TEXT.chip.SHARE(rule.percent, rule.of);
  return PRICING_TEXT.chip.SAME_AS(rule.of);
}

// ── Validation ───────────────────────────────────────────────────────

/**
 * Check one service's proposed rule against the catalogue (with that rule in
 * place). Returns the problems in plain words; empty = fine.
 */
export function validateRule(code: string, rule: PricingRule | null, services: PricedService[]): string[] {
  if (!rule) return [];
  const byCode = new Map(services.map((s) => [s.code, s]));
  const errors: string[] = [];

  if (rule.kind === "BUNDLE") {
    if (rule.parts.length < 2) errors.push(PRICING_TEXT.errors.noParts);
    if (rule.discount !== "SHARED" && !(rule.discount >= 0)) errors.push(PRICING_TEXT.errors.discount);
  }
  if (rule.kind === "SHARE" && !(rule.percent > 0 && rule.percent <= 100)) errors.push(PRICING_TEXT.errors.percent);

  for (const src of sourcesOf(rule)) {
    if (src === code) {
      errors.push(PRICING_TEXT.errors.self);
      continue;
    }
    const s = byCode.get(src);
    if (!s) errors.push(PRICING_TEXT.errors.unknown(src));
    else if (!s.isActive) errors.push(PRICING_TEXT.errors.inactive(src));
  }
  if (rule.kind === "BUNDLE") {
    for (const p of rule.parts) {
      if (!p.variant) continue;
      const s = byCode.get(p.code);
      if (s && !s.variants.some((v) => v.isActive && v.name === p.variant)) {
        errors.push(PRICING_TEXT.errors.noVariant(p.code, p.variant));
      }
    }
  }
  if (errors.length) return errors;

  const withRule = services.map((s) => (s.code === code ? { ...s, rule } : s));
  const cycle = findCycle(withRule);
  if (cycle) errors.push(PRICING_TEXT.errors.cycle(cycle.join(" → ")));
  return errors;
}

/** A dependency circle as a path of codes, or null. */
export function findCycle(services: PricedService[]): string[] | null {
  const deps = new Map(services.map((s) => [s.code, sourcesOf(s.rule)]));
  const state = new Map<string, 1 | 2>(); // 1 visiting, 2 done
  const stack: string[] = [];
  const visit = (code: string): string[] | null => {
    if (state.get(code) === 2) return null;
    if (state.get(code) === 1) return [...stack.slice(stack.indexOf(code)), code];
    state.set(code, 1);
    stack.push(code);
    for (const d of deps.get(code) ?? []) {
      const c = visit(d);
      if (c) return c;
    }
    stack.pop();
    state.set(code, 2);
    return null;
  };
  for (const s of services) {
    const c = visit(s.code);
    if (c) return c;
  }
  return null;
}

/** Codes in an order where every source comes before what follows it. */
export function dependencyOrder(services: PricedService[]): string[] {
  const deps = new Map(services.map((s) => [s.code, sourcesOf(s.rule)]));
  const done = new Set<string>();
  const out: string[] = [];
  const visit = (code: string, seen: Set<string>) => {
    if (done.has(code) || seen.has(code)) return;
    seen.add(code);
    for (const d of deps.get(code) ?? []) if (deps.has(d)) visit(d, seen);
    done.add(code);
    out.push(code);
  };
  for (const s of services) visit(s.code, new Set());
  return out;
}

/** Every service whose price follows `code`, directly or through another. */
export function dependentsOf(code: string, services: PricedService[]): string[] {
  const result = new Set<string>();
  const frontier = [code];
  while (frontier.length) {
    const c = frontier.pop()!;
    for (const s of services) {
      if (!result.has(s.code) && sourcesOf(s.rule).includes(c)) {
        result.add(s.code);
        frontier.push(s.code);
      }
    }
  }
  return [...result];
}

// ── Computing ────────────────────────────────────────────────────────

function variantAddon(s: PricedService, name: string): number | null {
  const v = s.variants.find((x) => x.isActive && x.name === name);
  return v ? v.priceAddon : null;
}

export function bundleDiscount(rule: Extract<PricingRule, { kind: "BUNDLE" }>, settings: PricingSettings): number {
  return rule.discount === "SHARED" ? settings.comboDiscount : rule.discount;
}

/**
 * Work every price out from the rules and settings.
 * Returns the catalogue as it should be, and only what differs from `services`.
 */
export function computePrices(
  services: PricedService[],
  settings: PricingSettings,
): { services: PricedService[]; changes: PriceChange[] } {
  if (findCycle(services)) throw new Error("Pricing rules form a circle");
  const work = new Map(services.map((s) => [s.code, { ...s, variants: s.variants.map((v) => ({ ...v })) }]));

  for (const code of dependencyOrder(services)) {
    const s = work.get(code)!;

    if (s.expressGroup) s.express = settings.expressFees[s.expressGroup];

    const rule = s.rule;
    if (!rule) continue;
    if (rule.kind === "BUNDLE") {
      let total = 0;
      let missing = false;
      for (const p of rule.parts) {
        const part = work.get(p.code);
        if (!part) {
          missing = true;
          break;
        }
        total += part.basePrice + (p.variant ? variantAddon(part, p.variant) ?? 0 : 0);
      }
      if (!missing) s.basePrice = Math.max(0, total - bundleDiscount(rule, settings));
      continue;
    }
    const src = work.get(rule.of);
    if (!src) continue;
    const factor = rule.kind === "SHARE" ? rule.percent / 100 : 1;
    const apply = (n: number) => (rule.kind === "SHARE" ? roundTo500(n * factor) : n);
    s.basePrice = apply(src.basePrice);
    for (const v of s.variants) {
      const addon = variantAddon(src, v.name);
      if (addon !== null) v.priceAddon = apply(addon);
    }
  }

  const changes: PriceChange[] = [];
  for (const before of services) {
    const after = work.get(before.code)!;
    if (after.basePrice !== before.basePrice) {
      changes.push({ code: before.code, name: before.name, field: "base", from: before.basePrice, to: after.basePrice });
    }
    if (after.express !== before.express) {
      changes.push({ code: before.code, name: before.name, field: "express", from: before.express, to: after.express });
    }
    for (const v of before.variants) {
      const nv = after.variants.find((x) => x.name === v.name)!;
      if (nv.priceAddon !== v.priceAddon) {
        changes.push({ code: before.code, name: before.name, field: { variant: v.name }, from: v.priceAddon, to: nv.priceAddon });
      }
    }
  }
  return { services: services.map((s) => work.get(s.code)!), changes };
}

/** "FYP-PROP ₦20,000 + FYP-FULL ₦75,000 − ₦3,000 = ₦92,000", for the form. */
export function describeWorkedPrice(
  code: string,
  services: PricedService[],
  settings: PricingSettings,
  naira: (n: number) => string,
): string | null {
  const s = services.find((x) => x.code === code);
  if (!s?.rule) return null;
  const byCode = new Map(services.map((x) => [x.code, x]));
  const rule = s.rule;
  if (rule.kind === "BUNDLE") {
    const parts = rule.parts.map((p) => {
      const part = byCode.get(p.code);
      const amount = part ? part.basePrice + (p.variant ? variantAddon(part, p.variant) ?? 0 : 0) : 0;
      return `${p.code}${p.variant ? ` (${p.variant})` : ""} ${naira(amount)}`;
    });
    return `${parts.join(" + ")} − ${naira(bundleDiscount(rule, settings))} = ${naira(s.basePrice)}`;
  }
  const src = byCode.get(rule.of);
  if (!src) return null;
  if (rule.kind === "SHARE") {
    return `${rule.percent}% of ${rule.of} ${naira(src.basePrice)} = ${naira(s.basePrice)} (${PRICING_TEXT.rounding.toLowerCase()})`;
  }
  return `${rule.of} ${naira(src.basePrice)}`;
}

export function fieldLabel(field: PriceField): string {
  if (field === "base") return "Price";
  if (field === "express") return "Express fee";
  return field.variant;
}
