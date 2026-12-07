/**
 * The pricing engine: works every rule-based price out and writes it.
 *
 * Rules and maths live in `src/lib/price-rules.ts` (pure). This file
 * only loads the catalogue, calls `computePrices` and writes what changed,
 * inside the caller's transaction, with one CashflowAuditLog row.
 */
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  EXPRESS_GROUPS,
  PRICING_SETTING_KEYS,
  computePrices,
  parseExpressGroup,
  parseRule,
  type ExpressGroup,
  type PriceChange,
  type PricedService,
  type PricingSettings,
} from "@/lib/price-rules";

type Tx = Prisma.TransactionClient;

/** The shared combo discount when nothing is saved (the price list's ₦3,000). */
const DEFAULT_COMBO_DISCOUNT = 3000;

function numberOrNull(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function loadPricingSettings(tx: Tx | typeof db = db): Promise<PricingSettings> {
  const keys = [PRICING_SETTING_KEYS.comboDiscount, ...EXPRESS_GROUPS.map(PRICING_SETTING_KEYS.expressFee)];
  const rows = await tx.setting.findMany({ where: { key: { in: keys } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const expressFees = {} as Record<ExpressGroup, number | null>;
  for (const g of EXPRESS_GROUPS) expressFees[g] = numberOrNull(get(PRICING_SETTING_KEYS.expressFee(g)));
  return {
    comboDiscount: numberOrNull(get(PRICING_SETTING_KEYS.comboDiscount)) ?? DEFAULT_COMBO_DISCOUNT,
    expressFees,
  };
}

export async function loadPricedServices(tx: Tx | typeof db = db): Promise<PricedService[]> {
  const rows = await tx.service.findMany({
    orderBy: [{ sortOrder: "asc" }, { serviceCode: "asc" }],
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.serviceCode,
    name: r.serviceName,
    isActive: r.isActive,
    basePrice: r.basePrice,
    express: r.expressDeliverySurcharge,
    expressGroup: parseExpressGroup(r.expressGroup),
    rule: parseRule(r.pricingRule),
    variants: r.variants.map((v) => ({ id: v.id, name: v.name, priceAddon: v.priceAddon, isActive: v.isActive })),
  }));
}

/**
 * Re-work every rule-based price and write what changed. Call it inside the
 * transaction that changed a price, a rule or a shared figure.
 */
export async function repriceAll(
  tx: Tx,
  actorUserId: string,
  reason: string,
): Promise<PriceChange[]> {
  const [services, settings] = await Promise.all([loadPricedServices(tx), loadPricingSettings(tx)]);
  const { services: next, changes } = computePrices(services, settings);
  if (changes.length === 0) return changes;

  const before = new Map(services.map((s) => [s.code, s]));
  for (const s of next) {
    const old = before.get(s.code)!;
    if (s.basePrice !== old.basePrice || s.express !== old.express) {
      await tx.service.update({
        where: { id: s.id },
        data: { basePrice: s.basePrice, expressDeliverySurcharge: s.express },
      });
    }
    for (const v of s.variants) {
      const ov = old.variants.find((x) => x.id === v.id);
      if (ov && ov.priceAddon !== v.priceAddon) {
        await tx.serviceVariant.update({ where: { id: v.id }, data: { priceAddon: v.priceAddon } });
      }
    }
  }

  await tx.cashflowAuditLog.create({
    data: {
      actorUserId,
      action: "repriced_services",
      entityType: "Service",
      entityId: "catalogue",
      beforeJson: changes.map((c) => ({ code: c.code, field: c.field, value: c.from })) as Prisma.InputJsonValue,
      afterJson: changes.map((c) => ({ code: c.code, field: c.field, value: c.to })) as Prisma.InputJsonValue,
      reason,
    },
  });
  return changes;
}

/** Longer than Prisma's 5 s default: the shared pooler is slow from Nigeria. */
export const PRICING_TX = { timeout: 30_000, maxWait: 15_000 } as const;

export interface PricingSettingsInput {
  comboDiscount?: number;
  expressFees?: Partial<Record<ExpressGroup, number | null>>;
}

/** Save the shared figures (founder only) and re-price everything that uses them. */
export async function setPricingSettings(
  input: PricingSettingsInput,
  actorUserId: string,
): Promise<PriceChange[]> {
  return db.$transaction(async (tx) => {
    const writes: { key: string; value: string }[] = [];
    if (input.comboDiscount !== undefined) {
      writes.push({ key: PRICING_SETTING_KEYS.comboDiscount, value: String(input.comboDiscount) });
    }
    for (const g of EXPRESS_GROUPS) {
      const v = input.expressFees?.[g];
      if (v !== undefined) writes.push({ key: PRICING_SETTING_KEYS.expressFee(g), value: v === null ? "" : String(v) });
    }
    for (const w of writes) {
      await tx.setting.upsert({ where: { key: w.key }, update: { value: w.value }, create: w });
    }
    return repriceAll(tx, actorUserId, "Shared pricing changed on Settings > Services");
  }, PRICING_TX);
}
