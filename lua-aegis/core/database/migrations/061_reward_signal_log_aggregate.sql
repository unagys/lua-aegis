-- =========================================================
-- 061_reward_signal_log_aggregate.sql
-- =========================================================
-- - aggregate-schema rewrite of reward_signal_log. old schema wrote one row per probe per           - \\
-- - /ads/callback (5-8 rows per visitor evaluation). new schema writes ONE row per /callback, only  - \\
-- - when at least one probe triggered. per-probe debug evidence moves to console.log → Vercel        - \\
-- - observability instead of being persisted in DB.                                                   - \\
-- -                                                                                                    - \\
-- - projected at 100K visitors/day:                                                                    - \\
-- -   old schema (round-1 triggered-only): ~500K rows/day × 14d retention = ~7M rows steady-state,    - \\
-- -                                          ~3 GB with index/TOAST overhead                            - \\
-- -   new schema (aggregate, only-on-trigger): ~15-20K rows/day × 14d = ~210K rows, ~25 MB              - \\
-- -                                                                                                       - \\
-- - DROP + RECREATE is safe here because (a) testing data only (~200 rows) and (b) all reads happen    - \\
-- - via the controller which is updated in the same PR to the new shape. no foreign keys point to       - \\
-- - reward_signal_log so there's no cascade impact.                                                      - \\
-- -                                                                                                       - \\
-- - re-schedules the pg_cron purge job (created in migration 059) defensively after the table OID        - \\
-- - changes. retention stays at 14 days.                                                                  - \\

drop table if exists public.reward_signal_log cascade;

create table public.reward_signal_log (

  id               bigserial    primary key,
  reward_id        uuid                  references public.rewards(id) on delete cascade,
  click_token      text,                                              -- - matches reward_clicks.click_token; nullable when probe fires before /start - \\
  shadow_mode      boolean      not null default false,               -- - true = logged but not enforced - \\
  triggered_probes text[]       not null default '{}',                -- - probe_ids that fired this callback - \\
  total_score      real         not null default 0,                   -- - aggregated soft score; >= 0.85 → soft-block - \\
  blocked          boolean      not null default false,               -- - final decision (false in shadow even if score crossed) - \\
  block_reason     text,                                              -- - probe_id that caused the block (null when not blocked) - \\
  created_at       timestamptz  not null default now()

);

-- - one index: the dashboard time-series chart. trigger-rate analysis goes through the array via   - \\
-- - `'<probe>' = any(triggered_probes)` which scans only matching rows; with our row count this is  - \\
-- - cheap. blocked-only queries use the partial index below.                                         - \\
create index idx_reward_signal_log_reward_created
  on public.reward_signal_log (reward_id, created_at desc);

create index idx_reward_signal_log_blocked
  on public.reward_signal_log (reward_id, created_at desc)
  where blocked = true;

-- - re-schedule the purge cron. the schedule string + jobname both stay; this just re-binds the     - \\
-- - command after the table recreate (defensive — pg_cron stores the command as text so it should   - \\
-- - resolve via name lookup, but a re-schedule guarantees correctness).                              - \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-signal-log-purge';
select cron.schedule(
  'reward-signal-log-purge',
  '30 0 * * *',
  $$delete from public.reward_signal_log where created_at < now() - interval '14 days'$$
);
