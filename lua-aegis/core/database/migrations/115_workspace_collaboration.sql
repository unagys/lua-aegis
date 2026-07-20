-- - 115 — workspace collaboration memberships and email invitations. additive only. - \\

create table if not exists public.workspace_memberships (
  id          uuid        primary key default gen_random_uuid(),
  owner_id    uuid        not null references public.accounts(id) on delete cascade,
  member_id   uuid        not null references public.accounts(id) on delete cascade,
  permissions text[]      not null default '{}',
  scope_type  text        not null default 'account' check (scope_type in ('account', 'projects')),
  revoked_at  timestamptz null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint workspace_memberships_owner_member_uidx unique (owner_id, member_id),
  constraint workspace_memberships_not_owner check (owner_id <> member_id),
  constraint workspace_memberships_permissions_check check (
    permissions <@ array[
      'projects_view', 'projects_manage', 'scripts_view', 'scripts_manage',
      'users_view', 'users_manage', 'keys_view', 'keys_manage',
      'rewards_view', 'rewards_manage', 'integrations_view', 'integrations_manage',
      'analytics_view', 'audit_view', 'executions_clear'
    ]::text[]
  )
);

create table if not exists public.workspace_membership_projects (
  membership_id uuid not null references public.workspace_memberships(id) on delete cascade,
  project_id    uuid not null references public.projects(id) on delete cascade,
  primary key (membership_id, project_id)
);

create table if not exists public.workspace_invitations (
  id          uuid        primary key default gen_random_uuid(),
  owner_id    uuid        not null references public.accounts(id) on delete cascade,
  invited_by  uuid        not null references public.accounts(id) on delete cascade,
  email       text        not null,
  token_hash  text        not null unique,
  permissions text[]      not null default '{}',
  scope_type  text        not null default 'account' check (scope_type in ('account', 'projects')),
  expires_at  timestamptz not null,
  accepted_at timestamptz null,
  accepted_by uuid        null references public.accounts(id) on delete set null,
  revoked_at  timestamptz null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint workspace_invitations_email_normalized check (email = lower(trim(email))),
  constraint workspace_invitations_permissions_check check (
    permissions <@ array[
      'projects_view', 'projects_manage', 'scripts_view', 'scripts_manage',
      'users_view', 'users_manage', 'keys_view', 'keys_manage',
      'rewards_view', 'rewards_manage', 'integrations_view', 'integrations_manage',
      'analytics_view', 'audit_view', 'executions_clear'
    ]::text[]
  )
);

create table if not exists public.workspace_invitation_projects (
  invitation_id uuid not null references public.workspace_invitations(id) on delete cascade,
  project_id    uuid not null references public.projects(id) on delete cascade,
  primary key (invitation_id, project_id)
);

create index if not exists workspace_memberships_member_idx
  on public.workspace_memberships (member_id) where revoked_at is null;

create index if not exists workspace_memberships_owner_idx
  on public.workspace_memberships (owner_id) where revoked_at is null;

create index if not exists workspace_invitations_owner_idx
  on public.workspace_invitations (owner_id, created_at desc);

create index if not exists workspace_invitations_email_idx
  on public.workspace_invitations (email, expires_at desc)
  where accepted_at is null and revoked_at is null;

create or replace function public.workspace_reserve_invitation(
  p_owner_id    uuid,
  p_invited_by  uuid,
  p_email       text,
  p_token_hash  text,
  p_permissions text[],
  p_scope_type  text,
  p_project_ids uuid[],
  p_expires_at  timestamptz,
  p_seat_cap    integer
) returns public.workspace_invitations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation public.workspace_invitations;
  v_seats      integer;
