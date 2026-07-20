import { get_supabase }                        from '@core/database/supabase'
import { resolve_avatar_url }                  from '@/lib/account_avatar'
import type { account_plan,
              workspace_context,
              workspace_invitation,
              workspace_membership,
              workspace_permission,
              workspace_scope,
              workspace_seat_usage,
              workspace_summary }             from '@/models'
import type { account_record,
              workspace_invitation_row,
              workspace_membership_row }       from '@/models/db'

interface __membership_with_owner extends workspace_membership_row {
  owner: Pick<account_record, 'id' | 'username' | 'email' | 'plan' | 'avatar' | 'discord_id' | 'custom_avatar_url'> | null
}

/**
 * @description shape the implicit personal workspace that every account owns.
 * @param {Pick<account_record, 'id' | 'username' | 'email' | 'plan'>} actor
 * @returns {workspace_summary}
 */
export function workspace_owner_summary(

  actor: Pick<account_record, 'id' | 'username' | 'email' | 'plan' | 'avatar' | 'discord_id' | 'custom_avatar_url'>,

): workspace_summary {

  return {
    owner_id   : actor.id,
    owner_name : actor.username,
    owner_email: actor.email,
    avatar_url : resolve_avatar_url({
      account_id       : actor.id,
      avatar           : actor.avatar           ?? null,
      discord_id       : actor.discord_id       ?? null,
      custom_avatar_url: actor.custom_avatar_url ?? null,
    }),
    plan       : actor.plan,
    is_owner   : true,
  }

}

/**
 * @description load an active membership for one member inside one owner workspace.
 * @param {string} owner_id
 * @param {string} member_id
 * @returns {Promise<workspace_membership_row | null>}
 */
export async function workspace_membership_for(

  owner_id : string,
  member_id: string,

): Promise<workspace_membership_row | null> {

  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .select('*')
    .eq('owner_id', owner_id)
    .eq('member_id', member_id)
    .is('revoked_at', null)
    .maybeSingle()

  if (error) throw error
  return data as workspace_membership_row | null

}

/**
 * @description list project ids attached to a project-scoped membership.
 * @param {string} membership_id
 * @returns {Promise<string[]>}
 */
export async function workspace_membership_project_ids(membership_id: string): Promise<string[]> {

  const { data, error } = await get_supabase()
    .from('workspace_membership_projects')
    .select('project_id')
    .eq('membership_id', membership_id)

  if (error) throw error
  return (data ?? []).map(row => row.project_id as string)

}

/**
 * @description list the actor's own workspace plus all active joined workspaces.
 * @param {account_record} actor
 * @returns {Promise<workspace_summary[]>}
 */
export async function workspaces_for_actor(actor: account_record): Promise<workspace_summary[]> {

  const own_workspace = workspace_owner_summary(actor)
  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .select('*, owner:accounts!workspace_memberships_owner_id_fkey(id, username, email, plan, avatar, discord_id, custom_avatar_url)')
    .eq('member_id', actor.id)
    .is('revoked_at', null)

  if (error) return [own_workspace]

  const joined = ((data ?? []) as __membership_with_owner[])
    .filter(row => row.owner)
    .map(row => ({
      owner_id   : row.owner!.id,
      owner_name : row.owner!.username,
      owner_email: row.owner!.email,
      avatar_url : resolve_avatar_url({
        account_id       : row.owner!.id,
        avatar           : row.owner!.avatar           ?? null,
        discord_id       : row.owner!.discord_id       ?? null,
        custom_avatar_url: row.owner!.custom_avatar_url ?? null,
      }),
      plan       : row.owner!.plan as account_plan,
      is_owner   : false,
    }))

  return [own_workspace, ...joined]

}

/**
 * @description resolve a complete workspace context from actor, owner, and optional membership.
 * @param {account_record} actor
 * @param {account_record} owner
 * @param {workspace_membership_row | null} membership
 * @returns {Promise<workspace_context>}
 */
