// - serves the shared luaegisinit loader — production: pre-obfuscated file (manual Luraph), dev: plain template - \\
// - executor gate: UA primary + fingerprint fallback. mirrors v4 loader-serve.                                   - \\

import { NextRequest, NextResponse }    from 'next/server'
import { createHmac }                   from 'node:crypto'
import { join }                         from 'node:path'
import { env, req_secret }              from '@/lib/env'
import { load_loader_src }              from '@core/cache/loader_src_cache'
import * as middleware                  from '@core/security/requestGuard'
import { __loader_allowed_ua_patterns } from '@/lib/constants'

// - no rate limit: cache lives in Redis (core/cache/loader_src_cache.ts) — keyed by file mtime so a   - \\
// - build_loader.ts rewrite auto-invalidates without a CF purge round-trip. middleware sends `no-store` - \\
// - so CF passes through; Redis absorbs the hot path. browsers get rewritten to /forbidden by middleware - \\
// - before they reach this handler; executors + curl-style scrapers reach here. Redis cache hit ~1ms.    - \\

// - kick payload returned when UA + fingerprint both miss. served at 200 + text/plain so the calling   - \\
// - game:HttpGet resolves and the executor evaluates the kick line (a 403 would make many executors    - \\
// - throw on HttpGet before the kick line runs). identical pattern to v4 loader-serve.                  - \\
const __KICK_MESSAGE = 'Your executor might not be supported, join discord.gg/getsades for more information'
const __KICK_LUA     = `game:GetService("Players").LocalPlayer:Kick(${JSON.stringify(__KICK_MESSAGE)})\n`

// - cache-bypass triple. middleware also sets these, but we redundantly attach them on every response  - \\
// - here so the route is self-defensive against future middleware regressions OR a CF cache rule that  - \\
// - overrides middleware-set headers. without these, an early kick response that hit CF before this    - \\
// - deploy could be served back to legit executors as a stale 200 (false positive on the UA gate).     - \\
// - Vary: User-Agent additionally segregates any downstream cache by UA so kick-UAs and valid-UAs      - \\
// - can never cross-contaminate. CDN-Cache-Control + Cloudflare-CDN-Cache-Control take precedence on   - \\
// - CF over plain Cache-Control.                                                                        - \\
const __NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control'                : 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
  'Pragma'                       : 'no-cache',
  'Expires'                      : '0',
  'Vary'                         : 'User-Agent',
}

// - source file selection by NODE_ENV:                                                                  - \\
// -   production  → core/loader/loader.obfuscated.luau (Luraph-obfuscated, rebuilt on deploy)             - \\
// -   any other   → core/loader/loader.template.lua    (plain source, easier to debug locally)            - \\
// - the obfuscated file already had its placeholders substituted at build time, so the substitution       - \\
// - block below is a no-op in prod; in dev it fills the template placeholders.                            - \\
// - SECURITY: production NEVER serves the plain template — that would open-source the loader. if the      - \\
// - obfuscated file is briefly unreadable (mid-deploy file swap) we serve the in-memory cache of the last - \\
// - good payload; if no payload is available at all we fail closed (503), never falling through to plain. - \\
const __template_path   = join(process.cwd(), 'core', 'loader', 'loader.template.lua')
const __obfuscated_path = join(process.cwd(), 'core', 'loader', 'loader.obfuscated.luau')

// - in-memory fallback for when statSync / readFileSync briefly fails (mid-deploy file swap). holds  - \\
// - the LAST successfully rendered payload, so we keep serving valid bytes through transient disk     - \\
// - errors. Redis cache covers the hot path; this is the defensive last line BEFORE 503.              - \\
let __rendered_fallback: string | null = null

/**
 * @description run the 3 placeholder substitutions on a raw loader source. throws on missing
 *   placeholder in DEV builds (template is the source of truth); silently skips in PROD because
 *   the obfuscated file may have either pre-substituted them or had Luraph encrypt the literal.
 * @param {string}  raw     - file bytes
 * @param {boolean} is_prod - whether NODE_ENV === 'production'
 * @returns {string}
 */
