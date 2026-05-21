-- =========================================================
-- 055_reward_rollup_dedup_visitors.sql
-- =========================================================
-- - replace rollup_reward_analytics_daily so registered_visitor counts UNIQUE identities,    - \\
-- - not raw rowcount. an identity = COALESCE(discord_user_id, visitor_id, ip_hash, id).        - \\
-- - prior version (migration 052) used `count(*) filter (where status in (...))` which over-   - \\
-- - counts: every retry / refresh / spam-click inserts a new reward_clicks row and inflates the - \\
-- - metric. matches the runtime _shape.ts dedup logic exactly.                                  - \\
-- -                                                                                              - \\
-- - idempotent: CREATE OR REPLACE FUNCTION.                                                       - \\

create or replace function public.rollup_reward_analytics_daily(p_date date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_date, (current_date - 1));
  v_rows integer := 0;
begin

  with src as (
    select
      reward_id,
      v_date as date,
      count(distinct coalesce(discord_user_id, visitor_id, ip_hash, id::text))
        filter (where status in ('in_progress', 'completed', 'abandoned')) as registered_visitor,
      count(*) filter (where status = 'completed')  as total_completed,
      count(*) filter (where status = 'abandoned') as canceled,
      count(*) filter (where status = 'blocked')   as blacklisted,
      (
        select coalesce(jsonb_agg(jsonb_build_object('region', country_code, 'count', cnt) order by cnt desc), '[]'::jsonb)
        from (
          select country_code, count(*) as cnt
          from public.reward_clicks
          where reward_id = c.reward_id
            and date_trunc('day', started_at)::date = v_date
            and country_code is not null
          group by country_code
          order by cnt desc
          limit 10
        ) sub
      ) as top_regions,
      (
        select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', cnt)), '[]'::jsonb)
        from (
          select coalesce(initcap(device_tab_type), 'Unknown') as name, count(*) as cnt
          from public.reward_clicks
          where reward_id = c.reward_id
            and date_trunc('day', started_at)::date = v_date
          group by 1
        ) sub
      ) as tab_type,
      (
        select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', cnt)), '[]'::jsonb)
        from (
          select case when vpn_flagged then 'VPN/Proxy' else 'Clean' end as name, count(*) as cnt
          from public.reward_clicks
          where reward_id = c.reward_id
            and date_trunc('day', started_at)::date = v_date
          group by 1
        ) sub
      ) as vpn_status,
      (
        select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', cnt) order by cnt desc), '[]'::jsonb)
        from (
          select coalesce(browser, 'Unknown') as name, count(*) as cnt
          from public.reward_clicks
          where reward_id = c.reward_id
            and date_trunc('day', started_at)::date = v_date
          group by 1
          order by cnt desc
          limit 5
        ) sub
      ) as top_browser
    from public.reward_clicks c
    where date_trunc('day', started_at)::date = v_date
    group by reward_id
  )
  insert into public.reward_analytics_daily (
    reward_id, date,
    registered_visitor, total_completed, canceled, blacklisted,
    top_regions, tab_type, vpn_status, top_browser
  )
  select * from src
  on conflict (reward_id, date) do update
  set registered_visitor = excluded.registered_visitor,
      total_completed    = excluded.total_completed,
      canceled           = excluded.canceled,
      blacklisted        = excluded.blacklisted,
      top_regions        = excluded.top_regions,
      tab_type           = excluded.tab_type,
      vpn_status         = excluded.vpn_status,
      top_browser        = excluded.top_browser;

  get diagnostics v_rows = row_count;
  return v_rows;

end
$$;
