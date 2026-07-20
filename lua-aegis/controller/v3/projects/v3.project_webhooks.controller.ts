import { NextRequest, NextResponse }      from 'next/server'
import { z }                              from 'zod'
import { accept_either_auth }             from '@core/security/accept_either_auth'
import * as projects                      from '@core/database/dal/projects'
import * as account_registry              from '@core/database/dal/account_registry'
import * as plan_enforcement              from '@core/security/plan_enforcement'
import { is_at_least }                    from '@/lib/plan_limits'
import * as models                        from '@/models'
import { __default_settings }             from '@/models/db'
import { encrypt_webhook, decrypt_webhook } from '@core/crypto/webhook_cipher'

// - GET / PATCH /api/v3/projects/{uuid}/webhooks                                                    - \\
// - carves the three webhook URL fields out of project.settings and exposes them as a dedicated      - \\
// -  resource. the spec wants these out of /accounts/.../details (sensitive — webhooks may include    - \\
// -  bot tokens) and surfaced through their own endpoint.                                              - \\
// - storage stays the same: the underlying columns in projects.settings are exec_logs_wh /             - \\
// -  alert_logs_wh / deploy_logs_wh. just the API surface changes.                                      - \\

const __url_or_empty = z.union([z.string().url().max(2000), z.literal('')])

const __patch_schema = z.object({
  exec_logs_wh   : __url_or_empty.optional(),
  alert_logs_wh  : __url_or_empty.optional(),
  deploy_logs_wh : __url_or_empty.optional(),
})

// - webhook URLs are bearer secrets: a Discord webhook URL lets anyone who holds it post to the    - \\
// -  channel. only the dashboard owner (cookie auth) gets the raw value back for the settings form; - \\
// -  api_key (bearer) callers get null. the bot never reads these back — event forwarding runs      - \\
// -  server-side off project.settings, so redacting here leaks nothing a client actually needs.     - \\
function __webhook_view(via: 'bearer' | 'cookie', url: string | null | undefined): string | null {

  return via === 'cookie' ? decrypt_webhook(url) : null

}

/**
 * @description GET /api/v3/projects/:project_uuid/webhooks — return the three webhook URLs.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_webhooks_get(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'webhooks_get', { permission: 'integrations_view', project_id: params.project_uuid })
  if (!gate.ok) return gate.response
  const { account_id, hdrs, via } = gate

  const project = await projects.project_by_id(params.project_uuid, account_id).catch(() => null)
  if (!project) {
    return NextResponse.json(
      models.err_response('Project not found', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __s = project.settings ?? __default_settings

  return NextResponse.json(
    models.ok_response({
      project_id    : project.id,
      exec_logs_wh  : __webhook_view(via, __s.exec_logs_wh),
      alert_logs_wh : __webhook_view(via, __s.alert_logs_wh),
      deploy_logs_wh: __webhook_view(via, __s.deploy_logs_wh),
    }),
    { status: 200, headers: hdrs },
  )

}

/**
 * @description PATCH /api/v3/projects/:project_uuid/webhooks — update one or more webhook URLs.
 *   pass empty string to clear a slot. omit a field to leave it unchanged.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_webhooks_patch(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'webhooks_patch', { permission: 'integrations_manage', project_id: params.project_uuid })
  if (!gate.ok) return gate.response
  const { account_id, hdrs, via } = gate

  const project = await projects.project_by_id(params.project_uuid, account_id).catch(() => null)
  if (!project) {
    return NextResponse.json(
      models.err_response('Project not found', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __patch_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - plan gate: webhook integrations require Starter or higher. only gate when the user is actually  - \\
  // - SETTING a non-empty URL (clearing a slot with empty string stays allowed even on free, so a    - \\
  // - downgraded user can still scrub stale URLs).                                                     - \\
  const __setting_any_url =
    (parsed.data.exec_logs_wh   !== undefined && parsed.data.exec_logs_wh   !== '') ||
    (parsed.data.alert_logs_wh  !== undefined && parsed.data.alert_logs_wh  !== '') ||
    (parsed.data.deploy_logs_wh !== undefined && parsed.data.deploy_logs_wh !== '')
  if (__setting_any_url) {
    const __plan = (await account_registry.registry_by_uuid(account_id))?.plan ?? 'free'
    if (!is_at_least(__plan, 'starter')) {
      return plan_enforcement.plan_limit_response(
        'Webhook integrations require a Starter plan or higher. Upgrade to unlock log forwarding.',
        hdrs,
      )
    }
  }

  const __current = { ...__default_settings, ...(project.settings ?? {}) }
  const __next    = {
    ...__current,
    ...(parsed.data.exec_logs_wh   !== undefined ? { exec_logs_wh  : parsed.data.exec_logs_wh   ? encrypt_webhook(parsed.data.exec_logs_wh)   : null } : {}),
    ...(parsed.data.alert_logs_wh  !== undefined ? { alert_logs_wh : parsed.data.alert_logs_wh  ? encrypt_webhook(parsed.data.alert_logs_wh)  : null } : {}),
    ...(parsed.data.deploy_logs_wh !== undefined ? { deploy_logs_wh: parsed.data.deploy_logs_wh ? encrypt_webhook(parsed.data.deploy_logs_wh) : null } : {}),
  }

  try {
    await projects.project_update(project.id, account_id, { settings: __next })
  } catch (e) {
    console.log('[ - WEBHOOKS_PATCH - ]', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to update webhooks', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(
    models.ok_response({
      project_id    : project.id,
      exec_logs_wh  : __webhook_view(via, __next.exec_logs_wh),
      alert_logs_wh : __webhook_view(via, __next.alert_logs_wh),
      deploy_logs_wh: __webhook_view(via, __next.deploy_logs_wh),
    }),
    { status: 200, headers: hdrs },
  )

}
