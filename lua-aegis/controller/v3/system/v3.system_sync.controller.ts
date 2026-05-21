import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import { env }                       from '@/lib/env'

// - sync (Luarmor-style). a public pre-flight the SDK library calls BEFORE check_key, to:             - \\
// -   1. sync its clock — `st` is server unix time; the client stores `st - os.time()` and offsets     - \\
// -      every signed `_clienttime`, so signatures never fail on a skewed executor clock (±300s gate). - \\
// -   2. pick an endpoint — `nodes` is the regional auth base-URL list; the client random-picks one.    - \\
// - `cf` is the Cloudflare edge colo (informational). always HTTP 200 so game:HttpGet never throws.      - \\

interface sync_status {
  st   : number     // - server unix time (seconds) - \\
  cf   : string     // - cloudflare edge colo (IATA) or 2-char country fallback or 'XX' - \\
  nodes: string[]   // - regional auth base-urls; client picks one at runtime - \\
}

/**
 * @description GET /server/sync — server time + edge region + regional node list for the SDK.
 *   read-only, never mutates. `cf` is read from the Cloudflare `cf-ray` header suffix (no geo-IP).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 ok_response<sync_status> | 429
 */
export async function handle_system_sync(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sync:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - cloudflare adds `cf-ray: <hex>-SIN` to every origin request; the suffix is the 3-letter colo.  - \\
  // - fall back to the 2-char country header, then 'XX' when not behind cloudflare (e.g. local dev).  - \\
  const __cf_ray = req.headers.get('cf-ray') ?? ''
  const __cf     = (__cf_ray.includes('-') ? __cf_ray.split('-').pop()! : (req.headers.get('cf-ipcountry') ?? 'XX')).toUpperCase()

  const __status: sync_status = {
    st   : Math.floor(Date.now() / 1000),
    cf   : __cf,
    nodes: [...env.auth_nodes],
  }

  // - no-store: `st` must be fresh per request, never served from a CDN/edge cache. - \\
  hdrs['Cache-Control'] = 'no-store'

  // - pure payload, no envelope. the SDK reads `st`/`cf`/`nodes` flat, before it has any auth context. - \\
  return NextResponse.json(__status, { status: 200, headers: hdrs })

}
