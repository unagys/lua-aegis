-- =========================================================
-- 033_auth_nonces_purge_cron.sql
-- =========================================================
-- batched delete of expired auth_nonces rows. mirrors the sessions purge cron (014).
-- requires pg_cron extension enabled in Supabase.
--
-- nonces are short-lived (TTL 60s for heartbeat, 5min for init/start) so the table
-- stays tiny under normal traffic. the cron handles the long tail when a key is
-- under heavy attack and the table briefly bloats.

select cron.schedule(
  'purge-expired-auth-nonces',
  '* * * * *',
  $$
    delete from public.auth_nonces
    where nonce in (
      select nonce from public.auth_nonces
      where  expires_at < now()
      order  by expires_at asc
      limit  10000
    );
  $$
);
