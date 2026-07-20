-- - 116 — logical execution resets and one transactional execution writer. additive only. - \\

create table if not exists public.execution_resets (
  id                     uuid        primary key default gen_random_uuid(),
  owner_id               uuid        not null references public.accounts(id) on delete cascade,
  actor_id               uuid        not null references public.accounts(id) on delete restrict,
  scope_type             text        not null check (scope_type in ('script', 'project', 'workspace')),
  project_id             uuid        null references public.projects(id) on delete cascade,
  script_id              uuid        null references public.scripts(id) on delete cascade,
  analytics_snapshot     jsonb       not null default '[]'::jsonb,
  affected_project_count integer     not null default 0,
  affected_script_count  integer     not null default 0,
  affected_user_count    integer     not null default 0,
  reset_at               timestamptz not null default clock_timestamp(),
  constraint execution_resets_target_check check (
    (scope_type = 'workspace' and project_id is null and script_id is null) or
    (scope_type = 'project' and project_id is not null and script_id is null) or
    (scope_type = 'script' and project_id is not null and script_id is not null)
  )
);

create table if not exists public.execution_generation_counters (
  reset_id    uuid   not null references public.execution_resets(id) on delete cascade,
  entity_type text   not null check (entity_type in ('script', 'user')),
  entity_id   uuid   not null,
  executions  bigint not null default 0,
  primary key (reset_id, entity_type, entity_id)
);

create table if not exists public.execution_receipts (
  execution_key text        not null,
  project_id    uuid        not null references public.projects(id) on delete cascade,
  script_id     uuid        not null references public.scripts(id) on delete cascade,
  user_id       uuid        null references public.users(id) on delete set null,
  reset_id      uuid        null references public.execution_resets(id) on delete set null,
  created_at    timestamptz not null default now(),
  primary key (script_id, execution_key)
);

create index if not exists execution_resets_owner_time_idx
  on public.execution_resets (owner_id, reset_at desc);

create index if not exists execution_resets_project_time_idx
  on public.execution_resets (project_id, reset_at desc) where project_id is not null;

create index if not exists execution_resets_script_time_idx
  on public.execution_resets (script_id, reset_at desc) where script_id is not null;

