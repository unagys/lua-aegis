import { NextRequest, NextResponse } from 'next/server'
import { z }                         from 'zod'
import * as jose                     from 'jose'
import * as middleware               from '@core/security/requestGuard'
import * as rate_limit               from '@core/security/rateLimit'
import * as models                   from '@/models'
import * as audit                    from '@core/logger/audit'
import * as hash                     from '@core/crypto/hash'
import * as users_dal                from '@core/database/dal/users'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as projects_dal             from '@core/database/dal/projects'
import * as unused_keys              from '@core/database/dal/unused_keys'
import * as active_session_policy    from '@core/security/active_session_policy'
import * as active_session_terminal  from '@core/security/active_session_terminal'
import { __key_pattern }             from '@/lib/constants'
import * as env                      from '@/lib/env'
import { require_workspace_permission } from '@core/security/workspace_access'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'
import type { workspace_context }       from '@/models'

const __schema = z.object({
  key   : z.string().regex(__key_pattern),
  reason: z.string().max(256).optional(),
})

const __rl = { window_ms: 60_000, max: 30 }

/**
 * @description POST /api/v3/keys/revoke — revoke a license key (Discord bot integration)
 *   - if key is in `unused_keys` (never claimed) → delete the row
 *   - if key is in `users` (already claimed) → set status='banned' with reason
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { revoked: 'unused'|'user'|'not_found' } | 4xx
 */
export async function handle_keys_revoke(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`revoke:${ip}`, __rl.window_ms, __rl.max)
  const hdrs = rate_limit.rate_limit_headers(__rl.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { key, reason } = parsed.data
  const ip_hash         = await hash.hash_ip(ip, env.req_secret('SCRIPT_HMAC_SECRET', 'dev-hmac-secret'))

  // - resolve caller identity. previously this route had NO authn at all — any logged-in user    - \\
  // - (or unauthenticated request entirely) could ban/delete any key in any project. require a   - \\
  // - verified session cookie OR Bearer session-JWT, then enforce ownership via project_by_id.   - \\
  let owner_id: string | null = null
  let workspace: workspace_context | null = null
  const __cookie_token = req.cookies.get('__atmc__sess__')?.value
  const __bearer_token = req.headers.get('authorization')?.replace('Bearer ', '').trim()
  const __jwt_token    = __cookie_token ? null : __bearer_token
  if (__cookie_token) {
    try {
      workspace = await require_workspace_permission(req, 'keys_manage')
      owner_id  = workspace.owner_id
    } catch (error) {
      return workspace_error_response(error, hdrs)
    }
  }
  if (__jwt_token) {
    try {
      const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
      const { payload } = await jose.jwtVerify(__jwt_token, secret, { algorithms: ['HS256'] })
      owner_id          = typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
    } catch { owner_id = null }
  }
  if (!owner_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const __project_allowed = async (project_id: string): Promise<boolean> => {
    if (workspace) return workspace.scope_type === 'account' || workspace.project_ids.includes(project_id)
    return Boolean(await projects_dal.project_by_id(project_id, owner_id!).catch(() => null))
  }

  // - 1. try unused_keys (PK lookup) — verify caller owns the project. - \\
  const unclaimed = await unused_keys.unused_get_by_value(key).catch(() => null)
  if (unclaimed) {
    const __owned = await __project_allowed(unclaimed.project_id)
    if (!__owned) {
      // - return uniform not_found shape so attacker can't enumerate cross-tenant keys via this surface. - \\
      audit.audit_log({
        event   : 'key.revoke',
        ip_hash,
        metadata: { result: 'not_owned', key_prefix: key.slice(0, 10), project_id: unclaimed.project_id, owner_id, reason },
      })
      return NextResponse.json(models.ok_response({ revoked: 'not_found' }), { status: 200, headers: hdrs })
    }
    await unused_keys.unused_delete(key).catch(() => {})
    audit.audit_log({
      event   : 'key.revoke',
      ip_hash,
      metadata: { source: 'unused_keys', key_prefix: key.slice(0, 10), project_id: unclaimed.project_id, owner_id, reason },
    })
    return NextResponse.json(models.ok_response({ revoked: 'unused' }), { status: 200, headers: hdrs })
  }

  // - 2. try claimed users (global lookup) — verify caller owns the project. - \\
  const u = await users_dal.user_by_key_global(key).catch(() => null)
  if (u) {
    const __owned = await __project_allowed(u.project_id)
    if (!__owned) {
      audit.audit_log({
        event   : 'key.revoke',
        ip_hash,
        metadata: { result: 'not_owned', user_id: u.id, project_id: u.project_id, owner_id, reason },
      })
      return NextResponse.json(models.ok_response({ revoked: 'not_found' }), { status: 200, headers: hdrs })
    }
    try {
      await users_dal.user_ban({
        user_id   : u.id,
        ban_reason: reason ?? 'Revoked',
        ban_until : null,                        // - permanent - \\
      })
    } catch (error) {
      console.log('[ - KEY_REVOKE - ] user_ban failed:', (error as Error).message)
      return NextResponse.json(models.err_response('Failed to revoke key', 'INTERNAL'), { status: 500, headers: hdrs })
    }
    try {
      if (active_session_policy.get_active_session_policy_mode() === 'on') {
        const [targets] = await Promise.all([
          sessions_dal.sessions_policy_targets_by_user(u.id, u.project_id),
          sessions_dal.sessions_force_expire_by_users([u.id], u.project_id, 'v8'),
        ])
        await active_session_terminal.dispatch_active_session_terminal({
          project_id: u.project_id,
          policy    : active_session_policy.administrative_active_session_policy('user_banned'),
          targets,
        })
      } else {
        await sessions_dal.sessions_force_expire_by_users([u.id], u.project_id)
      }
    } catch (error) {
      console.log('[ - KEY_REVOKE - ] active-session sweep failed:', (error as Error).message)
      audit.audit_log({
        event   : 'anomaly.detected',
        metadata: {
          result    : 'key_revoke_active_session_sweep_failed',
          user_id   : u.id,
          project_id: u.project_id,
        },
      })
    }
    audit.audit_log({
      event   : 'key.revoke',
      ip_hash,
      metadata: { source: 'users', user_id: u.id, project_id: u.project_id, owner_id, reason },
    })
    return NextResponse.json(models.ok_response({ revoked: 'user' }), { status: 200, headers: hdrs })
  }

  audit.audit_log({
    event   : 'key.revoke',
    ip_hash,
    metadata: { result: 'not_found', key_prefix: key.slice(0, 10), owner_id, reason },
  })
  return NextResponse.json(models.ok_response({ revoked: 'not_found' }), { status: 200, headers: hdrs })

}
