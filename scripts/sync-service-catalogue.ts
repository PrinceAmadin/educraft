/**
 * Service catalogue sync — brings the live Service table in line with
 * prisma/catalogue.ts (the flyer price list).
 *
 *   npm run catalogue:sync               dry run: prints the diff, writes nothing
 *   npm run catalogue:sync -- --apply    writes the diff in one transaction
 *   ... -- --only=PUB[,FYP-FULL]          limits the dry run and the apply to those services
 *
 * Use --only whenever one change has been approved: a live price edited on Settings > Services
 * since the catalogue was written shows up here as a change too, and a full apply would revert it
 * (2 Dec 2026: applying the PUB ladder alone would also have lowered FYP-FULL and COMBO-PR).
 *
 * What it touches:
 *   - every service named in the catalogue (created if missing, updated if it
 *     differs, reactivated if it was switched off)
 *   - the codes in RETIRED_SERVICE_CODES, which are deactivated — never
 *     deleted, because existing projects reference them
 *
 * What it leaves alone: any service an admin created in Settings that is not
 * in the catalogue, and the variants of a service whose catalogue entry does
 * not list variants. Variants are matched by name and updated in place (never
 * deleted), because projects store `serviceVariantId`.
 */
import { PricingModel, PrismaClient, type Prisma } from "@prisma/client";
import {
  RETIRED_SERVICE_CODES,
  SERVICE_CATALOGUE,
  type CatalogueService,
} from "../prisma/catalogue";

const db = new PrismaClient();
const APPLY = process.argv.includes("--apply");
/** --only=PUB,FYP-FULL: the services this run may touch; null = all of them. */
const ONLY = (() => {
  const arg = process.argv.find((a) => a.startsWith("--only="));
  if (!arg) return null;
  const codes = arg.slice("--only=".length).split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
  return codes.length ? new Set(codes) : null;
})();
const inScope = (code: string) => !ONLY || ONLY.has(code.toUpperCase());

type ServiceRow = Prisma.ServiceGetPayload<{ include: { variants: true } }>;

interface Change {
  field: string;
  from: string;
  to: string;
}

interface Plan {
  target: CatalogueService;
  sortOrder: number;
  row: ServiceRow | null;
  changes: Change[];
  reorderOnly: boolean;
}

const naira = (n: number | null | undefined) =>
  n == null ? "—" : `₦${n.toLocaleString("en-NG")}`;
const text = (v: unknown) => (v == null || v === "" ? "—" : String(v));

function fieldChanges(row: ServiceRow, target: CatalogueService): Change[] {
  const out: Change[] = [];
  const compare = (field: string, from: unknown, to: unknown, show: (v: unknown) => string = text) => {
    if ((from ?? null) !== (to ?? null)) out.push({ field, from: show(from), to: show(to) });
  };

  compare("name", row.serviceName, target.serviceName);
  compare("category", row.category, target.category);
  compare("price", row.basePrice, target.basePrice, (v) => naira(v as number));
  compare("pricing", row.pricingModel, target.pricingModel ?? PricingModel.FIXED);
  compare("template", row.intakeFormTemplate, target.intakeFormTemplate);
  compare("days", row.estimatedDays, target.estimatedDays);
  if (target.description !== undefined) compare("description", row.description, target.description);
  if (target.expressDeliverySurcharge !== undefined) {
    compare("express", row.expressDeliverySurcharge, target.expressDeliverySurcharge, (v) =>
      naira(v as number | null)
    );
  }
  if (target.downpaymentPercentage !== undefined) {
    compare("downpayment %", row.downpaymentPercentage, target.downpaymentPercentage);
  }
  // On/off is the founder's switch in the app (Settings > Services), never this
  // file's: an existing service keeps whatever state it has (founder, 8 Dec 2026).
  return out;
}

