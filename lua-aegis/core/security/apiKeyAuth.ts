import { NextRequest, NextResponse } from 'next/server'
import * as accounts                  from '@core/database/dal/accounts'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import * as env                        from '@/lib/env'
import { resolve_apitoken }            from '@/controller/v3/developers/v3.developers_apitoken.controller'
import { token_scope_allows,
         ip_in_allowlist }              from '@core/security/token_scopes'
import type { token_access }            from '@core/security/token_scopes'
import type { account_record }         from '@core/database/dal/accounts'
import { __rl_api_public,
         __rl_api_dev_ip }             from '@/lib/constants'
import { is_account_expired,
         plan_expired_response,
         is_account_banned,
         account_banned_response }     from '@core/security/account_access'
import { plan_has_api,
         plan_api_rate_per_window }    from '@/lib/plan_limits'
import { check_account_api_rate }      from '@core/security/plan_rate_limit'

// - state-changing methods. when the owning account's plan has expired these are rejected (the     - \\
// - account is read-only); GET + other safe reads still pass so the bot can keep serving lookups.   - \\
const __mutating_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// - bearer api-key auth — handles BOTH credential classes:                                          - \\
// -   1. 64-hex developer_api_tokens (user-facing /settings/api_tokens) → general API access.       - \\
// -   2. 32-hex accounts.api_key (login key, /settings/profile) → ONLY when X-Aegis-Bot-Secret      - \\
// -      header matches BOT_API_SHARED_SECRET. lets lua-aegis-user-bot keep using user's login_key   - \\
// -      as Bearer (no breaking change for /login flow) while rejecting external scripts that       - \\
// -      try the same trick.                                                                          - \\
// - rejection: 32-hex without bot-secret → LOGIN_KEY_AS_BEARER. anything else (legacy lae_*, junk)  - \\
// - → UNAUTHORIZED.                                                                                   - \\

// - constant-time string compare. mirrors the edge-runtime-safe pattern in middleware.ts:112-119.  - \\
// - XOR-accumulates over the full length so it doesn't short-circuit on the first differing byte.   - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  let __diff = 0
  for (let __i = 0; __i < a.length; __i++) __diff |= a.charCodeAt(__i) ^ b.charCodeAt(__i)
  return __diff === 0

}

