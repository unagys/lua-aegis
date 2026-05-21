-- =========================================================
-- 038_project_banned_hwids_purge_cron.sql
-- =========================================================
-- minute-tick cron that hard-deletes expired ban rows. mirrors the sessions purge (014) and
-- auth_nonces purge (033) patterns:
--   - permanent bans (ban_until IS NULL) → never deleted
--   - time-limited bans (ban_until set)  → deleted once ban_until < now (unix seconds)
--   - batched: max 5000 per tick to keep transactions short under attack/bot-flood scenarios
--
-- runtime check at /v9/init via banned_hwid_check ALSO filters expired rows out, so this cron is
-- purely housekeeping — without it the table grows unbounded over months even though admin queries
-- already see the right data.
-- requires pg_cron extension (Supabase: Dashboard → Database → Extensions → pg_cron).

select cron.schedule(
  'purge-expired-banned-hwids',
  '* * * * *',
  $$
    delete from public.project_banned_hwids
    where id in (
      select id from public.project_banned_hwids
      where  ban_until is not null
        and  ban_until < extract(epoch from now())::bigint
      order  by ban_until asc
      limit  5000
    );
  $$
);
