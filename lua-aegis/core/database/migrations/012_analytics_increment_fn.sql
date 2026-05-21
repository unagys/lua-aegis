-- - migration 012: postgres function for atomic analytics rollup increment - \\
-- - called from activity_log_event on every exec; no read-modify-write race - \\
-- - all jsonb increments happen inside a single statement — safe under high concurrency - \\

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
                    then jsonb_set(analytics.by_script,  array[p_script_id],
                           to_jsonb(coalesce((analytics.by_script ->>p_script_id)::bigint, 0) + 1))
                    else analytics.by_script  end,
    by_place    = case when p_place_id is not null
                    then jsonb_set(analytics.by_place,   array[p_place_id],
                           to_jsonb(coalesce((analytics.by_place  ->>p_place_id)::bigint,  0) + 1))
                    else analytics.by_place   end,
    by_region   = case when p_region is not null
                    then jsonb_set(analytics.by_region,  array[p_region],
                           to_jsonb(coalesce((analytics.by_region ->>p_region)::bigint,    0) + 1))
                    else analytics.by_region  end,
    by_device   = case when p_device is not null
                    then jsonb_set(analytics.by_device,  array[p_device],
                           to_jsonb(coalesce((analytics.by_device ->>p_device)::bigint,    0) + 1))
                    else analytics.by_device  end,
    by_executor = case when p_executor is not null
                    then jsonb_set(analytics.by_executor, array[p_executor],
                           to_jsonb(coalesce((analytics.by_executor->>p_executor)::bigint, 0) + 1))
                    else analytics.by_executor end,
    updated_at  = now();

end;
$$;
