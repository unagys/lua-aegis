-- =========================================================
-- 052_reward_analytics_daily.sql
-- =========================================================
-- - daily rollup of reward_clicks for the rewards dashboard. cron `rollup_reward_analytics`  - \\
-- - runs nightly and upserts one row per (reward_id, date). dashboard reads this table for     - \\
-- - everything older than today; today's data is computed live from reward_clicks since the    - \\
-- - rollup runs at midnight UTC and "today" isn't in the table yet.                              - \\
-- -                                                                                              - \\
-- - schema matches the existing reward_analytics shape in models/idx/rewards.models.ts so the   - \\
-- - read path can reshape directly into the dashboard's chart_state.                              - \\

create table if not exists public.reward_analytics_daily (

  reward_id          uuid         not null references public.rewards(id) on delete cascade,
  date               date         not null,
  registered_visitor integer      not null default 0,
  total_completed    integer      not null default 0,
  canceled           integer      not null default 0,
  blacklisted        integer      not null default 0,
  top_regions        jsonb,                              -- - [{ region: <iso>, count: <int> }, ...] - \\
  tab_type           jsonb,                              -- - [{ name: <str>,  value: <int> }, ...] - \\
  vpn_status         jsonb,                              -- - [{ name: <str>,  value: <int> }, ...] - \\
  top_browser        jsonb,                              -- - [{ name: <str>,  value: <int> }, ...] - \\
  primary key (reward_id, date)

);

create index if not exists idx_reward_analytics_daily_date on public.reward_analytics_daily (date desc);

-- =========================================================
-- nightly rollup function (called from /api/cron/analytics-rollup)
-- =========================================================
-- - rolls up yesterday's clicks. idempotent via ON CONFLICT — safe to re-run on any day.    - \\
-- - "yesterday" is computed in UTC; CRON_SECRET caller can override via the day argument.    - \\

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
      count(*) filter (where status in ('in_progress', 'completed', 'abandoned')) as registered_visitor,
      count(*) filter (where status = 'completed')  as total_completed,
      count(*) filter (where status = 'abandoned') as canceled,
      count(*) filter (where status = 'blocked')   as blacklisted,
      -- - top 10 regions as jsonb array sorted by count desc - \\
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
      -- - tab_type pie - \\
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
      -- - vpn_status pie (clean vs flagged) - \\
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
      -- - top browser pie (top 5) - \\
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
