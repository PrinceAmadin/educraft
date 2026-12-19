-- EduCraft Connect 0.5 (19 Dec 2026): only HQ's server broadcasts.
-- HQ sends live events over Supabase's broadcast endpoint with a pass it signs for itself (sub = educraft-hq-server,
-- never a person's id: HQ user ids are cuids). Ordinary people's passes still cannot broadcast (no other INSERT
-- policy), and the restrictive issuer policy still refuses any pass HQ did not sign.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'realtime' AND c.relname = 'messages') THEN
    DROP POLICY IF EXISTS "educraft_connect_server_sends" ON realtime.messages;
    CREATE POLICY "educraft_connect_server_sends" ON realtime.messages
      FOR INSERT TO authenticated
      WITH CHECK (realtime.messages.extension = 'broadcast' AND (auth.jwt() ->> 'sub') = 'educraft-hq-server');
  ELSE
    RAISE NOTICE 'No realtime schema here (not Supabase): Connect sender policy skipped';
  END IF;
END $$;
