-- - Back up and verify the snapshot before applying these additive delivery transactions. - \\
do $$ begin
  if not exists(select 1 from supabase_migrations.schema_migrations where name='a7mc_update_release_149') then
    raise exception 'migration 150 requires reviewed migration 149';
  end if;
end $$;

create table public.a7mc_update_leases (
  id uuid primary key,
  session_id uuid not null references public.a7mc_sessions(id),
  device_id uuid not null references public.a7mc_devices(id),
  generation bigint not null check(generation>0),
  deployment_id uuid not null references public.a7mc_update_deployments(id),
  expires_at timestamptz not null,
  max_tickets integer not null check(max_tickets between 1 and 8),
  issued_tickets integer not null default 0 check(issued_tickets>=0 and issued_tickets<=max_tickets),
  created_at timestamptz not null default clock_timestamp()
);
create index a7mc_update_leases_expiry on public.a7mc_update_leases(expires_at);
create table public.a7mc_update_tickets (
  token_hash bytea primary key check(octet_length(token_hash)=32),
  lease_id uuid not null references public.a7mc_update_leases(id),
  session_id uuid not null references public.a7mc_sessions(id),
  device_id uuid not null references public.a7mc_devices(id),
  generation bigint not null check(generation>0),
  artifact_id uuid not null references public.a7mc_update_artifacts(id),
  byte_offset bigint not null check(byte_offset>=0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index a7mc_update_tickets_expiry on public.a7mc_update_tickets(expires_at);
create table public.a7mc_update_delivery_receipts (
  session_id uuid primary key references public.a7mc_sessions(id),
  op text not null check(op in ('update_resolve','update_ticket','update_telemetry')),
  sequence bigint not null check(sequence>=2),
  request_hash bytea not null check(octet_length(request_hash)=32),
  response_bytes bytea not null check(octet_length(response_bytes) between 1 and 65536),
  deployment_id uuid references public.a7mc_update_deployments(id),
  expires_at timestamptz not null
);
create table public.a7mc_update_events (
  event_id uuid primary key,
  session_id uuid not null references public.a7mc_sessions(id),
  event jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);

create or replace function public.a7mc_update_deployment_check(p_session_id uuid,p_deployment_id uuid)
returns text language plpgsql security invoker set search_path='' as $$
declare v_session public.a7mc_sessions%rowtype; v_deploy public.a7mc_update_deployments%rowtype;
  v_release public.a7mc_update_reservations%rowtype; v_decision text;
begin
  select * into v_session from public.a7mc_sessions where id=p_session_id;
  if not found or v_session.state<>'active' or v_session.auth_body_version<>3 then return 'session_expired'; end if;
  select * into v_deploy from public.a7mc_update_deployments where id=p_deployment_id for share;
  if not found or v_deploy.script_id<>v_session.script_id or v_deploy.state not in ('owner','public') or v_deploy.revoked_at is not null then
    return 'release_revoked';
  end if;
  if v_deploy.state='owner' then
    perform 1 from public.a7mc_update_canary_users where script_id=v_session.script_id and user_id=v_session.user_id for share;
    if not found then return 'auth_denied'; end if;
  end if;
  select * into v_release from public.a7mc_update_reservations where release_id=v_deploy.release_id for share;
  if not found or v_release.status<>'owner' or v_release.script_id<>v_session.script_id then return 'release_revoked'; end if;
  v_decision:=public.a7mc_v3_registry_check(v_session.project_id,v_session.script_id,v_release.auth_release_id,
    v_release.auth_build_id,v_release.binding_hash,case when v_release.purpose='app' then 'runtime' else 'bootstrapper' end,
    v_release.release_id,v_release.build_id,v_release.semver);
  return v_decision;
end;
$$;

create or replace function public.a7mc_update_candidates(p_session_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_decision text; v_session public.a7mc_sessions%rowtype; v_row record; v_result jsonb:='[]'; v_purposes text[]:='{}';
begin
  v_decision:=public.a7mc_v3_session_check(p_session_id);
  if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  select * into v_session from public.a7mc_sessions where id=p_session_id;
  if v_session.state<>'active' then return jsonb_build_object('decision','session_expired'); end if;
  for v_row in select d.* from (values ('app'),('bootstrapper')) as purpose(name)
    cross join lateral (
      select deployment.*,r.min_bootstrap_semver,r.semver from public.a7mc_update_deployments deployment
      join public.a7mc_update_reservations r on r.release_id=deployment.release_id
      where deployment.script_id=v_session.script_id and deployment.purpose=purpose.name
        and deployment.state in ('owner','public') and deployment.revoked_at is null
      order by deployment.sequence desc limit 64
    ) d order by d.sequence desc loop
    if not(v_row.purpose=any(v_purposes)) and public.a7mc_update_deployment_check(p_session_id,v_row.id)='allow' then
      v_result:=v_result||jsonb_build_array(to_jsonb(v_row)||jsonb_build_object('sequence',v_row.sequence::text,'created_at_s',v_row.created_at_s::text));
      v_purposes:=array_append(v_purposes,v_row.purpose);
    end if;
  end loop;
  return jsonb_build_object('decision','allow','deployments',v_result);
end;
$$;

create or replace function public.a7mc_update_delivery_receipt(p_session_id uuid,p_op text,p_hash bytea)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_decision text; v_row public.a7mc_update_delivery_receipts%rowtype; v_session public.a7mc_sessions%rowtype;
begin
  v_decision:=public.a7mc_v3_session_check(p_session_id);
  if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  select * into v_session from public.a7mc_sessions where id=p_session_id;
  select * into v_row from public.a7mc_update_delivery_receipts where session_id=p_session_id and op=p_op
    and request_hash=p_hash and sequence=v_session.last_sequence and expires_at>clock_timestamp();
  if not found then return jsonb_build_object('decision','missing'); end if;
  if v_row.deployment_id is not null then
    v_decision:=public.a7mc_update_deployment_check(p_session_id,v_row.deployment_id);
    if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  end if;
  return jsonb_build_object('decision','receipt','response_bytes',v_row.response_bytes);
end;
$$;

create or replace function public.a7mc_update_delivery_commit(
  p_session_id uuid,p_device_id uuid,p_generation bigint,p_sequence bigint,p_prior_hash bytea,
  p_lease_hash bytea,p_expires_at timestamptz,p_op text,p_hash bytea,p_response bytea,p_action jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_decision text; v_receipt jsonb; v_session public.a7mc_sessions%rowtype; v_lease public.a7mc_update_leases%rowtype;
  v_deploy public.a7mc_update_deployments%rowtype; v_artifact public.a7mc_update_artifacts%rowtype;
  v_deployment uuid; v_expires timestamptz; v_receipt_expires timestamptz; v_offset bigint; v_ticket_hash bytea; v_event jsonb; v_event_id uuid;
begin
  if (p_op in ('update_resolve','update_ticket','update_telemetry') and p_sequence>=2 and p_generation>0
    and octet_length(p_prior_hash)=32 and octet_length(p_lease_hash)=32 and octet_length(p_hash)=32
    and octet_length(p_response) between 1 and 65536 and p_expires_at>clock_timestamp()
    and p_expires_at<=clock_timestamp()+interval '90 seconds' and jsonb_typeof(p_action)='object') is not true then
    raise exception 'invalid update control input' using errcode='22023';
  end if;
  v_decision:=public.a7mc_v3_session_check(p_session_id,p_expires_at);
  if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  v_receipt:=public.a7mc_update_delivery_receipt(p_session_id,p_op,p_hash);
  if v_receipt->>'decision'<>'missing' then return v_receipt; end if;
  select * into v_session from public.a7mc_sessions where id=p_session_id;
  if v_session.state<>'active' or v_session.device_id is distinct from p_device_id or v_session.generation<>p_generation then
    return jsonb_build_object('decision','device_revoked');
  end if;
  if v_session.last_sequence+1<>p_sequence or v_session.last_lease_hash is distinct from p_prior_hash then
    return jsonb_build_object('decision','sequence_conflict');
  end if;
  v_receipt_expires:=p_expires_at;
  if p_op='update_resolve' then
    if p_action->>'kind'='update' then
      v_deployment:=(p_action->>'deployment_id')::uuid;
      v_decision:=public.a7mc_update_deployment_check(p_session_id,v_deployment);
      if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
      select * into v_deploy from public.a7mc_update_deployments where id=v_deployment;
      v_expires:=(p_action->>'expires_at')::timestamptz;
      if (v_expires>clock_timestamp() and v_expires<=p_expires_at and v_expires<=clock_timestamp()+interval '120 seconds'
        and (p_action->>'max_tickets')::integer=case when v_deploy.purpose='app' then 8 else 4 end) is not true then
        raise exception 'invalid update lease input' using errcode='22023';
      end if;
      v_receipt_expires:=least(v_receipt_expires,v_expires);
      insert into public.a7mc_update_leases(id,session_id,device_id,generation,deployment_id,expires_at,max_tickets)
        values((p_action->>'lease_id')::uuid,p_session_id,p_device_id,p_generation,v_deployment,v_expires,(p_action->>'max_tickets')::integer);
    elsif p_action is distinct from '{"kind":"current"}'::jsonb then raise exception 'invalid resolve input' using errcode='22023'; end if;
  elsif p_op='update_ticket' then
    select * into v_lease from public.a7mc_update_leases where id=(p_action->>'update_lease_id')::uuid for update;
    if not found or v_lease.session_id<>p_session_id or v_lease.device_id<>p_device_id or v_lease.generation<>p_generation
      or v_lease.expires_at<=clock_timestamp() or v_lease.issued_tickets>=v_lease.max_tickets then
      return jsonb_build_object('decision','auth_denied');
    end if;
    v_deployment:=v_lease.deployment_id;
    v_decision:=public.a7mc_update_deployment_check(p_session_id,v_deployment);
    if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
    select * into v_deploy from public.a7mc_update_deployments where id=v_deployment;
    select * into v_artifact from public.a7mc_update_artifacts where id=(p_action->>'artifact_id')::uuid and release_id=v_deploy.release_id for share;
    if not found then return jsonb_build_object('decision','auth_denied'); end if;
    v_offset:=(p_action->>'offset')::bigint; v_expires:=(p_action->>'expires_at')::timestamptz;
    v_ticket_hash:=(p_action->>'ticket_hash')::bytea;
    if (p_action->>'kind'='ticket' and v_offset>=0 and v_offset<v_artifact.size and octet_length(v_ticket_hash)=32
      and v_expires>clock_timestamp() and v_expires<=v_lease.expires_at and v_expires<=p_expires_at
      and v_expires<=clock_timestamp()+interval '60 seconds') is not true then
      raise exception 'invalid update ticket input' using errcode='22023';
    end if;
    v_receipt_expires:=least(v_receipt_expires,v_expires);
    insert into public.a7mc_update_tickets(token_hash,lease_id,session_id,device_id,generation,artifact_id,byte_offset,expires_at)
      values(v_ticket_hash,v_lease.id,p_session_id,p_device_id,p_generation,v_artifact.id,v_offset,v_expires);
    update public.a7mc_update_leases set issued_tickets=issued_tickets+1 where id=v_lease.id;
  else
    v_deployment:=(p_action->>'deployment_id')::uuid;
    v_decision:=public.a7mc_update_deployment_check(p_session_id,v_deployment);
    if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
    select * into v_deploy from public.a7mc_update_deployments where id=v_deployment;
    if (p_action->>'kind'='telemetry' and p_action->>'release_id'=v_deploy.release_id::text
      and (select count(*) from jsonb_object_keys(p_action))=9
      and p_action->>'event_name' ~ '^[a-z0-9_]{1,64}$'
      and (p_action->>'error_code'='' or p_action->>'error_code' ~ '^[a-z0-9_]{1,64}$')
      and p_action->>'bytes' ~ '^(0|[1-9][0-9]{0,19})$' and (p_action->>'bytes')::numeric<=18446744073709551615
      and p_action->>'duration_ms' ~ '^(0|[1-9][0-9]{0,19})$' and (p_action->>'duration_ms')::numeric<=18446744073709551615
      and (p_action->>'attempt_id')::uuid is not null) is not true then raise exception 'invalid update telemetry' using errcode='22023'; end if;
    v_event_id:=(p_action->>'event_id')::uuid;
    perform pg_advisory_xact_lock(hashtextextended(v_event_id::text,150));
    select event into v_event from public.a7mc_update_events where event_id=v_event_id;
    if found and (v_event is distinct from p_action or not exists(select 1 from public.a7mc_update_events where event_id=v_event_id and session_id=p_session_id)) then
      return jsonb_build_object('decision','replayed_request');
    end if;
    insert into public.a7mc_update_events(event_id,session_id,event) values(v_event_id,p_session_id,p_action) on conflict(event_id) do nothing;
  end if;
  update public.a7mc_sessions set last_sequence=p_sequence,last_lease_hash=p_lease_hash,lease_expires_at=p_expires_at,
    receipt_op=null,receipt_request_hash=null,receipt_response_bytes=null,receipt_http_status=null,receipt_expires_at=null
    where id=p_session_id;
  insert into public.a7mc_update_delivery_receipts(session_id,op,sequence,request_hash,response_bytes,deployment_id,expires_at)
    values(p_session_id,p_op,p_sequence,p_hash,p_response,v_deployment,v_receipt_expires)
    on conflict(session_id) do update set op=excluded.op,sequence=excluded.sequence,request_hash=excluded.request_hash,
      response_bytes=excluded.response_bytes,deployment_id=excluded.deployment_id,expires_at=excluded.expires_at;
  return jsonb_build_object('decision','allow');
end;
$$;

create or replace function public.a7mc_update_download_claim(
  p_session_id uuid,p_device_id uuid,p_generation bigint,p_sequence bigint,p_token_hash bytea,p_artifact_id uuid,p_offset bigint)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_decision text; v_session public.a7mc_sessions%rowtype; v_ticket public.a7mc_update_tickets%rowtype;
  v_lease public.a7mc_update_leases%rowtype; v_artifact public.a7mc_update_artifacts%rowtype;
begin
  v_decision:=public.a7mc_v3_session_check(p_session_id);
  if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  select * into v_session from public.a7mc_sessions where id=p_session_id;
  if v_session.state<>'active' or v_session.device_id is distinct from p_device_id or v_session.generation<>p_generation
    or v_session.last_sequence<>p_sequence then return jsonb_build_object('decision','sequence_conflict'); end if;
  select * into v_ticket from public.a7mc_update_tickets where token_hash=p_token_hash for update;
  if not found or v_ticket.session_id<>p_session_id or v_ticket.device_id<>p_device_id or v_ticket.generation<>p_generation
    or v_ticket.artifact_id<>p_artifact_id or v_ticket.byte_offset<>p_offset or v_ticket.consumed_at is not null
    or v_ticket.expires_at<=clock_timestamp() then return jsonb_build_object('decision','auth_denied'); end if;
  select * into v_lease from public.a7mc_update_leases where id=v_ticket.lease_id;
  if not found or v_lease.expires_at<=clock_timestamp() then return jsonb_build_object('decision','auth_denied'); end if;
  v_decision:=public.a7mc_update_deployment_check(p_session_id,v_lease.deployment_id);
  if v_decision<>'allow' then return jsonb_build_object('decision',v_decision); end if;
  select * into v_artifact from public.a7mc_update_artifacts where id=p_artifact_id for share;
  if not found then return jsonb_build_object('decision','auth_denied'); end if;
  update public.a7mc_update_tickets set consumed_at=clock_timestamp() where token_hash=p_token_hash;
  return jsonb_build_object('decision','allow','artifact',to_jsonb(v_artifact)||jsonb_build_object('size',v_artifact.size::text));
end;
$$;

-- - These RPCs share auth's entitlement/session locks and never expose records to public roles. - \\
do $$ declare v_table text; v_function record; begin
  foreach v_table in array array['a7mc_update_leases','a7mc_update_tickets','a7mc_update_delivery_receipts','a7mc_update_events'] loop
    execute format('alter table public.%I enable row level security',v_table);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',v_table);
    execute format('grant select,insert,update on public.%I to service_role',v_table);
  end loop;
  for v_function in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('a7mc_update_deployment_check','a7mc_update_candidates','a7mc_update_delivery_receipt',
      'a7mc_update_delivery_commit','a7mc_update_download_claim') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',v_function.signature);
    execute format('grant execute on function %s to service_role',v_function.signature);
  end loop;
end $$;
