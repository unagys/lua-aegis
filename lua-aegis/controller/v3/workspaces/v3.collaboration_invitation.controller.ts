import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as accounts                             from '@core/database/dal/accounts'
import * as workspaces                           from '@core/database/dal/workspaces'
import { verify_cookie }                         from '@core/security/cookie_session'
import { hash_workspace_invitation_token }       from '@core/security/workspace_invitation'
import { workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'

/**
 * @description mask an email local part, keeping the domain so the true recipient still recognizes it.
 * @param {string} email
 * @returns {string}
 */
function mask_email(email: string): string {

  const __at = email.indexOf('@')
  if (__at <= 0) return '***'
  const __local  = email.slice(0, __at)
  const __domain = email.slice(__at + 1)
  return `${__local.slice(0, 1)}${'*'.repeat(Math.max(3, __local.length - 1))}@${__domain}`

}

/**
 * @description GET /api/v3/collaboration/invitations/:token previews invitation status for the actor.
 * @param {NextRequest} req
 * @param {{ token: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_collaboration_invitation_get(

  req   : NextRequest,
  params: { token: string },

): Promise<NextResponse> {

  try {
    const actor_id = await verify_cookie(req)
    if (!actor_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })

    const invitation = await workspaces.workspace_invitation_by_hash(hash_workspace_invitation_token(params.token))
    if (!invitation) return NextResponse.json(models.err_response('Invitation not found', 'NOT_FOUND'), { status: 404 })

    // - the account lookups only decorate the preview (workspace name + whether to mask the email), so a - \\
    // - transient failure must degrade gracefully, never 500 the whole preview. fall back to safe values. - \\
    const [owner, actor] = await Promise.all([
      accounts.account_by_id(invitation.owner_id).catch(() => null),
      accounts.account_by_id(actor_id).catch(() => null),
    ])
    // - only the true recipient sees the full address; any other token holder gets a masked one. - \\
    const __is_recipient = typeof actor?.email === 'string' && actor.email.toLowerCase() === invitation.email.toLowerCase()
    return NextResponse.json(models.ok_response({
      workspace_name: owner?.username ?? 'LuaAegis workspace',
      email         : __is_recipient ? invitation.email : mask_email(invitation.email),
      expires_at    : invitation.expires_at,
      accepted      : invitation.accepted_at != null,
      revoked       : invitation.revoked_at != null,
    }))
  } catch (error) {
    // - surface the real cause in the server console — the generic envelope hides it otherwise. - \\
    console.log('[ - COLLAB INVITE GET - ] failed:', (error as Error)?.message, (error as Error)?.stack)
    return workspace_error_response(error)
  }

}

/**
 * @description POST /api/v3/collaboration/invitations/:token accepts a matching email invitation once.
 * @param {NextRequest} req
 * @param {{ token: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_collaboration_invitation_accept(

  req   : NextRequest,
  params: { token: string },

): Promise<NextResponse> {

  try {
    const actor_id = await verify_cookie(req)
    if (!actor_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })

    const actor = await accounts.account_by_id(actor_id)
    if (!actor?.email || actor.email_verified !== true) {
      return NextResponse.json(models.err_response('A verified account email is required', 'EMAIL_REQUIRED'), { status: 403 })
    }

    const membership = await workspaces.workspace_invitation_accept(
      hash_workspace_invitation_token(params.token),
      actor.id,
      actor.email,
    )

    const response = NextResponse.json(models.ok_response({ owner_id: membership.owner_id }))
    response.cookies.set('__atmc__workspace__', membership.owner_id, {
      httpOnly: true,
      sameSite: 'strict',
      secure  : process.env.NODE_ENV === 'production',
      path    : '/',
      maxAge  : 30 * 24 * 60 * 60,
    })
    return response
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description DELETE /api/v3/collaboration/invitations/:token declines a matching email invitation.
 *   frees the reserved seat. only the recipient (matching account email) can decline.
 * @param {NextRequest} req
 * @param {{ token: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_collaboration_invitation_decline(

  req   : NextRequest,
  params: { token: string },

): Promise<NextResponse> {

  try {
    const actor_id = await verify_cookie(req)
    if (!actor_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })

    const actor = await accounts.account_by_id(actor_id)
    if (!actor?.email) {
      return NextResponse.json(models.err_response('A verified account email is required', 'EMAIL_REQUIRED'), { status: 403 })
    }

    const declined = await workspaces.workspace_invitation_decline(
      hash_workspace_invitation_token(params.token),
      actor.id,
      actor.email,
    )
    if (!declined) {
      return NextResponse.json(models.err_response('This invitation can no longer be declined', 'NOT_FOUND'), { status: 404 })
    }
    return NextResponse.json(models.msg_response('Invitation declined'))
  } catch (error) {
    return workspace_error_response(error)
  }

}
