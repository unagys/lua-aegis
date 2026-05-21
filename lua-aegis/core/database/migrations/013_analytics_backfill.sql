-- - migration 013: rename by_platform → by_device, backfill analytics from activity - \\
-- - run after 012; idempotent (on conflict upserts) - \\

-- !!! unify column name: by_platform → by_device (guards against re-run) !!! \\
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name   = 'analytics'
      and column_name  = 'by_platform'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name   = 'analytics'
      and column_name  = 'by_device'
  ) then
    alter table public.analytics rename column by_platform to by_device;
  end if;
end;
$$;

-- !!! backfill: rebuild analytics rollup from raw activity rows !!! \\
-- - cte aggregates all dimensions in one pass, then outer select builds jsonb maps - \\
-- - on conflict: overwrite with fresh aggregate — safe to re-run - \\
with agg as (
  select
    project_id,
    created_at::date                                                          as day,
    count(*)                                                                  as exec_count,
    count(*) filter (where (metadata->>'ffa')::boolean = true)                as ffa_count,
    count(distinct hwid_hash) filter (where hwid_hash is not null)            as unique_users,

    -- - aggregate each dimension as array of (key, count) pairs - \\
    array_agg(script_id)  filter (where script_id  is not null)               as script_keys,
    array_agg(place_id)   filter (where place_id   is not null)               as place_keys,
    array_agg(region)     filter (where region      is not null)               as region_keys,
    array_agg(device)     filter (where device      is not null)               as device_keys,
    array_agg(executor)   filter (where executor    is not null)               as executor_keys

  from   public.activity
  where  kind        = 'exec'
    and  project_id  is not null
  group  by project_id, created_at::date
),
counted as (
  select
    project_id,
    day,
    exec_count,
    ffa_count,
    unique_users,

    -- - count occurrences of each key using jsonb_object_agg over unnested arrays - \\
    coalesce((
      select jsonb_object_agg(k, cnt)
      from (
        select k, count(*) as cnt
        from   unnest(script_keys) as k
        group  by k
      ) t
    ), '{}'::jsonb)                                                            as by_script,

    coalesce((
      select jsonb_object_agg(k, cnt)
      from (
        select k, count(*) as cnt
        from   unnest(place_keys) as k
        group  by k
      ) t
    ), '{}'::jsonb)                                                            as by_place,

    coalesce((
      select jsonb_object_agg(k, cnt)
      from (
        select k, count(*) as cnt
        from   unnest(region_keys) as k
        group  by k
      ) t
    ), '{}'::jsonb)                                                            as by_region,

    coalesce((
      select jsonb_object_agg(k, cnt)
      from (
        select k, count(*) as cnt
        from   unnest(device_keys) as k
        group  by k
      ) t
    ), '{}'::jsonb)                                                            as by_device,

    coalesce((
      select jsonb_object_agg(k, cnt)
      from (
        select k, count(*) as cnt
        from   unnest(executor_keys) as k
        group  by k
      ) t
    ), '{}'::jsonb)                                                            as by_executor

  from agg
)
insert into public.analytics (
  project_id, day,
  exec_count, ffa_count, unique_users,
  by_script, by_place, by_region, by_device, by_executor,
  updated_at
)
select
  project_id, day,
  exec_count, ffa_count, unique_users,
  by_script, by_place, by_region, by_device, by_executor,
  now()
from counted
on conflict (project_id, day) do update set
  exec_count   = excluded.exec_count,
  ffa_count    = excluded.ffa_count,
  unique_users = excluded.unique_users,
  by_script    = excluded.by_script,
  by_place     = excluded.by_place,
  by_region    = excluded.by_region,
  by_device    = excluded.by_device,
  by_executor  = excluded.by_executor,
  updated_at   = now();
