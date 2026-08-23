-- - Durable owner-shutdown receipts. Additive only; apply after isolated validation. - \\

create table if not exists public.session_terminal_receipts (
  terminal_id   uuid        primary key default gen_random_uuid(),
  session_id    text        not null unique,
  project_id    uuid        not null references public.projects(id) on delete cascade,
  ack_token     text        not null unique default encode(gen_random_bytes(12), 'hex'),
  status        text        not null default 'pending',
  transport     text        not null,
  requested_at  timestamptz not null default clock_timestamp(),
  scheduled_for timestamptz,
  confirmed_at  timestamptz,
  expires_at    timestamptz not null,
  title         text,
  description   text,
  payload       jsonb,
  constraint session_terminal_receipts_ack_token_check
    check (ack_token ~ '^[0-9a-f]{24}$'),
  constraint session_terminal_receipts_status_check
    check (status in ('pending', 'confirmed')),
  constraint session_terminal_receipts_transport_check
    check (transport in ('websocket', 'heartbeat')),
  constraint session_terminal_receipts_title_check
    check (title is null or char_length(title) between 1 and 64),
  constraint session_terminal_receipts_description_check
    check (description is null or char_length(description) between 1 and 256),
  constraint session_terminal_receipts_payload_check
    check (payload is null or jsonb_typeof(payload) = 'object'),
  constraint session_terminal_receipts_confirmation_check
    check (
      (status = 'pending' and confirmed_at is null)
      or (status = 'confirmed' and confirmed_at is not null)
    ),
  constraint session_terminal_receipts_expiry_check
    check (expires_at > requested_at)
);

create index if not exists idx_session_terminal_receipts_project_status
  on public.session_terminal_receipts (project_id, status, requested_at desc);

create index if not exists idx_session_terminal_receipts_expiry
  on public.session_terminal_receipts (expires_at, terminal_id);

alter table public.session_terminal_receipts enable row level security;

revoke all on table public.session_terminal_receipts from public, anon, authenticated;
grant select, insert, update, delete on table public.session_terminal_receipts to service_role;

