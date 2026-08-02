-- - Shared authoritative evaluator for renewing and non-renewing active-session policy checks. - \\

create or replace function public.v9_evaluate_active_session_policy_internal(
  p_session_id          text,
  p_expected_project_id uuid,
  p_renew_expires_at    boolean,
  p_extend_s            integer
)
returns table(
  decision         text,
  terminal_reason  text,
  client_outcome   text,
  expires_at       bigint,
  kick_key         text,
  kick_title       text,
  kick_description text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_session_project_id uuid;
  v_session_script_id  uuid;
  v_session_user_id    uuid;
  v_session_started    boolean;
  v_session_expires_at bigint;
  v_session_protocol   text;
  v_session_auth_kind  text;
  v_kick_at            numeric;
  v_kick_key           text;
  v_kick_title         text;
  v_kick_description   text;
  v_user_project_id    uuid;
  v_user_status        text;
  v_user_frozen_at     bigint;
  v_user_key_expire    bigint;
  v_user_found         boolean := false;
  v_script_project_id  uuid;
  v_script_status      text;
  v_script_found       boolean := false;
  v_now                bigint;
begin
  if p_session_id is null
     or p_session_id = ''
     or p_expected_project_id is null
     or p_renew_expires_at is null
     or (p_renew_expires_at and (p_extend_s is null or p_extend_s < 1 or p_extend_s > 360))
     or (not p_renew_expires_at and p_extend_s is not null) then
    raise exception 'invalid active-session policy input' using errcode = '22023';
  end if;

  decision         := 'terminal';
  terminal_reason  := null;
  client_outcome   := null;
  expires_at       := null;
  kick_key         := null;
  kick_title       := null;
  kick_description := null;

  select s.project_id,
         s.script_id,
         s.user_id,
         s.started,
         s.expires_at,
         s.protocol_version,
         s.auth_kind,
         case when jsonb_typeof(s.metadata->'kick_at') = 'number'
              then (s.metadata->>'kick_at')::numeric else null end,
         case when jsonb_typeof(s.metadata->'kick_key') = 'string'
              then left(s.metadata->>'kick_key', 64) else null end,
         case when jsonb_typeof(s.metadata->'kick_title') = 'string'
              then left(s.metadata->>'kick_title', 64) else null end,
         case when jsonb_typeof(s.metadata->'kick_desc') = 'string'
              then left(s.metadata->>'kick_desc', 256) else null end
    into v_session_project_id,
         v_session_script_id,
         v_session_user_id,
         v_session_started,
         v_session_expires_at,
         v_session_protocol,
         v_session_auth_kind,
         v_kick_at,
         v_kick_key,
         v_kick_title,
         v_kick_description
    from public.sessions s
   where s.session_id = p_session_id
   for update;

  if not found then
    terminal_reason := 'session_missing';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_session_project_id is distinct from p_expected_project_id then
    terminal_reason := 'session_scope_mismatch';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_session_protocol is distinct from 'v9' then
    terminal_reason := 'session_protocol_invalid';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_session_started is distinct from true then
    terminal_reason := 'session_not_started';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_session_auth_kind is null
     or v_session_auth_kind not in ('claimed', 'ffa')
     or (v_session_auth_kind = 'ffa' and v_session_user_id is not null) then
    terminal_reason := 'session_auth_kind_invalid';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  v_now := floor(extract(epoch from clock_timestamp()))::bigint;

  if v_session_expires_at <= v_now then
    terminal_reason := 'session_expired';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_kick_at is not null and v_kick_at <= v_now then
    terminal_reason := 'scheduled_shutdown';
    client_outcome  := 'expired';
    kick_key         := v_kick_key;
    kick_title       := v_kick_title;
    kick_description := v_kick_description;
    return next;
    return;
  end if;

  if v_session_auth_kind = 'claimed' then
    if v_session_user_id is not null then
      select u.project_id,
             u.status::text,
             u.frozen_at,
             u.key_expire
        into v_user_project_id,
             v_user_status,
             v_user_frozen_at,
             v_user_key_expire
        from public.users u
       where u.id = v_session_user_id
       for share;
      v_user_found := found;
    end if;
  end if;

  select s.project_id,
         s.status::text
    into v_script_project_id,
         v_script_status
    from public.scripts s
   where s.id = v_session_script_id
   for share;
  v_script_found := found;

  v_now := floor(extract(epoch from clock_timestamp()))::bigint;

  if v_session_expires_at <= v_now then
    terminal_reason := 'session_expired';
    client_outcome  := 'expired';
    return next;
    return;
  end if;

  if v_kick_at is not null and v_kick_at <= v_now then
    terminal_reason := 'scheduled_shutdown';
    client_outcome  := 'expired';
    kick_key         := v_kick_key;
    kick_title       := v_kick_title;
    kick_description := v_kick_description;
    return next;
    return;
  end if;

  if v_session_auth_kind = 'claimed' then
    if not v_user_found then
      terminal_reason := 'user_missing';
      client_outcome  := 'key_invalid';
      return next;
      return;
    end if;

    if v_user_status = 'banned' then
      terminal_reason := 'user_banned';
      client_outcome  := 'key_banned';
      return next;
      return;
    end if;

    if v_user_frozen_at is not null then
      terminal_reason := 'user_frozen';
      client_outcome  := 'key_invalid';
      return next;
      return;
    end if;

    if v_user_key_expire is not null and v_user_key_expire < v_now then
      terminal_reason := 'user_expired';
      client_outcome  := 'key_expired';
      return next;
      return;
    end if;

    if v_user_project_id is distinct from p_expected_project_id then
      terminal_reason := 'user_scope_mismatch';
      client_outcome  := 'key_invalid';
      return next;
      return;
    end if;
  end if;

  if not v_script_found
     or v_script_project_id is distinct from p_expected_project_id
     or v_script_status <> 'active' then
    terminal_reason := 'script_inactive';
    client_outcome  := 'script_inactive';
    return next;
    return;
  end if;

  if p_renew_expires_at then
    update public.sessions s
       set expires_at = v_now + p_extend_s
     where s.session_id = p_session_id
     returning s.expires_at into expires_at;
  else
    expires_at := v_session_expires_at;
  end if;

  decision        := 'allow';
  terminal_reason := null;
  client_outcome  := null;
  return next;
end;
$$;

create or replace function public.v9_refresh_active_session_policy(
  p_session_id          text,
  p_expected_project_id uuid,
  p_extend_s            integer
)
returns table(
  decision         text,
  terminal_reason  text,
  client_outcome   text,
  expires_at       bigint,
  kick_key         text,
  kick_title       text,
  kick_description text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
  select *
    from public.v9_evaluate_active_session_policy_internal(
      p_session_id,
      p_expected_project_id,
      true,
      p_extend_s
    );
end;
$$;

create or replace function public.v9_check_active_session_policy(
  p_session_id          text,
  p_expected_project_id uuid
)
returns table(
  decision         text,
  terminal_reason  text,
  client_outcome   text,
  expires_at       bigint,
  kick_key         text,
  kick_title       text,
  kick_description text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
  select *
    from public.v9_evaluate_active_session_policy_internal(
      p_session_id,
      p_expected_project_id,
      false,
      null::integer
    );
end;
$$;

revoke execute on function public.v9_evaluate_active_session_policy_internal(text, uuid, boolean, integer) from public, anon, authenticated, service_role;
revoke execute on function public.v9_refresh_active_session_policy(text, uuid, integer) from public, anon, authenticated;
revoke execute on function public.v9_check_active_session_policy(text, uuid) from public, anon, authenticated;

grant execute on function public.v9_refresh_active_session_policy(text, uuid, integer) to service_role;
grant execute on function public.v9_check_active_session_policy(text, uuid) to service_role;

notify pgrst, 'reload schema';
