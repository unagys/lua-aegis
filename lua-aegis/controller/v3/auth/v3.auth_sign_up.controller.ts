import { NextRequest, NextResponse }        from 'next/server'
import * as jose                            from 'jose'
import { z }                                from 'zod'
import * as rate_limit                      from '@core/security/rateLimit'
import * as middleware                      from '@core/security/requestGuard'
import * as cookies                         from '@core/security/cookies'
import * as csrf_token_mint                 from '@core/security/csrf_token'
import * as models                          from '@/models'
import * as account_registry               from '@core/database/dal/account_registry'
import { invite_code_claim_atomic,
         invite_code_set_used_by }         from '@core/database/dal/invite_codes'
import { account_push_invite_history }     from '@core/database/dal/accounts'
import { mint_api_key_for,
         set_api_key_cookies }              from '@/controller/v3/developers/v3.developers_apikey.controller'
import * as env                             from '@/lib/env'

// !!! REGION MAP !!! \\
// - ISO 3166-1 alpha-2 → nearest server region - \\
const __country_to_region: Record<string, string> = {
  ID: 'asia-id',  // - indonesia - \\
  MY: 'asia-id',  // - malaysia → asia-id - \\
  SG: 'asia-sg',  // - singapore - \\
  TH: 'asia-sg',  // - thailand - \\
  PH: 'asia-sg',  // - philippines - \\
  VN: 'asia-sg',  // - vietnam - \\
  JP: 'asia-jp',  // - japan - \\
  KR: 'asia-jp',  // - south korea - \\
  CN: 'asia-jp',  // - china - \\
  TW: 'asia-jp',  // - taiwan - \\
  HK: 'asia-jp',  // - hong kong - \\
  AU: 'ap-aus',   // - australia - \\
  NZ: 'ap-aus',   // - new zealand - \\
  US: 'us-east',  // - united states - \\
  CA: 'us-east',  // - canada - \\
  MX: 'us-east',  // - mexico - \\
  BR: 'us-east',  // - brazil - \\
  GB: 'eu-west',  // - united kingdom - \\
  DE: 'eu-west',  // - germany - \\
  FR: 'eu-west',  // - france - \\
  NL: 'eu-west',  // - netherlands - \\
  RU: 'eu-east',  // - russia - \\
  PL: 'eu-east',  // - poland - \\
  TR: 'eu-east',  // - turkey - \\
  IN: 'ap-ind',   // - india - \\
  AE: 'me-uae',   // - UAE - \\
  SA: 'me-uae',   // - saudi arabia - \\
}

/**
 * @description resolve nearest region from request headers (Cloudflare / Vercel / fallback)
 * @param {NextRequest} req
 * @returns {string} region slug
 */
function resolve_region(req: NextRequest): string {

  const country =
    req.headers.get('cf-ipcountry')          ??   // - cloudflare - \\
    req.headers.get('x-vercel-ip-country')   ??   // - vercel - \\
    req.headers.get('x-country-code')        ??   // - generic proxy - \\
    null

  if (country) {
    const region = __country_to_region[country.toUpperCase()]
    if (region) return region
  }

  return 'us-east'  // - default fallback - \\

}

// - invite code body schema - \\
const __schema = z.object({
  invite_code: z.string().min(1).max(32).transform(s => s.trim().toUpperCase()),
})

/**
 * @description POST /api/v3/auth/sign-up — create account for Discord-authed user
 *   validates invite code, reads signup_ctx from httpOnly cookie (set by OAuth callback),
 *   detects region from IP, generates UUID v4, re-mints JWT with sub = account_uuid
 * @param {NextRequest} req
 * @returns {NextResponse} 201 { __uuid, __plan, ... } | 400 | 401 | 409 | 429
 */
