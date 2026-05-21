import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'

// - server-time + jokey liveness probe. response keys are intentionally weird (literal spec). - \\
// - the "random encrypt text" `__got` field is purely for vibes — no security guarantee.        - \\

/**
 * @description build a vibes-only obfuscated string. base64 of "AEGIS|<now>|<rand>" — deterministic
 *   shape, but the contents are reshuffled per call so the value is never the same twice.
 * @returns {string}
 */
function __vibes_payload(): string {

  const __rand = Math.random().toString(36).slice(2, 14)
  const __raw  = `AEGIS|${Date.now()}|${__rand}`
  return Buffer.from(__raw, 'utf-8').toString('base64')

}

/**
 * @description GET /api/v3/system/guatakutdidarderdorjir — joke "is AEGIS up?" probe with literal
 *   weird keys (`!msg`, `:::::SERVERTIME`, `__got`, `__bandungindahplaza`) as specified.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 429
 */
export async function handle_system_guatakutdidarderdorjir(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sys_guatakut:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const __now            = new Date()
  const __server_unix    = Math.floor(__now.getTime() / 1000)
  const __server_full    = __now.toUTCString()
  const __servertime_str = `unix=${__server_unix} | full=${__server_full}`

  return NextResponse.json({
    '!msg'              : '!!!! AEGIS SERVER IS UP !!!!',
    ':::::SERVERTIME'   : __servertime_str,
    '__got'             : __vibes_payload(),
    '__bandungindahplaza': '!OK',
  }, { headers: hdrs })

}
