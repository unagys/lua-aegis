-- =========================================================
-- 040_users_roblox_uids.sql
-- =========================================================
-- additive migration: persistent distinct-roblox-uid registry on users row.
--
-- before this change, total_roblox_accounts (shown in dashboard + execution-log webhooks) was
-- derived by scanning sessions.metadata.uid for the user. that's lifetime-incorrect because:
--   - sessions are auto-purged via sessions_purge_expired() (~2% of /init calls trigger it)
--   - activity has a 24h retention cron (migration 017)
-- so the count silently regresses (e.g. "4 → 1") whenever older session/activity rows expire.
--
-- fix: persist distinct Roblox UIDs directly on the users row. updated transactionally on every
-- /v8/start or /v9/start (whitelisted path) right after user_increment_exec, so it survives all
-- downstream retention.
--
-- column added:
--   - roblox_uids : text[] (default '{}') — distinct Roblox player UserIds the user has executed
--                   the script under. lifetime, never trimmed.
--
-- backfill: scans current sessions + activity to recover any uids still observable. accounts that
-- were already purged before this migration ran cannot be recovered (acceptable — we go forward
-- from here without losing anything new).
--
-- safety: ADD COLUMN IF NOT EXISTS is idempotent and non-destructive. backfill uses array_agg
-- DISTINCT and writes only if the resulting set is non-empty.

alter table public.users add column if not exists roblox_uids text[] not null default '{}';

-- - backfill from sessions.metadata.uid (still-live sessions only — purged ones are gone) - \\
update public.users u
   set roblox_uids = sub.uids
  from (
    select s.user_id, array_agg(distinct s.metadata->>'uid') as uids
      from public.sessions s
     where s.user_id is not null
       and s.metadata ? 'uid'
       and length(s.metadata->>'uid') > 0
     group by s.user_id
  ) sub
 where u.id = sub.user_id
   and cardinality(u.roblox_uids) = 0;

-- - merge in additional uids found in activity (24h retention window) - \\
update public.users u
   set roblox_uids = (
     select array_agg(distinct x)
       from unnest(u.roblox_uids || sub.uids) x
   )
  from (
    select a.user_id, array_agg(distinct a.metadata->>'uid') as uids
      from public.activity a
     where a.user_id is not null
       and a.metadata ? 'uid'
       and length(a.metadata->>'uid') > 0
     group by a.user_id
  ) sub
 where u.id = sub.user_id;
