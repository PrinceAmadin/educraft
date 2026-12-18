/**
 * Is Supabase's public data access closed? (EduCraft Connect 0.1, 18 Dec 2026)
 *
 *   npm run security:rls             report: tables without row-level security, tables the anon / authenticated roles can touch
 *   npm run security:rls -- --apply  switch row-level security on for any table that lacks it and take the API roles' grants away
 *
 * HQ connects as the table owner (postgres, BYPASSRLS), so this never changes what HQ can do. Safe to run again.
 * The migration 20261218160000_lock_public_data_api adds an event trigger that does this for every new table;
 * run this after each migration anyway, because a database that refuses event triggers would leave a new table open.
 */
import { db } from "../src/lib/db";

const apply = process.argv.includes("--apply");

async function report() {
  const tables = await db.$queryRawUnsafe<{ tablename: string; rowsecurity: boolean }[]>(
    `select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename`,
  );
  const roles = await db.$queryRawUnsafe<{ rolname: string }[]>(`select rolname from pg_roles where rolname in ('anon','authenticated')`);
  let granted: string[] = [];
  if (roles.length === 2) {
    const rows = await db.$queryRawUnsafe<{ tablename: string }[]>(
      `select c.relname as tablename from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r','p','v','m')
         and (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))`,
    );
    granted = rows.map((r) => r.tablename);
  }
  const trigger = await db.$queryRawUnsafe<{ n: number }[]>(`select count(*)::int n from pg_event_trigger where evtname = 'educraft_rls_on_new_tables'`);
  return { total: tables.length, open: tables.filter((t) => !t.rowsecurity).map((t) => t.tablename), granted, apiRoles: roles.length === 2, trigger: trigger[0].n > 0 };
}

(async () => {
  let r = await report();
  console.log(`${r.total} tables in public. Without row-level security: ${r.open.length}. Reachable by the API roles: ${r.apiRoles ? r.granted.length : "no API roles here"}. New-table trigger: ${r.trigger ? "on" : "OFF"}.`);
  if (r.open.length) console.log(`  open: ${r.open.slice(0, 20).join(", ")}${r.open.length > 20 ? ", ..." : ""}`);
  if (r.granted.length) console.log(`  granted: ${r.granted.slice(0, 20).join(", ")}${r.granted.length > 20 ? ", ..." : ""}`);
  if (!apply) {
    if (r.open.length || r.granted.length) process.exitCode = 1;
    return;
  }
  for (const t of r.open) await db.$executeRawUnsafe(`ALTER TABLE public."${t.replace(/"/g, '""')}" ENABLE ROW LEVEL SECURITY`);
  if (r.apiRoles && r.granted.length) await db.$executeRawUnsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated`);
  r = await report();
  console.log(`After: without row-level security ${r.open.length}, reachable by the API roles ${r.granted.length}.`);
  if (r.open.length || r.granted.length) process.exitCode = 1;
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