create or replace function public.execution_latest_reset_for_script(p_script_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select r.id
    from public.scripts s
    join public.projects p on p.id = s.project_id
    join public.execution_resets r on r.owner_id = p.owner_id
   where s.id = p_script_id
     and (
       r.scope_type = 'workspace' or
       (r.scope_type = 'project' and r.project_id = p.id) or
       (r.scope_type = 'script' and r.script_id = s.id)
     )
   order by r.reset_at desc, r.id desc
   limit 1
$$;

create or replace function public.execution_effective_script_count(p_script_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with active as (
    select public.execution_latest_reset_for_script(p_script_id) as reset_id
  )
  select case
    when active.reset_id is null then coalesce(s.total_executions, 0)
    else coalesce(c.executions, 0)
  end
    from public.scripts s
    cross join active
    left join public.execution_generation_counters c
      on c.reset_id = active.reset_id
     and c.entity_type = 'script'
     and c.entity_id = s.id
   where s.id = p_script_id
$$;

create or replace function public.execution_effective_user_count(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with target as (
    select u.id, u.total_executions, u.script_id,
           public.execution_latest_reset_for_script(u.script_id) as reset_id
      from public.users u
     where u.id = p_user_id
  )
  select case
    when target.reset_id is null then coalesce(target.total_executions, 0)
    else coalesce(c.executions, 0)
  end
    from target
    left join public.execution_generation_counters c
      on c.reset_id = target.reset_id
     and c.entity_type = 'user'
     and c.entity_id = target.id
$$;

create or replace function public.execution_effective_script_counts(p_script_ids uuid[])
returns table(script_id uuid, executions bigint)
language sql
stable
security definer
set search_path = public
as $$
  with targets as materialized (
    select s.id, s.total_executions,
           public.execution_latest_reset_for_script(s.id) as reset_id
      from public.scripts s
     where s.id = any(coalesce(p_script_ids, '{}'::uuid[]))
  )
  select targets.id,
         case
           when targets.reset_id is null then coalesce(targets.total_executions, 0)
           else coalesce(c.executions, 0)
         end
    from targets
    left join public.execution_generation_counters c
      on c.reset_id = targets.reset_id
     and c.entity_type = 'script'
     and c.entity_id = targets.id
$$;

create or replace function public.execution_effective_user_counts(p_user_ids uuid[])
returns table(user_id uuid, executions bigint)
language sql
stable
security definer
set search_path = public
as $$
  with targets as materialized (
    select u.id, u.total_executions,
           public.execution_latest_reset_for_script(u.script_id) as reset_id
      from public.users u
     where u.id = any(coalesce(p_user_ids, '{}'::uuid[]))
  )
  select targets.id,
         case
           when targets.reset_id is null then coalesce(targets.total_executions, 0)
           else coalesce(c.executions, 0)
         end
    from targets
    left join public.execution_generation_counters c
      on c.reset_id = targets.reset_id
     and c.entity_type = 'user'
     and c.entity_id = targets.id
$$;

create or replace function public.execution_effective_24h_script_count(p_script_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*)
    from public.activity a
   where a.kind = 'exec'
     and a.script_id = p_script_id
     and a.created_at >= greatest(
       now() - interval '24 hours',
       coalesce((
         select r.reset_at
           from public.execution_resets r
          where r.id = public.execution_latest_reset_for_script(p_script_id)
       ), '-infinity'::timestamptz)
     )
$$;

create or replace function public.execution_effective_24h_project_count(p_project_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with active_scripts as materialized (
    select distinct a.script_id,
           public.execution_latest_reset_for_script(a.script_id) as reset_id
      from public.activity a
     where a.kind = 'exec'
       and a.project_id = p_project_id
       and a.created_at >= now() - interval '24 hours'
  ), boundaries as materialized (
    select active_scripts.script_id, r.reset_at
      from active_scripts
      left join public.execution_resets r on r.id = active_scripts.reset_id
  )
  select count(*)
    from public.activity a
    left join boundaries b on b.script_id = a.script_id
   where a.kind = 'exec'
     and a.project_id = p_project_id
     and a.created_at >= now() - interval '24 hours'
     and a.created_at >= coalesce(b.reset_at, '-infinity'::timestamptz)
$$;

create or replace function public.record_execution_metrics(
  p_execution_key text,
  p_project_id    uuid,
  p_script_id     uuid,
  p_user_id       uuid,
  p_hwid_hash     text,
  p_ip_hash       text,
  p_place_id      text,
  p_executor      text,
  p_region        text,
  p_device        text,
  p_metadata      jsonb,
  p_is_ffa        boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id          uuid;
  v_reset_id          uuid;
  v_script_executions bigint;
  v_user_executions   bigint;
begin
  select p.owner_id into v_owner_id
    from public.scripts s
    join public.projects p on p.id = s.project_id
   where s.id = p_script_id and p.id = p_project_id
   for update of s;

  if not found then raise exception 'script_not_found'; end if;

  insert into public.execution_receipts (execution_key, project_id, script_id, user_id)
  values (p_execution_key, p_project_id, p_script_id, p_user_id)
  on conflict (script_id, execution_key) do nothing;

  if not found then
    select reset_id into v_reset_id
      from public.execution_receipts
     where script_id = p_script_id and execution_key = p_execution_key;
    return jsonb_build_object(
      'recorded', false,
      'reset_id', v_reset_id,
      'script_executions', coalesce(public.execution_effective_script_count(p_script_id), 0),
      'user_executions', case
        when p_user_id is null then 0
        else coalesce(public.execution_effective_user_count(p_user_id), 0)
      end
    );
  end if;

  if p_user_id is not null and not exists (
    select 1 from public.users
     where id = p_user_id and project_id = p_project_id and script_id = p_script_id
  ) then
    raise exception 'user_not_found';
  end if;

  select r.id into v_reset_id
    from public.execution_resets r
   where r.owner_id = v_owner_id
     and (
       r.scope_type = 'workspace' or
       (r.scope_type = 'project' and r.project_id = p_project_id) or
       (r.scope_type = 'script' and r.script_id = p_script_id)
     )
   order by r.reset_at desc, r.id desc
   limit 1;

  insert into public.activity (
    kind, project_id, script_id, user_id, hwid_hash, ip_hash,
    place_id, executor, region, device, metadata, created_at
  ) values (
    'exec', p_project_id, p_script_id, p_user_id, p_hwid_hash, p_ip_hash,
    p_place_id, p_executor, p_region, p_device, p_metadata, clock_timestamp()
  );

  update public.scripts
     set total_executions = total_executions + 1
   where id = p_script_id;

  if p_user_id is not null then
    update public.users
       set total_executions = total_executions + 1,
           last_seen_at     = extract(epoch from now())::bigint,
           last_executor    = coalesce(p_executor, last_executor),
           last_place_id    = coalesce(p_place_id, last_place_id),
           updated_at       = now()
     where id = p_user_id;
  end if;

  perform public.analytics_increment(
    p_project_id, current_date, p_is_ffa, p_script_id::text,
    p_place_id, p_region, p_device, p_executor
  );

  if v_reset_id is not null then
    insert into public.execution_generation_counters (reset_id, entity_type, entity_id, executions)
    values (v_reset_id, 'script', p_script_id, 1)
    on conflict (reset_id, entity_type, entity_id) do update set
      executions = public.execution_generation_counters.executions + 1
    returning executions into v_script_executions;

    if p_user_id is not null then
      insert into public.execution_generation_counters (reset_id, entity_type, entity_id, executions)
      values (v_reset_id, 'user', p_user_id, 1)
      on conflict (reset_id, entity_type, entity_id) do update set
        executions = public.execution_generation_counters.executions + 1
      returning executions into v_user_executions;
    end if;
  else
    select total_executions into v_script_executions from public.scripts where id = p_script_id;
    if p_user_id is not null then
      select total_executions into v_user_executions from public.users where id = p_user_id;
    end if;
  end if;

  update public.execution_receipts
     set reset_id = v_reset_id
   where script_id = p_script_id and execution_key = p_execution_key;

  return jsonb_build_object(
    'recorded', true,
    'reset_id', v_reset_id,
    'script_executions', coalesce(v_script_executions, 0),
    'user_executions', coalesce(v_user_executions, 0)
  );
end;
$$;

create or replace function public.reset_execution_metrics(
  p_owner_id   uuid,
  p_actor_id   uuid,
  p_scope_type text,
  p_project_id uuid,
  p_script_id  uuid
) returns public.execution_resets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reset public.execution_resets;
begin
  if p_scope_type not in ('script', 'project', 'workspace') then raise exception 'invalid_scope'; end if;

  if p_scope_type = 'workspace' then
    if p_project_id is not null or p_script_id is not null then raise exception 'invalid_target'; end if;
  elsif p_scope_type = 'project' then
    if p_project_id is null or p_script_id is not null then raise exception 'invalid_target'; end if;
  else
    if p_project_id is null or p_script_id is null then raise exception 'invalid_target'; end if;
  end if;

  if p_project_id is not null and not exists (
    select 1 from public.projects where id = p_project_id and owner_id = p_owner_id
  ) then raise exception 'project_not_found'; end if;

  if p_script_id is not null and not exists (
    select 1 from public.scripts where id = p_script_id and project_id = p_project_id
  ) then raise exception 'script_not_found'; end if;

  perform s.id
    from public.scripts s
    join public.projects p on p.id = s.project_id
   where p.owner_id = p_owner_id
     and (p_scope_type = 'workspace' or p.id = p_project_id)
     and (p_scope_type <> 'script' or s.id = p_script_id)
   order by s.id
   for update of s;

  insert into public.execution_resets (
    owner_id, actor_id, scope_type, project_id, script_id, analytics_snapshot,
    affected_project_count, affected_script_count, affected_user_count
  )
  select
    p_owner_id,
    p_actor_id,
    p_scope_type,
    p_project_id,
    p_script_id,
    coalesce(jsonb_agg(to_jsonb(a)) filter (where a.project_id is not null), '[]'::jsonb),
    (select count(distinct p.id)
       from public.projects p
      where p.owner_id = p_owner_id
        and (p_scope_type = 'workspace' or p.id = p_project_id)),
    (select count(*)
       from public.scripts s
       join public.projects p on p.id = s.project_id
      where p.owner_id = p_owner_id
        and (p_scope_type = 'workspace' or p.id = p_project_id)
        and (p_scope_type <> 'script' or s.id = p_script_id)),
    (select count(*)
       from public.users u
       join public.projects p on p.id = u.project_id
      where p.owner_id = p_owner_id
        and (p_scope_type = 'workspace' or p.id = p_project_id)
        and (p_scope_type <> 'script' or u.script_id = p_script_id))
    from public.analytics a
    join public.projects p on p.id = a.project_id
   where p.owner_id = p_owner_id
     and a.day = current_date
     and (p_scope_type = 'workspace' or p.id = p_project_id)
  returning * into v_reset;

  return v_reset;
end;
$$;

alter table public.execution_resets              enable row level security;
alter table public.execution_generation_counters enable row level security;
alter table public.execution_receipts             enable row level security;

revoke all on public.execution_resets              from public, anon, authenticated;
revoke all on public.execution_generation_counters from public, anon, authenticated;
revoke all on public.execution_receipts             from public, anon, authenticated;
revoke execute on function public.execution_latest_reset_for_script(uuid) from public, anon, authenticated;
revoke execute on function public.execution_effective_script_count(uuid) from public, anon, authenticated;
revoke execute on function public.execution_effective_user_count(uuid) from public, anon, authenticated;
revoke execute on function public.execution_effective_script_counts(uuid[]) from public, anon, authenticated;
revoke execute on function public.execution_effective_user_counts(uuid[]) from public, anon, authenticated;
revoke execute on function public.execution_effective_24h_script_count(uuid) from public, anon, authenticated;
revoke execute on function public.execution_effective_24h_project_count(uuid) from public, anon, authenticated;
revoke execute on function public.record_execution_metrics(text, uuid, uuid, uuid, text, text, text, text, text, text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.reset_execution_metrics(uuid, uuid, text, uuid, uuid) from public, anon, authenticated;

grant all on public.execution_resets              to service_role;
grant all on public.execution_generation_counters to service_role;
grant all on public.execution_receipts             to service_role;
grant execute on function public.execution_latest_reset_for_script(uuid) to service_role;
grant execute on function public.execution_effective_script_count(uuid) to service_role;
grant execute on function public.execution_effective_user_count(uuid) to service_role;
grant execute on function public.execution_effective_script_counts(uuid[]) to service_role;
grant execute on function public.execution_effective_user_counts(uuid[]) to service_role;
grant execute on function public.execution_effective_24h_script_count(uuid) to service_role;
grant execute on function public.execution_effective_24h_project_count(uuid) to service_role;
grant execute on function public.record_execution_metrics(text, uuid, uuid, uuid, text, text, text, text, text, text, jsonb, boolean) to service_role;
grant execute on function public.reset_execution_metrics(uuid, uuid, text, uuid, uuid) to service_role;
