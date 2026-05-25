import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual }           from 'node:crypto'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import * as env                      from '@/lib/env'
import { __rl_admin_account }        from '@/lib/constants'

// - constant-time string compare. mirrors the pattern in apiKeyAuth.ts but uses node's timingSafeEqual - \\
// - (this file is node-side, not edge). avoids the timing oracle on INTERNAL_API_KEY.                  - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }

}

// - shared gate for /api/v4/admin/accounts/* — IP rate-limit + x-internal-key check. mirrors the   - \\
// - invite-code admin endpoint's auth and the api_key_gate ok|response shape. these routes are NOT  - \\
// - matched by middleware (matcher covers v3/v8/v9 only), so they self-authenticate here.           - \\

export interface admin_gate_ok  { ok: true;  hdrs: Record<string, string> }
export interface admin_gate_err { ok: false; response: NextResponse }

// - discord snowflake shape — lenient digit check. - \\
export const __discord_id_re = /^\d{5,32}$/

/**
 * @description rate-limit + internal-key gate for admin account routes.
 * @param {NextRequest} req
 * @param {string} bucket - rate-limit bucket label (scoped by IP)
 * @returns {admin_gate_ok | admin_gate_err}
 */
export function admin_gate(req: NextRequest, bucket: string): admin_gate_ok | admin_gate_err {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`${bucket}:${ip}`, __rl_admin_account.window_ms, __rl_admin_account.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_admin_account.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return { ok: false, response: NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs }) }
  }

  const internal_key = req.headers.get('x-internal-key') ?? ''
  const expected_key = env.req_secret('INTERNAL_API_KEY', '')
  if (!expected_key || !__ct_equal(internal_key, expected_key)) {
    return { ok: false, response: NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs }) }
  }

  return { ok: true, hdrs }

}
