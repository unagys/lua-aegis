-- - 118 — owner-assigned invite name. stored on the invitation, copied onto the membership on accept. - \\
-- - additive only (new nullable column + create-or-replace of the accept function from migration 117).  - \\

alter table public.workspace_invitations
  add column if not exists display_name text null;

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
  if v_invitation.declined_at is not null then raise exception 'invitation_declined'; end if;
  if v_invitation.accepted_at is not null then raise exception 'invitation_used'; end if;
  if v_invitation.expires_at <= now() then raise exception 'invitation_expired'; end if;
  if v_invitation.email <> lower(trim(p_member_email)) then raise exception 'email_mismatch'; end if;
  if v_invitation.owner_id = p_member_id then raise exception 'owner_cannot_join'; end if;

  insert into public.workspace_memberships (
    owner_id, member_id, permissions, scope_type, display_name, revoked_at, updated_at
  ) values (
    v_invitation.owner_id, p_member_id, v_invitation.permissions,
    v_invitation.scope_type, v_invitation.display_name, null, now()
  )
  on conflict (owner_id, member_id) do update set
    permissions  = excluded.permissions,
    scope_type   = excluded.scope_type,
    display_name = coalesce(excluded.display_name, workspace_memberships.display_name),
    revoked_at   = null,
    updated_at   = now()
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
