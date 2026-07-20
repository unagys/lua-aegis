import { NextResponse }                         from 'next/server'
import * as models                              from '@/models'
import { is_workspace_permission }              from '@/models'
import { workspace_access_error }               from '@core/security/workspace_access'
import type { workspace_permission,
              workspace_scope }                 from '@/models'

export interface workspace_access_input {
  permissions: workspace_permission[]
  scope_type : workspace_scope
  project_ids: string[]
}

/**
 * @description convert workspace resolver and database failures into the canonical API envelope.
 * @param {unknown} error
 * @param {Record<string, string>} headers
 * @returns {NextResponse}
 */
export function workspace_error_response(

  error  : unknown,
  headers: Record<string, string> = {},

): NextResponse {

  if (error instanceof workspace_access_error) {
    return NextResponse.json(models.err_response(error.message, error.code), { status: error.status, headers })
  }

  // - extract the message from ANY error shape. Supabase RPC errors are PostgrestError objects, NOT     - \\
  // - Error instances (`error instanceof Error` === false), but they DO carry `.message` (e.g. the       - \\
  // - RPC's raise_exception text). reading only Error instances silently dropped every RPC business      - \\
  // - error onto the generic 500 branch (email_mismatch, owner_cannot_join, seat_limit_reached, …).      - \\
  const message = typeof (error as { message?: unknown } | null)?.message === 'string'
    ? (error as { message: string }).message
    : ''
  if (message.includes('seat_limit_reached')) {
    return NextResponse.json(models.err_response('Your collaborator seat limit has been reached', 'PLAN_LIMIT'), { status: 409, headers })
  }
  if (message.includes('invitation_exists')) {
    return NextResponse.json(models.err_response('An active invitation already exists for this email', 'CONFLICT'), { status: 409, headers })
  }
  if (message.includes('invitation_expired')) {
    return NextResponse.json(models.err_response('This invitation has expired', 'INVITATION_EXPIRED'), { status: 410, headers })
  }
  if (message.includes('invitation_revoked')) {
    return NextResponse.json(models.err_response('This invitation was revoked', 'INVITATION_REVOKED'), { status: 410, headers })
  }
  if (message.includes('invitation_declined')) {
    return NextResponse.json(models.err_response('This invitation was declined', 'INVITATION_DECLINED'), { status: 410, headers })
  }
  if (message.includes('invitation_used')) {
    return NextResponse.json(models.err_response('This invitation has already been used', 'INVITATION_USED'), { status: 409, headers })
  }
  if (message.includes('email_mismatch')) {
    return NextResponse.json(models.err_response('Sign in with the email address that received this invitation', 'EMAIL_MISMATCH'), { status: 403, headers })
  }
  if (message.includes('owner_cannot_join')) {
    return NextResponse.json(models.err_response('You already own this workspace — it cannot be joined', 'OWNER_CANNOT_JOIN'), { status: 409, headers })
  }
  if (message.includes('project_scope_required') || message.includes('invalid_scope')) {
    return NextResponse.json(models.err_response('Invalid permission or scope configuration', 'VALIDATION'), { status: 400, headers })
  }
  if (message.includes('not_found')) {
    return NextResponse.json(models.err_response('Resource not found', 'NOT_FOUND'), { status: 404, headers })
  }

  console.log('[ - WORKSPACE - ] request failed:', message || 'unknown error')
  return NextResponse.json(models.err_response('Workspace request failed', 'INTERNAL_ERROR'), { status: 500, headers })

}

/**
 * @description parse and validate permissions, scope, and project identifiers from a JSON body.
 * @param {Record<string, unknown>} body
 * @returns {workspace_access_input | null}
 */
export function parse_workspace_access_input(body: Record<string, unknown>): workspace_access_input | null {

  const raw_permissions = Array.isArray(body.permissions) ? body.permissions : null
  const raw_project_ids = Array.isArray(body.project_ids) ? body.project_ids : []
  const scope_type      = body.scope_type

  // - reject an empty permission set at the boundary — the UI guards it, but a direct API call - \\
  // - could otherwise reserve a seat for a member that can do nothing.                          - \\
  if (!raw_permissions || raw_permissions.length === 0) return null
  if (!raw_permissions.every(value => typeof value === 'string' && is_workspace_permission(value))) return null
  if (scope_type !== 'account' && scope_type !== 'projects') return null
  if (!raw_project_ids.every(value => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value))) return null
  if (scope_type === 'projects' && raw_project_ids.length === 0) return null

  return {
    permissions: Array.from(new Set(raw_permissions)) as workspace_permission[],
    scope_type,
    project_ids: scope_type === 'account' ? [] : Array.from(new Set(raw_project_ids as string[])).slice(0, 100),
  }

}
