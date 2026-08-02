-- - Atomically fence every session before a claimed user is physically deleted. - \\

create or replace function public.user_delete_with_session_expiry(
  p_user_id    uuid,
  p_project_id uuid
)
returns table(
  deleted       boolean,
  expired_count bigint,
  session_ids   text[]
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_expired_count bigint := 0;
  v_deleted       boolean := false;
  v_now           bigint;
  v_session_ids   text[] := array[]::text[];
begin
  if p_user_id is null or p_project_id is null then
    raise exception 'invalid user deletion fence input' using errcode = '22023';
  end if;

  -- - Keep the policy evaluator's session-before-user lock order. - \\
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
  with locked_sessions as (
    select s.session_id
      from public.sessions s
     where s.user_id = p_user_id
       and s.project_id = p_project_id
     order by s.session_id asc
     for update
  ),
  fenced_sessions as (
    update public.sessions s
       set expires_at = least(s.expires_at, v_now - 1)
      from locked_sessions locked
     where s.session_id = locked.session_id
     returning s.session_id
  )
  select coalesce(array_agg(fenced.session_id order by fenced.session_id), array[]::text[]),
         count(*)::bigint
    into v_session_ids,
         v_expired_count
    from fenced_sessions fenced;

  perform 1
    from public.users u
   where u.id = p_user_id
     and u.project_id = p_project_id
   for update;

  if not found then
    return query select false, v_expired_count, v_session_ids;
    return;
  end if;

  delete from public.users u
   where u.id = p_user_id
     and u.project_id = p_project_id;
  v_deleted := found;

  return query select v_deleted, v_expired_count, v_session_ids;
end;
$$;

revoke execute on function public.user_delete_with_session_expiry(uuid, uuid) from public, anon, authenticated;
grant execute on function public.user_delete_with_session_expiry(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
