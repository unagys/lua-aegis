// - serves the in-game message dialog UI module — fetched lazily by the loader the first  - \\
// - time a message arrives, then cached in the loader's memory for the rest of the session.  - \\
// - mirrors luaegisinit.luau's pattern: read the source from disk per-request so deploys take - \\
// - effect immediately without restarting the server.                                          - \\
// -                                                                                              - \\
// - NO rate-limit on this route. response is designed to be CF-cached (middleware overrides     - \\
// - Cache-Control to s-maxage=3600 for this path). CF caches the WHOLE response including       - \\
// - X-RateLimit-* / Retry-After headers, so a rate-limit gate here would attach stale numbers    - \\
// - to every cache hit. abuse model: browsers get rewritten to /forbidden by middleware before    - \\
// - they reach this handler; only executors + scrapers reach here, and the work is one cheap     - \\
// - file read so origin can absorb pre-CF traffic.                                                 - \\

import { NextRequest, NextResponse } from 'next/server'
import { readFileSync }              from 'fs'
import { join }                      from 'path'

const __module_path = join(process.cwd(), 'core', 'loader', 'cdn', '_msg.lg.luau')

/**
 * @description GET /scripts/v4/req/_ui.message.luau
 *   serves the message dialog Luau module. response is `return _msg` so the loader can:
 *     local __mod = loadstring(body)()
 *     __mod.render(title, desc)
 * @param {NextRequest} _req
 * @returns {NextResponse} 200 lua source
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {

  const __src = readFileSync(__module_path, 'utf-8')

  // - Cache-Control left to middleware (apply_cf_cache_headers) — middleware overrides to              - \\
  // - public, max-age=600, s-maxage=3600 for this exact path so CF serves cache hits.                   - \\
  return new NextResponse(__src, {
    status : 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
