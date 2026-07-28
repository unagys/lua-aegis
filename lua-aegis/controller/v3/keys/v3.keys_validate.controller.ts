import { NextRequest, NextResponse } from 'next/server'
import { z }                         from 'zod'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import { consume_nonce }             from '@core/security/nonce_store'
import * as models                   from '@/models'
import * as audit                    from '@core/logger/audit'
import * as hash                     from '@core/crypto/hash'
import * as users_dal                from '@core/database/dal/users'
import * as activity_dal             from '@core/database/dal/activity'
import { resolve_key }               from '@core/auth/key_resolver'
import { __rl_execute,
         __rl_execute_script,
         __rl_execute_key,
         __key_pattern }             from '@/lib/constants'
import * as env                      from '@/lib/env'

const __schema = z.object({
  key       : z.string().regex(__key_pattern),
  script_id : z.string().uuid(),
  hwid      : z.string().min(4).max(128),
  nonce     : z.string().min(16).max(128),
})

/**
 * @description POST /api/v3/keys/validate — validate a key + HWID pair
 *   called by the Lua loader on every execution. enforces:
 *   - key exists for the given script
 *   - status is active (rejects expired / banned / paused)
 *   - expires_at not passed
 *   - ban window not active
 *   - hwid binding: if bound, must match; if unbound, this call binds it
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { valid, script_url } | 4xx
 */
export async function handle_keys_validate(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(rate_limit.rl_key_ip('validate', ip), __rl_execute.window_ms, __rl_execute.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_execute.max, rl.remaining, rl.reset_ms)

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
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { key, script_id, hwid, nonce } = parsed.data

  // - secondary rate buckets stack with the per-IP bucket above. catches enumeration / brute force - \\
  // - that uses rotating IPs to bypass the per-IP cap. payload is already shape-validated here so   - \\
  // - no extra check is needed.                                                                      - \\
  const __scr_rl = rate_limit.check_rate_limit(rate_limit.rl_key_script('validate', script_id), __rl_execute_script.window_ms, __rl_execute_script.max)
  if (!__scr_rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }
  const __key_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('validate', key), __rl_execute_key.window_ms, __rl_execute_key.max)
  if (!__key_rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - replay protection: Redis SETNX EX with PG auth_nonces fallback. single-use across cluster. - \\
  if (!(await consume_nonce(nonce, 'init', 5 * 60))) {
    return NextResponse.json(models.err_response('Nonce already used or invalid', 'REPLAY'), { status: 409, headers: hdrs })
  }

  const __session_secret = env.session_secret()
  const __hmac_secret    = env.req_secret('SCRIPT_HMAC_SECRET', 'dev-hmac-secret')
  const ip_hash          = await hash.hash_ip(ip, __hmac_secret)
  const hwid_hash        = await hash.hash_hwid(hwid, __session_secret)

  // - reject helper: log + return a non-leaky validation response - \\
  const __reject = (reason: string, meta: Record<string, unknown>) => {
    audit.audit_log({
      event   : 'key.validate',
      ip_hash,
      hwid    : hwid_hash,
      metadata: { result: 'fail', reason, ...meta },
    })
    return NextResponse.json(
      models.ok_response({ valid: false, reason, script_url: null }),
      { status: 200, headers: hdrs },
    )
  }

  // - look up key: dispatches users (claimed) → unused_keys (claim now) - \\
  const resolved = await resolve_key(key, script_id, hwid_hash)
  if (!resolved) {
    return __reject('NOT_FOUND', { key_prefix: key.slice(0, 10), script_id })
  }
  const key_row = resolved.result

  const __now = Math.floor(Date.now() / 1000)

  // - status gate: reject expired / banned / frozen - \\
  if (key_row.status !== 'active') {
    return __reject(key_row.status.toUpperCase(), { key_id: key_row.id })
  }

  // - active ban window check (status='active' but ban_until still in future) - \\
  if (key_row.ban_until && key_row.ban_until > __now) {
    return __reject('BANNED', { key_id: key_row.id, ban_reason: key_row.ban_reason })
  }

  // - expiry check - \\
  if (key_row.key_expire && key_row.key_expire < __now) {
    return __reject('EXPIRED', { key_id: key_row.id })
  }

  // - hwid binding: if bound, must match; if unbound, bind via users DAL - \\
  if (key_row.hwid) {
    if (key_row.hwid !== hwid_hash) {
      return __reject('HWID_MISMATCH', { key_id: key_row.id })
    }
  } else if (resolved.source === 'users' && resolved.user_id) {
    await users_dal.user_set_fingerprint(resolved.user_id, hwid_hash).catch(() => {})
  }
  // - 'unused_keys' source: HWID bound during claim inside resolve_key - \\

  try {
    await activity_dal.activity_log_event({
      execution_key: `v3-validate:${nonce}`,
      project_id   : key_row.project_id,
      script_id,
      user_id      : resolved.user_id ?? null,
      hwid_hash,
      ip_hash,
      metadata     : { protocol: 'v3-validate', nonce },
    })
  } catch (error) {
    console.log('[ - KEY_VALIDATE - ] execution metrics failed:', (error as Error).message)
    return NextResponse.json(
      models.err_response('Execution could not be recorded', 'EXECUTION_METRICS_UNAVAILABLE'),
      { status: 503, headers: hdrs },
    )
  }

  audit.audit_log({
    event   : 'key.validate',
    ip_hash,
    hwid    : hwid_hash,
    metadata: { result: 'ok', key_id: key_row.id, script_name: key_row.script_name },
  })

  return NextResponse.json(
    models.ok_response({ valid: true, script_url: null }),
    { status: 200, headers: hdrs },
  )

}
