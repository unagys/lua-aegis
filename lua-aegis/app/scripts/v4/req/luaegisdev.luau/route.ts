// - serves the ADMIN-ONLY development loader. gated 4 ways (see design 2026-06-05):                       - \\
// -   1. dev mode OFF / no build staged → 404 (indistinguishable from "route doesn't exist")              - \\
// -   2. missing / invalid / expired token → 404                                                          - \\
// -   3. served `no-store` (never CF/browser cached — must NOT be in middleware __LOADER_BOOTSTRAP_CACHEABLE) - \\
// -   4. (auth layer, separate) v9.auth_init re-checks operator + AND-allowlist                            - \\
// - serves the STAGED pending build (loader_builds/<dev_version>/) — the SAME bytes that get published.    - \\
// - until a build is staged ("Development mode first") this route 404s even with a valid token.            - \\

import { connection, NextRequest, NextResponse } from 'next/server'
import { get_dev_config,
         is_pinned_dev_config }      from '@core/cache/loader_dev'
import { verify_dev_token }          from '@core/auth/dev_loader_token'
import { read_verified_pending_build } from '@core/loader/loader_builds'

/**
 * @description a 404 that matches the loader's text-404 convention (`-- not_found`), `no-store` so it
 *   never sticks in a cache. used for every gate failure so the route is indistinguishable from absent.
 * @returns {NextResponse}
 */
function __not_found(): NextResponse {

  return new NextResponse('-- not_found\n', {
    status : 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  })

}

/**
 * @description GET /scripts/v4/req/luaegisdev.luau?t=<token>
 *   admin-only dev loader. 404 unless dev mode is enabled AND a valid operator token is present AND the
 *   built artifact exists. served `no-store`.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 lua source | 404
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  // - Token verification depends on the incoming query string, so this route cannot be prerendered. - \\
  await connection()

  // - gate 1: dev mode ON. - \\
  const cfg = await get_dev_config().catch(() => null)
  if (!cfg || !is_pinned_dev_config(cfg)) return __not_found()

  // - gate 2: signed operator token. - \\
  if (!verify_dev_token(req.nextUrl.searchParams.get('t'), {
    loader_version: cfg.dev_version as number,
    stage_id      : cfg.dev_stage_id as string,
    sha256        : cfg.dev_sha256 as string,
  }).ok) return __not_found()

  // - Serve only the explicitly staged version. Never substitute the newest manifest row: a stale - \\
  // - operator token must not select an artifact that was not pinned by the staging action.        - \\
  const __pending = read_verified_pending_build(cfg.dev_version as number)
  if (
    !__pending
    || __pending.build.sha256 !== cfg.dev_sha256
    || __pending.build.size_bytes !== cfg.dev_size_bytes
  ) return __not_found()
  const __src = __pending.content

  return new NextResponse(__src, {
    status : 200,
    headers: {
      'Content-Type'                : 'text/plain; charset=utf-8',
      'Cache-Control'               : 'no-store',
      'CDN-Cache-Control'           : 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store',
    },
  })

}
