-- =========================================================
-- 099_users_extend_expiry_rpc.sql
-- =========================================================
-- replaces the N+1 in users_extend_expiry_by_project (DAL): the old path did 1 SELECT of every
-- non-permanent key in the project + one UPDATE round-trip PER ROW (5k users = 5001 queries). this
-- collapses it to a single set-based UPDATE.
--
-- semantics reproduce the old per-row logic EXACTLY:
--   - base   = greatest(key_expire, now)   → if the key already expired, anchor a fresh window at now;
--              otherwise stack onto the remaining time (matches `r.key_expire < now ? now : r.key_expire`)
--   - new    = base + p_days * 86400        (unix seconds)
--   - scope  = only rows with key_expire IS NOT NULL (permanent keys untouched)
--   - return = number of rows updated (for the existing controller contract)
--
-- the users_touch_updated_at BEFORE-UPDATE trigger (migration 015) still stamps updated_at on each
-- affected row — same as the old per-row loop, so this is NOT a behavioural change there.
--
-- EXECUTE granted to service_role ONLY: the DAL calls it via the service-role client. NOT granted to
-- anon/authenticated — otherwise any PostgREST caller could extend every key in an arbitrary project.
--
-- CREATE OR REPLACE — re-runnable, no DROP / DELETE. additive only.
-- run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.

create or replace function public.users_extend_expiry_by_project(p_project_id uuid, p_days int)
returns int
language plpgsql
security definer
as $$
declare
  v_count int;
begin
  update public.users
     set key_expire = greatest(key_expire, floor(extract(epoch from now()))::bigint) + (p_days::bigint * 86400)
   where project_id = p_project_id
     and key_expire is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Postgres auto-grants EXECUTE to PUBLIC on function creation. lock that down so this
-- security-definer bulk-UPDATE can't be reached by anon/authenticated via PostgREST /rpc/
-- (which would let any caller mutate an arbitrary project's key_expire). service_role only —
-- the DAL calls it through the service-role client.
revoke execute on function public.users_extend_expiry_by_project(uuid, int) from public;
revoke execute on function public.users_extend_expiry_by_project(uuid, int) from anon;
revoke execute on function public.users_extend_expiry_by_project(uuid, int) from authenticated;
grant  execute on function public.users_extend_expiry_by_project(uuid, int) to service_role;
