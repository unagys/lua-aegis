import { NextRequest, NextResponse }    from 'next/server'
import * as jose                       from 'jose'
import { account_by_id, account_update } from '@core/database/dal/accounts'
import * as models                     from '@/models'
import * as env                        from '@/lib/env'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import { __rl_api_public }             from '@/lib/constants'

/**
 * @description shared per-IP rate-limit gate for GET + DELETE. POST already has a 12h cooldown so
 *   it gets a much more permissive bucket via the same gate (rotation costs more than reads).
 * @param {NextRequest} req
 * @returns {NextResponse | null} 429 envelope when over limit, null when allowed
 */
function __rate_gate(req: NextRequest): NextResponse | null {

  const __ip = middleware.get_client_ip(req)
  const __rl = rate_limit.check_rate_limit(`dev_apikey:${__ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (__rl.allowed) return null
  return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

}

// !!! API KEY (db-backed) !!! \\
// - one api key per account, persisted in accounts.api_key + accounts.api_key_rotated_at - \\
// - delivered to the browser via non-httpOnly cookies at register/login so the - \\
// - settings UI reads them directly (no GET roundtrip needed) - \\

// - manual rotation cooldown: 12 hours - \\
const __ROTATE_COOLDOWN_MS = 12 * 60 * 60 * 1000

// - cookie names: per CLAUDE.md, all lua-aegis cookies must be __atmc__-prefixed - \\
export const APIKEY_COOKIE         = '__atmc__apikey__'
export const APIKEY_ROTATED_COOKIE = '__atmc__apikey_rotated_at__'

// - cookie max age: 1 year — login/regenerate refreshes it - \\
const __COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365

interface api_key_state {
  raw        : string
  rotated_at : number
}

/**
 * @description resolve user_id (account uuid) from __atmc__sess__ JWT cookie
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
async function get_user_id(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return (payload.sub as string) ?? null
  } catch {
    return null
  }

}

/**
 * @description generate a fresh 32-char hex api key (no prefix)
 * @returns {string}
 */
function __generate_hex_32(): string {

  return Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2, '0')).join('')

}

/**
 * @description return the user's api key from db — lazy-creates if accounts.api_key is null.
 *   first creation persists rotated_at=0 so the user can manually rotate immediately.
 *   throws if the account uuid does not exist.
 * @param {string} uuid - account uuid
 * @returns {Promise<api_key_state>}
 */
export async function mint_api_key_for(uuid: string): Promise<api_key_state> {

  const account = await account_by_id(uuid)
  if (!account) throw new Error(`account_not_found:${uuid}`)

  if (account.api_key) {
    return { raw: account.api_key, rotated_at: account.api_key_rotated_at ?? 0 }
  }

  const raw = __generate_hex_32()
  await account_update(uuid, { api_key: raw, api_key_rotated_at: 0 })
  return { raw, rotated_at: 0 }

}

/**
 * @description set the api key cookies on a NextResponse.
 *   SECURITY: APIKEY_COOKIE is now httpOnly. previously was JS-readable so /settings could display
 *   the key, but combined with CSP allowing 'unsafe-inline', a single XSS sink could lift the bearer
 *   account-wide (whitelist, mass-whitelist, session shutdown, key revoke). settings page now fetches
 *   the value via GET /api/v3/developers/apikey when needed. APIKEY_ROTATED_COOKIE stays JS-readable
 *   because timestamp alone is not a credential.
 * @param {NextResponse} res
 * @param {api_key_state} state
 * @returns {void}
 */
export function set_api_key_cookies(res: NextResponse, state: api_key_state): void {

  const __is_prod = process.env.NODE_ENV === 'production'

  res.cookies.set(APIKEY_COOKIE, state.raw, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    maxAge  : __COOKIE_MAX_AGE_S,
  })

  res.cookies.set(APIKEY_ROTATED_COOKIE, String(state.rotated_at), {
    httpOnly: false,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    maxAge  : __COOKIE_MAX_AGE_S,
  })

}

/**
 * @description GET /api/v3/developers/apikey — return the caller's api key value.
 *   replaces the prior pattern of leaving the key in a JS-readable cookie. the dashboard fetches
 *   this on settings load and on copy-button click. session-cookie auth is required.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { key, rotated_at } | 401 | 404
 */
export async function handle_developers_apikey_get(req: NextRequest): Promise<NextResponse> {

  const __limited = __rate_gate(req)
  if (__limited) return __limited

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  const account = await account_by_id(user_id)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404 })
  }
  if (!account.api_key) {
    return NextResponse.json(models.err_response('No API key minted', 'NOT_FOUND'), { status: 404 })
  }

  return NextResponse.json(models.ok_response({
    key       : account.api_key,
    rotated_at: account.api_key_rotated_at ?? 0,
  }))

}

/**
 * @description POST /api/v3/developers/apikey — manually rotate the user's api key.
 *   enforces a 12-hour cooldown since the last manual rotation. on success returns
 *   the new raw key + rotated_at, and refreshes the api key cookies on the response.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { key, rotated_at } | 401 | 404 | 429 { remaining_ms, retry_at }
 */
export async function handle_developers_apikey_post(req: NextRequest): Promise<NextResponse> {

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  const account = await account_by_id(user_id)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404 })
  }

  const last_rotated_at = account.api_key_rotated_at ?? 0
  if (last_rotated_at > 0) {
    const since        = Date.now() - last_rotated_at
    const remaining_ms = __ROTATE_COOLDOWN_MS - since
    if (remaining_ms > 0) {
      const retry_at = last_rotated_at + __ROTATE_COOLDOWN_MS
      // - LEGACY ENVELOPE SHAPE: remaining_ms + retry_at smuggled at top level alongside the         - \\
      // - err_response fields. settings/profile/page.tsx reads them as `data.remaining_ms` (parallel  - \\
      // - to `data.data.key`). standard Retry-After header is also set; future cleanup can drop the   - \\
      // - smuggle once the frontend reads from the header instead.                                     - \\
      return NextResponse.json(
        { ...models.err_response('Cooldown active — wait before rotating again', 'COOLDOWN'), remaining_ms, retry_at },
        { status: 429, headers: { 'Retry-After': Math.ceil(remaining_ms / 1000).toString() } },
      )
    }
  }

  const raw        = __generate_hex_32()
  const rotated_at = Date.now()
  await account_update(user_id, { api_key: raw, api_key_rotated_at: rotated_at })

  const res = NextResponse.json(
    models.ok_response({ key: raw, rotated_at }),
    { status: 200 },
  )
  set_api_key_cookies(res, { raw, rotated_at })
  return res

}

/**
 * @description DELETE /api/v3/developers/apikey — revoke the current api key (sets db field to null)
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { revoked: true } | 401 | 404
 */
export async function handle_developers_apikey_delete(req: NextRequest): Promise<NextResponse> {

  const __limited = __rate_gate(req)
  if (__limited) return __limited

  const user_id = await get_user_id(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  const account = await account_by_id(user_id)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404 })
  }

  if (!account.api_key) {
    return NextResponse.json(models.err_response('No API key to revoke', 'NOT_FOUND'), { status: 404 })
  }

  await account_update(user_id, { api_key: null, api_key_rotated_at: 0 })

  const res = NextResponse.json(models.ok_response({ revoked: true }))
  res.cookies.delete(APIKEY_COOKIE)
  res.cookies.delete(APIKEY_ROTATED_COOKIE)
  return res

}
