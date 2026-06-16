-- =========================================================
-- 103_session_merge_metadata.sql
-- =========================================================
-- collapses the read-modify-write in session_set_metadata (DAL): the old path did 1 SELECT of the
-- current metadata + a JS merge + 1 UPDATE round-trip = TWO Supabase round-trips per /v9/auth/start
-- (every execution, whitelist + FFA). this moves the shallow merge into Postgres via the jsonb `||`
-- operator so the whole write is a SINGLE set-based UPDATE — one round-trip, atomic.
--
-- semantics reproduce the old DAL logic EXACTLY:
--   - metadata = coalesce(metadata,'{}') || p_patch  → existing keys preserved, p_patch overlays at the
--                top level (shallow). identical to `{ ...existing, ...clean_patch }` in JS. the DAL still
--                strips null/undefined from the patch BEFORE calling, so p_patch never clobbers with null.
--   - place_id = coalesce(p_place_id, place_id)       → top-level column only overwritten when supplied
--                (DAL sends null unless patch.place_id is a non-empty string). place_id ALSO stays inside
--                p_patch, so metadata.place_id is written too — same as the old __merged behavior.
--   - scope  = (p_project_id is null or project_id = p_project_id) → cross-tenant writes impossible,
--              matching the old `if (project_id) .eq('project_id', ...)` guard.
--   - row absent / project mismatch = 0 rows updated, no error → matches the old `if (!__existing) return`.
--
-- EXECUTE granted to service_role ONLY — the DAL calls it via the service-role client. NOT granted to
-- anon/authenticated, otherwise any PostgREST /rpc/ caller could rewrite arbitrary session metadata
-- (ws_token, executor, ...) for any session. search_path pinned per the 102 hardening.
--
-- CREATE OR REPLACE — re-runnable, no DROP / DELETE. additive only.
-- run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.

create or replace function public.session_merge_metadata(
  p_session_id text,
  p_project_id uuid,
  p_patch      jsonb,
  p_place_id   text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.sessions
     set metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_patch, '{}'::jsonb),
         place_id = coalesce(p_place_id, place_id)
   where session_id = p_session_id
     and (p_project_id is null or project_id = p_project_id);
end;
$$;

-- Postgres auto-grants EXECUTE to PUBLIC on function creation. lock that down so this security-definer
-- metadata writer can't be reached by anon/authenticated via PostgREST /rest/v1/rpc/ — service_role
-- (the DAL's client) only.
revoke execute on function public.session_merge_metadata(text, uuid, jsonb, text) from public;
revoke execute on function public.session_merge_metadata(text, uuid, jsonb, text) from anon;
revoke execute on function public.session_merge_metadata(text, uuid, jsonb, text) from authenticated;
grant  execute on function public.session_merge_metadata(text, uuid, jsonb, text) to service_role;
