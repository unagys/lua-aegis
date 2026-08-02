-- - Atomic v9 active-session policy renewal and bounded administrative target snapshots. - \
-- - Additive only. Apply only after a verified logical backup and isolated-database validation. - \

alter table public.sessions
  add column if not exists auth_kind text;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'sessions_auth_kind_check'
       and conrelid = 'public.sessions'::regclass
  ) then
    alter table public.sessions
      add constraint sessions_auth_kind_check
      check (auth_kind in ('claimed', 'ffa')) not valid;
  end if;
end;
$$;

alter table public.sessions validate constraint sessions_auth_kind_check;

create or replace function public.v9_stamp_active_session_auth_kind(
  p_session_id         text,
  p_expected_project_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project_id     uuid;
  v_script_id      uuid;
  v_user_id        uuid;
  v_protocol       text;
  v_existing_kind  text;
  v_key_label      text;
  v_ffa_mode       boolean;
  v_kind           text;
begin
  select s.project_id,
         s.script_id,
         s.user_id,
         s.protocol_version,
         s.auth_kind,
         s.metadata->>'key_label'
    into v_project_id,
         v_script_id,
         v_user_id,
         v_protocol,
         v_existing_kind,
         v_key_label
    from public.sessions s
   where s.session_id = p_session_id
   for update;

  if not found
     or v_project_id is distinct from p_expected_project_id
     or v_protocol is distinct from 'v9' then
    return null;
  end if;

  if v_existing_kind is not null then
    return v_existing_kind;
  end if;

  if v_user_id is not null then
    v_kind := 'claimed';
  else
    select s.ffa_mode into v_ffa_mode
      from public.scripts s
     where s.id = v_script_id
       and s.project_id = p_expected_project_id
     for share;

    v_kind := case
      when coalesce(v_ffa_mode, false)
       and v_key_label = 'ffa'
      then 'ffa'
      else 'claimed'
    end;
  end if;

  update public.sessions
     set auth_kind = v_kind
   where session_id = p_session_id
     and auth_kind is null;

  return v_kind;
end;
$$;

create or replace function public.session_clear_ws_token_atomic(
  p_session_id          text,
  p_expected_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed integer := 0;
  v_absent  boolean;
begin
  if p_session_id is null
     or p_session_id = ''
     or (p_expected_token_hash is not null and p_expected_token_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid WebSocket token revocation input' using errcode = '22023';
  end if;

  update public.sessions s
     set metadata = coalesce(s.metadata, '{}'::jsonb) - 'ws_token'
   where s.session_id = p_session_id
     and coalesce(s.metadata, '{}'::jsonb) ? 'ws_token'
     and (
       p_expected_token_hash is null
       or encode(sha256(convert_to(coalesce(s.metadata->>'ws_token', ''), 'UTF8')), 'hex') = p_expected_token_hash
     );
  get diagnostics v_changed = row_count;
  if v_changed > 0 then return true; end if;

  if p_expected_token_hash is null then return true; end if;
  select not exists (
    select 1
      from public.sessions s
     where s.session_id = p_session_id
       and coalesce(s.metadata, '{}'::jsonb) ? 'ws_token'
  ) into v_absent;
  return v_absent;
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
set search_path = public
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
     or p_extend_s is null
     or p_extend_s < 1
     or p_extend_s > 360 then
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

  update public.sessions s
     set expires_at = v_now + p_extend_s
   where s.session_id = p_session_id
   returning s.expires_at into expires_at;

  decision        := 'allow';
  terminal_reason := null;
  client_outcome  := null;
  return next;
end;
$$;

create or replace function public.v9_active_sessions_for_user(
  p_user_id    uuid,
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
     where s.user_id = p_user_id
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

create or replace function public.v9_active_sessions_for_script(
  p_script_id  uuid,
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
     where s.script_id = p_script_id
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

create or replace function public.v9_active_claimed_sessions_for_project(p_project_id uuid)
returns table(session_id text, exact_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  with matching as materialized (
    select s.session_id, s.created_at
      from public.sessions s
     where s.project_id = p_project_id
       and s.auth_kind = 'claimed'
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

revoke execute on function public.v9_stamp_active_session_auth_kind(text, uuid) from public, anon, authenticated;
revoke execute on function public.session_clear_ws_token_atomic(text, text) from public, anon, authenticated;
revoke execute on function public.v9_refresh_active_session_policy(text, uuid, integer) from public, anon, authenticated;
revoke execute on function public.v9_active_sessions_for_user(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.v9_active_sessions_for_script(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.v9_active_claimed_sessions_for_project(uuid) from public, anon, authenticated;

grant execute on function public.v9_stamp_active_session_auth_kind(text, uuid) to service_role;
grant execute on function public.session_clear_ws_token_atomic(text, text) to service_role;
grant execute on function public.v9_refresh_active_session_policy(text, uuid, integer) to service_role;
grant execute on function public.v9_active_sessions_for_user(uuid, uuid) to service_role;
grant execute on function public.v9_active_sessions_for_script(uuid, uuid) to service_role;
grant execute on function public.v9_active_claimed_sessions_for_project(uuid) to service_role;
