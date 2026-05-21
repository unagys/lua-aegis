-- =========================================================
-- 065_drop_unused_indexes_outbound_purge.sql
-- =========================================================
-- - drop 8 unused indexes (idx_scan = 0 confirmed via pg_stat_user_indexes) across NON-users      - \\
-- - tables. zero info loss, write-amp savings on hot tables (sessions especially — every heartbeat - \\
-- - UPDATE pays cost of every index on the row).                                                   - \\
-- -                                                                                                 - \\
-- - users-touching indexes (idx_users_fingerprint @ 216 kB, idx_users_reward_id) intentionally      - \\
-- - SKIPPED here per user direction — users table is sensitive territory, defer to separate audit.   - \\
-- -                                                                                                  - \\
-- - schedule script_outbound_messages purge cron — table currently relies on app drain + expires_at  - \\
-- - column. on session-kill before drain, rows orphan until expires_at + manual cleanup. 1×/hour      - \\
-- - cron flushes expired rows + abandoned ones safely.                                                 - \\

-- !!! drop unused indexes (idx_scan = 0 in pg_stat_user_indexes) !!! \\
drop index if exists public.idx_sessions_bound;              -- 16 kB, never queried; sessions hot path write amp
drop index if exists public.idx_sessions_protocol_version;   -- 16 kB, never queried
drop index if exists public.idx_unused_keys_script;          -- 16 kB, claims go via PK
drop index if exists public.idx_unused_keys_project;         -- 16 kB, claims go via PK
drop index if exists public.idx_scripts_scheduled_restart;   -- 16 kB, feature not wired
drop index if exists public.bot_guild_configs_account_id_idx;-- 16 kB, never queried
drop index if exists public.idx_analytics_monthly_ym;        -- 8  kB, monthly rollup query unimplemented
drop index if exists public.idx_developer_api_tokens_hash;   -- 8  kB, developer API feature unused

-- !!! script_outbound_messages purge cron !!! \\
-- - 5 minute TTL on expires_at column; orphans accumulate if session dies before app drain.        - \\
-- - hourly purge sweep keeps table bounded. matches other purge crons in batched-delete pattern.    - \\
select cron.unschedule(jobid) from cron.job where jobname = 'script-outbound-messages-purge';
select cron.schedule(
  'script-outbound-messages-purge',
  '*/15 * * * *',                                            -- every 15 min, fine for 5-min TTL data
  $$delete from public.script_outbound_messages
    where id in (
      select id from public.script_outbound_messages
      where expires_at is not null and expires_at < now()
      limit 10000
    )$$
);
