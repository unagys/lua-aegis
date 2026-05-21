import { NextRequest, NextResponse }  from 'next/server'
import { z }                          from 'zod'
import { api_key_gate }               from '@core/security/apiKeyAuth'
import * as middleware                from '@core/security/requestGuard'
import * as projects                  from '@core/database/dal/projects'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as outbound                  from '@core/database/dal/outbound_messages'
import * as audit                     from '@core/logger/audit'
import * as models                    from '@/models'
import type { account_record }        from '@core/database/dal/accounts'
import type { project_with_scripts }  from '@core/database/dal/projects'

// - bot-facing session endpoints — shutdown / toast-message a single running script session. - \\
// - all routes auth via bearer api_key + verify project ownership.                            - \\

// !!! SHARED HELPERS !!! \\

interface __ctx_ok {
  ok      : true
  account : account_record
  project : project_with_scripts
  hdrs    : Record<string, string>
}

interface __ctx_err {
  ok      : false
  response: NextResponse
}

async function __bot_gate(

  req         : NextRequest,
  project_uuid: string,
  bucket      : string,

): Promise<__ctx_ok | __ctx_err> {

  const gate = await api_key_gate(req, bucket)
  if (!gate.ok) return gate
  const { account, hdrs } = gate

  const project = await projects.project_by_id(project_uuid, account.id).catch(() => null)
  if (!project) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Project not found', 'NOT_FOUND'),
        { status: 404, headers: hdrs },
      ),
    }
  }

  return { ok: true, account, project, hdrs }

}

// !!! 1. SHUTDOWN A SESSION !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/sessions/:session_id/shutdown
 *   force-expire a session — next heartbeat returns 401 and the loader self-terminates.
 *   scoped by project_id for ownership.
 * @param {NextRequest} req
 * @param {{ project_uuid: string, session_id: string }} params
 * @returns {Promise<NextResponse>} 200 { shutdown } | 404 | 4xx
 */
export async function handle_bot_session_shutdown(
  req   : NextRequest,
  params: { project_uuid: string; session_id: string },
): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'bot_session_shutdown')
  if (!ctx.ok) return ctx.response
  const { account, project, hdrs } = ctx

  let __ok: boolean
  try {
    __ok = await sessions_dal.session_force_expire(params.session_id, project.id)
  } catch (e) {
    console.log('[ - BOT_SESSION_SHUTDOWN - ] update failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to shutdown session', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (!__ok) {
    return NextResponse.json(
      models.err_response('Session not found or already inactive', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  audit.audit_log({
    event   : 'auth.logout',
    metadata: { mode: 'bot_session_shutdown', project_id: project.id, session_id: params.session_id, owner_id: account.id },
  })

  return NextResponse.json(
    models.ok_response({ shutdown: true }),
    { status: 200, headers: hdrs },
  )

}

// !!! 2. TOAST MESSAGE TO SESSION !!! \\

const __message_schema = z.object({
  payload: z.string().min(1).max(256),
})

/**
 * @description POST /api/v3/projects/:project_uuid/sessions/:session_id/message
 *   enqueues a toast message. delivered on the next heartbeat (within ~20s by default).
 *   scoped by project_id for ownership.
 * @param {NextRequest} req
 * @param {{ project_uuid: string, session_id: string }} params
 * @returns {Promise<NextResponse>} 200 { queued } | 404 | 4xx
 */
export async function handle_bot_session_message(
  req   : NextRequest,
  params: { project_uuid: string; session_id: string },
): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'bot_session_message')
  if (!ctx.ok) return ctx.response
  const { account, project, hdrs } = ctx

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __message_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const session = await sessions_dal.session_get_in_project(params.session_id, project.id).catch(() => null)
  if (!session) {
    return NextResponse.json(
      models.err_response('Session not found', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  try {
    await outbound.outbound_enqueue({
      session_id : params.session_id,
      project_id : project.id,
      user_id    : session.user_id ?? null,
      payload    : parsed.data.payload,
    })
  } catch (e) {
    console.log('[ - BOT_SESSION_MESSAGE - ] enqueue failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to queue message', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(
    models.ok_response({ queued: true, owner_id: account.id }),
    { status: 200, headers: hdrs },
  )

}
