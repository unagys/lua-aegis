-- - bounded lease renewal keeps PostgreSQL authoritative without writing every heartbeat. - \\

create or replace function public.v9_refresh_active_session_policy_v2(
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
  kick_description text,
  server_now       bigint,
  lease_renewed    boolean,
  terminal_id      text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_policy_decision         text;
  v_policy_terminal_reason  text;
  v_policy_client_outcome   text;
  v_policy_expires_at       bigint;
  v_policy_kick_key         text;
  v_policy_kick_title       text;
  v_policy_kick_description text;
  v_target_expires_at       bigint;
begin
  if p_session_id is null
     or p_session_id = ''
     or p_expected_project_id is null
     or p_extend_s is null
     or p_extend_s < 1
     or p_extend_s > 360 then
    raise exception 'invalid active-session policy v2 input' using errcode = '22023';
  end if;

  select policy.decision,
         policy.terminal_reason,
         policy.client_outcome,
         policy.expires_at,
         policy.kick_key,
         policy.kick_title,
         policy.kick_description
    into strict v_policy_decision,
                v_policy_terminal_reason,
                v_policy_client_outcome,
                v_policy_expires_at,
                v_policy_kick_key,
                v_policy_kick_title,
                v_policy_kick_description
    from public.v9_check_active_session_policy(
      p_session_id,
      p_expected_project_id
    ) as policy;

  server_now    := floor(extract(epoch from clock_timestamp()))::bigint;
  lease_renewed := false;
  terminal_id   := null;

  if v_policy_decision = 'terminal' then
    decision         := v_policy_decision;
    terminal_reason  := v_policy_terminal_reason;
    client_outcome   := v_policy_client_outcome;
    expires_at       := null;
    kick_key         := v_policy_kick_key;
    kick_title       := v_policy_kick_title;
    kick_description := v_policy_kick_description;

    if terminal_reason = 'scheduled_shutdown' then
      select case
               when jsonb_typeof(s.metadata->'terminal_id') = 'string'
                    and (s.metadata->>'terminal_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                 then lower(s.metadata->>'terminal_id')
               else null
             end
        into terminal_id
        from public.sessions s
       where s.session_id = p_session_id
         and s.project_id = p_expected_project_id;
    end if;

    return next;
    return;
  end if;

  if v_policy_decision is distinct from 'allow'
     or v_policy_expires_at is null then
    raise exception 'active-session policy v2 returned an invalid decision' using errcode = '22000';
  end if;

  if v_policy_expires_at <= server_now then
    decision         := 'terminal';
    terminal_reason  := 'session_expired';
    client_outcome   := 'expired';
    expires_at       := null;
    kick_key         := null;
    kick_title       := null;
    kick_description := null;
    return next;
    return;
  end if;

  if v_policy_expires_at - server_now <= 180 then
    v_target_expires_at := server_now + 360;

    update public.sessions s
       set expires_at = greatest(s.expires_at, v_target_expires_at)
     where s.session_id = p_session_id
       and s.project_id = p_expected_project_id
       and s.protocol_version = 'v9'
       and s.started = true
       and s.expires_at > server_now
     returning s.expires_at into expires_at;

    if not found then
      raise exception 'active-session policy v2 lost its locked session' using errcode = '40001';
    end if;

    lease_renewed := true;
  else
    expires_at := v_policy_expires_at;
  end if;

  decision         := 'allow';
  terminal_reason  := null;
  client_outcome   := null;
  kick_key         := null;
  kick_title       := null;
  kick_description := null;
  terminal_id      := null;
  return next;
end;
$$;

revoke execute on function public.v9_refresh_active_session_policy_v2(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.v9_refresh_active_session_policy_v2(text, uuid, integer) to service_role;

notify pgrst, 'reload schema';