begin
  perform 1 from public.accounts where id = p_owner_id for update;

  if p_scope_type not in ('account', 'projects') then
    raise exception 'invalid_scope';
  end if;

  if p_scope_type = 'projects' and coalesce(array_length(p_project_ids, 1), 0) = 0 then
    raise exception 'project_scope_required';
  end if;

  if exists (
    select 1
      from unnest(coalesce(p_project_ids, '{}'::uuid[])) as requested(project_id)
      left join public.projects p on p.id = requested.project_id and p.owner_id = p_owner_id
     where p.id is null
  ) then
    raise exception 'project_not_found';
  end if;

  if exists (
    select 1
      from public.workspace_invitations i
     where i.owner_id = p_owner_id
       and i.email = lower(trim(p_email))
       and i.accepted_at is null
       and i.revoked_at is null
       and i.expires_at > now()
  ) then
    raise exception 'invitation_exists';
  end if;

  select
    (select count(*) from public.workspace_memberships m
      where m.owner_id = p_owner_id and m.revoked_at is null)
    +
    (select count(*) from public.workspace_invitations i
      where i.owner_id = p_owner_id
        and i.accepted_at is null
        and i.revoked_at is null
        and i.expires_at > now())
    into v_seats;

  if p_seat_cap is not null and v_seats >= p_seat_cap then
    raise exception 'seat_limit_reached';
  end if;

  insert into public.workspace_invitations (
    owner_id, invited_by, email, token_hash, permissions, scope_type, expires_at
  ) values (
    p_owner_id, p_invited_by, lower(trim(p_email)), p_token_hash,
    coalesce(p_permissions, '{}'::text[]), p_scope_type, p_expires_at
  ) returning * into v_invitation;

  if p_scope_type = 'projects' then
    insert into public.workspace_invitation_projects (invitation_id, project_id)
    select v_invitation.id, project_id
      from unnest(p_project_ids) as project_id;
  end if;

  return v_invitation;
end;
$$;

create or replace function public.workspace_accept_invitation(
  p_token_hash   text,
  p_member_id    uuid,
  p_member_email text
) returns public.workspace_memberships
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation public.workspace_invitations;
  v_membership public.workspace_memberships;
begin
  select * into v_invitation
    from public.workspace_invitations
   where token_hash = p_token_hash
   for update;

  if not found then raise exception 'invitation_not_found'; end if;
  if v_invitation.revoked_at is not null then raise exception 'invitation_revoked'; end if;
  if v_invitation.accepted_at is not null then raise exception 'invitation_used'; end if;
  if v_invitation.expires_at <= now() then raise exception 'invitation_expired'; end if;
  if v_invitation.email <> lower(trim(p_member_email)) then raise exception 'email_mismatch'; end if;
  if v_invitation.owner_id = p_member_id then raise exception 'owner_cannot_join'; end if;

  insert into public.workspace_memberships (
    owner_id, member_id, permissions, scope_type, revoked_at, updated_at
  ) values (
    v_invitation.owner_id, p_member_id, v_invitation.permissions,
    v_invitation.scope_type, null, now()
  )
  on conflict (owner_id, member_id) do update set
    permissions = excluded.permissions,
    scope_type  = excluded.scope_type,
    revoked_at  = null,
    updated_at  = now()
  returning * into v_membership;

  delete from public.workspace_membership_projects where membership_id = v_membership.id;

  if v_invitation.scope_type = 'projects' then
    insert into public.workspace_membership_projects (membership_id, project_id)
    select v_membership.id, project_id
      from public.workspace_invitation_projects
     where invitation_id = v_invitation.id;
  end if;

  update public.workspace_invitations
     set accepted_at = now(), accepted_by = p_member_id, updated_at = now()
   where id = v_invitation.id;

  return v_membership;
end;
$$;

create or replace function public.workspace_resend_invitation(
  p_owner_id      uuid,
  p_invitation_id uuid,
  p_token_hash    text,
  p_expires_at    timestamptz,
  p_seat_cap      integer
) returns public.workspace_invitations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation public.workspace_invitations;
  v_seats      integer;
