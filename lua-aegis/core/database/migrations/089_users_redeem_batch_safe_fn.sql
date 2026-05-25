-- 089_users_redeem_batch_safe_fn — RPC wrapper around the legacy/bot whitelist insert path.
-- supabase-js .upsert({ onConflict: 'project_id,discord_id' }) generates
-- `ON CONFLICT (project_id, discord_id) DO NOTHING` WITHOUT a WHERE predicate, which Postgres
-- rejects (42P10 "no unique or exclusion constraint matching") because BOTH unique indexes
-- covering (project_id, discord_id) are partial:
--   users_project_discord_legacy_uniq WHERE discord_id IS NOT NULL AND reward_id IS NULL
--   users_project_discord_reward_uniq WHERE discord_id IS NOT NULL AND reward_id IS NOT NULL
-- this function does the same insert but with the legacy index's exact predicate spelled out,
-- so partial-index inference succeeds. RETURN SETOF users mirrors the .upsert(...).select()
-- shape callers already expect.
create or replace function public.users_redeem_batch_safe(rows jsonb)
returns setof public.users
language sql
security definer
set search_path = public
as $$
  insert into public.users (
    project_id, script_id, user_key, fingerprint, discord_id,
    discord_username, discord_avatar, status, total_executions, total_resets,
    key_note, key_expire
  )
  select
    (elem->>'project_id')::uuid,
    nullif(elem->>'script_id', '')::uuid,
    elem->>'user_key',
    null,
    elem->>'discord_id',
    elem->>'discord_username',
    elem->>'discord_avatar',
    coalesce(elem->>'status', 'no_hwid'),
    0,
    0,
    elem->>'key_note',
    nullif(elem->>'key_expire', '')::bigint
  from jsonb_array_elements(rows) as elem
  on conflict (project_id, discord_id) where discord_id is not null and reward_id is null
    do nothing
  returning *;
$$;

-- only callers via the service_role need to invoke this; deny anon/authenticated for safety.
revoke all on function public.users_redeem_batch_safe(jsonb) from public, anon, authenticated;
grant  execute on function public.users_redeem_batch_safe(jsonb) to service_role;
