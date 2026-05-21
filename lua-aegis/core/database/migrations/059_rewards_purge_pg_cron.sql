-- =========================================================
-- 059_rewards_purge_pg_cron.sql
-- =========================================================
-- - move the two pure-DELETE purge jobs (reward_signal_log + reward_clicks) from GH Actions /  - \\
-- - Vercel cron into pg_cron. they're SQL-only, so an external HTTP roundtrip + CRON_SECRET     - \\
-- - auth was overhead with no upside.                                                            - \\
-- -                                                                                                - \\
-- - the TS endpoints (/api/cron/signal-log-purge, /api/cron/reward-clicks-purge) stay around as   - \\
-- - manual-trigger fallbacks — handy for "purge older than 1 day right now" during testing —     - \\
-- - but the scheduled run lives here.                                                              - \\
-- -                                                                                                  - \\
-- - the OTHER cron jobs (reward-janitor, analytics-rollup) remain HTTP-driven: they need the       - \\
-- - Supabase client + non-trivial TS logic, so pg_cron isn't a fit for them.                         - \\
-- -                                                                                                   - \\
-- - idempotent: unschedules any prior incarnation by jobname before re-scheduling.                    - \\

-- - tear down any previous version (returns 0 rows if not present — no error) - \\
select cron.unschedule(jobid)
from cron.job
where jobname in ('reward-signal-log-purge', 'reward-clicks-purge');

-- - reward_signal_log: 14-day retention. controller writes only triggered rows by default        - \\
-- - (SIGNAL_LOG_VERBOSE=1 enables full per-probe), so the volume here is the count of blocks +    - \\
-- - any tuning-window runs. no status filter — every row is auditable evidence regardless of state. - \\
select cron.schedule(
  'reward-signal-log-purge',
  '30 0 * * *',
  $$delete from public.reward_signal_log where created_at < now() - interval '14 days'$$
);

-- - reward_clicks: 90-day retention. status filter is critical — in_progress rows must NOT be     - \\
-- - touched (the janitor cron flips stale ones to 'abandoned' first, then this picks them up on   - \\
-- - the next pass). started_at is the partition key for the delete since finished_at can be null.   - \\
select cron.schedule(
  'reward-clicks-purge',
  '45 0 * * *',
  $$delete from public.reward_clicks
    where started_at < now() - interval '90 days'
      and status in ('completed', 'abandoned', 'blocked')$$
);
