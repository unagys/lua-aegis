import type { account_plan } from '@/models/idx/account.models'

export const workspace_permissions = [
  'projects_view',
  'projects_manage',
  'scripts_view',
  'scripts_manage',
  'users_view',
  'users_manage',
  'keys_view',
  'keys_manage',
  'rewards_view',
  'rewards_manage',
  'integrations_view',
  'integrations_manage',
  'analytics_view',
  'audit_view',
  'executions_clear',
] as const

export type workspace_permission = typeof workspace_permissions[number]
export type workspace_scope      = 'account' | 'projects'
export type execution_reset_scope = 'script' | 'project' | 'workspace'

export interface workspace_context {
  actor_id   : string
  owner_id   : string
  owner_name : string
  owner_email: string | null
  plan       : account_plan
  is_owner   : boolean
  scope_type : workspace_scope
  project_ids: string[]
  permissions: workspace_permission[]
}

export interface workspace_summary {
  owner_id   : string
  owner_name : string
  owner_email: string | null
  // - resolved, renderable avatar for the workspace owner (custom → discord → default template). - \\
  avatar_url : string
  plan       : account_plan
  is_owner   : boolean
}

export interface workspace_membership {
  id          : string
  owner_id    : string
  member_id   : string
  member_name : string
  member_email: string | null
  // - owner-set workspace-local overrides. display_name falls back to member_name; avatar_url is the - \\
  // - already-resolved renderable url (override → member's own account avatar → default template).    - \\
  display_name: string | null
  avatar_url  : string
  permissions : workspace_permission[]
  scope_type  : workspace_scope
  project_ids : string[]
  created_at  : string
}

export interface workspace_invitation {
  id          : string
  owner_id    : string
  email       : string
  permissions : workspace_permission[]
  scope_type  : workspace_scope
  project_ids : string[]
  expires_at  : string
  created_at  : string
  accepted_at : string | null
  revoked_at  : string | null
  declined_at : string | null
}

// - lifecycle state of an invitation, derived from its timestamps. drives the Waiting / Declined tabs. - \\
export type workspace_invitation_status = 'pending' | 'accepted' | 'revoked' | 'declined' | 'expired'

/**
 * @description derive an invitation's lifecycle status from its timestamps.
 * @param {Pick<workspace_invitation, 'accepted_at' | 'revoked_at' | 'declined_at' | 'expires_at'>} invitation
 * @returns {workspace_invitation_status}
 */
export function workspace_invitation_status_of(
  invitation: Pick<workspace_invitation, 'accepted_at' | 'revoked_at' | 'declined_at' | 'expires_at'>,
): workspace_invitation_status {

  if (invitation.accepted_at != null) return 'accepted'
  if (invitation.revoked_at  != null) return 'revoked'
  if (invitation.declined_at != null) return 'declined'
  if (new Date(invitation.expires_at).getTime() <= Date.now()) return 'expired'
  return 'pending'

}

// - one recorded collaborator action inside a workspace (script/project/user/key/reward mutations). - \\
export interface workspace_activity_event {
  id          : string
  owner_id    : string
  actor_id    : string
  action      : string
  target_type : string | null
  target_label: string | null
  metadata    : Record<string, unknown> | null
  created_at  : string
}

export interface workspace_seat_usage {
  used : number
  limit: number | null
}

export interface execution_reset_result {
  reset_id             : string
  reset_at             : string
  scope_type           : execution_reset_scope
  affected_project_count: number
  affected_script_count : number
  affected_user_count   : number
}

/**
 * @description return true when an arbitrary string is a supported workspace permission.
 * @param {string} value
 * @returns {value is workspace_permission}
 */
export function is_workspace_permission(value: string): value is workspace_permission {

  return (workspace_permissions as readonly string[]).includes(value)

}
