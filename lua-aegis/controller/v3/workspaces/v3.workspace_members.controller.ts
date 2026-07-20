import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as workspaces                           from '@core/database/dal/workspaces'
import { plan_collaborators_cap }                from '@/lib/plan_limits'
import { require_workspace_owner }               from '@core/security/workspace_access'
import { parse_workspace_access_input,
         workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'

/**
 * @description GET /api/v3/workspaces/members returns owner-only member and seat state.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_members(req: NextRequest): Promise<NextResponse> {

  try {
    const context = await require_workspace_owner(req)
    const cap     = plan_collaborators_cap(context.plan)
    const [members, seats] = await Promise.all([
      workspaces.workspace_members_list(context.owner_id),
      workspaces.workspace_seat_usage(context.owner_id, cap),
    ])
    return NextResponse.json(models.ok_response({ members, seats }))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description PATCH /api/v3/workspaces/members/:id updates owner-controlled access immediately.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_update(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context = await require_workspace_owner(req)
    const body     = await req.json().catch(() => null) as Record<string, unknown> | null
    const access   = body ? parse_workspace_access_input(body) : null
    if (!access) return NextResponse.json(models.err_response('Invalid permission or scope configuration', 'VALIDATION'), { status: 400 })

    await workspaces.workspace_membership_update({
      owner_id     : context.owner_id,
      membership_id: params.membership_id,
      ...access,
    })
    return NextResponse.json(models.msg_response('Member access updated'))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description DELETE /api/v3/workspaces/members/:id revokes a collaborator immediately.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_delete(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context = await require_workspace_owner(req)
    const revoked = await workspaces.workspace_membership_revoke(context.owner_id, params.membership_id)
    if (!revoked) return NextResponse.json(models.err_response('Member not found', 'NOT_FOUND'), { status: 404 })
    return NextResponse.json(models.msg_response('Member access revoked'))
  } catch (error) {
    return workspace_error_response(error)
  }

}
