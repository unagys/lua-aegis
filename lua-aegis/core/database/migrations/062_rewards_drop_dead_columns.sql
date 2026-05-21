-- =========================================================
-- 062_rewards_drop_dead_columns.sql
-- =========================================================
-- - drop columns that are written every visitor flow but NEVER read anywhere in the codebase.    - \\
-- - confirmed via grep audit: each column listed below has zero readers (excluding SELECT * fetch  - \\
-- - that doesn't actually use the field). dead writes inflate row size + waste PG I/O at scale.    - \\
-- -                                                                                                 - \\
-- - also installs differential retention on reward-clicks-purge: abandoned rows die at 2 days       - \\
-- - (forensic value ~zero, 2d covers daily-rollup buffer), completed at 7 days (audit window for     - \\
-- - support disputes), blocked at 30 days (anti-bypass evidence for disputes). steady-state row     - \\
-- - count drops ~74% vs the flat 30d.                                                                - \\
-- -                                                                                                   - \\
-- - per-row impact: reward_clicks ~800 B → ~300 B (60% slimmer heap).                                  - \\

-- !!! reward_clicks: drop columns nobody reads !!! \\
-- - fingerprint  (jsonb, ~400 B/row, slim payload added in 058 but never queried)                    - \\
-- - user_agent   (text, raw UA never read; browser-detected column is what's used)                   - \\
-- - vpn_score    (numeric, dashboard reads vpn_flagged only)                                          - \\
-- - is_incognito (bool, decision happens upfront at /start; persisted value never re-read)            - \\
alter table public.reward_clicks
  drop column if exists fingerprint,
  drop column if exists user_agent,
  drop column if exists vpn_score,
  drop column if exists is_incognito;

-- !!! reward_completions: drop columns nobody reads !!! \\
-- - raw_response (jsonb, always inserted as null; placeholder never populated)                       - \\
-- - duration_s   (int, elapsed-time audit, never surfaced)                                            - \\
-- - provider_hash(text, provider callback hash, never queried back)                                   - \\
alter table public.reward_completions
  drop column if exists raw_response,
  drop column if exists duration_s,
  drop column if exists provider_hash;

-- !!! reward_signal_log: drop columns nobody reads !!! \\
-- - shadow_mode  (bool, written by controller; never queried)                                        - \\
-- - total_score  (real, aggregate score; never read)                                                  - \\
-- - block_reason (text, probe_id that caused block; never read — blocked boolean already on row)      - \\
alter table public.reward_signal_log
  drop column if exists shadow_mode,
  drop column if exists total_score,
  drop column if exists block_reason;

-- !!! differential retention on reward-clicks-purge !!! \\
-- - replaces the flat 30d delete with status-aware retention. reward_completions auto-cascade via   - \\
-- - FK ON DELETE CASCADE — no separate completion purge needed.                                      - \\
select cron.unschedule(jobid) from cron.job where jobname = 'reward-clicks-purge';
select cron.schedule(
  'reward-clicks-purge',
  '45 0 * * *',
  $$delete from public.reward_clicks
    where (status = 'abandoned' and started_at < now() - interval '2 days')
       or (status = 'completed' and started_at < now() - interval '7 days')
       or (status = 'blocked'   and started_at < now() - interval '30 days')$$
);