function __substitute(raw: string, is_prod: boolean): string {

  let __src = raw

  // - bake server URL into the template — the loader's lua_aegis.config.base_url declaration uses   - \\
  // - the literal placeholder '__AEGIS_BASE_URL__' so the template can never accidentally fall back  - \\
  // - to the attacker-controllable _bsdata0[14] (see V1 hardening in patch_loader.ts).                - \\
  if (__src.includes('__AEGIS_BASE_URL__')) {
    __src = __src.replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
  } else if (!is_prod) {
    throw new Error('dev template missing __AEGIS_BASE_URL__ placeholder')
  }

  // - bsdata HMAC master key: shared across all loaders served by this route. derived deterministically - \\
  // - from BOOTSTRAP_SECRET so build_bootstrap.ts (server-side bsdata signing) can derive the same key  - \\
  // - without a per-loader handoff. tampering of bsdata still invalidates the HMAC (script_uuid is in    - \\
  // - slot 13, included in the signed canonical).                                                        - \\
  if (__src.includes('__AEGIS_BSDATA_HMAC_KEY__')) {
    const __bs_secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __master    = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
    __src = __src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
  } else if (!is_prod) {
    throw new Error('dev template missing __AEGIS_BSDATA_HMAC_KEY__ placeholder')
  }

  // - __AEGIS_LOADER_VERSION__: dev uses 0 (accepts all loaders); prod obfuscated has it pre-baked. - \\
  if (__src.includes('__AEGIS_LOADER_VERSION__')) {
    __src = __src.replace(/__AEGIS_LOADER_VERSION__/g, '0')
  }

  return __src

}

/**
 * @description GET /scripts/v4/req/luaegisinit.luau
 *   serves the shared luaegisinit loader. Redis-cached by file mtime, with an in-memory fallback for
 *   transient disk errors. executor gate: UA primary + fingerprint fallback (same as v4 loader-serve).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 lua source | 200 kick lua (UA gate miss) | 500 | 503
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  // - executor gate. UA list = models/executor-useragent/allowed.json; fingerprint fallback catches  - \\
  // - executors with quirky / new UAs as long as they send a known `<name>-fingerprint` header. both - \\
  // - miss → kick lua at 200 (so HttpGet resolves and the executor evaluates the kick).               - \\
  const __ua    = req.headers.get('user-agent') ?? ''
  const __ua_ok = __loader_allowed_ua_patterns.some(re => re.test(__ua))
  if (!__ua_ok) {
    const __fp = middleware.get_executor_fingerprint(req)
    if (!__fp) {
      return new NextResponse(__KICK_LUA, {
        status : 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...__NO_CACHE_HEADERS },
      })
    }
  }

  const __is_prod = process.env.NODE_ENV === 'production'
  const __path    = __is_prod ? __obfuscated_path : __template_path
  const __prefix  = __is_prod ? 'luaegisinit_prod' : 'luaegisinit_dev'

  let __src: string
  try {
    __src = await load_loader_src({
      file_path: __path,
      prefix   : __prefix,
      render   : (raw) => __substitute(raw, __is_prod),
    })
    __rendered_fallback = __src
  } catch (e) {
    // - disk read / stat / substitute failed. fall back to the last good rendered payload.       - \\
    // - prod with no fallback → 503. dev with no fallback → 500. NEVER serve plain template in prod. - \\
    if (__rendered_fallback !== null) {
      console.log(`[ - LUAEGISINIT - ] WARN: source unreadable (${(e as Error).message}), serving in-memory fallback`)
      __src = __rendered_fallback
    } else if (__is_prod) {
      console.log(`[ - LUAEGISINIT - ] FATAL: no payload available (${(e as Error).message}) — refusing to serve plain source`)
      return new NextResponse('-- unavailable\n', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...__NO_CACHE_HEADERS } })
    } else {
      console.log(`[ - LUAEGISINIT - ] FATAL: cannot render template: ${(e as Error).message}`)
      return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...__NO_CACHE_HEADERS } })
    }
  }

  return new NextResponse(__src, {
    status : 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', ...__NO_CACHE_HEADERS },
  })

}