export async function handle_auth_sign_up(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`register:${ip}`, 60_000, 5)
  const hdrs = rate_limit.rate_limit_headers(5, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(
      models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
      { status: 429, headers: hdrs },
    )
  }

  // - validate body - \\
  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      models.err_response('Invalid payload', 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }
  const { invite_code } = parsed.data

  // - read signup context from httpOnly cookie (set by OAuth callback, never exposed in URL) - \\
  const signup_token = req.cookies.get('__atmc__signup_ctx__')?.value?.trim() ?? ''

  if (!signup_token) {
    return NextResponse.json(
      models.err_response('Missing signup context — connect Discord first', 'UNAUTHORIZED'),
      { status: 401, headers: hdrs },
    )
  }

  let discord_id : string
  let username   : string
  let handle     : string | null
  let email      : string | null
  let avatar     : string | null

  try {
    // - SECURITY: signup_ctx is signed with SIGNUP_TOKEN_SECRET, isolated from JWT_SECRET so a    - \\
    // - leak of the access secret can't forge signup tokens (and vice versa).                     - \\
    const secret      = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const { payload } = await jose.jwtVerify(signup_token, secret, { algorithms: ['HS256'] })
    if ((payload as any).purpose !== 'signup') throw new Error('wrong purpose')
    discord_id = (payload as any).discord_id as string
    username   = (payload as any).username   as string
    handle     = (payload as any).handle  ?? null
    email      = (payload as any).email   ?? null
    avatar     = (payload as any).avatar  ?? null
  } catch {
    return NextResponse.json(
      models.err_response('Invalid or expired signup token — reconnect Discord', 'UNAUTHORIZED'),
      { status: 401, headers: hdrs },
    )
  }

  // - reject duplicate registration BEFORE touching the invite code - \\
  if (await account_registry.registry_by_discord(discord_id)) {
    return NextResponse.json(
      models.err_response('Account already registered', 'ALREADY_REGISTERED'),
      { status: 409, headers: hdrs },
    )
  }

  // - claim the invite code atomically up-front; race losers get null and abort.
  //   doing the UPDATE before account creation closes the multi-redeem window. - \\
  const code_info = invite_code ? await invite_code_claim_atomic(invite_code) : null
  if (!code_info) {
    return NextResponse.json(
      models.err_response('Invalid or expired invite code', 'INVALID_INVITE'),
      { status: 400, headers: hdrs },
    )
  }

  const server_region = resolve_region(req)
  const record        = await account_registry.registry_create({
    discord_id,
    email,
    username,
    handle,
    avatar,
    server_region,
    plan            : code_info.plan,
    expiry_date_unix: code_info.expiry_date_unix,
  })

  // - back-fill used_by now that the account uuid exists - \\
  await invite_code_set_used_by(code_info.row_uuid, record.uuid).catch(() => {})

  // - auto-mint api key on registration — used for cli login + bot register at /settings - \\
  const api_key_record = await mint_api_key_for(record.uuid)

  await account_push_invite_history(record.uuid, {
    invite_code: invite_code.trim().toUpperCase(),
    plan       : code_info.plan,
    invited_by : code_info.created_by,
    redeemed_at: Math.floor(Date.now() / 1000),
  }).catch(() => {})

  // - re-mint JWT with sub = account UUID. exp_unix carries plan-expiry for the read-only gate. - \\
  const jwt_payload                   = { sub: record.uuid, discord_id, username, handle, email, avatar, role: record.plan, exp_unix: record.expiry_date_unix, provider: 'discord' }
  const [access_token, refresh_token] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])

  // - csrf token now header-based (mint after response is built; see end of handler). - \\
  const device_id  = cookies.resolve_device_id(req)

  const res = NextResponse.json(
    models.ok_response({
      __uuid            : record.uuid,
      __plan            : record.plan,
      __email           : record.email,
      __reg_date_unix   : record.reg_date_unix,
      __expiry_date_unix: record.expiry_date_unix,
      __server_region   : record.server_region,
    }),
    { status: 201, headers: hdrs },
  )

  cookies.set_auth_cookies(res, { access_token, refresh_token, device_id })
  // - csrf token via response header (memory-stored on client, sent back via x-csrf-token req header). - \\
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(record.uuid))
  // - api key cookies — frontend reads these directly, no GET roundtrip needed - \\
  set_api_key_cookies(res, api_key_record)
  // - clear signup context cookie after successful registration - \\
  res.cookies.delete('__atmc__signup_ctx__')
  return res

}