begin
  perform 1 from public.accounts where id = p_owner_id for update;

  select * into v_invitation
    from public.workspace_invitations
   where id = p_invitation_id
     and owner_id = p_owner_id
     and accepted_at is null
     and revoked_at is null
   for update;

  if not found then raise exception 'invitation_not_found'; end if;

  if v_invitation.expires_at <= now() then
    select
      (select count(*) from public.workspace_memberships m
        where m.owner_id = p_owner_id and m.revoked_at is null)
      +
      (select count(*) from public.workspace_invitations i
        where i.owner_id = p_owner_id
          and i.id <> p_invitation_id
          and i.accepted_at is null
          and i.revoked_at is null
          and i.expires_at > now())
      into v_seats;

    if p_seat_cap is not null and v_seats >= p_seat_cap then
      raise exception 'seat_limit_reached';
    end if;
  end if;

  update public.workspace_invitations
     set token_hash = p_token_hash,
         expires_at = p_expires_at,
         updated_at = now()
   where id = p_invitation_id
   returning * into v_invitation;

  return v_invitation;
end;
$$;

create or replace function public.workspace_update_membership(
  p_owner_id      uuid,
  p_membership_id uuid,
  p_permissions   text[],
  p_scope_type    text,
  p_project_ids   uuid[]
) returns public.workspace_memberships
language plpgsql
security definer
set search_path = public
as $$
declare
  v_membership public.workspace_memberships;
begin
  select * into v_membership
    from public.workspace_memberships
   where id = p_membership_id and owner_id = p_owner_id and revoked_at is null
   for update;

  if not found then raise exception 'membership_not_found'; end if;
  if p_scope_type not in ('account', 'projects') then raise exception 'invalid_scope'; end if;
  if p_scope_type = 'projects' and coalesce(array_length(p_project_ids, 1), 0) = 0 then
    raise exception 'project_scope_required';
  end if;
  if exists (
    select 1
      from unnest(coalesce(p_project_ids, '{}'::uuid[])) as requested(project_id)
      left join public.projects p on p.id = requested.project_id and p.owner_id = p_owner_id
     where p.id is null
  ) then
    raise exception 'project_not_found';
  end if;

  update public.workspace_memberships
     set permissions = coalesce(p_permissions, '{}'::text[]),
         scope_type  = p_scope_type,
         updated_at  = now()
   where id = p_membership_id
   returning * into v_membership;

  delete from public.workspace_membership_projects where membership_id = p_membership_id;
  if p_scope_type = 'projects' then
    insert into public.workspace_membership_projects (membership_id, project_id)
    select p_membership_id, project_id from unnest(p_project_ids) as project_id;
  end if;

  return v_membership;
end;
$$;

alter table public.workspace_memberships             enable row level security;
alter table public.workspace_membership_projects     enable row level security;
alter table public.workspace_invitations             enable row level security;
alter table public.workspace_invitation_projects     enable row level security;

revoke all on public.workspace_memberships         from public, anon, authenticated;
revoke all on public.workspace_membership_projects from public, anon, authenticated;
revoke all on public.workspace_invitations         from public, anon, authenticated;
revoke all on public.workspace_invitation_projects from public, anon, authenticated;
revoke execute on function public.workspace_reserve_invitation(uuid, uuid, text, text, text[], text, uuid[], timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.workspace_accept_invitation(text, uuid, text) from public, anon, authenticated;
revoke execute on function public.workspace_resend_invitation(uuid, uuid, text, timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.workspace_update_membership(uuid, uuid, text[], text, uuid[]) from public, anon, authenticated;

grant all on public.workspace_memberships             to service_role;
grant all on public.workspace_membership_projects     to service_role;
grant all on public.workspace_invitations             to service_role;
grant all on public.workspace_invitation_projects     to service_role;
grant execute on function public.workspace_reserve_invitation(uuid, uuid, text, text, text[], text, uuid[], timestamptz, integer) to service_role;
grant execute on function public.workspace_accept_invitation(text, uuid, text) to service_role;
grant execute on function public.workspace_resend_invitation(uuid, uuid, text, timestamptz, integer) to service_role;
grant execute on function public.workspace_update_membership(uuid, uuid, text[], text, uuid[]) to service_role;
