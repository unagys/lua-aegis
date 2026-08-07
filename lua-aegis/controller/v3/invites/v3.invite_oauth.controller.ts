import { NextRequest, NextResponse } from 'next/server'
import * as jose                      from 'jose'
import * as env                       from '@/lib/env'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import { __rl_api_public }            from '@/lib/constants'
import { invite_config_by_token }     from '@core/database/dal/invite_configs'
import { invite_base_url,
         invite_jwt_secret,
         __invite_state_cookie }      from '@/controller/v3/invites/_invite_common'

// - Invite Rewards validates its opaque token here, then hands off to the dashboard OAuth endpoint on - \\
// - the API host. Discord sees only the already-registered /api/v3/auth/by-discord callback.            - \\

/**
 * @description GET /api/v3/invites/oauth/start?token=<slug_token> — validate the Invite Rewards target
 *   and hand off to the API-host dashboard OAuth entry point.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_oauth_start(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_oauth_start:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  if (!/^[a-f0-9]{32}$/.test(token)) return new NextResponse('invite not found', { status: 404 })

  const cfg = await invite_config_by_token(token).catch(() => null)
  if (!cfg?.enabled) return new NextResponse('invite not found', { status: 404 })

  const url = new URL('/api/v3/auth/by-discord', env.env.api_url)
  url.searchParams.set('mode', 'invite')
  url.searchParams.set('token', cfg.slug_token)
  return NextResponse.redirect(url, { status: 302 })

}

/**
 * @description legacy Invite Rewards callback. It no longer exchanges authorization codes or accepts
 *   identity data; a verified in-flight legacy state is redirected back with a generic retry error.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_oauth_callback(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_oauth_cb:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const fail = (slug?: string): NextResponse => {
    const url = new URL(slug ? `/invite/${encodeURIComponent(slug)}` : '/', invite_base_url())
    if (slug) url.searchParams.set('oauth_error', '1')
    const res = NextResponse.redirect(url, { status: 302 })
    res.cookies.delete(__invite_state_cookie)
    return res
  }

  const state = req.nextUrl.searchParams.get('state') ?? ''
  if (!state) return fail()

  try {
    const { payload } = await jose.jwtVerify(state, invite_jwt_secret(), { algorithms: ['HS256'] })
    if (payload.purpose !== 'invite_oauth'
      || typeof payload.slug_token !== 'string'
      || typeof payload.slug !== 'string'
      || typeof payload.nonce !== 'string') return fail()

    const cookie_nonce = req.cookies.get(__invite_state_cookie)?.value
    if (!cookie_nonce || cookie_nonce !== payload.nonce) return fail()
    if (!/^[a-f0-9]{32}$/.test(payload.slug_token)) return fail()

    const cfg = await invite_config_by_token(payload.slug_token).catch(() => null)
    if (!cfg?.enabled || cfg.slug !== payload.slug) return fail()
    return fail(cfg.slug)
  } catch {
    return fail()
  }

}
