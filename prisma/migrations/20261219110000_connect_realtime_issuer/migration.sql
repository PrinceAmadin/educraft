-- EduCraft Connect 0.2 (19 Dec 2026): only passes HQ issued count on Realtime.
-- Supabase trusts every issuer configured on the project, and its own Supabase Auth cannot be switched off. HQ never
-- uses Supabase Auth, so this restrictive policy (it narrows, never widens, every other policy) refuses any pass whose
-- issuer is not HQ: a stranger who signs up through Supabase Auth with the public key gets nothing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'realtime' AND c.relname = 'messages') THEN
    DROP POLICY IF EXISTS "educraft_connect_hq_issuer_only" ON realtime.messages;
    CREATE POLICY "educraft_connect_hq_issuer_only" ON realtime.messages
      AS RESTRICTIVE
      FOR ALL TO authenticated
      USING ((auth.jwt() ->> 'iss') = 'https://educraft-hq.com')
      WITH CHECK ((auth.jwt() ->> 'iss') = 'https://educraft-hq.com');
  ELSE
    RAISE NOTICE 'No realtime schema here (not Supabase): Connect issuer policy skipped';
  END IF;
END $$;
