-- =========================================================
-- 098_users_roblox_uid_cap_rpc.sql
-- =========================================================
-- companion to 041_users_roblox_uids_rpc.sql.
--
-- closes the rbx_account_limit TOCTOU: the v9 /start path read roblox_uids + compared length to the
-- cap in app code, THEN (separately) appended via user_track_roblox_uid. two concurrent /start calls
-- with different UIDs both passed the read-check and both appended → cap exceeded by N.
--
-- this adds a cap-aware variant that does check-AND-append atomically under a row lock:
--   - SELECT ... FOR UPDATE serializes concurrent callers for the same user
--   - appends only when the uid is not already present AND the count is under the cap
--   - returns the resulting count, or -1 when rejected (over cap, uid not already registered)
--   - p_limit <= 0 means "unlimited" → always registers, never rejects
--
-- the legacy user_track_roblox_uid (no cap) stays for the deprecated v8 path. CREATE OR REPLACE —
-- re-runnable, no DROP / DELETE. additive only.
--
-- run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.

create or replace function public.user_try_track_roblox_uid(p_user_id uuid, p_uid text, p_limit int)
returns int
language plpgsql
security definer
as $$
declare
  v_uids text[];
  v_len  int;
begin
  -- - lock the row so concurrent /start calls for the same user serialize - \\
  select roblox_uids into v_uids from public.users where id = p_user_id for update;
  if not found then
    return -1;
  end if;

  -- - already registered → allowed, no change - \\
  if p_uid = any(v_uids) then
    return coalesce(array_length(v_uids, 1), 0);
  end if;

  v_len := coalesce(array_length(v_uids, 1), 0);

  -- - enforce the cap (p_limit <= 0 = unlimited) - \\
  if p_limit > 0 and v_len >= p_limit then
    return -1;
  end if;

  update public.users
     set roblox_uids = array_append(roblox_uids, p_uid)
   where id = p_user_id;

  return v_len + 1;
end;
$$;

grant execute on function public.user_try_track_roblox_uid(uuid, text, int) to anon, authenticated, service_role;
