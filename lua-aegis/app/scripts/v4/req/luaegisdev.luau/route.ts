// - serves the ADMIN-ONLY development loader. gated 4 ways (see design 2026-06-05):                       - \\
// -   1. dev mode OFF / no build staged → 404 (indistinguishable from "route doesn't exist")              - \\
// -   2. missing / invalid / expired token → 404                                                          - \\
// -   3. served `no-store` (never CF/browser cached — must NOT be in middleware __LOADER_BOOTSTRAP_CACHEABLE) - \\
// -   4. (auth layer, separate) v9.auth_init re-checks operator + AND-allowlist                            - \\
// - serves the STAGED pending build (loader_builds/<dev_version>/) — the SAME bytes that get published.    - \\
// - until a build is staged ("Development mode first") this route 404s even with a valid token.            - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHmac }                from 'node:crypto'
import { readFileSync }              from 'node:fs'
import { join }                      from 'node:path'
import { env, req_secret }           from '@/lib/env'
import { get_dev_config }            from '@core/cache/loader_dev'
import { verify_dev_token }          from '@core/auth/dev_loader_token'
import { read_build, read_manifest } from '@core/loader/loader_builds'

const __template_path = join(process.cwd(), 'core', 'loader', 'loader.template.lua')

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
export function substitute_dev_loader_placeholders(raw: string): string {

  let __src = raw
  if (__src.includes('__AEGIS_BASE_URL__')) {
    __src = __src.replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
  }
  if (__src.includes('__AEGIS_BSDATA_HMAC_KEY__')) {
    const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __master    = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
    __src = __src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
  }
  if (__src.includes('__AEGIS_BSDATA_CIPHER_KEY__')) {
    const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __cipher    = createHmac('sha256', __bs_secret).update('bsdata-cipher-v1').digest('hex')
    __src = __src.replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
  }
  if (__src.includes('__AEGIS_SDK_HANDOFF_CIPHER_KEY__') || __src.includes('__AEGIS_SDK_HANDOFF_MAC_KEY__')) {
    const __bs_secret      = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __handoff_cipher = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-cipher-v2').digest('hex')
    const __handoff_mac    = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-mac-v2').digest('hex')
    __src = __src
      .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
      .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)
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

  // - gate 1: dev mode ON. - \\
  const cfg = await get_dev_config().catch(() => null)
  if (!cfg || !cfg.enabled) return __not_found()

  // - gate 2: signed operator token. - \\
  if (!verify_dev_token(req.nextUrl.searchParams.get('t')).ok) return __not_found()

  // - serve the build artifact: the explicitly STAGED version if set, else the newest build — so        - \\
  // - "enable dev + run" works without staging first (staging just PINS a specific build for the        - \\
  // - test-then-publish flow).                                                                           - \\
  const __ver = cfg.dev_version ?? (read_manifest()[0]?.version ?? null)
  let __raw   = __ver != null ? read_build(__ver) : null

  // - LOCAL fallback: no Luraph locally → no build exists at all. serve the plain template so the dev   - \\
  // - flow is testable end-to-end. PROD never serves plain source: a real build is required (else 404). - \\
  if (__raw == null) {
    if (process.env.NODE_ENV === 'production') return __not_found()
    try { __raw = readFileSync(__template_path, 'utf-8') } catch { return __not_found() }
  }

  const __src = substitute_dev_loader_placeholders(__raw)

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
