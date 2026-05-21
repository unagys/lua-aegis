import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'

// - tiny liveness probe with intentionally cryptic keys (literal spec). - \\
// - `s_t` = server tag (region) ; `t` = up flag ; `__got` = ack. - \\

/**
 * @description GET /api/v3/system/checkmasiidupapakaga — joke liveness probe.
 *   returns the literal weird-keyed shape from spec; meant for vibes-checking the server.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 429
 */
export async function handle_system_checkmasiidupapakaga(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sys_checkidup:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  return NextResponse.json({
    '__got': true,
    's_t'  : process.env.AEGIS_SERVER_TAG ?? 'ID/JG',
    't'    : true,
  }, { headers: hdrs })

}
