-- =========================================================
-- 060_rewards_cost_round2.sql
-- =========================================================
-- - round-2 Supabase cost reduction. follows round-1 (migrations 058 + 059).                     - \\
-- -                                                                                                - \\
-- - changes:                                                                                       - \\
-- -   1. re-schedule reward-clicks-purge from 90d retention to 30d. reward_completions follow via  - \\
-- -      the existing FK ON DELETE CASCADE on reward_completions.click_id.                          - \\
-- -   2. move reward-janitor (every-5-min UPDATE) from HTTP cron into pg_cron.                       - \\
-- -   3. move analytics-rollup (nightly aggregation) from HTTP cron into pg_cron. invokes the         - \\
-- -      existing PL/pgSQL function rollup_reward_analytics_daily() directly.                          - \\
-- -   4. drop 5 indexes that pg_stat_user_indexes reports as idx_scan = 0. each was speculative;       - \\
-- -      current code never reaches them. re-add when a dashboard surface actually queries them.        - \\
-- -   5. schedule reward-postbacks (90d) + reward-blacklist (expired) purges via pg_cron.                - \\
-- -                                                                                                       - \\
-- - idempotent: every cron schedule is preceded by an unschedule lookup by jobname; every index drop      - \\
-- - uses IF EXISTS. safe to re-apply.                                                                      - \\

-- !!! re-schedule reward-clicks-purge with 30d retention !!! \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-clicks-purge';
select cron.schedule(
  'reward-clicks-purge',
  '45 0 * * *',
  $$delete from public.reward_clicks
    where started_at < now() - interval '30 days'
      and status in ('completed', 'abandoned', 'blocked')$$
);

-- !!! schedule reward-janitor in pg_cron !!! \\
-- - flips stale in_progress clicks to abandoned. 70-minute cutoff matches Luarmor's published SLA - \\
-- - and the shape_live_analytics constant. runs every 5 minutes.                                   - \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-janitor';
select cron.schedule(
  'reward-janitor',
  '*/5 * * * *',
  $$update public.reward_clicks
    set status = 'abandoned', abandoned_at = now()
    where status = 'in_progress'
      and started_at < now() - interval '70 minutes'$$
);

-- !!! schedule analytics-rollup in pg_cron !!! \\
-- - calls the existing PL/pgSQL aggregator (migration 052). function defaults to yesterday's date - \\
-- - so the no-arg call rolls up the previous day's clicks. idempotent on (reward_id, date).        - \\
select cron.unschedule(jobid) from cron.job where jobname = 'analytics-rollup';
select cron.schedule(
  'analytics-rollup',
  '15 0 * * *',
  $$select public.rollup_reward_analytics_daily()$$
);

-- !!! schedule reward-postbacks-purge !!! \\
-- - 90d retention. consumed_at means we already credited the postback; after the matching click is - \\
-- - purged (30d above) the postback is orphaned. keeping a longer window than clicks gives a buffer - \\
-- - in case anyone replays via the Lootlabs idempotency check.                                       - \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-postbacks-purge';
select cron.schedule(
  'reward-postbacks-purge',
  '50 0 * * *',
  $$delete from public.reward_postbacks where created_at < now() - interval '90 days'$$
);

-- !!! schedule reward-blacklist-purge !!! \\
-- - drop rows whose expires_at is in the past. NULL expires_at = permanent (never purged).        - \\
-- - filtered at read-time anyway, so this is hygiene to keep the table small.                     - \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-blacklist-purge';
select cron.schedule(
  'reward-blacklist-purge',
  '55 0 * * *',
  $$delete from public.reward_blacklist where expires_at is not null and expires_at < now()$$
);

-- !!! drop 5 unused indexes !!! \\
-- - confirmed idx_scan = 0 in pg_stat_user_indexes. UNIQUE constraints are kept regardless.       - \\

-- - reward_signal_log: drill-down indexes for the future per-probe dashboard. re-add when the     - \\
-- - v1.2 analytics surface ships.                                                                  - \\
drop index if exists public.idx_reward_signal_log_click;
drop index if exists public.idx_reward_signal_log_probe_fired;

-- - reward_blacklist: plain (reward_id) is redundant with the UNIQUE(reward_id, kind, value)      - \\
-- - which already covers reward_id prefix lookups.                                                  - \\
drop index if exists public.idx_reward_blacklist_reward;

-- - rewards: project_id index never used. all lookups go via owner_id or slug.                    - \\
drop index if exists public.idx_rewards_project;

-- - reward_provider_credentials: idx_creds_owner never used. credential_by_id (pkey) is the only  - \\
-- - read path; new dashboard list-by-owner queries can re-add this if needed.                      - \\
drop index if exists public.idx_reward_creds_owner;