const __is_hex_32 = (s: string): boolean => /^[0-9a-f]{32}$/i.test(s)
const __is_hex_64 = (s: string): boolean => /^[0-9a-f]{64}$/i.test(s)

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

  const ip    = middleware.get_client_ip(req)
  const token = read_bearer(req)

  // - the developer API path (64-hex tokens) is throttled per-account by plan (Pro 60/s, Pro+ 120/s, - \\
  // - Max none) further below. here it gets only a coarse per-IP burst guard sized above Pro+ so it    - \\
  // - never caps a legit client — it just bounds junk-token floods before the token-hash lookup.       - \\
  // - every other caller (32-hex bot login key, missing / malformed tokens) keeps the public bucket.   - \\
  const __is_dev_token = token !== null && __is_hex_64(token)
  const __ip_bucket    = __is_dev_token ? __rl_api_dev_ip : __rl_api_public
  // - separate key namespace for the dev path so its 1s/200 window never collides with the public  - \\
  // - 60s/60 window on the same (bucket, ip) — the two are evaluated with different limits.          - \\
  const __ip_key       = __is_dev_token ? `${bucket}:dev:${ip}` : `${bucket}:${ip}`
  const rl   = rate_limit.check_rate_limit(__ip_key, __ip_bucket.window_ms, __ip_bucket.max)
  const hdrs = rate_limit.rate_limit_headers(__ip_bucket.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
        { status: 429, headers: hdrs },
      ),
    }
  }

  if (!token) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Missing or malformed Authorization header', 'UNAUTHORIZED'),
        { status: 401, headers: hdrs },
      ),
    }
  }

  let account: account_record | null = null
  let __token_scopes   : token_access[] | null = null   // - null = no scope-check needed (bot path); array = enforce scopes - \\
  let __token_allowlist: string[]      | null = null   // - null = no IP check (bot path); array (may be empty) = enforce  - \\

  try {

    if (__is_hex_64(token)) {

      // - 64-hex = developer_api_tokens. resolve through the api-tokens controller (single indexed - \\
      // - hash lookup; revoked rows excluded). returns account_id + scopes + IP allowlist so we    - \\
      // - can enforce per-token access rules + IP gate below.                                       - \\
      const __resolved   = await resolve_apitoken(token)
      account            = __resolved ? await accounts.account_by_id(__resolved.account_id) : null
      __token_scopes     = __resolved?.access    ?? null
      __token_allowlist  = __resolved?.allowlist ?? null

    } else if (__is_hex_32(token)) {

      // - 32-hex = login_key (accounts.api_key). only accept when the bot's shared-secret header   - \\
      // - is present AND constant-time matches BOT_API_SHARED_SECRET. external scripts that paste  - \\
      // - their login_key as Bearer get LOGIN_KEY_AS_BEARER with a pointer to /settings/api_tokens. - \\
      const __bot_secret = req.headers.get('x-aegis-bot-secret') ?? req.headers.get('X-Aegis-Bot-Secret') ?? ''
      if (!__bot_secret || !__ct_equal(__bot_secret, env.env.bot_api_shared_secret)) {
        return {
          ok      : false,
          response: NextResponse.json(
            models.err_response('Login keys cannot be used as Bearer tokens — generate an API token at /settings/api_tokens', 'LOGIN_KEY_AS_BEARER'),
            { status: 401, headers: hdrs },
          ),
        }
      }
      account = await accounts.account_by_api_key(token)

    } else {

      // - anything else (legacy lae_* tokens, malformed input, junk) → unauthorized. - \\
      return {
        ok      : false,
        response: NextResponse.json(
          models.err_response('Invalid API key', 'UNAUTHORIZED'),
          { status: 401, headers: hdrs },
        ),
      }

    }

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

  // - per-token scope enforcement (only when authed via developer_api_tokens). bot-internal traffic - \\
  // - via login_key + shared secret skips this — bot is trusted with full admin equivalence. for     - \\
  // - api tokens, the access[] array on the row determines what (method, path) combos are allowed:    - \\
  // - read_only=GET, delete=DELETE, update_script=PUT/PATCH on /scripts paths, admin=*.                - \\
  if (__token_scopes !== null) {
    const __pathname = req.nextUrl?.pathname ?? new URL(req.url).pathname
    if (!token_scope_allows(__token_scopes, req.method, __pathname)) {
      return {
        ok      : false,
        response: NextResponse.json(
          models.err_response(
            `Token does not have permission for ${req.method} ${__pathname} — current scopes: [${__token_scopes.join(', ') || 'none'}]`,
            'SCOPE_DENIED',
          ),
          { status: 403, headers: hdrs },
        ),
      }
    }
  }

  // - per-token IP allowlist (only when authed via developer_api_tokens). empty allowlist = no    - \\
  // - restriction. non-empty = client IP must exact-match a rule OR fall inside an IPv4 CIDR.     - \\
  // - same bot-internal exemption: login_key + shared secret bypasses this check entirely.        - \\
  // - returned error includes the client IP so the operator can copy it straight into the         - \\
  // - allowlist UI if they meant to authorize this source.                                          - \\
  if (__token_allowlist !== null) {
    if (!ip_in_allowlist(ip, __token_allowlist)) {
      return {
        ok      : false,
        response: NextResponse.json(
          models.err_response(
            `Token does not allow requests from ${ip} — add this IP (or a CIDR covering it) to the token's allowlist at /settings/api_tokens`,
            'IP_NOT_ALLOWED',
          ),
          { status: 403, headers: hdrs },
        ),
      }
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

  // - REST API access is a paid feature (Pro+). gate ONLY the developer-token path — first-party bot - \\
  // - traffic (32-hex login key + shared secret) is infra, not a sold API surface, so it stays open.  - \\
  // - enforcement here (not just at mint time) covers existing tokens after a plan downgrade.          - \\
  if (__is_dev_token) {
    if (!plan_has_api(account.plan)) {
      return {
        ok      : false,
        response: NextResponse.json(
          models.err_response('REST API access requires the Pro plan or higher — upgrade at /pricing', 'API_ACCESS_REQUIRED'),
          { status: 403, headers: hdrs },
        ),
      }
    }

    // - per-account / per-plan throttle (Pro 60/20s, Pro+ 120/20s, Max unlimited). Redis-backed;      - \\
    // - degrades to in-memory. on success we surface the per-plan budget headers so clients self-pace. - \\
    const __cap = plan_api_rate_per_window(account.plan)
    const __ar  = await check_account_api_rate(account.id, __cap)
    if (!__ar.allowed) {
      const __ar_hdrs = rate_limit.rate_limit_headers(__cap, __ar.remaining, __ar.reset_ms)
      return {
        ok      : false,
        response: NextResponse.json(
          models.err_response('API rate limit exceeded for your plan', 'RATE_LIMIT'),
          { status: 429, headers: __ar_hdrs },
        ),
      }
    }
    if (Number.isFinite(__cap)) {
      return { ok: true, account, hdrs: rate_limit.rate_limit_headers(__cap, __ar.remaining, __ar.reset_ms) }
    }
  }

  return { ok: true, account, hdrs }

}
