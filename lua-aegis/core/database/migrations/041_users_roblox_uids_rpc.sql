-- =========================================================
-- 041_users_roblox_uids_rpc.sql
-- =========================================================
-- companion to 040_users_roblox_uids.sql.
--
-- adds an atomic RPC `user_track_roblox_uid(p_user_id, p_uid)` for the /v8/start + /v9/start
-- whitelisted path to call. doing this client-side as read-then-write is racy: two concurrent
-- start calls with different UIDs would both read, both see "uid not in list", both write back
-- with only their own UID appended → one is lost. a single UPDATE with a NOT-EXISTS condition
-- serializes correctly under row-level locking.
--
-- safety: CREATE OR REPLACE — re-runnable. no DROP, no DELETE.

create or replace function public.user_track_roblox_uid(p_user_id uuid, p_uid text)
returns void
language sql
security definer
as $$
  update public.users
     set roblox_uids = array_append(roblox_uids, p_uid)
   where id = p_user_id
     and not (p_uid = any(roblox_uids));
$$;

grant execute on function public.user_track_roblox_uid(uuid, text) to anon, authenticated, service_role;
