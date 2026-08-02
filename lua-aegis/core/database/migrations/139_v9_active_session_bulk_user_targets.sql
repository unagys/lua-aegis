-- - Bounded multi-user target snapshot for selected administrative freezes. - \\

create or replace function public.v9_active_sessions_for_users(
  p_user_ids   uuid[],
  p_project_id uuid
)
returns table(session_id text, exact_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  with matching as materialized (
    select s.session_id, s.created_at
      from public.sessions s
     where cardinality(p_user_ids) between 1 and 1000
       and s.user_id = any(p_user_ids)
       and s.project_id = p_project_id
       and s.protocol_version = 'v9'
       and s.started = true
       and s.expires_at > floor(extract(epoch from statement_timestamp()))::bigint
  ), total as (
    select count(*)::bigint as exact_count from matching
  ), limited as (
    select matching.session_id, matching.created_at
      from matching
     order by matching.created_at desc, matching.session_id asc
     limit 1000
  )
  select limited.session_id, total.exact_count
    from total
    left join limited on true
   order by limited.created_at desc nulls last, limited.session_id asc nulls last
$$;

revoke execute on function public.v9_active_sessions_for_users(uuid[], uuid) from public, anon, authenticated;
grant execute on function public.v9_active_sessions_for_users(uuid[], uuid) to service_role;