/**
 * A retired code keeps its catalogue entry — its prices and wording are history
 * worth keeping, and existing projects point at it — so it sits in BOTH
 * `SERVICE_CATALOGUE` and `RETIRED_SERVICE_CODES`, and the retired list is the
 * one that decides whether it is for sale.
 *
 * This guard exists because it was not there. The sync's catalogue loop sets
 * `isActive: true` on everything it writes, while the retire step only touched
 * rows that were still active — so the twelve services the founder retired on
 * 26 Nov 2026 would have been brought back to life by the very next `--apply`,
 * reported as an innocuous "active no → yes". Found by the dry run the standing
 * rule requires before applying, which is exactly what that rule is for.
 */
/**
 * A price that follows a rule (Settings > Services, `Service.pricingRule`) or
 * an express fee that follows its group (`Service.expressGroup`) belongs to the
 * pricing engine, not to this file: the sync keeps the live figure, so it can
 * never undo a re-price the founder made in the app.
 */
function withLivePrices(row: ServiceRow, target: CatalogueService): CatalogueService {
  const out: CatalogueService = { ...target };
  if (row.pricingRule !== null) {
    out.basePrice = row.basePrice;
    if (out.variants) {
      out.variants = out.variants.map((v) => {
        const live = row.variants.find((x) => x.isActive && x.name === v.name);
        return live ? { ...v, priceAddon: live.priceAddon } : v;
      });
    }
  }
  if (row.expressGroup !== null && out.expressDeliverySurcharge !== undefined) {
    out.expressDeliverySurcharge = row.expressDeliverySurcharge ?? undefined;
  }
  return out;
}

function isRetired(serviceCode: string): boolean {
  return (RETIRED_SERVICE_CODES as readonly string[]).includes(serviceCode);
}

function variantChanges(row: ServiceRow, target: CatalogueService): Change[] {
  if (target.variants === undefined) return [];
  const want = target.variants;
  const have = row.variants.filter((v) => v.isActive);
  const out: Change[] = [];

  for (const w of want) {
    const h = have.find((v) => v.name === w.name);
    if (!h) out.push({ field: `option "${w.name}"`, from: "—", to: `+${naira(w.priceAddon)}` });
    else if (h.priceAddon !== w.priceAddon) {
      out.push({ field: `option "${w.name}"`, from: `+${naira(h.priceAddon)}`, to: `+${naira(w.priceAddon)}` });
    }
  }
  for (const h of have) {
    if (!want.some((w) => w.name === h.name)) {
      out.push({ field: `option "${h.name}"`, from: `+${naira(h.priceAddon)}`, to: "switched off" });
    }
  }
  return out;
}

