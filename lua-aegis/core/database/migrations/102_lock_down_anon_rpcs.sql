-- 102_lock_down_anon_rpcs.sql
-- ============================================================================
-- Security hardening (defense-in-depth) for PostgREST-exposed functions.
--
-- The app talks to Postgres ONLY via service_role (bypasses GRANTs) or the raw
-- pg Pool, and the publishable/anon key is NOT shipped to browsers — so this is
-- not a live external exploit today. But several SECURITY DEFINER / counter RPCs
-- were EXECUTE-able by the PostgREST `anon` + `authenticated` roles via
-- /rest/v1/rpc/*. If the publishable key ever leaks (it is "publishable" by
-- design), an attacker could:
--   - reward_activate(uuid)        → flip which reward is active for ANY project
--   - analytics_increment(...)     → write garbage analytics
--   - *_increment_total_*(uuid)    → inflate execution / reset / session counters
--   - user_track_roblox_uid(...)   → write roblox-uid tracking for any user
--   - reward_checkpoint_stats(...) → read another reward's checkpoint stats
--   - *_rollup_*()                 → trigger expensive rollups (resource burn)
-- The genuinely sensitive consume/extend RPCs (account_try_consume_keys,
-- account_try_consume_obfuscation, users_extend_expiry_by_project) were ALREADY
-- locked (anon/authenticated cannot execute) — left as-is.
--
-- This migration is NON-DESTRUCTIVE: no data is touched, service_role keeps full
-- access, so the app + bots are unaffected. It only removes EXECUTE from the
-- public PostgREST roles and pins search_path on the flagged functions.
-- ============================================================================

-- 1) Revoke EXECUTE from PUBLIC on the over-exposed RPCs. --------------------
--    These functions carry the Postgres default `GRANT EXECUTE ... TO PUBLIC`
--    (ACL entry `=X/postgres`), which anon + authenticated inherit. Revoking
--    from PUBLIC strips that inherited access while leaving the explicit
--    postgres(owner) / service_role / edge_auth grants intact — so the app
--    (service_role) and edge functions keep working. This mirrors the already-
--    locked account_try_consume_keys (ACL: postgres + service_role only).
--    Uses oid::regprocedure so overload signatures resolve automatically.
do $$
declare
  r record;
  target_names text[] := array[
    'reward_activate',
    'analytics_increment',
    'analytics_rollup_monthly',
    'rollup_reward_analytics_daily',
    'reward_checkpoint_stats',
    'script_increment_total_executions',
    'user_increment_total_executions',
    'user_increment_total_resets',
    'user_increment_total_sessions',
    'user_track_roblox_uid',
    'user_try_track_roblox_uid'
  ];
begin
  for r in
    select p.oid::regprocedure as sig
    from   pg_proc p
    join   pg_namespace n on n.oid = p.pronamespace
    where  n.nspname = 'public'
      and  p.proname = any(target_names)
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
  end loop;
end $$;

-- 2) Pin search_path = public on the functions flagged by the linter ---------
--    (function_search_path_mutable). pg_catalog is always implicitly searched,
--    so built-ins (now(), gen_random_uuid(), ...) still resolve. All these
--    functions operate on public-schema objects, so this is behavior-preserving
--    and closes the search_path-injection vector on the SECURITY DEFINER ones.
do $$
declare
  r record;
  target_names text[] := array[
    'set_updated_at',
    'update_updated_at_column',
    'user_increment_total_executions',
    'user_increment_total_resets',
    'user_increment_total_sessions',
    'script_increment_total_executions',
    'account_try_consume_obfuscation',
    'account_refund_obfuscation',
    'account_try_consume_keys',
    'account_release_keys',
    'analytics_rollup_monthly',
    'analytics_increment',
    'signal_log_upsert',
    'reward_checkpoint_stats',
    'users_extend_expiry_by_project',
    'user_track_roblox_uid',
    'user_try_track_roblox_uid',
    'bot_guild_configs_touch_updated_at',
    'bot_guild_panels_touch_updated_at',
    '__cap_jsonb_top_n',
    '__reward_clicks_null_ip_hash'
  ];
begin
  for r in
    select p.oid::regprocedure as sig
    from   pg_proc p
    join   pg_namespace n on n.oid = p.pronamespace
    where  n.nspname = 'public'
      and  p.proname = any(target_names)
  loop
    execute format('alter function %s set search_path = public', r.sig);
  end loop;
end $$;
