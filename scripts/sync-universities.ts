/**
 * Adds the universities in prisma/universities.ts that HQ does not have yet.
 * Dry run by default; `-- --apply` writes. It only ever ADDS: a school already in HQ
 * (by short name or by name) is left exactly as it is.
 */
import { PrismaClient } from "@prisma/client";
import { UNIVERSITIES } from "../prisma/universities";
import { findListedUniversity } from "../src/lib/universities";

const db = new PrismaClient();

async function main() {
  const apply = process.argv.includes("--apply");
  const have = await db.university.findMany({ select: { id: true, name: true, abbreviation: true } });
  const missing: typeof UNIVERSITIES = [];
  for (const u of UNIVERSITIES) {
    const same = have.find((h) => h.abbreviation === u.abbreviation) ?? findListedUniversity(u.name, have);
    if (!same) missing.push(u);
    else if (same.abbreviation !== u.abbreviation || same.name !== u.name) {
      console.log(`  left as it is: ${same.abbreviation} ${same.name} (file: ${u.abbreviation} ${u.name})`);
    }
  }
  for (const u of missing) console.log(`  + ${u.abbreviation.padEnd(12)} ${u.name} (${u.type.toLowerCase()}, ${u.state})`);
  if (apply && missing.length) await db.university.createMany({ data: missing, skipDuplicates: true });
  console.log(`${have.length} in HQ, ${missing.length} ${apply ? "added" : "to add (dry run: add -- --apply)"}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