create or replace function public.session_terminal_targets_for_script(
  p_script_id  uuid,
  p_project_id uuid
)
returns table(session_id text, exact_count bigint)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with matching as materialized (
    select s.session_id, s.created_at
      from public.sessions s
     where s.script_id = p_script_id
       and s.project_id = p_project_id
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

create or replace function public.session_terminal_targets_for_user(
  p_user_id    uuid,
  p_project_id uuid
)
returns table(session_id text, exact_count bigint)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with matching as materialized (
    select s.session_id, s.created_at
      from public.sessions s
     where s.user_id = p_user_id
       and s.project_id = p_project_id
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

create or replace function public.session_terminal_receipt_request(
  p_session_id   text,
  p_project_id   uuid,
  p_transport    text,
  p_kick_at      bigint default null,
  p_title        text default null,
  p_description  text default null,
  p_payload      jsonb default null
)
returns setof public.session_terminal_receipts
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing       public.session_terminal_receipts%rowtype;
  v_receipt        public.session_terminal_receipts%rowtype;
  v_now            timestamptz := clock_timestamp();
  v_now_s          bigint;
  v_kick_at        bigint;
  v_scheduled_for  timestamptz;
  v_expires_at     timestamptz;
  v_session_active boolean;
begin
  if p_session_id is null
     or p_session_id = ''
     or char_length(p_session_id) > 256
     or p_project_id is null
     or p_transport is null
     or p_transport not in ('websocket', 'heartbeat')
     or (p_kick_at is not null and p_kick_at not between 1 and 4102444800)
     or (p_title is not null and char_length(p_title) not between 1 and 64)
     or (p_description is not null and char_length(p_description) not between 1 and 256)
     or (p_payload is not null and jsonb_typeof(p_payload) <> 'object') then
    raise exception 'invalid terminal receipt request' using errcode = '22023';
  end if;

  v_now_s         := floor(extract(epoch from v_now))::bigint;
  v_kick_at       := greatest(coalesce(p_kick_at, v_now_s), v_now_s);
  v_scheduled_for := case when p_kick_at is null then null else to_timestamp(v_kick_at) end;
  v_expires_at    := to_timestamp(v_kick_at) + interval '1 hour';

  select coalesce(s.started, false) and s.expires_at > v_now_s
    into v_session_active
    from public.sessions s
   where s.session_id = p_session_id
     and s.project_id = p_project_id
   for update;

  if not found then
    return;
  end if;

  select receipt.*
    into v_existing
    from public.session_terminal_receipts receipt
   where receipt.session_id = p_session_id
     and receipt.project_id = p_project_id
   for update;

  if found then
    if v_existing.expires_at > v_now then
      if v_existing.status = 'pending'
         and v_existing.scheduled_for is not null
         and (
           v_scheduled_for is null
           or v_scheduled_for < v_existing.scheduled_for
           or (
             v_scheduled_for is distinct from v_existing.scheduled_for
             and jsonb_typeof(v_existing.payload->'k') = 'string'
             and jsonb_typeof(p_payload->'k') = 'string'
             and v_existing.payload->>'k' = p_payload->>'k'
           )
         ) then
        update public.session_terminal_receipts receipt
           set transport     = p_transport,
               scheduled_for = v_scheduled_for,
               expires_at    = v_expires_at
         where receipt.terminal_id = v_existing.terminal_id
        returning * into v_existing;

        update public.sessions s
           set metadata = (coalesce(s.metadata, '{}'::jsonb)
                           - 'kick_at' - 'terminal_id' - 'kick_key' - 'kick_title' - 'kick_desc')
                          || jsonb_strip_nulls(jsonb_build_object(
                               'kick_at',     v_kick_at,
                               'terminal_id', v_existing.terminal_id::text,
                               'kick_key',    case
                                                when jsonb_typeof(v_existing.payload->'k') = 'string'
                                                then left(v_existing.payload->>'k', 64)
                                                else null
                                              end,
                               'kick_title',  v_existing.title,
                               'kick_desc',   v_existing.description
                             ))
         where s.session_id = p_session_id
           and s.project_id = p_project_id;
      end if;

      return next v_existing;
      return;
    end if;

    delete from public.session_terminal_receipts receipt
     where receipt.terminal_id = v_existing.terminal_id;
  end if;

  if not coalesce(v_session_active, false) then
    return;
  end if;

  insert into public.session_terminal_receipts (
    session_id,
    project_id,
    status,
    transport,
    requested_at,
    scheduled_for,
    expires_at,
    title,
    description,
    payload
  ) values (
    p_session_id,
    p_project_id,
    'pending',
    p_transport,
    v_now,
    v_scheduled_for,
    v_expires_at,
    p_title,
    p_description,
    p_payload
  )
  returning * into v_receipt;

  update public.sessions s
     set metadata = (coalesce(s.metadata, '{}'::jsonb)
                     - 'kick_at' - 'terminal_id' - 'kick_key' - 'kick_title' - 'kick_desc')
                    || jsonb_strip_nulls(jsonb_build_object(
                         'kick_at',     v_kick_at,
                         'terminal_id', v_receipt.terminal_id::text,
                         'kick_key',    case
                                          when jsonb_typeof(p_payload->'k') = 'string'
                                          then left(p_payload->>'k', 64)
                                          else null
                                        end,
                         'kick_title',  p_title,
                         'kick_desc',   p_description
                       ))
   where s.session_id = p_session_id
     and s.project_id = p_project_id;

  return next v_receipt;
end;
$$;

create or replace function public.session_terminal_receipts_request(
  p_requests      jsonb,
  p_project_id    uuid,
  p_kick_at       bigint default null,
  p_title         text default null,
  p_description   text default null,
  p_payload       jsonb default null
)
returns setof public.session_terminal_receipts
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request jsonb;
begin
  if p_project_id is null
     or p_requests is null
     or jsonb_typeof(p_requests) <> 'array'
     or jsonb_array_length(p_requests) not between 1 and 1000
     or exists (
       select 1
         from jsonb_array_elements(p_requests) as request_rows(item)
        where jsonb_typeof(item) <> 'object'
           or nullif(item->>'session_id', '') is null
           or char_length(item->>'session_id') > 256
           or nullif(item->>'transport', '') is null
           or item->>'transport' not in ('websocket', 'heartbeat')
     )
     or (
       select count(*) <> count(distinct item->>'session_id')
         from jsonb_array_elements(p_requests) as request_rows(item)
     ) then
    raise exception 'invalid terminal receipt batch request' using errcode = '22023';
  end if;

  for v_request in
    select item
      from jsonb_array_elements(p_requests) as request_rows(item)
     order by item->>'session_id' asc
  loop
    return query
      select *
        from public.session_terminal_receipt_request(
          v_request->>'session_id',
          p_project_id,
          v_request->>'transport',
          p_kick_at,
          p_title,
          p_description,
          p_payload
        );
  end loop;
end;
$$;

create or replace function public.session_terminal_receipts_request_script_restart(
  p_requests    jsonb,
  p_project_id  uuid,
  p_script_id   uuid,
  p_kick_at     bigint,
  p_kick_key    text,
  p_payload     jsonb default null
)
returns setof public.session_terminal_receipts
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now_s bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if p_project_id is null
     or p_script_id is null
     or p_requests is null
     or jsonb_typeof(p_requests) <> 'array'
     or jsonb_array_length(p_requests) > 1000
     or p_kick_at is null
     or p_kick_at <= v_now_s
     or p_kick_at > 4102444800
     or p_kick_key is null
     or char_length(p_kick_key) not between 1 and 64
     or (p_payload is not null and jsonb_typeof(p_payload) <> 'object')
     or exists (
       select 1
         from jsonb_array_elements(p_requests) as request_rows(item)
        where jsonb_typeof(item) <> 'object'
           or nullif(item->>'session_id', '') is null
           or char_length(item->>'session_id') > 256
           or nullif(item->>'transport', '') is null
           or item->>'transport' not in ('websocket', 'heartbeat')
     )
     or (
       select count(*) <> count(distinct item->>'session_id')
         from jsonb_array_elements(p_requests) as request_rows(item)
     ) then
    raise exception 'invalid scheduled script restart request' using errcode = '22023';
  end if;

  perform 1
    from public.scripts script
   where script.id = p_script_id
     and script.project_id = p_project_id
   for update;

  if not found then
    raise exception 'script not found for scheduled restart' using errcode = 'P0002';
  end if;

  update public.scripts script
     set scheduled_restart_at  = p_kick_at,
         scheduled_restart_key = p_kick_key
   where script.id = p_script_id
     and script.project_id = p_project_id;

  if jsonb_array_length(p_requests) = 0 then
    return;
  end if;

  return query
    select *
      from public.session_terminal_receipts_request(
        p_requests,
        p_project_id,
        p_kick_at,
        null,
        null,
        p_payload
      );
end;
$$;

create or replace function public.session_terminal_receipt_confirm(
  p_terminal_id uuid,
  p_session_id  text,
  p_transport   text
)
returns setof public.session_terminal_receipts
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_receipt public.session_terminal_receipts%rowtype;
  v_now     timestamptz := clock_timestamp();
  v_now_s   bigint;
begin
  if p_terminal_id is null
     or p_session_id is null
     or p_session_id = ''
     or p_transport is null
     or p_transport not in ('websocket', 'heartbeat') then
    return;
  end if;

  select receipt.*
    into v_receipt
    from public.session_terminal_receipts receipt
   where receipt.terminal_id = p_terminal_id
     and receipt.session_id = p_session_id;

  if not found then
    return;
  end if;

  perform 1
    from public.sessions s
   where s.session_id = v_receipt.session_id
     and s.project_id = v_receipt.project_id
   for update;

  select receipt.*
    into v_receipt
    from public.session_terminal_receipts receipt
   where receipt.terminal_id = p_terminal_id
     and receipt.session_id = p_session_id
   for update;

  if not found then
    return;
  end if;

  if v_receipt.status = 'confirmed' then
    return next v_receipt;
    return;
  end if;

  if v_receipt.expires_at <= v_now then
    return;
  end if;

  update public.session_terminal_receipts receipt
     set status       = 'confirmed',
         transport    = p_transport,
         confirmed_at = v_now
   where receipt.terminal_id = p_terminal_id
     and receipt.session_id = p_session_id
     and receipt.status = 'pending'
  returning * into v_receipt;

  if not found then
    return;
  end if;

  v_now_s := floor(extract(epoch from v_now))::bigint;

  update public.sessions s
     set expires_at = least(s.expires_at, v_now_s - 1),
         metadata   = coalesce(s.metadata, '{}'::jsonb) - 'ws_token'
   where s.session_id = v_receipt.session_id
     and s.project_id = v_receipt.project_id;

  return next v_receipt;
end;
$$;

revoke execute on function public.session_terminal_receipt_request(text, uuid, text, bigint, text, text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.session_terminal_targets_for_script(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.session_terminal_targets_for_user(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.session_terminal_receipts_request(jsonb, uuid, bigint, text, text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.session_terminal_receipts_request_script_restart(jsonb, uuid, uuid, bigint, text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.session_terminal_receipt_confirm(uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.session_terminal_receipt_request(text, uuid, text, bigint, text, text, jsonb)
  to service_role;
grant execute on function public.session_terminal_targets_for_script(uuid, uuid)
  to service_role;
grant execute on function public.session_terminal_targets_for_user(uuid, uuid)
  to service_role;
grant execute on function public.session_terminal_receipts_request(jsonb, uuid, bigint, text, text, jsonb)
  to service_role;
grant execute on function public.session_terminal_receipts_request_script_restart(jsonb, uuid, uuid, bigint, text, jsonb)
  to service_role;
grant execute on function public.session_terminal_receipt_confirm(uuid, text, text)
  to service_role;

notify pgrst, 'reload schema';