export async function build_workspace_context(

  actor     : account_record,
  owner     : account_record,
  membership: workspace_membership_row | null,

): Promise<workspace_context> {

  const is_owner    = actor.id === owner.id
  const project_ids = !is_owner && membership?.scope_type === 'projects'
    ? await workspace_membership_project_ids(membership.id)
    : []

  return {
    actor_id   : actor.id,
    owner_id   : owner.id,
    owner_name : owner.username,
    owner_email: owner.email,
    plan       : owner.plan,
    is_owner,
    scope_type : is_owner ? 'account' : membership?.scope_type ?? 'account',
    project_ids,
    permissions: is_owner ? [] : membership?.permissions ?? [],
  }

}

/**
 * @description list active members with account identity and project scope.
 * @param {string} owner_id
 * @returns {Promise<workspace_membership[]>}
 */
export async function workspace_members_list(owner_id: string): Promise<workspace_membership[]> {

  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .select('*, member:accounts!workspace_memberships_member_id_fkey(id, username, email, avatar, discord_id, custom_avatar_url)')
    .eq('owner_id', owner_id)
    .is('revoked_at', null)
    .order('created_at', { ascending: true })

  if (error) throw error

  return Promise.all((data ?? []).map(async row => {
    const member = row.member as {
      id: string; username: string; email: string | null
      avatar: string | null; discord_id: string | null; custom_avatar_url: string | null
    } | null
    // - membership override wins; otherwise resolve the member's own account avatar (custom → discord → default). - \\
    const override_avatar = (row.custom_avatar_url as string | null) ?? null
    const resolved_avatar  = override_avatar ?? (member
      ? resolve_avatar_url({
          account_id       : member.id,
          avatar           : member.avatar,
          discord_id       : member.discord_id,
          custom_avatar_url: member.custom_avatar_url,
        })
      : resolve_avatar_url({ account_id: row.member_id as string, avatar: null, discord_id: null, custom_avatar_url: null }))

    return {
      id          : row.id as string,
      owner_id,
      member_id   : row.member_id as string,
      member_name : member?.username ?? 'Unknown member',
      member_email: member?.email ?? null,
      display_name: (row.display_name as string | null) ?? null,
      avatar_url  : resolved_avatar,
      permissions : (row.permissions ?? []) as workspace_permission[],
      scope_type  : row.scope_type as workspace_scope,
      project_ids : await workspace_membership_project_ids(row.id as string),
      created_at  : row.created_at as string,
    }
  }))

}

/**
 * @description load one active membership row scoped to its owner (used by profile/avatar endpoints).
 * @param {string} owner_id
 * @param {string} membership_id
 * @returns {Promise<workspace_membership_row | null>}
 */
export async function workspace_membership_by_id(

  owner_id     : string,
  membership_id: string,

): Promise<workspace_membership_row | null> {

  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .select('*')
    .eq('id', membership_id)
    .eq('owner_id', owner_id)
    .is('revoked_at', null)
    .maybeSingle()

  if (error) throw error
  return data as workspace_membership_row | null

}

/**
 * @description set the owner-controlled profile override (nickname / avatar) on a member row.
 * @param {object} input
 * @returns {Promise<boolean>} true when a row was updated.
 */
export async function workspace_membership_set_profile(input: {
  owner_id         : string
  membership_id    : string
  display_name?    : string | null
  custom_avatar_url?: string | null
}): Promise<boolean> {

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (input.display_name      !== undefined) patch.display_name      = input.display_name
  if (input.custom_avatar_url !== undefined) patch.custom_avatar_url = input.custom_avatar_url

  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .update(patch)
    .eq('id', input.membership_id)
    .eq('owner_id', input.owner_id)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle()

  if (error) throw error
  return Boolean(data)

}

/**
 * @description decline a pending invitation as the matching recipient. frees the reserved seat.
 * @param {string} token_hash
 * @param {string} member_id
 * @param {string} member_email
 * @returns {Promise<workspace_invitation_row | null>} the declined row, or null when not declinable.
 */
