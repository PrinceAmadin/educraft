/**
 * Proves the service pricing rules with no database:
 *
 *   npm run check:pricing
 *
 * The catalogue below is the live one on 7 Dec 2026 (FYP-FULL raised to
 * ₦75,000, the combos still on ₦70,000), with the relationships
 * `pricing:seed-rules` writes.
 */
import {
  computePrices,
  dependentsOf,
  dependencyOrder,
  describeWorkedPrice,
  findCycle,
  parseRule,
  roundTo500,
  validateRule,
  type PricedService,
  type PricingRule,
  type PricingSettings,
} from "../src/lib/price-rules";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed += 1;
  else failures.push(`${name}${detail !== undefined ? ` — got ${JSON.stringify(detail)}` : ""}`);
}

const DA = "With Data Analysis";
const svc = (
  code: string,
  basePrice: number,
  rule: PricingRule | null = null,
  variants: [string, number][] = [],
  express: number | null = 5000,
): PricedService => ({
  code,
  name: code,
  isActive: true,
  basePrice,
  express,
  expressGroup: "FINAL_YEAR",
  rule,
  variants: variants.map(([name, priceAddon]) => ({ name, priceAddon, isActive: true })),
});
const bundle = (codes: string[], da = false): PricingRule => ({
  kind: "BUNDLE",
  parts: codes.map((c) => (da && c === "FYP-FULL" ? { code: c, variant: DA } : { code: c })),
  discount: "SHARED",
});

const live: PricedService[] = [
  svc("FYP-PROP", 20000),
  svc("FYP-FULL", 75000, null, [[DA, 20000]], 10000),
  svc("PPT-FYP", 13000),
  svc("PPT-PG", 13000, { kind: "SAME_AS", of: "PPT-FYP" }),
  svc("FYP-CH4", 25000, { kind: "SHARE", of: "FYP-FULL", percent: 35 }, [[DA, 6500]]),
  svc("FYP-CHAPTERS", 70000, { kind: "SAME_AS", of: "FYP-FULL" }, [[DA, 20000]]),
  svc("COMBO-PR", 92000, bundle(["FYP-PROP", "FYP-FULL"]), [], 10000),
  svc("COMBO-PR-DA", 107000, bundle(["FYP-PROP", "FYP-FULL"], true)),
  svc("COMBO-RS", 80000, bundle(["FYP-FULL", "PPT-FYP"])),
  svc("COMBO-RS-DA", 100000, bundle(["FYP-FULL", "PPT-FYP"], true)),
  svc("COMBO-PRDS", 120000, bundle(["FYP-PROP", "FYP-FULL", "PPT-FYP"], true)),
  svc("COMBO-PFRS", 100000, bundle(["FYP-PROP", "FYP-FULL", "PPT-FYP"])),
  { ...svc("SEM", 35000), expressGroup: null, express: 5000 },
];
const settings: PricingSettings = { comboDiscount: 3000, expressFees: { FINAL_YEAR: 10000, GENERAL: 2000 } };
const price = (list: PricedService[], code: string) => list.find((s) => s.code === code)!.basePrice;
const addon = (list: PricedService[], code: string) =>
  list.find((s) => s.code === code)!.variants.find((v) => v.name === DA)!.priceAddon;

// ── The live drift is fixed ─────────────────────────────────────────
const { services: fixed, changes } = computePrices(live, settings);
const expected: Record<string, number> = {
  "COMBO-PR": 92000,
  "COMBO-PR-DA": 112000,
  "COMBO-RS": 85000,
  "COMBO-RS-DA": 105000,
  "COMBO-PRDS": 125000,
  "COMBO-PFRS": 105000,
  "FYP-CH4": 26500,
  "FYP-CHAPTERS": 75000,
  "PPT-PG": 13000,
};
for (const [code, want] of Object.entries(expected)) check(`live ${code} = ${want}`, price(fixed, code) === want, price(fixed, code));
check("FYP-CH4 option = 35% of ₦20,000 = ₦7,000", addon(fixed, "FYP-CH4") === 7000, addon(fixed, "FYP-CH4"));
check("FYP-CHAPTERS option copies ₦20,000", addon(fixed, "FYP-CHAPTERS") === 20000);
check("COMBO-PR unchanged is not listed", !changes.some((c) => c.code === "COMBO-PR" && c.field === "base"));
check("a standalone price never moves", price(fixed, "FYP-FULL") === 75000 && price(fixed, "SEM") === 35000);
check("express follows the group fee", fixed.find((s) => s.code === "COMBO-RS")!.express === 10000);
check("a service with no group keeps its express", fixed.find((s) => s.code === "SEM")!.express === 5000);

// ── Running it again changes nothing ────────────────────────────────
check("idempotent", computePrices(fixed, settings).changes.length === 0, computePrices(fixed, settings).changes);