async function main() {
  const rows = await db.service.findMany({
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  const byCode = new Map(rows.map((r) => [r.serviceCode, r]));

  // A retired code is never planned at all: not created, not updated, not
  // reordered. Its entry stays in the catalogue as the record of what it was,
  // and `retires` below switches off whatever row it still has.
  const plans: Plan[] = SERVICE_CATALOGUE
    // The position is the entry's place in the catalogue as written, retired
    // entries included, so retiring one never reshuffles every service after it.
    .map((target, sortOrder) => ({ target, sortOrder }))
    .filter(({ target }) => !isRetired(target.serviceCode))
    .filter(({ target }) => inScope(target.serviceCode))
    .map(({ target: written, sortOrder }) => {
      const row = byCode.get(written.serviceCode) ?? null;
      if (!row) return { target: written, sortOrder, row, changes: [], reorderOnly: false };
      const target = withLivePrices(row, written);
      const changes = [...fieldChanges(row, target), ...variantChanges(row, target)];
      return { target, sortOrder, row, changes, reorderOnly: changes.length === 0 && row.sortOrder !== sortOrder };
    });

  const creates = plans.filter((p) => !p.row);
  const updates = plans.filter((p) => p.row && p.changes.length > 0);
  const reorders = plans.filter((p) => p.reorderOnly);
  const unchanged = plans.filter((p) => p.row && p.changes.length === 0 && !p.reorderOnly);
  const retires = rows.filter((r) => r.isActive && isRetired(r.serviceCode) && inScope(r.serviceCode));
  if (ONLY) {
    const unknown = [...ONLY].filter((c) => !SERVICE_CATALOGUE.some((s) => s.serviceCode === c));
    if (unknown.length) throw new Error(`Not in the catalogue: ${unknown.join(", ")}`);
  }
  const catalogueCodes = new Set(SERVICE_CATALOGUE.map((s) => s.serviceCode));
  const untouched = ONLY ? [] : rows.filter((r) => !catalogueCodes.has(r.serviceCode) && !isRetired(r.serviceCode));

  const pad = (s: string, n: number) => s.padEnd(n);
  console.log(`\nEduCraft service catalogue — ${APPLY ? "APPLYING" : "dry run (nothing written)"}${ONLY ? ` (only ${[...ONLY].join(", ")})` : ""}\n`);

  console.log(`New services (${creates.length})`);
  for (const p of creates) {
    const opts = p.target.variants?.map((v) => `${v.name} +${naira(v.priceAddon)}`).join(", ");
    // Percentage-priced services carry their rate in the description.
    const price =
      p.target.basePrice === 0 && p.target.description
        ? (p.target.description.match(/\d+(?:\.\d+)?\s?%/)?.[0] ?? "quoted") + " of cost"
        : `${p.target.pricingModel === PricingModel.VARIABLE ? "from " : ""}${naira(p.target.basePrice)}`;
    console.log(`  + ${pad(p.target.serviceCode, 12)} ${pad(p.target.serviceName, 44)} ${price}${opts ? `  (${opts})` : ""}`);
  }

  console.log(`\nChanged (${updates.length})`);
  for (const p of updates) {
    console.log(`  ~ ${pad(p.target.serviceCode, 12)} ${p.target.serviceName}`);
    for (const c of p.changes) console.log(`      ${pad(c.field, 26)} ${c.from}  →  ${c.to}`);
  }

  console.log(`\nDeactivated (${retires.length})`);
  for (const r of retires) console.log(`  - ${pad(r.serviceCode, 12)} ${r.serviceName}`);

  console.log(`\nUnchanged ${unchanged.length} · display order only ${reorders.length}`);
  if (untouched.length) {
    console.log(`Left alone — not in the catalogue: ${untouched.map((r) => r.serviceCode).join(", ")}`);
  }

  if (!APPLY) {
    console.log("\nNothing was written. Re-run with `npm run catalogue:sync -- --apply` to write these changes.\n");
    return;
  }

  const toWrite = [...creates, ...updates, ...reorders];
  await db.$transaction(
    async (tx) => {
      for (const p of toWrite) {
        const { variants, ...fields } = p.target;
        const data = {
          ...fields,
          pricingModel: fields.pricingModel ?? PricingModel.FIXED,
          sortOrder: p.sortOrder,
        };
        const saved = await tx.service.upsert({
          where: { serviceCode: fields.serviceCode },
          // No isActive here: switching a service on or off belongs to the app.
          update: data,
          create: { ...data, isActive: true, requiresDownpayment: true, downpaymentPercentage: fields.downpaymentPercentage ?? 45 },
        });

        if (variants) {
          const existing = await tx.serviceVariant.findMany({ where: { serviceId: saved.id } });
          for (const [vi, v] of variants.entries()) {
            const match = existing.find((e) => e.name === v.name);
            if (match) {
              await tx.serviceVariant.update({
                where: { id: match.id },
                data: { priceAddon: v.priceAddon, isActive: true, sortOrder: vi },
              });
            } else {
              await tx.serviceVariant.create({
                data: { serviceId: saved.id, name: v.name, priceAddon: v.priceAddon, sortOrder: vi },
              });
            }
          }
          const stale = existing
            .filter((e) => e.isActive && !variants.some((v) => v.name === e.name))
            .map((e) => e.id);
          if (stale.length) {
            await tx.serviceVariant.updateMany({ where: { id: { in: stale } }, data: { isActive: false } });
          }
        }
      }

      if (retires.length) {
        await tx.service.updateMany({
          where: { id: { in: retires.map((r) => r.id) } },
          data: { isActive: false },
        });
      }
    },
    { timeout: 120_000, maxWait: 15_000 }
  );

  console.log(`\nWritten: ${creates.length} created, ${updates.length} updated, ${reorders.length} reordered, ${retires.length} deactivated.\n`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
