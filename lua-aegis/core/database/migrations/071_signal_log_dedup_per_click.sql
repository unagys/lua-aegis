-- =========================================================
-- 071_signal_log_dedup_per_click.sql
-- =========================================================
-- - dedup reward_signal_log to ONE row per click_token. previous schema (migration 066) used a       - \\
-- - (click_token, checkpoint_id) unique key which intentionally permitted N rows per click (one per   - \\
-- - checkpoint callback). With ~3 checkpoints per reward the table grew 3× faster than needed for     - \\
-- - what is logically one "this click triggered these signals" event.                                  - \\
-- -                                                                                                     - \\
-- - Fix: pre-dedupe existing rows → swap the unique index → add a merge-RPC the DAL can call. merge     - \\
-- - semantics: triggered_probes = array union (deduped), total_score = MAX, blocked = OR,               - \\
-- - block_reason = COALESCE (first non-null wins), shadow_mode = AND, checkpoint_id = COALESCE.          - \\
-- -                                                                                                       - \\
-- - per-checkpoint forensic resolution is lost — acceptable because the existing data shows identical     - \\
-- - probes firing on every checkpoint anyway.                                                              - \\

-- - step 1 · pre-dedupe existing rows so the new unique index can be created. for each click_token, - \\
-- - keep ONE row (lowest id), merge triggered_probes via array union, MAX total_score, BOOL_OR     - \\
-- - blocked, COALESCE block_reason. without this step, the CREATE UNIQUE INDEX below fails on the   - \\
-- - existing duplicate clusters.                                                                     - \\
with merged as (
  select
    min(id)                                                          as keep_id,
    click_token,
    array(
      select distinct unnest(array_agg(triggered_probes))
    )                                                                as merged_probes,
    max(total_score)                                                 as merged_score,
    bool_or(blocked)                                                 as merged_blocked,
    (array_agg(block_reason) filter (where block_reason is not null))[1] as merged_reason,
    bool_and(shadow_mode)                                            as merged_shadow,
    -- - postgres has no min(uuid) — grab the first non-null checkpoint_id via array_agg + [1]. ordering - \\
    -- - matches the `min(id)` row pick so the merged row keeps the oldest checkpoint reference.          - \\
    (array_agg(checkpoint_id order by id) filter (where checkpoint_id is not null))[1] as keep_checkpoint
  from public.reward_signal_log
  where click_token is not null
  group by click_token
  having count(*) > 1
)
update public.reward_signal_log r
set triggered_probes = merged.merged_probes,
    total_score      = merged.merged_score,
    blocked          = merged.merged_blocked,
    block_reason     = merged.merged_reason,
    shadow_mode      = merged.merged_shadow,
    checkpoint_id    = merged.keep_checkpoint
from merged
where r.id = merged.keep_id;

delete from public.reward_signal_log r
using (
  select min(id) as keep_id, click_token
  from public.reward_signal_log
  where click_token is not null
  group by click_token
  having count(*) > 1
) m
where r.click_token = m.click_token
  and r.id <> m.keep_id;

-- - step 2 · swap the unique index. drop (click_token, checkpoint_id) from migration 066, add a new - \\
-- - partial unique on (click_token) alone.                                                          - \\
drop index if exists public.reward_signal_log_click_checkpoint_uniq;

create unique index if not exists reward_signal_log_click_uniq
  on public.reward_signal_log (click_token)
  where click_token is not null;

-- - step 3 · the merge RPC. supabase-js can't express ON CONFLICT DO UPDATE with array_agg(DISTINCT) - \\
-- - so we hide it behind a function. SECURITY INVOKER (default) — the service role still owns the    - \\
-- - call site.                                                                                        - \\
create or replace function public.signal_log_upsert(
  p_reward_id        uuid,
  p_click_token      text,
  p_checkpoint_id    uuid,
  p_shadow_mode      boolean,
  p_triggered_probes text[],
  p_total_score      real,
  p_blocked          boolean,
  p_block_reason     text
) returns void
language plpgsql as $$
begin
  insert into public.reward_signal_log
    (reward_id, click_token, checkpoint_id, shadow_mode,
     triggered_probes, total_score, blocked, block_reason)
  values
    (p_reward_id, p_click_token, p_checkpoint_id, p_shadow_mode,
     p_triggered_probes, p_total_score, p_blocked, p_block_reason)
  on conflict (click_token) where click_token is not null do update set
    triggered_probes = (
      select array(select distinct unnest(reward_signal_log.triggered_probes || excluded.triggered_probes))
    ),
    total_score   = greatest(reward_signal_log.total_score, excluded.total_score),
    blocked       = reward_signal_log.blocked or excluded.blocked,
    block_reason  = coalesce(reward_signal_log.block_reason, excluded.block_reason),
    shadow_mode   = reward_signal_log.shadow_mode and excluded.shadow_mode,
    checkpoint_id = coalesce(reward_signal_log.checkpoint_id, excluded.checkpoint_id);
end;
$$;

notify pgrst, 'reload schema';
