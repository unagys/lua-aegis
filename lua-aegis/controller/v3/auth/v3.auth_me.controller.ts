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
      role      : (payload as any).role             ?? 'member',
      exp_unix  : typeof (payload as any).exp_unix === 'number' ? (payload as any).exp_unix : 0,
    }

    // - resolve the FRESH plan + expiry from the DB so the client reflects a renewal/expiry without - \\
    // - a re-login. the JWT may be stale (minted before exp_unix existed, or before the plan       - \\
    // - changed) — the DB is the source of truth.                                                   - \\
    const account = await account_registry.registry_by_uuid(base.sub).catch(() => null)
    if (account) {
      base.role     = account.plan
      base.exp_unix = account.expiry_date_unix ?? 0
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
    const __jwt_exp  = typeof (payload as any).exp_unix === 'number' ? (payload as any).exp_unix : null
    const __jwt_role = (payload as any).role
    if (account && (__jwt_exp !== (account.expiry_date_unix ?? 0) || __jwt_role !== account.plan)) {
      try {
        const { iat: _iat, exp: _exp, token_type: _tt, ...claims } = payload as Record<string, unknown>
        const __np = { ...claims, role: account.plan, exp_unix: account.expiry_date_unix ?? 0 }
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
