/**
 * Writes the service price relationships onto the live catalogue, then
 * re-prices everything from them (fixing the combos left on the old
 * FYP-FULL price).
 *
 *   npm run pricing:seed-rules                 dry run: shows every before → after
 *   npm run pricing:seed-rules -- --apply      writes them
 *   options: --final-year-fee=10000 --general-fee=2000 --discount=3000
 *
 * Idempotent: a second run changes nothing. The founder edits any of it
 * afterwards on Settings > Services.
 */
import { Prisma } from "@prisma/client";
import { db } from "../src/lib/db";
import {
  EXPRESS_GROUPS,
  computePrices,
  fieldLabel,
  findCycle,
  type ExpressGroup,
  type PricingRule,
  type PricingSettings,
} from "../src/lib/price-rules";
import { PRICING_TX, loadPricedServices, loadPricingSettings, repriceAll } from "../src/lib/services/pricing-engine";
import { EXPRESS_FINAL_YEAR, EXPRESS_GENERAL, SERVICE_CATALOGUE } from "../prisma/catalogue";

const APPLY = process.argv.includes("--apply");
const arg = (name: string) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : undefined;
};

const DA = "With Data Analysis";
const bundle = (codes: string[], daOn?: string): PricingRule => ({
  kind: "BUNDLE",
  parts: codes.map((c) => (c === daOn ? { code: c, variant: DA } : { code: c })),
  discount: "SHARED",
});

/** The relationships hidden in the price list (founder, 7 Dec 2026). */
const RULES: Record<string, PricingRule> = {
  "COMBO-PR": bundle(["FYP-PROP", "FYP-FULL"]),
  "COMBO-PR-DA": bundle(["FYP-PROP", "FYP-FULL"], "FYP-FULL"),
  "COMBO-RS": bundle(["FYP-FULL", "PPT-FYP"]),
  "COMBO-RS-DA": bundle(["FYP-FULL", "PPT-FYP"], "FYP-FULL"),
  "COMBO-PRDS": bundle(["FYP-PROP", "FYP-FULL", "PPT-FYP"], "FYP-FULL"),
  "COMBO-PFRS": bundle(["FYP-PROP", "FYP-FULL", "PPT-FYP"]),
  "FYP-CH4": { kind: "SHARE", of: "FYP-FULL", percent: 35 },
  "FYP-CHAPTERS": { kind: "SAME_AS", of: "FYP-FULL" },
  // 8 Dec 2026: chapter-based postgraduate work follows its full service.
  "THESIS-CHAPTERS": { kind: "SAME_AS", of: "THESIS" },
  "PHD-CHAPTERS": { kind: "SAME_AS", of: "PHD-THESIS" },
};

/**
 * Services the founder gave their own express fee (₦10,000, 7 Dec 2026): they
 * keep it; every other final-year service follows the ₦5,000 group fee
 * (founder's call, 8 Dec 2026). He can move them onto the group on Settings.
 */
const KEEP_OWN_EXPRESS = new Set(["FYP-FULL", "COMBO-PR"]);

function groupFor(code: string): ExpressGroup | null {
  if (KEEP_OWN_EXPRESS.has(code)) return null;
  const entry = SERVICE_CATALOGUE.find((s) => s.serviceCode === code);
  if (entry?.expressDeliverySurcharge === EXPRESS_FINAL_YEAR) return "FINAL_YEAR";
  if (entry?.expressDeliverySurcharge === EXPRESS_GENERAL) return "GENERAL";
  return null;
}

async function main() {
  const services = await loadPricedServices();
  const current = await loadPricingSettings();

  // What each group's services charge for express today: the highest is the
  // founder's latest hand-set figure (FYP-FULL and COMBO-PR were raised).
  const seen: Record<ExpressGroup, Map<number, string[]>> = { FINAL_YEAR: new Map(), GENERAL: new Map() };
  for (const s of services) {
    const g = groupFor(s.code);
    if (!g || !s.isActive || s.express === null) continue;
    seen[g].set(s.express, [...(seen[g].get(s.express) ?? []), s.code]);
  }
  const fee = (g: ExpressGroup, flag: number | undefined) =>
    flag ?? current.expressFees[g] ?? (seen[g].size ? Math.max(...seen[g].keys()) : null);
  const settings: PricingSettings = {
    comboDiscount: arg("discount") ?? current.comboDiscount,
    expressFees: { FINAL_YEAR: fee("FINAL_YEAR", arg("final-year-fee")), GENERAL: fee("GENERAL", arg("general-fee")) },
  };

  const missing = Object.keys(RULES).filter((c) => !services.some((s) => s.code === c));
  if (missing.length) console.log(`Not in the database (skipped): ${missing.join(", ")}`);

  const planned = services.map((s) => ({
    ...s,
    rule: RULES[s.code] ?? s.rule,
    expressGroup: s.expressGroup ?? groupFor(s.code),
  }));
  if (findCycle(planned)) throw new Error("The planned rules form a circle");
  const { changes } = computePrices(planned, settings);

  console.log("\nExpress fees charged today, by group:");
  for (const g of EXPRESS_GROUPS) {
    for (const [v, codes] of seen[g]) console.log(`  ${g.padEnd(10)} ₦${v.toLocaleString()}  ${codes.join(", ")}`);
  }
  console.log(`\nShared figures: combo discount ₦${settings.comboDiscount.toLocaleString()}, ` +
    EXPRESS_GROUPS.map((g) => `${g} express ${settings.expressFees[g] === null ? "none" : "₦" + settings.expressFees[g]!.toLocaleString()}`).join(", "));
  console.log("\nRules:");
  for (const [code, rule] of Object.entries(RULES)) console.log(`  ${code.padEnd(13)} ${JSON.stringify(rule)}`);
  console.log(`\nPrice changes (${changes.length}):`);
  const n = (v: number | null) => (v === null ? "none" : `₦${v.toLocaleString()}`);
  for (const c of changes) console.log(`  ${c.code.padEnd(13)} ${fieldLabel(c.field).padEnd(20)} ${n(c.from).padStart(9)} → ${n(c.to)}`);

  if (!APPLY) {
    console.log("\nDry run: nothing written. Add -- --apply to write.");
    return;
  }

  const founder = await db.user.findFirst({ where: { role: "SUPER_ADMIN" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!founder) throw new Error("No super admin login");

  const written = await db.$transaction(async (tx) => {
    for (const s of planned) {
      const orig = services.find((x) => x.code === s.code)!;
      const data: Prisma.ServiceUpdateInput = {};
      if (RULES[s.code] && JSON.stringify(orig.rule) !== JSON.stringify(RULES[s.code])) {
        data.pricingRule = RULES[s.code] as unknown as Prisma.InputJsonValue;
      }
      if (orig.expressGroup !== s.expressGroup) data.expressGroup = s.expressGroup;
      if (Object.keys(data).length) await tx.service.update({ where: { id: s.id }, data });
    }
    const keys: [string, number | null][] = [
      ["combo_discount_naira", settings.comboDiscount],
      ...EXPRESS_GROUPS.map((g) => [`express_fee:${g}`, settings.expressFees[g]] as [string, number | null]),
    ];
    for (const [key, v] of keys) {
      const value = v === null ? "" : String(v);
      await tx.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    return repriceAll(tx, founder.id, "Price relationships seeded (pricing:seed-rules)");
    // A laptop far from the database needs longer than the app's limit.
  }, { ...PRICING_TX, timeout: 180_000, maxWait: 60_000 });
  console.log(`\nApplied: ${written.length} price(s) written.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
