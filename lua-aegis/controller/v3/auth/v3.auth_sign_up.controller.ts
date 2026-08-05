import { NextRequest, NextResponse }        from 'next/server'
import * as jose                            from 'jose'
import { z }                                from 'zod'
import * as rate_limit                      from '@core/security/rateLimit'
import * as middleware                      from '@core/security/requestGuard'
import * as models                          from '@/models'
import * as account_registry               from '@core/database/dal/account_registry'
import { account_by_email }                 from '@core/database/dal/accounts'
import { issue_auth_token }                 from '@core/database/dal/auth_tokens'
import { hash_password, password_too_common,
         __password_min_len,
         __password_max_len }               from '@core/crypto/password'
import { send_verification_email }          from '@core/integrations/email/resend'
import { verify_turnstile }                 from '@core/integrations/rewards/turnstile'
import * as env                             from '@/lib/env'
import { resolve_region }                   from '@core/auth/resolve_region'
import { clear_referral_cookie }            from '@core/security/cookies'
import { attribute_signup_referral }        from '@core/integrations/referrals/attribution'

// - email verification link TTL (24h) - \\
const __verify_ttl_s = 24 * 60 * 60

// - sign-up body: email + password + display username. NO license key — new accounts land on the     - \\
// - free plan. accepted_tos must be true (the ToS gate); turnstile_token is the Cloudflare challenge   - \\
// - solved in that gate, verified server-side below. - \\
const __schema = z.object({
  email          : z.string().min(3).max(254).email().transform(s => s.trim().toLowerCase()),
  password       : z.string().min(__password_min_len).max(__password_max_len),
  username       : z.string().min(3).max(32).regex(/^[A-Za-z0-9_]+$/),
  accepted_tos   : z.boolean().optional(),
  turnstile_token: z.string().max(4096).optional(),
  // - optional referral code typed into the sign-up form. attribution prefers this over the cookie. - \\
  referral_code  : z.string().max(16).optional(),
})

/**
 * @description read the optional Discord link context set by the by-discord OAuth `mode=link` flow.
 *   Discord is optional at sign-up — when the signup_ctx cookie is absent / invalid we just create an
 *   account with no linked Discord. signed with a DEDICATED secret (isolated from JWT_SECRET).
 * @param {NextRequest} req
 * @returns {Promise<{ discord_id: string; handle: string | null; avatar: string | null } | null>}
 */
async function read_discord_link(req: NextRequest): Promise<{ discord_id: string; handle: string | null; avatar: string | null } | null> {

  const signup_token = req.cookies.get('__atmc__signup_ctx__')?.value?.trim() ?? ''
  if (!signup_token) return null

  try {
    const secret      = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const { payload } = await jose.jwtVerify(signup_token, secret, { algorithms: ['HS256'] })
    const p           = payload as Record<string, unknown>
    if (p.purpose !== 'signup') return null
    return {
      discord_id: p.discord_id as string,
      handle    : (p.handle as string | undefined) ?? null,
      avatar    : (p.avatar as string | undefined) ?? null,
    }
  } catch {
    return null
  }

}

/**
 * @description POST /api/v3/auth/sign-up — create a FREE email/password account. no license key: the
 *   account starts on the free plan (paid tiers are reached later via /accounts/:id/redeem). gated by
 *   ToS acceptance + a server-verified Cloudflare Turnstile (the widget alone is never trusted). the
 *   account is left UNVERIFIED with no session — a verification email is sent and the user must click it.
 * @param {NextRequest} req
 * @returns {NextResponse} 201 | 400 | 409 | 422 | 429
 */
