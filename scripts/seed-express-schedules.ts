/**
 * Proposes a starting express schedule for every active service that offered
 * the old flat express fee and has no day schedule yet (8 Dec 2026).
 *
 *   npm run express:seed                dry run: prints each proposed table
 *   npm run express:seed -- --apply     writes them (ONLY after the founder approves)
 *   options: --at-min=75 --at-last=5 --steep --only=FYP-FULL,COMBO-PR
 *
 * The proposal: the fewest days = a quarter of the standard turnaround (at
 * least 2), 75% of the base price at the fewest days falling evenly to 5% one
 * day short of standard. These are a starting point for the CEO, not a price
 * decision: he edits any day on Settings > Services > Express charges.
 * A service that already has a schedule is never touched. Idempotent.
 */
import { db } from "../src/lib/db";
import { generateSchedule, parseSchedule, roundTo100, validateSchedule } from "../src/lib/express";
import { saveExpressSchedule } from "../src/lib/services/express-schedules";

const APPLY = process.argv.includes("--apply");
const num = (name: string, fallback: number) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  const n = hit ? Number(hit.split("=")[1]) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const AT_MIN = num("at-min", 75);
const AT_LAST = num("at-last", 5);
const SHAPE = process.argv.includes("--steep") ? "steep" : "linear";
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1]?.split(",").map((c) => c.trim().toUpperCase());

async function main() {
  const services = await db.service.findMany({
    where: { isActive: true, ...(ONLY ? { serviceCode: { in: ONLY } } : {}) },
    orderBy: [{ category: "asc" }, { sortOrder: "asc" }],
    select: { id: true, serviceCode: true, serviceName: true, basePrice: true, estimatedDays: true, pricingModel: true, expressDeliverySurcharge: true, expressSchedule: true },
  });
  const founder = await db.user.findFirst({ where: { role: "SUPER_ADMIN" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (APPLY && !founder) throw new Error("No super admin login to record the change against.");

  let proposed = 0;
  let written = 0;
  for (const s of services) {
    if (parseSchedule(s.expressSchedule)) {
      console.log(`= ${s.serviceCode}: already has a schedule, left alone`);
      continue;
    }
    if (!(s.expressDeliverySurcharge && s.expressDeliverySurcharge > 0)) continue; // never offered express
    if (s.pricingModel === "QUOTE" || s.basePrice <= 0 || s.estimatedDays < 2) {
      console.log(`- ${s.serviceCode}: ${s.estimatedDays < 2 ? "standard turnaround too short" : "priced on request"}, no express`);
      continue;
    }
    const minDays = Math.min(s.estimatedDays - 1, Math.max(2, Math.ceil(s.estimatedDays / 4)));
    const schedule = generateSchedule({ minDays, standardDays: s.estimatedDays, percentAtMin: AT_MIN, percentAtLast: AT_LAST, shape: SHAPE });
    const problems = validateSchedule(schedule, s.estimatedDays);
    if (problems.length) {
      console.log(`! ${s.serviceCode}: could not build a valid table (${problems[0]})`);
      continue;
    }
    proposed += 1;
    const last = s.estimatedDays - 1;
    const fee = (d: number) => roundTo100((s.basePrice * schedule.percents[String(d)]) / 100);
    console.log(
      `+ ${s.serviceCode} ${s.serviceName}: standard ${s.estimatedDays} days at ₦${s.basePrice.toLocaleString("en-NG")}, old flat fee ₦${s.expressDeliverySurcharge.toLocaleString("en-NG")}`,
    );
    const line: string[] = [];
    for (let d = minDays; d <= last; d += 1) line.push(`${d}d ${schedule.percents[String(d)]}% ₦${fee(d).toLocaleString("en-NG")}`);
    console.log(`    ${line.join(" | ")}`);
    if (APPLY) {
      await saveExpressSchedule(s.id, schedule, founder!.id);
      written += 1;
    }
  }
  console.log(
    APPLY
      ? `\nWrote ${written} schedule${written === 1 ? "" : "s"}.`
      : `\nDry run: ${proposed} schedule${proposed === 1 ? "" : "s"} proposed. Nothing written. Apply only after the founder approves (-- --apply).`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
