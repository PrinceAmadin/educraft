/**
 * The three daily/weekly jobs that Vercel Cron used to run (vercel.json), moved
 * to the Supabase scheduler (pg_cron + pg_net) with the move off Vercel
 * (Dec 2026). Same pattern as setup-cashflow-schedule.ts: the site address and
 * CRON_SECRET live in Supabase Vault, and each job sends
 * `Authorization: Bearer <CRON_SECRET>`, which the /api/cron/* routes check.
 *
 *   npm run crons:schedule                         what is there now, and what --apply would do
 *   npm run crons:schedule -- --apply --site https://educraft-hq.com
 *   npm run crons:schedule -- --status             the jobs and their last runs
 *   npm run crons:schedule -- --remove             remove the three jobs
 *
 * Times are UTC, the same as vercel.json had them.
 * Needs DIRECT_URL (or DATABASE_URL) and, for --apply, CRON_SECRET (the value
 * the deployment has). The secret is never printed.
 */
import { PrismaClient } from "@prisma/client";

const JOBS = [
  { name: "educraft-ambassador-weekly-report", path: "/api/cron/ambassador-weekly-report", schedule: "0 7 * * 1" },
  { name: "educraft-ambassador-provisional", path: "/api/cron/ambassador-provisional", schedule: "0 8 * * *" },
  { name: "educraft-refresh-fx-rate", path: "/api/cron/refresh-fx-rate", schedule: "0 5 * * *" },
] as const;
const SITE_SECRET = "educraft_site_url";
const KEY_SECRET = "educraft_cron_secret";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function command(path: string): string {
  return `select net.http_get(
  url := (select decrypted_secret from vault.decrypted_secrets where name = '${SITE_SECRET}') || '${path}',
  headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = '${KEY_SECRET}')),
  timeout_milliseconds := 8000
) as request_id;`;
}

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

async function main() {
  const connection = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connection) fail("DIRECT_URL is not set. Run this through `npm run crons:schedule`, which loads .env.local.");
  const db = new PrismaClient({ datasources: { db: { url: connection } } });
  try {
    const names = JOBS.map((j) => `'${j.name}'`).join(",");
    const jobs = await db.$queryRawUnsafe<{ jobname: string; schedule: string; active: boolean }[]>(
      `select jobname, schedule, active from cron.job where jobname in (${names}) order by jobname`,
    );
    console.log("Scheduled jobs now:");
    if (!jobs.length) console.log("  none");
    for (const j of jobs) console.log(`  ${j.jobname.padEnd(36)} ${j.schedule.padEnd(12)} ${j.active ? "active" : "switched off"}`);

    if (flag("status")) {
      const runs = await db.$queryRawUnsafe<{ jobname: string; status: string | null; start_time: Date | null; return_message: string | null }[]>(
        `select j.jobname, d.status, d.start_time, left(d.return_message, 80) as return_message
           from cron.job_run_details d join cron.job j on j.jobid = d.jobid
          where j.jobname in (${names}) order by d.start_time desc limit 12`,
      );
      console.log("\nLast runs:");
      if (!runs.length) console.log("  none yet");
      for (const r of runs) console.log(`  ${r.start_time?.toISOString() ?? "-"}  ${r.jobname.padEnd(36)} ${r.status ?? ""}  ${r.return_message ?? ""}`);
      return;
    }

    if (flag("remove")) {
      for (const j of jobs) await db.$executeRawUnsafe(`select cron.unschedule('${j.jobname}')`);
      console.log(`\nRemoved ${jobs.length} job(s).`);
      return;
    }

    const site = (value("site") ?? "").replace(/\/+$/, "");
    console.log("\nWhat --apply does:");
    console.log(`  keeps the site address (${site || "<--site required>"}) and CRON_SECRET in Supabase Vault as ${SITE_SECRET} and ${KEY_SECRET}`);
    for (const j of JOBS) console.log(`  schedules ${j.name}: "${j.schedule}" (UTC) -> GET ${j.path}`);
    if (!flag("apply")) {
      console.log("\nNothing was changed. Add -- --apply --site https://... to do it.");
      return;
    }
    if (!/^https:\/\//.test(site)) fail("--site must be the https address of the live site.");
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32) fail("CRON_SECRET is not set (or is shorter than 32 characters). It must be the value the deployment has.");

    for (const [name, secretValue, description] of [
      [SITE_SECRET, site, "EduCraft HQ: the live site address the scheduled jobs call"],
      [KEY_SECRET, secret, "EduCraft HQ: CRON_SECRET, sent with the daily and weekly jobs"],
    ] as const) {
      const existing = await db.$queryRaw<{ id: string }[]>`select id::text as id from vault.secrets where name = ${name}`;
      if (existing.length) await db.$executeRaw`select vault.update_secret(${existing[0].id}::uuid, ${secretValue}, ${name}, ${description})`;
      else await db.$executeRaw`select vault.create_secret(${secretValue}, ${name}, ${description})`;
    }
    for (const j of JOBS) {
      const cmd = command(j.path);
      await db.$executeRaw`select cron.schedule(${j.name}, ${j.schedule}, ${cmd})`;
      console.log(`Scheduled ${j.name} ("${j.schedule}").`);
    }
    console.log("\nCheck with: npm run crons:schedule -- --status");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