export async function handle_auth_sign_up(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`register:${ip}`, 60_000, 5)
  const hdrs = rate_limit.rate_limit_headers(5, rl.remaining, rl.reset_ms)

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
    return NextResponse.json(models.err_response('Enter a valid email, an 8+ character password, and a username', 'VALIDATION'), { status: 422, headers: hdrs })
  }
  const { email, password, username, accepted_tos, turnstile_token, referral_code } = parsed.data

  // - the user must accept the Terms of Service (the ToS gate sends this true). - \\
  if (accepted_tos !== true) {
    return NextResponse.json(models.err_response('You must accept the Terms of Service to continue', 'TOS_REQUIRED'), { status: 400, headers: hdrs })
  }

  // - SECURITY: when Turnstile is configured (prod), verify the token SERVER-SIDE. the client widget   - \\
  // - alone proves nothing — a scripted signup would just omit it. verify_turnstile siteverifies with  - \\
  // - the secret key; false (invalid/expired/spoofed/missing) → reject. only skipped when the secret   - \\
  // - is unset (local dev), where verify_turnstile returns null.                                        - \\
  if (process.env.TURNSTILE_SECRET_KEY) {
    const __tv = await verify_turnstile(turnstile_token ?? '', ip)
    if (__tv !== true) {
      return NextResponse.json(models.err_response('Captcha verification failed — please try again', 'CAPTCHA_FAILED'), { status: 400, headers: hdrs })
    }
  }

  // - reject the laziest passwords on top of the length floor. - \\
  if (password_too_common(password)) {
    return NextResponse.json(models.err_response('Choose a less common password', 'WEAK_PASSWORD'), { status: 422, headers: hdrs })
  }

  // - hash the password once (scrypt). - \\
  const password_hash = await hash_password(password)

  // - optional Discord link from the OAuth `mode=link` flow. - \\
  const discord = await read_discord_link(req)

  // - duplicate-email handling. the email is OWNED — reject the signup — when either a VERIFIED account - \\
  // - holds it, OR it's linked to a Discord (OAuth) account. Discord rows store email_verified=false,   - \\
  // - but the OAuth login already proved ownership of that email, so they are NOT reclaimable.           - \\
  const existing = await account_by_email(email)
  if (existing && (existing.email_verified || existing.discord_id)) {
    return NextResponse.json(models.err_response('That email is already registered — sign in instead', 'EMAIL_TAKEN'), { status: 409, headers: hdrs })
  }

  // - otherwise always create a FRESH unverified row — never overwrite an existing unverified one. the   - \\
  // - unique index is scoped to VERIFIED emails (migration 108), so unverified rows may coexist and      - \\
  // - verification is the sole authority: whoever verifies first claims the email, later verifiers hit   - \\
  // - the index (23505 → email_conflict). SECURITY: overwriting a pending unverified row let an attacker - \\
  // - rewrite its password, which the real owner's own verification click would then activate — a        - \\
  // - pre-verification account takeover. a new row keeps each signup's credentials bound to whoever      - \\
  // - proves the email.                                                                                   - \\
  const record = await account_registry.registry_create({
    discord_id   : discord?.discord_id ?? null,
    email,
    username,
    handle       : discord?.handle ?? null,
    avatar       : discord?.avatar ?? null,
    server_region: resolve_region(req),
    password_hash,
    email_verified: false,
    // - no plan param → defaults to 'free'; no pending_invite_code (no license key on sign-up). - \\
  })
  const account_uuid = record.uuid

  // - attribute the referral share code (from the __atmc__ref cookie set at /join) to this fresh       - \\
  // - account. the referrer is only paid once this account performs a real action, so an unverified    - \\
  // - row that never acts never pays out.                                                              - \\
  await attribute_signup_referral({
    // - typed code wins over the cookie (someone who pasted a code overrides a stale link cookie). - \\
    ref_code              : referral_code || req.cookies.get('__atmc__ref')?.value || null,
    new_account_id        : account_uuid,
    new_account_discord_id: discord?.discord_id ?? null,
    trusted_ip            : ip,
  })

  // - mint a single-use verification token + email it. send failure is non-fatal — the account exists - \\
  // - and the user can hit "resend". - \\
  const token      = await issue_auth_token(account_uuid, 'verify', __verify_ttl_s)
  const email_sent = token ? await send_verification_email(email, username, token) : false

  const res = NextResponse.json(
    models.ok_response({ email, pending_verification: true, email_sent }),
    { status: 201, headers: hdrs },
  )

  // - clear the Discord link cookies now that they've been folded into the account (or ignored). - \\
  res.cookies.delete('__atmc__signup_ctx__')
  res.cookies.delete('__atmc__signup_ui__')
  clear_referral_cookie(res)
  return res

}
