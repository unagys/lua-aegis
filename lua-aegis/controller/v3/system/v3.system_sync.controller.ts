import { NextRequest, NextResponse } from 'next/server'
import { env }                       from '@/lib/env'
import { select_geo_nodes }          from '@/lib/geo_nodes'
import { inspect_auth_nodes }        from '@core/loader/auth_nodes'

// - sync (Luarmor-style). a public pre-flight the SDK library calls BEFORE check_key, to:             - \\
// -   1. sync its clock — `st` is server unix time; the client stores `st - os.time()` and offsets     - \\
// -      every signed `_clienttime`, so signatures never fail on a skewed executor clock (±300s gate). - \\
// -   2. pick an endpoint — `nodes` is the regional auth base-URL list; the client random-picks one.    - \\
// - `cf` is the Cloudflare edge colo (informational). always HTTP 200 so game:HttpGet never throws.      - \\

interface sync_status {
  st        : number     // - server unix time (seconds) - \\
  cf        : string     // - cloudflare edge colo (IATA) or 2-char country fallback or 'XX' - \\
  nodes     : string[]   // - geo-nearest auth base-urls; SDK races by latency when >1 - \\
  nodes_full: string[]   // - drained, unhealthy, or incompatible nodes; SDK skips these - \\
}

/**
 * @description GET /server/sync — server time + edge region + regional node list for the SDK.
 *   read-only, never mutates. `cf` is read from the Cloudflare `cf-ray` header suffix (no geo-IP).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 ok_response<sync_status> | 429
 */
export async function handle_system_sync(req: NextRequest): Promise<NextResponse> {

  // - cloudflare adds `cf-ray: <hex>-SIN` to every origin request; the suffix is the 3-letter colo.  - \\
  // - fall back to the 2-char country header, then 'XX' when not behind cloudflare (e.g. local dev).  - \\
  const __cf_ray  = req.headers.get('cf-ray') ?? ''
  const __country = (req.headers.get('cf-ipcountry') ?? 'XX').toUpperCase()
  const __cf      = (__cf_ray.includes('-') ? __cf_ray.split('-').pop()! : __country).toUpperCase()
  // - Isolated customer-path runs must stay on their contract-bound local origin. A production  - \\
  // - regional node uses a different bootstrap secret, so advertising it would invalidate LH2. - \\
  const __isolated_runtime = process.env.NODE_ENV !== 'production'
    && process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
  const __nodes = __isolated_runtime
    ? { live: [], unavailable: [] }
    : await inspect_auth_nodes(env.auth_nodes, env.auth_nodes_drained)

  // - Return only nodes whose live loader contract matches this origin. - \\
  const __status: sync_status = {
    st        : Math.floor(Date.now() / 1000),
    cf        : __cf,
    nodes     : select_geo_nodes(__country, __nodes.live),
    nodes_full: __nodes.unavailable,
  }

  // - pure payload, no envelope. the SDK reads `st`/`cf`/`nodes` flat, before it has any auth context. - \\
  // - no-store: `st` must be fresh per request, never served from a CDN/edge cache.                     - \\
  return NextResponse.json(__status, { status: 200, headers: { 'Cache-Control': 'no-store' } })

}
