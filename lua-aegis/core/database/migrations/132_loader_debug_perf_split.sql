-- 132_loader_debug_perf_split.sql
-- - 132 — split the loader performance beacon into "before the customer script ran" and "after".        - \\
-- -                                                                                                     - \\
-- - loader_s   = wall clock from loader start to handoff (the loader's own cost). the loader already      - \\
-- -              sends it; only the daily row dropped it, so history lived 10 days in Redis and nowhere   - \\
-- -              else. script startup is derived as load_s - loader_s.                                    - \\
-- - fps_post_* = FPS sampled AFTER the customer script executed. the existing fps_min / fps_avg keep      - \\
-- -              their meaning as the pre-handoff baseline, so before-vs-after is one subtraction.         - \\
-- - phases     = per-phase millisecond map (bootstrap / anti_tamper_gate / node_ready / auth / handoff).   - \\
-- -              the loader has always sent it and the server threw it away.                               - \\
-- -                                                                                                       - \\
-- - additive only: new nullable columns + two indexes. no DROP, no DELETE, no change to RLS or grants.     - \\
-- - older loader builds simply leave the new columns null, and every aggregate ignores null rows.           - \\
-- - run AFTER `npm run db:backup` per CLAUDE.md.                                                            - \\

-- - columns on loader_debug_daily. - \\
alter table public.loader_debug_daily add column if not exists loader_s     numeric(8,3);   -- seconds to handoff; null = older loader
alter table public.loader_debug_daily add column if not exists fps_post_min numeric(6,2);   -- min FPS after the script ran
alter table public.loader_debug_daily add column if not exists fps_post_avg numeric(6,2);   -- mean FPS after the script ran
alter table public.loader_debug_daily add column if not exists phases       jsonb;          -- { phase_label: ms }

-- - indexes for the per-script analytics reads. - \\
-- - the script analytics endpoint reads one script across a day window; without this it falls back to - \\
-- - the day index and filters in memory. - \\
create index if not exists loader_debug_daily_script_day_idx on public.loader_debug_daily (script_id, day);

-- - unique-users-per-script count in the same endpoint. partial: rows that never ran have no last_seen. - \\
create index if not exists idx_users_script_last_seen on public.users (script_id, last_seen_at)
  where last_seen_at is not null;
