-- EduCraft Connect 0.4 (19 Dec 2026): each signed-in person hears only their own live channel.
--
-- HQ signs a pass naming the person's HQ user id (`sub`); Supabase trusts it through Third-Party Auth (issuer
-- https://educraft-hq.com). Every live event HQ sends goes to the private topic `user:<id>` of the person it is for,
-- already masked for that audience, so this one rule is the whole access check: a client can never subscribe to a
-- staff member's channel, nor a worker to anyone else's. No INSERT policy: people cannot broadcast; only HQ sends,
-- from the database (realtime.send), as the owner.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'realtime')
     AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'realtime' AND c.relname = 'messages') THEN
    DROP POLICY IF EXISTS "educraft_connect_own_channel" ON realtime.messages;
    CREATE POLICY "educraft_connect_own_channel" ON realtime.messages
      FOR SELECT TO authenticated
      USING (
        realtime.messages.extension = 'broadcast'
        AND realtime.topic() = 'user:' || (auth.jwt() ->> 'sub')
      );
  ELSE
    RAISE NOTICE 'No realtime schema here (not Supabase): Connect policy skipped';
  END IF;
END $$;
