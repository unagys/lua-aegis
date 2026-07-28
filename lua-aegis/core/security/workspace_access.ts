import { NextRequest }                          from 'next/server'
import { verify_cookie }                        from '@core/security/cookie_session'
import * as accounts                            from '@core/database/dal/accounts'
import * as workspaces                          from '@core/database/dal/workspaces'
import * as projects                            from '@core/database/dal/projects'
import type { project_with_scripts }            from '@/models/db'
import type { workspace_context,
              workspace_permission }            from '@/models'
import { has_workspace_permission }              from '@/lib/workspace_permissions'

const __mutating_workspace_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * @description whether a unix-second plan expiry is in the past (0 = never expires).
 * @param {number} exp_unix
 * @returns {boolean}
 */
function plan_expired_unix(exp_unix: number): boolean {

  return typeof exp_unix === 'number' && exp_unix > 0 && Math.floor(Date.now() / 1000) > exp_unix

}

export class workspace_access_error extends Error {
  status: 401 | 402 | 403 | 404
  code  : 'UNAUTHORIZED' | 'UPGRADE_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND'

  constructor(status: 401 | 402 | 403 | 404, code: 'UNAUTHORIZED' | 'UPGRADE_REQUIRED' | 'FORBIDDEN' | 'NOT_FOUND', message: string) {

    super(message)
    this.name   = 'workspace_access_error'
    this.status = status
    this.code   = code

  }
}

/**
 * @description test a capability, including manage-to-view implication and implicit owner access.
 * @param {workspace_context} context
 * @param {workspace_permission} permission
 * @returns {boolean}
 */
export function workspace_has_permission(

  context   : workspace_context,
  permission: workspace_permission,

): boolean {

  return has_workspace_permission(context.is_owner, context.permissions, permission)

}

/**
 * @description resolve the actor's active workspace and fall back to its own workspace when invalid.
 * @param {NextRequest} req
 * @returns {Promise<workspace_context>}
 */
export async function resolve_workspace_context(req: NextRequest): Promise<workspace_context> {

  const actor_id = await verify_cookie(req)
  if (!actor_id) throw new workspace_access_error(401, 'UNAUTHORIZED', 'Unauthorized')

  const actor = await accounts.account_by_id(actor_id).catch(() => null)
  if (!actor || actor.status !== 'active') {
    throw new workspace_access_error(401, 'UNAUTHORIZED', 'Unauthorized')
  }

  const requested_owner_id = req.cookies.get('__atmc__workspace__')?.value ?? actor.id
  if (requested_owner_id === actor.id) {
    return workspaces.build_workspace_context(actor, actor, null)
  }

  const [owner, membership] = await Promise.all([
    accounts.account_by_id(requested_owner_id).catch(() => null),
    workspaces.workspace_membership_for(requested_owner_id, actor.id).catch(() => null),
  ])

  if (!owner || !membership || owner.status !== 'active') {
    return workspaces.build_workspace_context(actor, actor, null)
  }

  // - a mutating action inside a SHARED workspace must honor the OWNER's plan expiry, not the acting - \\
  // - member's (whose JWT drives the middleware read-only gate). closes the bypass where an expired-  - \\
  // - plan owner keeps writing through a member seat. reads stay allowed so the workspace is viewable. - \\
  if (__mutating_workspace_methods.has(req.method) && plan_expired_unix(owner.expiry_date_unix)) {
    throw new workspace_access_error(403, 'FORBIDDEN', "This workspace's plan has expired — it is currently read-only")
  }

  return workspaces.build_workspace_context(actor, owner, membership)

}

/**
 * @description require one workspace capability and return the resolved context.
 * @param {NextRequest} req
 * @param {workspace_permission} permission
 * @returns {Promise<workspace_context>}
 */
export async function require_workspace_permission(

  req       : NextRequest,
  permission: workspace_permission,

): Promise<workspace_context> {

  const context = await resolve_workspace_context(req)
  if (!workspace_has_permission(context, permission)) {
    throw new workspace_access_error(403, 'FORBIDDEN', 'You do not have permission to perform this action')
  }
  return context

}

/**
 * @description require an account-wide capability for a workspace-level resource.
 * @param {NextRequest} req
 * @param {workspace_permission} permission
 * @returns {Promise<workspace_context>}
 */
export async function require_account_scope_permission(

  req       : NextRequest,
  permission: workspace_permission,

): Promise<workspace_context> {

  const context = await require_workspace_permission(req, permission)
  if (!context.is_owner && context.scope_type !== 'account') {
    throw new workspace_access_error(403, 'FORBIDDEN', 'This action requires account-wide scope')
  }
  return context

}

/**
 * @description require owner-only access for member administration or account-level credentials.
 * @param {NextRequest} req
 * @returns {Promise<workspace_context>}
 */
export async function require_workspace_owner(req: NextRequest): Promise<workspace_context> {

  const context = await resolve_workspace_context(req)
  if (!context.is_owner) {
    throw new workspace_access_error(403, 'FORBIDDEN', 'Only the workspace owner can perform this action')
  }
  return context

}

/**
 * @description require project visibility and a capability. out-of-scope projects remain hidden.
 * @param {NextRequest} req
 * @param {string} project_id
 * @param {workspace_permission} permission
 * @returns {Promise<{ context: workspace_context; project: project_record }>}
 */
export async function require_project_permission(

  req       : NextRequest,
  project_id: string,
  permission: workspace_permission,

): Promise<{ context: workspace_context; project: project_with_scripts }> {

  const context = await resolve_workspace_context(req)
  const project = await projects.project_by_id(project_id, context.owner_id).catch(() => null)

  if (!project || (context.scope_type === 'projects' && !context.project_ids.includes(project_id))) {
    throw new workspace_access_error(404, 'NOT_FOUND', 'Project not found')
  }

  if (!workspace_has_permission(context, permission)) {
    throw new workspace_access_error(403, 'FORBIDDEN', 'You do not have permission to perform this action')
  }

  return { context, project }

}
