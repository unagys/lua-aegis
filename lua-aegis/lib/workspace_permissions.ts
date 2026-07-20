import type { workspace_permission } from '@/models'

export const workspace_view_implications: Partial<Record<workspace_permission, workspace_permission>> = {
  projects_view    : 'projects_manage',
  scripts_view     : 'scripts_manage',
  users_view       : 'users_manage',
  keys_view        : 'keys_manage',
  rewards_view     : 'rewards_manage',
  integrations_view: 'integrations_manage',
}

/**
 * @description test a workspace capability including implicit owner access and manage-to-view implication.
 * @param {boolean} is_owner
 * @param {workspace_permission[]} permissions
 * @param {workspace_permission} permission
 * @returns {boolean}
 */
export function has_workspace_permission(

  is_owner  : boolean,
  permissions: workspace_permission[],
  permission : workspace_permission,

): boolean {

  if (is_owner || permissions.includes(permission)) return true
  const implied = workspace_view_implications[permission]
  return implied ? permissions.includes(implied) : false

}

/**
 * @description choose the first dashboard surface visible to one workspace context.
 * @param {boolean} is_owner
 * @param {workspace_permission[]} permissions
 * @returns {string}
 */
export function workspace_home_path(is_owner: boolean, permissions: workspace_permission[]): string {

  if (has_workspace_permission(is_owner, permissions, 'analytics_view')) return '/dashboard'
  if (has_workspace_permission(is_owner, permissions, 'projects_view'))  return '/scripts'
  if (has_workspace_permission(is_owner, permissions, 'users_view'))     return '/users'
  if (has_workspace_permission(is_owner, permissions, 'rewards_view'))   return '/rewards'
  if (has_workspace_permission(is_owner, permissions, 'integrations_view')) return '/integrations/discord'
  return '/settings/profile'

}
