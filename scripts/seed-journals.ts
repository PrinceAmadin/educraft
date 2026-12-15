/**
 * The journals research found for EC-00032, added to the Journals page with every rule UNCONFIRMED.
 *   npm run journals:seed              dry run
 *   npm run journals:seed -- --apply   adds the missing ones; never touches a journal already there
 */
import { PrismaClient, type Prisma } from "@prisma/client";
import { JOURNAL_STARTERS } from "./data/journal-starters";

const db = new PrismaClient();
(async () => {
  const apply = process.argv.includes("--apply");
  for (const j of JOURNAL_STARTERS) {
    const there = await db.journalProfile.findFirst({ where: { name: { equals: j.name, mode: "insensitive" } }, select: { id: true } });
    console.log(`${there ? "already there" : apply ? "added" : "would add"}: ${j.name} (${Object.keys(j.rules).length} rules to confirm)`);
    if (there || !apply) continue;
    const rules = Object.fromEntries(Object.entries(j.rules).map(([k, value]) => [k, { value, quote: null, confirmed: false }]));
    await db.journalProfile.create({ data: { name: j.name, publisher: j.publisher, guideUrl: j.guideUrl, note: j.note, rules: rules as Prisma.InputJsonValue } });
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
