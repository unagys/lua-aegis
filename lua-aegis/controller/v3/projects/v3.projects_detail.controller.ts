import { NextRequest, NextResponse }      from 'next/server'
import * as rate_limit                    from '@core/security/rateLimit'
import * as middleware                    from '@core/security/requestGuard'
import * as models                        from '@/models'
import { __rl_api_public }               from '@/lib/constants'
import { clamp_int4 }                     from '@/lib/int4'
import { encrypt_webhook, decrypt_webhook } from '@core/crypto/webhook_cipher'
import * as projects                      from '@core/database/dal/projects'
import { weave_enabled, weave_local_uw_enabled } from '@core/loader/weave_flag'
import { __invalidate_owner_project_caches } from '@/controller/v3/projects/v3.projects.controller'
import { __default_settings }            from '@/models/db'
import type { account_project }          from '@/models'
import type { project_settings }         from '@/models/db'
import { is_valid_discord_webhook }       from '@core/webhooks/discord_exec_webhook'
import { require_project_permission,
         workspace_has_permission }       from '@core/security/workspace_access'
import { workspace_error_response }       from '@/controller/v3/workspaces/v3.workspace_helpers'
import { record_workspace_activity }       from '@core/database/dal/workspace_activity'

// - reject any non-Discord / non-empty webhook URL at save time (defense in depth vs SSRF). - \\
// - LOG-POISONING NOTE: SSRF is closed (host allowlist + redirect:'manual' on the fetch call), - \\
// - but pasting a leaked webhook URL belonging to an unrelated Discord server still works at the - \\
// - protocol level — server happily POSTs every execution log there. we cannot verify guild       - \\
// - ownership without the bot token + the user explicitly authorizing that bot in their guild.    - \\
// - the dashboard surface MUST display a clear warning ("only paste webhooks from servers YOU     - \\
// - own — execution logs include HWID/IP hashes and key prefixes") next to the input. tracked     - \\
// - here so future maintainers don't re-add SSRF assumptions thinking the value is owner-trusted.  - \\
// -                                                                                                - \\
// - returns a result type so the caller can distinguish a clean accept ('use this value') from a   - \\
// - rejection ('client sent garbage'). previously this function silently fell back to the existing - \\
// - stored value when validation failed, which meant the PATCH endpoint returned 200 + 'updated'    - \\
// - even though the new webhook URL was dropped — visitors couldn't tell their save didn't take.    - \\
type __wh_result =
  | { ok: true;  value: string | null }
  | { ok: false; error: string }

function __sanitize_wh(value: unknown, current: string | null): __wh_result {
  if (typeof value !== 'string')          return { ok: true, value: current }
  const trimmed = value.trim()
  if (trimmed === '')                     return { ok: true, value: null }
  if (!is_valid_discord_webhook(trimmed)) {
    return { ok: false, error: 'Must be a Discord webhook URL (https://discord.com/api/webhooks/<id>/<token>)' }
  }
  return { ok: true, value: trimmed }
}

// !!! GET single project !!! \\

/**
 * @description GET /api/v3/projects/:uuid — get a single project with settings + scripts
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { project: account_project } | 401 | 403 | 404 | 429
 */
