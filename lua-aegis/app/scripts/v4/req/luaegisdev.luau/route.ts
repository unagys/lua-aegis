// - serves the ADMIN-ONLY development loader. gated 4 ways (see design 2026-06-05):                       - \\
// -   1. dev mode flag OFF             → 404 (indistinguishable from "route doesn't exist")               - \\
// -   2. missing / invalid / expired token → 404                                                          - \\
// -   3. served `no-store` (never CF/browser cached — must NOT be in middleware __LOADER_BOOTSTRAP_CACHEABLE) - \\
// -   4. (auth layer, separate) v9.auth_init re-checks operator + AND-allowlist                            - \\
// - the dev artifact (loader.dev.obfuscated.luau) is built by `build_loader.ts --dev` on the VPS; until   - \\
// - it exists this route 404s even with a valid token. NEVER serve the plain template here.               - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHmac }                from 'node:crypto'
import { join }                      from 'node:path'
import { readFileSync, statSync }    from 'node:fs'
import { env, req_secret }           from '@/lib/env'
import { is_dev_enabled }            from '@core/cache/loader_dev'
import { verify_dev_token }          from '@core/auth/dev_loader_token'

const __dev_artifact_path = join(process.cwd(), 'core', 'loader', 'loader.dev.obfuscated.luau')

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
 * @description best-effort placeholder substitution. the dev artifact is already substituted at build
 *   time (build_loader.ts runs before Luraph), so this is a no-op safety net — replace-if-present, never
 *   throws (unlike the dev-template path in luaegisinit, this route only ever serves a built artifact).
 * @param {string} raw
 * @returns {string}
 */
function __substitute(raw: string): string {

  let __src = raw
  if (__src.includes('__AEGIS_BASE_URL__')) {
    __src = __src.replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
  }
  if (__src.includes('__AEGIS_BSDATA_HMAC_KEY__')) {
    const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __master    = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
    __src = __src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
  }
  if (__src.includes('__AEGIS_LOADER_VERSION__')) {
    __src = __src.replace(/__AEGIS_LOADER_VERSION__/g, '0')
  }
  return __src

}

/**
 * @description GET /scripts/v4/req/luaegisdev.luau?t=<token>
 *   admin-only dev loader. 404 unless dev mode is enabled AND a valid operator token is present AND the
 *   built artifact exists. served `no-store`.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 lua source | 404
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  // - gate 1: global dev flag. - \\
  if (!(await is_dev_enabled().catch(() => false))) return __not_found()

  // - gate 2: signed operator token. - \\
  if (!verify_dev_token(req.nextUrl.searchParams.get('t')).ok) return __not_found()

  // - read the dev artifact (built on the VPS). missing ⇒ 404 (don't reveal the gate passed). - \\
  let __src: string
  try {
    statSync(__dev_artifact_path)
    __src = __substitute(readFileSync(__dev_artifact_path, 'utf-8'))
  } catch {
    return __not_found()
  }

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