// ── A base change flows to every dependant ──────────────────────────
const raised = fixed.map((s) => (s.code === "FYP-FULL" ? { ...s, basePrice: 80000 } : s));
const r2 = computePrices(raised, settings).services;
check("FYP-FULL 80k → COMBO-PR 97k", price(r2, "COMBO-PR") === 97000);
check("FYP-FULL 80k → COMBO-PRDS 130k", price(r2, "COMBO-PRDS") === 130000);
check("FYP-FULL 80k → FYP-CH4 28k", price(r2, "FYP-CH4") === 28000);
check("FYP-FULL 80k → FYP-CHAPTERS 80k", price(r2, "FYP-CHAPTERS") === 80000);
const daUp = fixed.map((s) =>
  s.code === "FYP-FULL" ? { ...s, variants: s.variants.map((v) => ({ ...v, priceAddon: 25000 })) } : s,
);
const r3 = computePrices(daUp, settings).services;
check("DA option 25k → COMBO-RS-DA 110k", price(r3, "COMBO-RS-DA") === 110000);
check("DA option 25k → COMBO-RS untouched", price(r3, "COMBO-RS") === 85000);
check("DA option 25k → FYP-CH4 option 9,000 (8,750 rounded)", addon(r3, "FYP-CH4") === 9000, addon(r3, "FYP-CH4"));

// ── The shared discount, and a combo with its own ──────────────────
const d5 = computePrices(fixed, { ...settings, comboDiscount: 5000 }).services;
check("discount 5,000 moves every combo by 2,000", price(d5, "COMBO-RS") === 83000 && price(d5, "COMBO-PRDS") === 123000);
const own = fixed.map((s) =>
  s.code === "COMBO-RS" ? { ...s, rule: { ...(s.rule as Extract<PricingRule, { kind: "BUNDLE" }>), discount: 0 } } : s,
);
const r4 = computePrices(own, { ...settings, comboDiscount: 5000 }).services;
check("a combo with its own discount ignores the shared one", price(r4, "COMBO-RS") === 88000);
check("a discount above the parts floors at 0", price(computePrices(fixed, { ...settings, comboDiscount: 1e9 }).services, "COMBO-RS") === 0);

// ── Chains: a service may follow one that follows another ──────────
const chain = [...fixed, svc("PG-COMBO", 0, bundle(["PPT-PG", "FYP-CH4"]))];
const r5 = computePrices(chain, settings).services;
check("chained: PPT-PG 13k + FYP-CH4 26.5k − 3k = 36.5k", price(r5, "PG-COMBO") === 36500, price(r5, "PG-COMBO"));
const order = dependencyOrder(chain);
check("sources come first", order.indexOf("FYP-FULL") < order.indexOf("FYP-CH4") && order.indexOf("FYP-CH4") < order.indexOf("PG-COMBO"));
check(
  "dependents of FYP-FULL reach through the chain",
  ["COMBO-PR", "FYP-CH4", "FYP-CHAPTERS", "PG-COMBO"].every((c) => dependentsOf("FYP-FULL", chain).includes(c)),
);
check("dependents of SEM is empty", dependentsOf("SEM", chain).length === 0);

// ── Refusals ─────────────────────────────────────────────────────────
check("self refused", validateRule("FYP-FULL", { kind: "SAME_AS", of: "FYP-FULL" }, fixed).length > 0);
check("unknown refused", validateRule("X", { kind: "SAME_AS", of: "NOPE" }, fixed).length > 0);
check(
  "circle refused",
  validateRule("FYP-FULL", { kind: "SAME_AS", of: "FYP-CHAPTERS" }, fixed).some((e) => e.includes("circle")),
  validateRule("FYP-FULL", { kind: "SAME_AS", of: "FYP-CHAPTERS" }, fixed),
);
check("one-part bundle refused", validateRule("X", { kind: "BUNDLE", parts: [{ code: "SEM" }], discount: "SHARED" }, fixed).length > 0);
check(
  "missing option refused",
  validateRule("X", { kind: "BUNDLE", parts: [{ code: "SEM", variant: DA }, { code: "PPT-FYP" }], discount: "SHARED" }, fixed).length > 0,
);
check("percent over 100 refused", validateRule("X", { kind: "SHARE", of: "SEM", percent: 120 }, fixed).length > 0);
const off = fixed.map((s) => (s.code === "SEM" ? { ...s, isActive: false } : s));
check("switched-off source refused", validateRule("X", { kind: "SAME_AS", of: "SEM" }, off).length > 0);
check("a good rule passes", validateRule("COMBO-RS", bundle(["FYP-FULL", "PPT-FYP"]), fixed).length === 0);
check("no circle in the live set", findCycle(fixed) === null);
let threw = false;
try {
  computePrices([svc("A", 1, { kind: "SAME_AS", of: "B" }), svc("B", 1, { kind: "SAME_AS", of: "A" })], settings);
} catch {
  threw = true;
}
check("computing a circle throws", threw);

// ── Parsing and wording ──────────────────────────────────────────────
check("rounding: 26,250 → 26,500", roundTo500(26250) === 26500);
check("rounding: 26,240 → 26,000", roundTo500(26240) === 26000);
check("malformed rule = own price", parseRule({ kind: "BUNDLE" }) === null && parseRule("x") === null);
check("stored rule reads back", JSON.stringify(parseRule(bundle(["A", "B"]))) === JSON.stringify(bundle(["A", "B"])));
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
check(
  "worked-out line",
  describeWorkedPrice("COMBO-PR", fixed, settings, naira) === "FYP-PROP ₦20,000 + FYP-FULL ₦75,000 − ₦3,000 = ₦92,000",
  describeWorkedPrice("COMBO-PR", fixed, settings, naira),
);

if (failures.length) {
  console.error(`check:pricing — ${failures.length} failed, ${passed} passed`);
  for (const f of failures) console.error("  ✗ " + f);
  process.exit(1);
}
console.log(`check:pricing — all ${passed} passed`);