export async function workspace_invitation_decline(

  token_hash  : string,
  member_id   : string,
  member_email: string,

): Promise<workspace_invitation_row | null> {

  const { data, error } = await get_supabase()
    .from('workspace_invitations')
    .update({ declined_at: new Date().toISOString(), declined_by: member_id, updated_at: new Date().toISOString() })
    .eq('token_hash', token_hash)
    .eq('email', member_email.trim().toLowerCase())
    .is('accepted_at', null)
    .is('revoked_at', null)
    .is('declined_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('*')
    .maybeSingle()

  if (error) throw error
  return data as workspace_invitation_row | null

}

/**
 * @description list all current and historical invitations for an owner workspace.
 * @param {string} owner_id
 * @returns {Promise<workspace_invitation[]>}
 */
export async function workspace_invitations_list(owner_id: string): Promise<workspace_invitation[]> {

  const { data, error } = await get_supabase()
    .from('workspace_invitations')
    .select('*, workspace_invitation_projects(project_id)')
    .eq('owner_id', owner_id)
    .order('created_at', { ascending: false })

  if (error) throw error

  return (data ?? []).map(row => ({
    id          : row.id as string,
    owner_id,
    email       : row.email as string,
    permissions : (row.permissions ?? []) as workspace_permission[],
    scope_type  : row.scope_type as workspace_scope,
    project_ids : ((row.workspace_invitation_projects ?? []) as { project_id: string }[]).map(item => item.project_id),
    expires_at  : row.expires_at as string,
    created_at  : row.created_at as string,
    accepted_at : row.accepted_at as string | null,
    revoked_at  : row.revoked_at as string | null,
    declined_at : row.declined_at as string | null,
  }))

}

/**
 * @description count active members and unexpired pending invitations.
 * @param {string} owner_id
 * @param {number} limit
 * @returns {Promise<workspace_seat_usage>}
 */
export async function workspace_seat_usage(owner_id: string, limit: number): Promise<workspace_seat_usage> {

  const __now = new Date().toISOString()

  // - pending invitations that hold a seat. the `declined_at is null` filter needs migration 117; if     - \\
  // - that hasn't been applied yet the column is missing, so retry without it rather than 500 the whole   - \\
  // - collaboration page. once 117 lands the filtered path runs and declined invites free their seat.     - \\
  const __invite_base = () => get_supabase()
    .from('workspace_invitations')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', owner_id)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .gt('expires_at', __now)

  const member_res = await get_supabase()
    .from('workspace_memberships')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', owner_id)
    .is('revoked_at', null)
  if (member_res.error) throw member_res.error

  let invite_res = await __invite_base().is('declined_at', null)
  if (invite_res.error) invite_res = await __invite_base()
  if (invite_res.error) throw invite_res.error

  return { used: (member_res.count ?? 0) + (invite_res.count ?? 0), limit: Number.isFinite(limit) ? limit : null }

}

/**
 * @description reserve a collaborator seat and create an invitation atomically.
 * @param {object} input
 * @returns {Promise<workspace_invitation_row>}
 */
export async function workspace_invitation_reserve(input: {
  owner_id   : string
  invited_by : string
  email      : string
  token_hash : string
  permissions: workspace_permission[]
  scope_type : workspace_scope
  project_ids: string[]
  expires_at : string
  seat_cap   : number
}): Promise<workspace_invitation_row> {

  const { data, error } = await get_supabase().rpc('workspace_reserve_invitation', {
    p_owner_id   : input.owner_id,
    p_invited_by : input.invited_by,
    p_email      : input.email,
    p_token_hash : input.token_hash,
    p_permissions: input.permissions,
    p_scope_type : input.scope_type,
    p_project_ids: input.project_ids,
    p_expires_at : input.expires_at,
    p_seat_cap   : Number.isFinite(input.seat_cap) ? input.seat_cap : null,
  })

  if (error) throw error
  return data as workspace_invitation_row

}

/**
 * @description set the owner-assigned display name on a pending invitation. copied onto the membership
 *   when the invite is accepted (migration 118).
 * @param {string} owner_id
 * @param {string} invitation_id
 * @param {string | null} display_name
 * @returns {Promise<void>}
 */
export async function workspace_invitation_set_display_name(

  owner_id     : string,
  invitation_id: string,
  display_name : string | null,

): Promise<void> {

  const { error } = await get_supabase()
    .from('workspace_invitations')
    .update({ display_name, updated_at: new Date().toISOString() })
    .eq('id', invitation_id)
    .eq('owner_id', owner_id)

  if (error) throw error

}

/**
 * @description find a pending invitation from its stored token hash.
 * @param {string} token_hash
 * @returns {Promise<workspace_invitation_row | null>}
 */
export async function workspace_invitation_by_hash(token_hash: string): Promise<workspace_invitation_row | null> {

  const { data, error } = await get_supabase()
    .from('workspace_invitations')
    .select('*')
    .eq('token_hash', token_hash)
    .maybeSingle()

  if (error) throw error
  return data as workspace_invitation_row | null

}

/**
 * @description accept a matching, unexpired, single-use invitation atomically.
 * @param {string} token_hash
 * @param {string} member_id
 * @param {string} member_email
 * @returns {Promise<workspace_membership_row>}
 */
export async function workspace_invitation_accept(

  token_hash  : string,
  member_id   : string,
  member_email: string,

): Promise<workspace_membership_row> {

  const { data, error } = await get_supabase().rpc('workspace_accept_invitation', {
    p_token_hash  : token_hash,
    p_member_id   : member_id,
    p_member_email: member_email,
  })

  if (error) throw error
  return data as workspace_membership_row

}

/**
 * @description rotate the token and expiry of an owner's pending invitation.
 * @param {string} owner_id
 * @param {string} invitation_id
 * @param {string} token_hash
 * @param {string} expires_at
 * @returns {Promise<workspace_invitation_row | null>}
 */
export async function workspace_invitation_resend(

  owner_id      : string,
  invitation_id : string,
  token_hash    : string,
  expires_at    : string,
  seat_cap      : number,

): Promise<workspace_invitation_row | null> {

  const { data, error } = await get_supabase().rpc('workspace_resend_invitation', {
    p_owner_id     : owner_id,
    p_invitation_id: invitation_id,
    p_token_hash   : token_hash,
    p_expires_at   : expires_at,
    p_seat_cap     : Number.isFinite(seat_cap) ? seat_cap : null,
  })

  if (error) throw error
  return data as workspace_invitation_row | null

}

/**
 * @description revoke an owner's pending invitation.
 * @param {string} owner_id
 * @param {string} invitation_id
 * @returns {Promise<boolean>}
 */
export async function workspace_invitation_revoke(owner_id: string, invitation_id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('workspace_invitations')
    .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', invitation_id)
    .eq('owner_id', owner_id)
    .is('accepted_at', null)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle()

  if (error) throw error
  return Boolean(data)

}

/**
 * @description update permissions and scope for an active member atomically.
 * @param {object} input
 * @returns {Promise<workspace_membership_row>}
 */
export async function workspace_membership_update(input: {
  owner_id     : string
  membership_id: string
  permissions  : workspace_permission[]
  scope_type   : workspace_scope
  project_ids  : string[]
}): Promise<workspace_membership_row> {

  const { data, error } = await get_supabase().rpc('workspace_update_membership', {
    p_owner_id     : input.owner_id,
    p_membership_id: input.membership_id,
    p_permissions  : input.permissions,
    p_scope_type   : input.scope_type,
    p_project_ids  : input.project_ids,
  })

  if (error) throw error
  return data as workspace_membership_row

}

/**
 * @description revoke an active member immediately without deleting its audit identity.
 * @param {string} owner_id
 * @param {string} membership_id
 * @returns {Promise<boolean>}
 */
export async function workspace_membership_revoke(owner_id: string, membership_id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('workspace_memberships')
    .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', membership_id)
    .eq('owner_id', owner_id)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle()

  if (error) throw error
  return Boolean(data)

}
