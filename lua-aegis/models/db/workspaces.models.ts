import type { workspace_permission,
              workspace_scope,
              execution_reset_scope } from '@/models'

export interface workspace_membership_row {
  id               : string
  owner_id         : string
  member_id        : string
  display_name     : string | null
  custom_avatar_url: string | null
  permissions      : workspace_permission[]
  scope_type       : workspace_scope
  revoked_at       : string | null
  created_at       : string
  updated_at       : string
}

export interface workspace_invitation_row {
  id          : string
  owner_id    : string
  invited_by  : string
  email       : string
  token_hash  : string
  permissions : workspace_permission[]
  scope_type  : workspace_scope
  expires_at  : string
  accepted_at : string | null
  accepted_by : string | null
  revoked_at  : string | null
  declined_at : string | null
  declined_by : string | null
  display_name: string | null
  created_at  : string
  updated_at  : string
}

export interface workspace_activity_row {
  id          : string
  owner_id    : string
  actor_id    : string
  action      : string
  target_type : string | null
  target_label: string | null
  metadata    : Record<string, unknown> | null
  created_at  : string
}

export interface execution_reset_row {
  id                     : string
  owner_id               : string
  actor_id               : string
  scope_type             : execution_reset_scope
  project_id             : string | null
  script_id              : string | null
  analytics_snapshot     : Record<string, unknown>[]
  affected_project_count : number
  affected_script_count  : number
  affected_user_count    : number
  reset_at               : string
}
