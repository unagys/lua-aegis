-- !!! migration 017: activity table hygiene + bounded retention !!! \\
-- - drops dead columns / indexes / FKs left over from migrations 008+009+015 - \\
-- - adds 24-hour rolling retention via pg_cron (hot tier; warm tier lives in analytics) - \\
-- - this makes activity rows bounded ≈ daily_exec_count instead of growing forever - \\

-- !!! 1. drop legacy session-event columns (kind locked to 'exec' since migration 009) !!! \\

alter table public.activity drop column if exists session_id;
alter table public.activity drop column if exists started;
alter table public.activity drop column if exists executions;
alter table public.activity drop column if exists expires_at;

-- !!! 2. drop dead FK to license_keys (table dropped in migration 016) !!! \\

alter table public.activity drop column if exists key_id;

-- !!! 3. drop redundant indexes (kind always = 'exec', so kind-prefixed indexes are wasteful) !!! \\

drop index if exists public.idx_activity_session_unique;
drop index if exists public.idx_activity_kind_created;
drop index if exists public.idx_activity_project_kind;
drop index if exists public.idx_activity_key;

-- - replace with leaner indexes that match real query patterns - \\
create index if not exists idx_activity_project_created
  on public.activity (project_id, created_at desc);

create index if not exists idx_activity_script_created
  on public.activity (script_id, created_at desc);

-- - keep these existing indexes; they're still hot - \\
-- - idx_activity_user, idx_activity_created (already created in migration 008) - \\

-- !!! 4. retention cron — keep last 24 hours only, batched 5000 rows per run !!! \\
-- - hourly is fine; activity keeps ≤ 24h × max_exec_rate rows in steady state - \\
-- - warm-tier aggregates already live in `analytics` (1 row per project per day) - \\
-- - cold-tier lifetime totals already live in `users.total_executions` (atomic counter) - \\

select cron.unschedule('purge-old-activity') where exists (
  select 1 from cron.job where jobname = 'purge-old-activity'
);

select cron.schedule(
  'purge-old-activity',
  '0 * * * *',                                 -- - top of every hour - \\
  $$
    delete from public.activity
    where  id in (
      select id from public.activity
      where  created_at < now() - interval '24 hours'
      order  by created_at asc
      limit  50000
    );
  $$
);
