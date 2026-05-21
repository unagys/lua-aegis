-- !!! migration 019: analytics retention + write-hotspot mitigation !!! \\
-- - solves the 3 remaining "not truly hemat" problems: - \\
--    1. analytics grows forever         → 90-day daily + monthly archive after - \\
--    2. analytics row-rewrite WAL bloat → cap each JSONB at top 100 entries - \\
--    3. update hotspot on hot tables    → fillfactor=80 → enables HOT updates - \\

-- !!! 1. analytics_monthly — cold archive of compacted daily rollups !!! \\
-- - 1 row per (project, year_month). drops the 5 jsonb breakdowns to save space, keeps the totals - \\
-- - if the dashboard ever wants jsonb-level history, we can add it back; today nobody reads >30d JSON - \\

create table if not exists public.analytics_monthly (
  project_id    uuid          not null references public.projects(id) on delete cascade,
  year_month    date          not null,                      -- - first day of the month, e.g. 2026-04-01 - \\
  exec_count    bigint        not null default 0,
  ffa_count     bigint        not null default 0,
  unique_users  bigint        not null default 0,
  archived_at   timestamptz   not null default now(),
  primary key (project_id, year_month)
);

create index if not exists idx_analytics_monthly_ym
  on public.analytics_monthly (year_month desc);

-- !!! 2. rollup function — folds daily rows >90d old into monthly archive, then deletes daily !!! \\

create or replace function public.analytics_rollup_monthly()
returns void
language plpgsql
security definer
as $$
declare
  v_cutoff date := (now() - interval '90 days')::date;
begin

  -- - archive daily rows older than cutoff into monthly aggregates - \\
  insert into public.analytics_monthly (project_id, year_month, exec_count, ffa_count, unique_users)
  select
    project_id,
    date_trunc('month', day)::date as year_month,
    sum(exec_count),
    sum(ffa_count),
    sum(unique_users)
    from public.analytics
   where day < v_cutoff
   group by project_id, date_trunc('month', day)
  on conflict (project_id, year_month) do update set
    exec_count   = analytics_monthly.exec_count   + excluded.exec_count,
    ffa_count    = analytics_monthly.ffa_count    + excluded.ffa_count,
    unique_users = analytics_monthly.unique_users + excluded.unique_users,
    archived_at  = now();

  -- - delete the daily rows we just archived - \\
  delete from public.analytics where day < v_cutoff;

end;
$$;

grant execute on function public.analytics_rollup_monthly() to service_role;

-- - schedule daily at 03:00 UTC (off-peak) - \\
select cron.unschedule('rollup-analytics-monthly') where exists (
  select 1 from cron.job where jobname = 'rollup-analytics-monthly'
);

select cron.schedule(
  'rollup-analytics-monthly',
  '0 3 * * *',
  $$ select public.analytics_rollup_monthly(); $$
);

-- !!! 3. cap each JSONB column at top 100 entries (prevents balloon on viral places) !!! \\
-- - replace analytics_increment to drop the smallest entries when a column has > 100 keys - \\
-- - top-N kept by count desc; ensures dashboard breakdowns stay representative - \\

create or replace function public.__cap_jsonb_top_n(p_obj jsonb, p_n int)
returns jsonb
language sql
immutable
as $$
  select case
    when p_obj is null or jsonb_typeof(p_obj) <> 'object' then '{}'::jsonb
    when (select count(*) from jsonb_object_keys(p_obj)) <= p_n then p_obj
    else (
      select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
        from (
          select k, v
            from jsonb_each(p_obj) as e(k, v)
           order by (v::text)::bigint desc nulls last
           limit p_n
        ) sub
    )
  end
$$;

create or replace function public.analytics_increment(
  p_project_id uuid,
  p_day        date,
  p_is_ffa     boolean,
  p_script_id  text,
  p_place_id   text,
  p_region     text,
  p_device     text,
  p_executor   text
) returns void
language plpgsql
security definer
as $$
declare
  v_ffa_inc bigint := case when p_is_ffa then 1 else 0 end;
begin

  insert into public.analytics (
    project_id, day,
    exec_count, ffa_count,
    by_script, by_place, by_region, by_device, by_executor,
    unique_users, updated_at
  ) values (
    p_project_id, p_day,
    1, v_ffa_inc,
    '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
    0, now()
  )
  on conflict (project_id, day) do update set
    exec_count  = analytics.exec_count + 1,
    ffa_count   = analytics.ffa_count  + v_ffa_inc,
    by_script   = case when p_script_id is not null
                    then public.__cap_jsonb_top_n(jsonb_set(analytics.by_script, array[p_script_id],
                           to_jsonb(coalesce((analytics.by_script ->>p_script_id)::bigint, 0) + 1)), 100)
                    else analytics.by_script  end,
    by_place    = case when p_place_id is not null
                    then public.__cap_jsonb_top_n(jsonb_set(analytics.by_place, array[p_place_id],
                           to_jsonb(coalesce((analytics.by_place ->>p_place_id)::bigint, 0) + 1)), 100)
                    else analytics.by_place   end,
    by_region   = case when p_region is not null
                    then public.__cap_jsonb_top_n(jsonb_set(analytics.by_region, array[p_region],
                           to_jsonb(coalesce((analytics.by_region ->>p_region)::bigint, 0) + 1)), 100)
                    else analytics.by_region  end,
    by_device   = case when p_device is not null
                    then public.__cap_jsonb_top_n(jsonb_set(analytics.by_device, array[p_device],
                           to_jsonb(coalesce((analytics.by_device ->>p_device)::bigint, 0) + 1)), 100)
                    else analytics.by_device  end,
    by_executor = case when p_executor is not null
                    then public.__cap_jsonb_top_n(jsonb_set(analytics.by_executor, array[p_executor],
                           to_jsonb(coalesce((analytics.by_executor->>p_executor)::bigint, 0) + 1)), 100)
                    else analytics.by_executor end,
    updated_at  = now();

end;
$$;

-- !!! 4. fillfactor=80 on hot-update tables → reserves 20% page space for HOT updates !!! \\
-- - HOT update = in-place update without writing new tuple version OR touching indexes - \\
-- - applies when the updated columns are NOT in any index AND new tuple fits in same page - \\
-- - cuts WAL volume + autovacuum work substantially under counter-update load - \\
-- - fillfactor applies to NEW rows immediately; existing rows are gradually re-packed by autovacuum - \\
-- - if you want to force-repack now, run these MANUALLY (NOT inside a transaction): - \\
--    VACUUM (FULL, ANALYZE) public.scripts; - \\
--    VACUUM (FULL, ANALYZE) public.users; - \\
--    VACUUM (FULL, ANALYZE) public.sessions; - \\
--    VACUUM ANALYZE          public.analytics; - \\
-- - Supabase SQL Editor wraps statements in a transaction, so use psql / Studio "Run as single query" - \\

alter table public.scripts        set (fillfactor = 80);
alter table public.users          set (fillfactor = 80);
alter table public.analytics      set (fillfactor = 80);
alter table public.sessions       set (fillfactor = 80);
