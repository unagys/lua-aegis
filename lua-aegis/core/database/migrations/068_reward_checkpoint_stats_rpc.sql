-- !!! migration 068 — reward_checkpoint_stats RPC !!! \\
-- - per-checkpoint analytics surface for the rewards dashboard table. previously the controller   - \\
-- - shipped zeroed stats (`stats: { completed: 0, canceled: 0, avg_time: 0 }` in _shape.ts) with    - \\
-- - a TODO to wire up later. this RPC computes:                                                     - \\
-- -   · completed   — count(reward_completions) per checkpoint                                       - \\
-- -   · avg_time_s  — avg(duration_s) on the completions for that checkpoint                          - \\
-- -   · canceled    — abandoned + stale in_progress clicks attributed to the checkpoint they stopped  - \\
-- -                   at, by counting completions per click then bucketing into (n_done + 1).          - \\
-- -                                                                                                    - \\
-- - Reads only. Safe to re-run (CREATE OR REPLACE). STABLE — does not modify state, may be used by      - \\
-- - the SQL planner for caching within a single statement.                                              - \\

create or replace function public.reward_checkpoint_stats(p_reward_id uuid)
returns table(
  checkpoint_id uuid,
  completed     integer,
  canceled      integer,
  avg_time_s    integer
)
language sql
stable
as $$

  with cps as (
    select id, position
    from public.reward_checkpoints
    where reward_id = p_reward_id
  ),
  -- - per-checkpoint completed count + avg duration from reward_completions - \\
  completed_per_cp as (
    select
      rcom.checkpoint_id                                   as cp_id,
      count(*)::integer                                     as completed_cnt,
      coalesce(avg(rcom.duration_s)::integer, 0)            as avg_dur
    from public.reward_completions rcom
    where rcom.checkpoint_id in (select id from cps)
    group by rcom.checkpoint_id
  ),
  -- - count completions per abandoned-or-stale click. clicks that completed N checkpoints  - \\
  -- - effectively gave up on the (N+1)-th. stale in_progress (>70min) treated as abandoned. - \\
  abandoned_done as (
    select
      cl.id                                                as click_id,
      count(rcom.id)::integer                              as n_done
    from public.reward_clicks cl
    left join public.reward_completions rcom
      on rcom.click_id       = cl.id
     and rcom.checkpoint_id in (select id from cps)
    where cl.reward_id = p_reward_id
      and (
        cl.status = 'abandoned'
        or (cl.status = 'in_progress' and cl.started_at < now() - interval '70 minutes')
      )
    group by cl.id
  ),
  -- - bucket abandoned clicks by the position they canceled at (n_done + 1) - \\
  canceled_by_position as (
    select
      (n_done + 1)                                         as cancel_position,
      count(*)::integer                                    as canceled_cnt
    from abandoned_done
    group by (n_done + 1)
  )
  select
    cps.id                                                 as checkpoint_id,
    coalesce(cpc.completed_cnt, 0)::integer                as completed,
    coalesce(cbp.canceled_cnt,  0)::integer                as canceled,
    coalesce(cpc.avg_dur,       0)::integer                as avg_time_s
  from cps
  left join completed_per_cp     cpc on cpc.cp_id           = cps.id
  left join canceled_by_position cbp on cbp.cancel_position = cps.position
  order by cps.position;

$$;

-- - explicit grant so the API role (anon/authenticated) can call the RPC. matches the convention - \\
-- - used elsewhere (reward_activate, rollup_reward_analytics_daily).                              - \\
grant execute on function public.reward_checkpoint_stats(uuid) to anon, authenticated, service_role;
