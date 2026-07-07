import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as models                    from '@/models'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as account_registry          from '@core/database/dal/account_registry'
import * as cookies                   from '@core/security/cookies'
import * as csrf_token_mint           from '@core/security/csrf_token'
import * as env                       from '@/lib/env'
import { __rl_api_public }            from '@/lib/constants'
import { resolve_avatar_url }         from '@/lib/account_avatar'
import { proxy_discord_cdn_url }      from '@/lib/discord_avatar'
import { is_account_secured }         from '@core/auth/session_claims'

/**
 * @description GET /api/v3/auth/me — return session user info from JWT cookie
 * @description ?withdetails=true — include full account record from registry
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { sub, username, role, ...details? } | 401
 */
export async function handle_auth_me(req: NextRequest): Promise<NextResponse> {

  // - per-IP rate limit: dashboard hits this on every page load — cap so an unauth attacker can't  - \\
  // - brute-force JWT tokens at line-rate (still capped by jwtVerify CPU cost, but cheap to gate). - \\
  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`auth_me:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', '401'), { status: 401, headers: hdrs })
  }

  const with_details = req.nextUrl.searchParams.get('withdetails') === 'true'

  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })

    const base = {
      sub       : payload.sub                       as string,
      discord_id: (payload as any).discord_id       ?? (payload.sub as string),
      username  : (payload as any).username         ?? (payload.sub as string),
      handle    : (payload as any).handle           ?? null,
      email     : (payload as any).email            ?? null,
      avatar    : (payload as any).avatar           ?? null,
      // - migration 109: resolved avatar url (custom upload → discord → default template). carried in   - \\
      // - the JWT by build_session_claims; recomputed below from the fresh DB row so a custom-avatar     - \\
      // - change in another session reflects on the next /auth/me poll. proxy the JWT-seeded value so a  - \\
      // - legacy raw cdn.discordapp.com url is never returned even if the DB recompute below is skipped.  - \\
      avatar_url: proxy_discord_cdn_url((payload as any).avatar_url ?? null),
      role      : (payload as any).role             ?? 'member',
      exp_unix  : typeof (payload as any).exp_unix === 'number' ? (payload as any).exp_unix : 0,
      // - migration 108: secured = password set AND email verified. drives the dashboard "set your    - \\
      // - password" banner + the middleware read-only softener. cred_epoch is checked below to drop    - \\
      // - sessions older than the last password reset.                                                 - \\
      secured   : (payload as any).secured === true,
      cred_epoch: typeof (payload as any).cred_epoch === 'number' ? (payload as any).cred_epoch : 0,
    }

    // - resolve the FRESH plan + expiry from the DB so the client reflects a renewal/expiry without - \\
    // - a re-login. the JWT may be stale (minted before exp_unix existed, or before the plan       - \\
    // - changed) — the DB is the source of truth.                                                   - \\
    const account = await account_registry.registry_by_uuid(base.sub).catch(() => null)
    if (account) {
      // - a password reset bumped cred_epoch — this session predates it and must end. clear cookies + - \\
      // - 401 so the dashboard bounces to /login (the reset / new sign-in already has the fresh epoch). - \\
      if ((account.cred_epoch ?? 0) !== base.cred_epoch) {
        const __gone = NextResponse.json(models.err_response('Session expired', '401'), { status: 401, headers: hdrs })
        cookies.clear_auth_cookies(__gone)
        return __gone
      }
      base.role       = account.plan
      base.exp_unix   = account.expiry_date_unix ?? 0
      base.secured    = is_account_secured(!!account.password_set, account.email_verified === true, account.discord_id)
      base.cred_epoch = account.cred_epoch ?? 0
      base.avatar_url = resolve_avatar_url({
        account_id       : base.sub,
        avatar           : account.avatar ?? null,
        discord_id       : account.discord_id,
        custom_avatar_url: account.custom_avatar_url ?? null,
      })
    }

    const res = NextResponse.json(
      models.ok_response(with_details ? { ...base, account: account ?? null } : base),
      { headers: hdrs },
    )
    // - rotate CSRF token on every /auth/me. dashboard JS polls this on mount + focus + interval, so - \\
    // - a compromised token expires fast (15min TTL) and the client always has a fresh one in memory.  - \\
    res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(base.sub))

    // - self-heal the session cookie when the JWT drifted from the DB (plan/expiry). re-minting here - \\
    // - means the middleware read-only gate (which reads exp_unix from the JWT) enforces correctly   - \\
    // - on the very next request — no re-login needed. only re-mints on actual drift.                 - \\
    const __jwt_exp         = typeof (payload as any).exp_unix === 'number' ? (payload as any).exp_unix : null
    const __jwt_role        = (payload as any).role
    const __jwt_secured     = (payload as any).secured === true
    const __jwt_has_secured = typeof (payload as any).secured === 'boolean'
    const __fresh_secured   = account ? is_account_secured(!!account.password_set, account.email_verified === true, account.discord_id) : __jwt_secured
    // - re-mint when plan / expiry / secured drifted from the DB so the middleware gates (read-only +  - \\
    // - the secured softener) enforce on the very next request — e.g. right after the user verifies     - \\
    // - their email, this flips secured:true in the cookie without a re-login. ALSO re-mint when a      - \\
    // - pre-migration session carries NO secured claim, so legacy sessions get stamped (and gated) on   - \\
    // - their first /auth/me poll instead of waiting out the 4-day access-token TTL.                     - \\
    if (account && (__jwt_exp !== (account.expiry_date_unix ?? 0) || __jwt_role !== account.plan || __jwt_secured !== __fresh_secured || !__jwt_has_secured)) {
      try {
        const { iat: _iat, exp: _exp, token_type: _tt, ...claims } = payload as Record<string, unknown>
        const __np = { ...claims, role: account.plan, exp_unix: account.expiry_date_unix ?? 0, secured: __fresh_secured, cred_epoch: account.cred_epoch ?? 0, avatar_url: base.avatar_url }
        const [__at, __rt] = await Promise.all([
          cookies.mint_access_token(__np),
          cookies.mint_refresh_token({ ...__np, token_type: 'refresh' }),
        ])
        cookies.set_session_cookies(res, __at, __rt)
      } catch { /* non-fatal — UI already has the fresh values from the body */ }
    }

    return res
  } catch {
    return NextResponse.json(models.err_response('Invalid session', '401'), { status: 401, headers: hdrs })
  }

}
