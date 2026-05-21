// - serves the shared luaegisinit loader — production: pre-obfuscated file (manual Luraph), dev: plain template - \\
// - Roblox/WinInet UA check removed: game:HttpGet UA varies across executor versions/proxies                    - \\

import { NextRequest, NextResponse } from 'next/server'
import { readFileSync, existsSync }  from 'fs'
import { createHmac }                from 'node:crypto'
import { join }                      from 'path'
import { env, req_secret }           from '@/lib/env'

// - NO rate-limit on this route. response is designed to be CF-cached (middleware overrides     - \\
// - Cache-Control to s-maxage=3600 for this path). CF caches the WHOLE response including       - \\
// - X-RateLimit-* / Retry-After headers, so a rate-limit gate here would (a) attach stale       - \\
// - rate-limit numbers to every cache hit and (b) poison the cache with the "kick" payload if   - \\
// - one IP trips the limit. abuse model: browsers get rewritten to /forbidden by middleware     - \\
// - before they reach this handler. only executors + curl-style scrapers reach here, and the    - \\
// - work is cheap (file read + regex replace) so origin can absorb pre-CF traffic; post-CF the   - \\
// - cache absorbs it entirely.                                                                    - \\

// - source file selection by NODE_ENV:                                                                  - \\
// -   production  → core/loader/loader.obfuscated.luau (manually Luraph-obfuscated by the maintainer)    - \\
// -   any other   → core/loader/loader.template.lua    (plain source, easier to debug locally)            - \\
// - both files go through the SAME placeholder-substitution pipeline below — placeholders may or may not - \\
// - exist in the obfuscated file depending on whether substitution happened pre- or post-obfuscation.     - \\
// - missing placeholder is treated as "already substituted" (silent) in production, FATAL in dev.         - \\
const __template_path   = join(process.cwd(), 'core', 'loader', 'loader.template.lua')
const __obfuscated_path = join(process.cwd(), 'core', 'loader', 'loader.obfuscated.luau')

/**
 * @description GET /scripts/v4/req/luaegisinit.luau
 *   serves the shared luaegisinit loader.
 *   always returns the full template — UA check removed because game:HttpGet
 *   UA string is inconsistent across executor versions and reverse proxies.
 *
 * @param {NextRequest} req
 * @returns {NextResponse} 200 lua source | 429 | 500
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {

  // - select source by environment. production prefers the pre-obfuscated file but transparently     - \\
  // - falls back to the plain template if the obfuscated file is missing (e.g. fresh deploy before    - \\
  // - the maintainer ran their manual Luraph workflow). production-without-fallback would 500 every    - \\
  // - request — falling back to plain is a smaller incident than total loader downtime.                - \\
  const __is_prod = process.env.NODE_ENV === 'production'
  let   __src_path: string
  if (__is_prod && existsSync(__obfuscated_path)) {
    __src_path = __obfuscated_path
  } else {
    __src_path = __template_path
    if (__is_prod) {
      console.log('[ - LUAEGISINIT - ] WARN: loader.obfuscated.luau missing in production, serving plain template')
    }
  }

  let __luaegisinit_src: string
  try {
    __luaegisinit_src = readFileSync(__src_path, 'utf-8')
  } catch (e) {
    console.log(`[ - LUAEGISINIT - ] FATAL: cannot read ${__src_path}: ${(e as Error).message}`)
    return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // - bake server URL into the template — the loader's lua_aegis.config.base_url declaration uses    - \\
  // - the literal placeholder '__AEGIS_BASE_URL__' so the template can never accidentally fall back   - \\
  // - to the attacker-controllable _bsdata0[14] (see V1 hardening in patch_loader.ts). this serving   - \\
  // - path bypasses build_loader so we replicate the substitution here. dev: throw if placeholder     - \\
  // - missing (template is the source of truth). prod: silent if missing (obfuscated file may have     - \\
  // - already substituted before Luraph processing or Luraph encrypted the placeholder string).        - \\
  if (__luaegisinit_src.includes('__AEGIS_BASE_URL__')) {
    __luaegisinit_src = __luaegisinit_src.replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
  } else if (!__is_prod) {
    console.log('[ - LUAEGISINIT - ] FATAL: dev template missing __AEGIS_BASE_URL__ placeholder')
    return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // - bsdata HMAC master key: shared across all loaders served by this route. derived deterministically - \\
  // - from BOOTSTRAP_SECRET so build_bootstrap.ts (server-side bsdata signing) can derive the same key  - \\
  // - without a per-loader handoff. tampering of bsdata still invalidates the HMAC (script_uuid is in    - \\
  // - slot 13, included in the signed canonical) — the master-key tradeoff is that one loader's extracted - \\
  // - key lets an attacker forge bsdata for any script. defense-in-depth: preload tokens are signed with   - \\
  // - BOOTSTRAP_SECRET directly (not derivable from the master) so a forged bsdata alone doesn't unlock.   - \\
  // - same dev-vs-prod policy as __AEGIS_BASE_URL__ above.                                                  - \\
  if (__luaegisinit_src.includes('__AEGIS_BSDATA_HMAC_KEY__')) {
    const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __master    = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
    __luaegisinit_src = __luaegisinit_src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
  } else if (!__is_prod) {
    console.log('[ - LUAEGISINIT - ] FATAL: dev template missing __AEGIS_BSDATA_HMAC_KEY__ placeholder')
    return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // - Cache-Control left to middleware (apply_cf_cache_headers) — middleware overrides to              - \\
  // - public, max-age=600, s-maxage=3600 for this exact path so CF serves cache hits.                   - \\
  return new NextResponse(__luaegisinit_src, {
    status : 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
