-- EduCraft Connect 0.1 (18 Dec 2026): close Supabase's public data access.
--
-- Until now no table in "public" had row-level security and the anon / authenticated roles held SELECT,
-- INSERT, UPDATE and DELETE on all of them, so anyone holding the project's public (anon) key could read
-- or change HQ's data through Supabase's REST and GraphQL APIs. Connect puts that public key in the
-- browser (Supabase Realtime), so this is closed first.
--
-- HQ is not affected: Prisma connects as "postgres", the owner of every table, which has BYPASSRLS.
-- Nothing in HQ uses the anon or authenticated roles. Supabase's own schemas (auth, storage, realtime,
-- cron) are untouched.

-- 1. Row-level security on every table, with no policies: the API roles see and change nothing.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 2. Take the API roles' grants away too, now and for tables made later (belt and braces).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;

-- 3. Every table a later migration creates in "public" gets row-level security at once.
CREATE OR REPLACE FUNCTION public.educraft_rls_on_new_tables() RETURNS event_trigger
LANGUAGE plpgsql AS $$
DECLARE obj record;
BEGIN
  FOR obj IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE command_tag = 'CREATE TABLE' AND schema_name = 'public' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', obj.object_identity);
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'educraft_rls_on_new_tables') THEN
    CREATE EVENT TRIGGER educraft_rls_on_new_tables ON ddl_command_end WHEN TAG IN ('CREATE TABLE')
      EXECUTE FUNCTION public.educraft_rls_on_new_tables();
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Event trigger not allowed here: run npm run security:rls after each migration instead';
END $$;
