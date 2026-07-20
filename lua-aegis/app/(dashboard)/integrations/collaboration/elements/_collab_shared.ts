import type { workspace_permission } from '@/models'

// - shared collaboration UI constants: permission labels + stroke tokens reused across the add-team    - \\
// - modal and the team-detail modal so both read as one bordered set.                                   - \\

export const __permission_labels: Record<workspace_permission, string> = {
  projects_view      : 'View projects',
  projects_manage    : 'Manage projects',
  scripts_view       : 'View scripts',
  scripts_manage     : 'Manage scripts',
  users_view         : 'View users',
  users_manage       : 'Manage users',
  keys_view          : 'View keys',
  keys_manage        : 'Manage keys',
  rewards_view       : 'View rewards',
  rewards_manage     : 'Manage rewards',
  integrations_view  : 'View integrations',
  integrations_manage: 'Manage integrations',
  analytics_view     : 'View analytics',
  audit_view         : 'View audit log',
  executions_clear   : 'Clear executions',
}

// - grouped-permission model (the simplified 4-dropdown UI). each group maps to a level, and a level - \\
// - expands to the flat workspace_permission[] the API + DB expect. keeps invite + manage in sync.     - \\
export type perm_level = 'none' | 'view' | 'manage'
export type perm_group = 'account' | 'project' | 'user' | 'reward'

export const __perm_groups: perm_group[] = ['account', 'project', 'user', 'reward']

export const __perm_group_labels: Record<perm_group, string> = {
  account: 'Account permissions',
  project: 'Project permission',
  user   : 'User permission',
  reward : 'Reward permission',
}

const __group_perms: Record<perm_group, { view: workspace_permission[]; manage: workspace_permission[] }> = {
  account: {
    view  : ['analytics_view', 'audit_view', 'integrations_view'],
    manage: ['analytics_view', 'audit_view', 'integrations_view', 'integrations_manage', 'executions_clear'],
  },
  project: {
    view  : ['projects_view', 'scripts_view'],
    manage: ['projects_view', 'scripts_view', 'projects_manage', 'scripts_manage'],
  },
  user: {
    view  : ['users_view', 'keys_view'],
    manage: ['users_view', 'keys_view', 'users_manage', 'keys_manage'],
  },
  reward: {
    view  : ['rewards_view'],
    manage: ['rewards_view', 'rewards_manage'],
  },
}

/**
 * @description expand the four group levels into the flat, de-duplicated permission list.
 * @param {Record<perm_group, perm_level>} levels
 * @returns {workspace_permission[]}
 */
export function build_permissions(levels: Record<perm_group, perm_level>): workspace_permission[] {

  const set = new Set<workspace_permission>()
  for (const group of __perm_groups) {
    const level = levels[group]
    if (level === 'view')   __group_perms[group].view.forEach(permission => set.add(permission))
    if (level === 'manage') __group_perms[group].manage.forEach(permission => set.add(permission))
  }
  return Array.from(set)

}

/**
 * @description reverse a flat permission list back into the four group levels (for the manage editor).
 * @param {workspace_permission[]} permissions
 * @returns {Record<perm_group, perm_level>}
 */
export function derive_levels(permissions: workspace_permission[]): Record<perm_group, perm_level> {

  const has = (permission: workspace_permission) => permissions.includes(permission)
  return {
    account: has('integrations_manage')                       ? 'manage'
           : (has('analytics_view') || has('audit_view') || has('integrations_view')) ? 'view' : 'none',
    project: (has('projects_manage') || has('scripts_manage')) ? 'manage'
           : (has('projects_view')   || has('scripts_view'))   ? 'view' : 'none',
    user   : (has('users_manage')    || has('keys_manage'))    ? 'manage'
           : (has('users_view')      || has('keys_view'))      ? 'view' : 'none',
    reward : has('rewards_manage')                             ? 'manage'
           : has('rewards_view')                               ? 'view' : 'none',
  }

}

export const __field_stroke     = 'bg-foreground/[0.04] border-foreground/12'
export const __checkbox_control = 'border border-foreground/15 bg-foreground/[0.05]'
export const __segmented_wrap   = 'inline-flex gap-1 rounded-2xl border border-foreground/10 bg-foreground/[0.02] p-1'

// - map an activity action key to a human label + solar icon name hint for the activity feed. the       - \\
// - modal renders the label; unknown actions fall back to the raw key so new events are never invisible. - \\
export const __activity_labels: Record<string, string> = {
  'script.created' : 'Created a script',
  'script.updated' : 'Updated a script',
  'script.deleted' : 'Deleted a script',
  'project.created': 'Created a project',
  'project.deleted': 'Deleted a project',
}

/**
 * @description compact relative-time formatter ("just now" / "5m ago" / "3h ago" / "2d ago" / date).
 * @param {string} iso
 * @returns {string}
 */
export function relative_time(iso: string): string {

  const __delta = Date.now() - new Date(iso).getTime()
  const __min   = Math.floor(__delta / 60000)
  if (__min < 1)    return 'just now'
  if (__min < 60)   return `${__min}m ago`
  const __hr = Math.floor(__min / 60)
  if (__hr < 24)    return `${__hr}h ago`
  const __day = Math.floor(__hr / 24)
  if (__day < 7)    return `${__day}d ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

}
