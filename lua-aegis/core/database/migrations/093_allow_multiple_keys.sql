-- =========================================================
-- 093_allow_multiple_keys.sql
-- =========================================================
-- - "Allow Multiple Keys" project setting (settings.allow_multiple_keys). when ON, a single Discord -- \\
-- - user may hold SEVERAL legacy/bot keys in one project. migration 053's partial UNIQUE index made  -- \\
-- - that impossible at the DB level, so we relax it to a NON-UNIQUE index (kept only for lookup perf  -- \\
-- - on user_by_discord). enforcement of "one key per user" for projects that DON'T enable the flag    -- \\
-- - moves entirely into the app layer (controllers pre-check user_by_discord before issuing).         -- \\
-- -                                                                                                    -- \\
-- - the reward-scope index (users_project_discord_reward_uniq) is UNTOUCHED — rewards keep their own   -- \\
-- - one-key-per-reward guarantee. additive + idempotent.                                               -- \\
-- -                                                                                                     -- \\
-- - TRADEOFF: dropping the UNIQUE index removes the DB race-condition backstop for flag-OFF projects   -- \\
-- - (two concurrent whitelists in the same ms could create 2 rows). the app-layer pre-check covers     -- \\
-- - the normal case; the race is rare + low-frequency. accepted by the owner.                          -- \\

-- step 1: drop the legacy partial UNIQUE index that blocked >1 key per (project, discord).
drop index if exists public.users_project_discord_legacy_uniq;

-- step 2: replace it with a NON-UNIQUE partial index so user_by_discord's
-- (project_id, discord_id WHERE reward_id IS NULL) lookup keeps a direct index path.
create index if not exists idx_users_project_discord_legacy
  on public.users (project_id, discord_id)
  where discord_id is not null and reward_id is null;

-- step 3: rewrite users_redeem_batch_safe. the old body used
--   `on conflict (project_id, discord_id) where ... reward_id is null do nothing`
-- which inferred the now-dropped legacy UNIQUE index (would raise 42P10 after step 1). callers
-- pre-skip already-whitelisted ids for flag-OFF projects, and generated keys are unique
-- (users_project_key_uniq), so a plain INSERT is safe and still returns every inserted row.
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
  returning *;
$$;

revoke all on function public.users_redeem_batch_safe(jsonb) from public, anon, authenticated;
grant  execute on function public.users_redeem_batch_safe(jsonb) to service_role;

-- step 4: backfill existing projects' settings JSONB with the new flag (default false) so reads and
-- dashboard PATCH merges always see a concrete boolean. idempotent — only touches rows missing it.
update public.projects
set settings = jsonb_set(settings, '{allow_multiple_keys}', 'false'::jsonb, true)
where not (settings ? 'allow_multiple_keys');
