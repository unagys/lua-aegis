import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as accounts                             from '@core/database/dal/accounts'
import * as workspaces                           from '@core/database/dal/workspaces'
import { verify_cookie }                         from '@core/security/cookie_session'
import { resolve_workspace_context }             from '@core/security/workspace_access'
import { workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'
import { workspace_home_path }                   from '@/lib/workspace_permissions'
import type { workspace_context }                from '@/models'

/**
 * @description GET /api/v3/workspaces returns selectable workspaces and the active context.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspaces(req: NextRequest): Promise<NextResponse> {

  try {
    const actor_id = await verify_cookie(req)
    if (!actor_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })

    const actor = await accounts.account_by_id(actor_id)
    if (!actor || actor.status !== 'active') {
      return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
    }

    const [items, active] = await Promise.all([
      workspaces.workspaces_for_actor(actor),
      resolve_workspace_context(req),
    ])

    const response = NextResponse.json(models.ok_response({ workspaces: items, active }))
    if (req.cookies.get('__atmc__workspace__')?.value !== active.owner_id) {
      response.cookies.set('__atmc__workspace__', active.owner_id, {
        httpOnly: true,
        sameSite: 'strict',
        secure  : process.env.NODE_ENV === 'production',
        path    : '/',
        maxAge  : 30 * 24 * 60 * 60,
      })
    }
    return response
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description POST /api/v3/workspaces/active selects one accessible workspace in an HttpOnly cookie.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_active(req: NextRequest): Promise<NextResponse> {

  try {
    const actor_id = await verify_cookie(req)
    if (!actor_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })

    const actor = await accounts.account_by_id(actor_id)
    if (!actor || actor.status !== 'active') {
      return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
    }

    const body     = await req.json().catch(() => null) as Record<string, unknown> | null
    const owner_id = typeof body?.owner_id === 'string' ? body.owner_id : ''
    if (!/^[0-9a-f-]{36}$/i.test(owner_id)) {
      return NextResponse.json(models.err_response('A valid workspace owner is required', 'VALIDATION'), { status: 400 })
    }

    let selected: workspace_context
    if (owner_id !== actor_id) {
      const [owner, membership] = await Promise.all([
        accounts.account_by_id(owner_id),
        workspaces.workspace_membership_for(owner_id, actor_id),
      ])
      if (!owner || owner.status !== 'active' || !membership) {
        return NextResponse.json(models.err_response('Workspace not found', 'NOT_FOUND'), { status: 404 })
      }
      selected = await workspaces.build_workspace_context(actor, owner, membership)
    } else {
      selected = await workspaces.build_workspace_context(actor, actor, null)
    }

    const response = NextResponse.json(models.ok_response({
      active     : selected,
      redirect_to: workspace_home_path(selected.is_owner, selected.permissions),
    }))
    response.cookies.set('__atmc__workspace__', owner_id, {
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