export async function handle_get_project(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`project_get:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let access
  try {
    access = await require_project_permission(req, params.project_uuid, 'projects_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const row = access.project

  const s = row.settings ?? __default_settings

  const project: account_project = {
    uuid          : row.id,
    name          : row.name,
    desc          : row.description ?? '',
    created_at_unx: Math.floor(new Date(row.created_at).getTime() / 1000),
    settings      : {
      instance_limit        : s.instance_limit         ?? 10,
      rbx_account_limit     : s.rbx_account_limit      ?? 10,
      hwid_reset_cd         : s.hwid_reset_cd_h        ?? 24,
      allow_hwid_reset      : s.allow_hwid_reset       ?? true,
      allow_hwid_cloned_keys: s.allow_hwid_cloned_keys ?? false,
      allow_multiple_keys   : s.allow_multiple_keys    ?? false,
      hwidless              : s.hwidless               ?? false,
      delete_expired_keys   : s.delete_expired_keys    ?? false,
      exec_logs_wh          : decrypt_webhook(s.exec_logs_wh)   ?? '',
      alert_logs_wh         : decrypt_webhook(s.alert_logs_wh)  ?? '',
      on_deploy_logs_wh     : decrypt_webhook(s.deploy_logs_wh) ?? '',
    },
    scripts: (row.scripts ?? []).map(sc => ({
      uuid                : sc.id,
      name                : sc.name,
      version             : sc.version,
      freeforall          : sc.ffa_mode,
      devconsoles         : sc.dev_consoles,
      heartbeat           : sc.heartbeat,
      fastmode            : sc.fast_mode,
      script_enabled      : sc.status === 'active',
      hardened            : (sc.obf_format ?? 1) >= 2,
      // - flag "Need Update" only when re-obfuscating NOW would actually harden the artifact.       - \\
      // - gate each requirement by its OWN live flag — else a script freshly woven under the        - \\
      // - current config (weave on, local-uw canary off) is wrongly flagged with no way to clear.   - \\
      needs_update        : (weave_enabled() && !(sc.obf_weave ?? false)) || (weave_local_uw_enabled() && !(sc.weave_local_uw ?? false)),
      last_edit_un        : Math.floor(new Date(sc.updated_at).getTime() / 1000),
      created_at_unx      : Math.floor(new Date(sc.created_at).getTime() / 1000),
      auto_security_update: sc.auto_sec_update,
    })),
  }

  return NextResponse.json(models.ok_response({ project }), { headers: hdrs })

}

// !!! DELETE project !!! \\

/**
 * @description DELETE /api/v3/projects/:uuid — delete a project and all its data
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { ok: true } | 401 | 404 | 429
 */
export async function handle_delete_project(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`project_delete:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let access
  try {
    access = await require_project_permission(req, params.project_uuid, 'projects_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }

  await projects.project_delete(params.project_uuid, access.context.owner_id)
  await __invalidate_owner_project_caches(access.context.owner_id)

  if (!access.context.is_owner) {
    record_workspace_activity({
      owner_id    : access.context.owner_id,
      actor_id    : access.context.actor_id,
      action      : 'project.deleted',
      target_type : 'project',
      target_label: access.project.name,
      metadata    : { project_id: params.project_uuid },
    })
  }

  return NextResponse.json(models.msg_response('Project deleted!'), { headers: hdrs })

}

// !!! PATCH project (name + desc + settings) !!! \\

/**
 * @description PATCH /api/v3/projects/:uuid — update project name, description and all settings
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { ok: true } | 400 | 401 | 404 | 429
 */
export async function handle_patch_project(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`project_patch:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true, max_body_kb: 32 })
  if (!guard.ok) {
    return NextResponse.json(models.err_response('Bad request', guard.error), { status: 400, headers: hdrs })
  }

  let access
  try {
    access = await require_project_permission(req, params.project_uuid, 'projects_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const existing = access.project

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - update project row (only if name/desc provided) - \\
  const name = typeof body.name === 'string' ? body.name.trim() : null
  const desc = typeof body.description === 'string' ? body.description.trim() : null
  const __touches_integrations = ['exec_logs_wh', 'alert_logs_wh', 'deploy_logs_wh'].some(field => field in body)
  if (__touches_integrations && !workspace_has_permission(access.context, 'integrations_manage')) {
    return NextResponse.json(models.err_response('You do not have permission to manage integrations', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // - validate webhook fields first so a bad URL surfaces as 422 (with the offending field's UI    - \\
  // - label) instead of silently falling back to the previous stored value. each error string maps - \\
  // - to the matching input on the project page so the toast points the user at the right field.   - \\
  const cur        = existing.settings ?? __default_settings
  const __exec_r   = __sanitize_wh(body.exec_logs_wh,   decrypt_webhook(cur.exec_logs_wh))
  const __alert_r  = __sanitize_wh(body.alert_logs_wh,  decrypt_webhook(cur.alert_logs_wh))
  const __deploy_r = __sanitize_wh(body.deploy_logs_wh, decrypt_webhook(cur.deploy_logs_wh))

  if (!__exec_r.ok) {
    return NextResponse.json(
      models.err_response(`Execution Logs Webhook: ${__exec_r.error}`, 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }
  if (!__alert_r.ok) {
    return NextResponse.json(
      models.err_response(`Alert Logs Webhook: ${__alert_r.error}`, 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }
  if (!__deploy_r.ok) {
    return NextResponse.json(
      models.err_response(`Script Deploy Webhook: ${__deploy_r.error}`, 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }

  // - merge incoming settings fields with existing settings - \\
  const merged: project_settings = {
    instance_limit        : typeof body.instance_limit         === 'number'  ? clamp_int4(body.instance_limit)    : cur.instance_limit,
    rbx_account_limit     : typeof body.rbx_account_limit      === 'number'  ? clamp_int4(body.rbx_account_limit) : cur.rbx_account_limit,
    hwid_reset_cd_h       : typeof body.hwid_reset_cd_h        === 'number'  ? body.hwid_reset_cd_h        : cur.hwid_reset_cd_h,
    allow_hwid_reset      : typeof body.allow_hwid_reset       === 'boolean' ? body.allow_hwid_reset       : cur.allow_hwid_reset,
    allow_hwid_cloned_keys: typeof body.allow_hwid_cloned_keys === 'boolean' ? body.allow_hwid_cloned_keys : cur.allow_hwid_cloned_keys,
    allow_multiple_keys   : typeof body.allow_multiple_keys    === 'boolean' ? body.allow_multiple_keys    : (cur.allow_multiple_keys ?? false),
    hwidless              : typeof body.hwidless               === 'boolean' ? body.hwidless               : cur.hwidless,
    delete_expired_keys   : typeof body.delete_expired_keys    === 'boolean' ? body.delete_expired_keys    : (cur.delete_expired_keys ?? false),
    exec_logs_wh          : __exec_r.value   ? encrypt_webhook(__exec_r.value)   : null,
    alert_logs_wh         : __alert_r.value  ? encrypt_webhook(__alert_r.value)  : null,
    deploy_logs_wh        : __deploy_r.value ? encrypt_webhook(__deploy_r.value) : null,
  }

  await projects.project_update(params.project_uuid, access.context.owner_id, {
    ...(name !== null ? { name }                    : {}),
    ...(desc !== null ? { description: desc || null } : {}),
    settings: merged,
  })
  await __invalidate_owner_project_caches(access.context.owner_id)

  return NextResponse.json(models.msg_response('Project updated'), { headers: hdrs })

}
