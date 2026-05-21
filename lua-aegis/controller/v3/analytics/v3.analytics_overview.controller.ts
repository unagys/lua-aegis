import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import * as env                        from '@/lib/env'
import * as analytics_dal              from '@core/database/dal/analytics'
import { make_endpoint_cache }         from '@core/cache/_simple_endpoint_cache'

// - cache owner-wide analytics rollup · 60s TTL. dashboard overview polls this; rollup itself is   - \\
// - daily-aggregated so 60s cache is well within freshness budget.                                  - \\
const __analytics_overview_cache = make_endpoint_cache('analytics:overview', 60)

/**
 * @description GET /api/v3/analytics/overview — execution stats + chart data for the dashboard overview
 * @param {NextRequest} req
 * @returns {NextResponse} 200 analytics_overview_response | 401 | 429
 */
export async function handle_analytics_overview(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`analytics_overview:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - verify session - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let owner_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    owner_id          = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // !!! cache lookup !!! \\
  const __cached = await __analytics_overview_cache.get(owner_id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response(__cached),
      { headers: hdrs },
    )
  }

  // - fetch real analytics from DB (aggregated from activity table) - \\
  const analytics = await analytics_dal.analytics_for_owner(owner_id)
  await __analytics_overview_cache.seed(owner_id, analytics)

  return NextResponse.json(
    models.ok_response(analytics),
    { headers: hdrs },
  )

}
