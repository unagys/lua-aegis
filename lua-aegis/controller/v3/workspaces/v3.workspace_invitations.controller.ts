import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as accounts                             from '@core/database/dal/accounts'
import * as workspaces                           from '@core/database/dal/workspaces'
import { plan_collaborators_cap }                from '@/lib/plan_limits'
import { require_workspace_owner }               from '@core/security/workspace_access'
import { create_workspace_invitation_token,
         hash_workspace_invitation_token }       from '@core/security/workspace_invitation'
import { send_workspace_invitation_email }       from '@core/integrations/email/resend'
import { parse_workspace_access_input,
         workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'
import * as rate_limit                           from '@core/security/rateLimit'

const __invitation_ttl_ms = 7 * 24 * 60 * 60 * 1000
const __invitation_rate   = { window_ms: 60_000, max: 10 }

function __invitation_rate_response(owner_id: string): NextResponse | null {
  const result = rate_limit.check_rate_limit(`workspace:invitation:${owner_id}`, __invitation_rate.window_ms, __invitation_rate.max)
  if (result.allowed) return null
  return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
}

/**
 * @description GET /api/v3/workspaces/invitations lists owner invitation state.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_invitations(req: NextRequest): Promise<NextResponse> {

  try {
    const context     = await require_workspace_owner(req)
    const invitations = await workspaces.workspace_invitations_list(context.owner_id)
    return NextResponse.json(models.ok_response({ invitations }))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description POST /api/v3/workspaces/invitations reserves a seat and sends a single-use link.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_invitation_create(req: NextRequest): Promise<NextResponse> {

  try {
    const context = await require_workspace_owner(req)
    const limited = __invitation_rate_response(context.owner_id)
    if (limited) return limited
    const body     = await req.json().catch(() => null) as Record<string, unknown> | null
    const email    = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const name     = typeof body?.name  === 'string' ? body.name.trim().slice(0, 40)   : ''
    const access   = body ? parse_workspace_access_input(body) : null

    if (!access || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return NextResponse.json(models.err_response('A valid email, permission set, and scope are required', 'VALIDATION'), { status: 400 })
    }

    const existing = await accounts.account_by_email(email)
    if (existing?.id === context.owner_id) {
      return NextResponse.json(models.err_response('The workspace owner does not need an invitation', 'CONFLICT'), { status: 409 })
    }
    if (existing && await workspaces.workspace_membership_for(context.owner_id, existing.id)) {
      return NextResponse.json(models.err_response('This account is already a workspace member', 'CONFLICT'), { status: 409 })
    }

    const token      = create_workspace_invitation_token()
    const token_hash = hash_workspace_invitation_token(token)
    const expires_at = new Date(Date.now() + __invitation_ttl_ms).toISOString()
    const invitation = await workspaces.workspace_invitation_reserve({
      owner_id   : context.owner_id,
      invited_by : context.actor_id,
      email,
      token_hash,
      expires_at,
      seat_cap   : plan_collaborators_cap(context.plan),
      ...access,
    })

    // - owner-assigned display name → stored on the invitation, applied to the membership on accept. - \\
    if (name) {
      await workspaces.workspace_invitation_set_display_name(context.owner_id, invitation.id, name).catch(() => {})
    }

    const email_sent = await send_workspace_invitation_email(email, context.owner_name, token)
    return NextResponse.json(models.ok_response({
      invitation_id: invitation.id,
      expires_at,
      email_sent,
    }), { status: 201 })
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description POST /api/v3/workspaces/invitations/:id/resend rotates the token and extends expiry.
 * @param {NextRequest} req
 * @param {{ invitation_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_invitation_resend(

  req   : NextRequest,
  params: { invitation_id: string },

): Promise<NextResponse> {

  try {
    const context    = await require_workspace_owner(req)
    const limited    = __invitation_rate_response(context.owner_id)
    if (limited) return limited
    const token      = create_workspace_invitation_token()
    const token_hash = hash_workspace_invitation_token(token)
    const expires_at = new Date(Date.now() + __invitation_ttl_ms).toISOString()
    const invitation = await workspaces.workspace_invitation_resend(
      context.owner_id,
      params.invitation_id,
      token_hash,
      expires_at,
      plan_collaborators_cap(context.plan),
    )
    if (!invitation) return NextResponse.json(models.err_response('Invitation not found', 'NOT_FOUND'), { status: 404 })

    const email_sent = await send_workspace_invitation_email(invitation.email, context.owner_name, token)
    return NextResponse.json(models.ok_response({ expires_at, email_sent }))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description DELETE /api/v3/workspaces/invitations/:id revokes a pending invitation.
 * @param {NextRequest} req
 * @param {{ invitation_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_invitation_delete(

  req   : NextRequest,
  params: { invitation_id: string },

): Promise<NextResponse> {

  try {
    const context = await require_workspace_owner(req)
    const revoked = await workspaces.workspace_invitation_revoke(context.owner_id, params.invitation_id)
    if (!revoked) return NextResponse.json(models.err_response('Invitation not found', 'NOT_FOUND'), { status: 404 })
    return NextResponse.json(models.msg_response('Invitation revoked'))
  } catch (error) {
    return workspace_error_response(error)
  }

}
