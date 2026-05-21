import { NextRequest, NextResponse } from 'next/server'
import * as accounts                  from '@core/database/dal/accounts'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import type { account_record }         from '@core/database/dal/accounts'
import { __rl_api_public }             from '@/lib/constants'
import { is_account_expired,
         plan_expired_response,
         is_account_banned,
         account_banned_response }     from '@core/security/account_access'

// - state-changing methods. when the owning account's plan has expired these are rejected (the     - \\
// - account is read-only); GET + other safe reads still pass so the bot can keep serving lookups.   - \\
const __mutating_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// - bearer api-key auth — used by the lua-aegis-user-bot to call /api/v3/* endpoints. - \\
// - parses `Authorization: Bearer <api_key>` and validates against accounts.api_key.   - \\
// - all bot-facing endpoints should call __api_key_gate(req, bucket) at their entry.   - \\

export interface api_key_gate_ok {
  ok      : true
  account : account_record
  hdrs    : Record<string, string>
}

export interface api_key_gate_err {
  ok      : false
  response: NextResponse
}

/**
 * @description extract the bearer token from an Authorization header.
 *   accepts "Bearer <token>" (case-insensitive scheme). returns null when missing or malformed.
 * @param {NextRequest} req
 * @returns {string | null}
 */
export function read_bearer(req: NextRequest): string | null {

  const raw = req.headers.get('authorization') ?? req.headers.get('Authorization')
  if (!raw) return null

  const parts = raw.trim().split(/\s+/)
  if (parts.length !== 2) return null
  if (parts[0].toLowerCase() !== 'bearer') return null

  const token = parts[1].trim()
  if (!token || token.length > 256) return null

  return token

}

/**
 * @description shared rate-limit + bearer-key gate for bot-facing routes.
 *   1. enforces per-IP rate limit (__rl_api_public bucket).
 *   2. requires `Authorization: Bearer <api_key>` header.
 *   3. resolves account by api_key — single lookup, throws → 500.
 *   on failure returns the prebuilt NextResponse so callers stay one-liner-ish.
 *
 * @param {NextRequest} req
 * @param {string}      bucket - rate-limit bucket label, scoped by IP
 * @returns {Promise<api_key_gate_ok | api_key_gate_err>}
 */
export async function api_key_gate(
  req   : NextRequest,
  bucket: string,
): Promise<api_key_gate_ok | api_key_gate_err> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`${bucket}:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
        { status: 429, headers: hdrs },
      ),
    }
  }

  const token = read_bearer(req)
  if (!token) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Missing or malformed Authorization header', 'UNAUTHORIZED'),
        { status: 401, headers: hdrs },
      ),
    }
  }

  let account: account_record | null
  try {
    account = await accounts.account_by_api_key(token)
  } catch (e) {
    console.log('[ - API_KEY_AUTH - ] lookup failed:', (e as Error).message)
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Internal error', 'INTERNAL'),
        { status: 500, headers: hdrs },
      ),
    }
  }

  if (!account) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Invalid API key', 'UNAUTHORIZED'),
        { status: 401, headers: hdrs },
      ),
    }
  }

  // - ban gate: a suspended account is blocked entirely (reads + writes). - \\
  if (is_account_banned(account.status)) {
    return { ok: false, response: account_banned_response(hdrs) }
  }

  // - read-only gate: an expired plan blocks every state-changing bot call (whitelist, ban, reset- - \\
  // - hwid, etc.). reads (GET) pass through. always fresh — the account row was just fetched.       - \\
  if (__mutating_methods.has(req.method) && is_account_expired(account.expiry_date_unix)) {
    return { ok: false, response: plan_expired_response(hdrs) }
  }

  return { ok: true, account, hdrs }

}
