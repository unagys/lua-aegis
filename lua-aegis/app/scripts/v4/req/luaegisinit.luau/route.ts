// - serves the shared luaegisinit loader — production: pre-obfuscated file (manual Luraph), dev: plain template - \\
// - Roblox/WinInet UA check removed: game:HttpGet UA varies across executor versions/proxies                    - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHash, createHmac }    from 'node:crypto'
import { join }                      from 'node:path'
import { env, req_secret }           from '@/lib/env'
import { load_loader_src }           from '@core/cache/loader_src_cache'

// - no rate limit: cache lives in Redis (core/cache/loader_src_cache.ts) — keyed by source revision    - \\
// - plus the render contract, so rebuilds and runtime secret/origin rotations invalidate immediately.  - \\
// - build_loader.ts rewrite auto-invalidates without a CF purge round-trip. middleware sends `no-store` - \\
// - so CF passes through; Redis absorbs the hot path. browsers get rewritten to /forbidden by middleware - \\
// - before they reach this handler; executors + curl-style scrapers reach here. Redis cache hit ~1ms.    - \\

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
let __rendered_fallback: { contract_id: string; identity: string; value: string } | null = null

/**
 * @description hash every runtime value consumed by development placeholder substitution. The
 *   digest scopes Redis and fallback entries without exposing secret-derived material in cache keys.
 * @param {boolean} use_artifact - whether the route serves a pre-rendered artifact
 * @returns {string} stable render contract identity
 */
function __render_contract_id(use_artifact: boolean): string {

  if (use_artifact) return 'rendered-artifact'

  const __secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const __master = createHmac('sha256', __secret).update('bsdata-master-v1').digest('hex')
  const __cipher = createHmac('sha256', __secret).update('bsdata-cipher-v1').digest('hex')

  return createHash('sha256')
    .update(env.app_url)
    .update('\0')
    .update(__master)
    .update('\0')
    .update(__cipher)
    .update('\0')
    .update('0')
    .digest('hex')

}

/**
 * @description run the 3 placeholder substitutions on a raw loader source. throws on missing
 *   placeholder in DEV builds (template is the source of truth); silently skips in PROD because
 *   the obfuscated file may have either pre-substituted them or had Luraph encrypt the literal.
 * @param {string}  raw     - file bytes
 * @param {boolean} use_artifact - whether placeholders were rendered before this process started
 * @returns {string}
 */
function __substitute(raw: string, use_artifact: boolean): string {

  let __src = raw

  // - bake server URL into the template — the loader's lua_aegis.config.base_url declaration uses   - \\
  // - the literal placeholder '__AEGIS_BASE_URL__' so the template can never accidentally fall back  - \\
  // - to the attacker-controllable _bsdata0[14] (see V1 hardening in patch_loader.ts).                - \\
  if (__src.includes('__AEGIS_BASE_URL__')) {
    __src = __src.replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
  } else if (!use_artifact) {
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
  } else if (!use_artifact) {
    throw new Error('dev template missing __AEGIS_BSDATA_HMAC_KEY__ placeholder')
  }

  // - __AEGIS_LOADER_VERSION__: dev uses 0 (accepts all loaders); prod obfuscated has it pre-baked. - \\
  if (__src.includes('__AEGIS_LOADER_VERSION__')) {
    __src = __src.replace(/__AEGIS_LOADER_VERSION__/g, '0')
  }

  // - bsdata v2 slot cipher: build_bootstrap ALWAYS emits v2 (ak1-encrypted slots) in dev, so the dev - \\
  // - body must carry the same key or every slot decrypts to garbage and the loader dies before it     - \\
  // - reaches auth. derived identically to build_bootstrap.ts (HMAC(secret,'bsdata-cipher-v1')); prod   - \\
  // - has it pre-baked by build_loader.                                                                 - \\
  if (__src.includes('__AEGIS_BSDATA_CIPHER_KEY__')) {
    const __bs_secret_c = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __cipher      = createHmac('sha256', __bs_secret_c).update('bsdata-cipher-v1').digest('hex')
    __src = __src.replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
  } else if (!use_artifact) {
    throw new Error('dev template missing __AEGIS_BSDATA_CIPHER_KEY__ placeholder')
  }

  if (__src.includes('__AEGIS_SDK_HANDOFF_CIPHER_KEY__') || __src.includes('__AEGIS_SDK_HANDOFF_MAC_KEY__')) {
    const __bs_secret_h    = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __handoff_cipher = createHmac('sha256', __bs_secret_h).update('sdk-loader-handoff-cipher-v2').digest('hex')
    const __handoff_mac    = createHmac('sha256', __bs_secret_h).update('sdk-loader-handoff-mac-v2').digest('hex')
    __src = __src
      .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
      .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)
  } else if (!use_artifact) {
    throw new Error('dev template missing SDK handoff key placeholders')
  }

  return __src

}

/**
* @description GET /scripts/v4/req/luaegisinit.luau
 *   serves the shared luaegisinit loader. Redis-cached by source and render identity, with a fallback for
 *   transient disk errors. UA check removed because game:HttpGet UA varies across executor versions.
 * @param {NextRequest} _req
 * @returns {NextResponse} 200 lua source | 500 | 503
 */
// - The route ignores `v` as an artifact selector and always reads the latest promoted file. Caches   - \\
// - may retain the body but must revalidate every request, so an old query value cannot keep a retired - \\
// - loader alive after the minimum version changes. Redis absorbs the origin file-read hot path.       - \\
const __EDGE_MAX_AGE_S      = 0
const __EDGE_CDN_MAX_AGE_S  = 0

export async function GET(req: NextRequest): Promise<NextResponse> {

  const __t_total = performance.now()
  const __use_artifact = process.env.NODE_ENV === 'production'
    || process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
  const __path        = __use_artifact ? __obfuscated_path : __template_path
  const __prefix      = __use_artifact ? 'luaegisinit_artifact' : 'luaegisinit_dev'
  const __contract_id = __render_contract_id(__use_artifact)

  let __src     : string
  let __timing  : string
  let __identity: string

  try {
    const __r = await load_loader_src({
      file_path: __path,
      prefix   : __prefix,
      variant  : __contract_id,
      render   : (raw) => __substitute(raw, __use_artifact),
    })
    __src      = __r.value
    __identity = __r.identity
    __rendered_fallback = { contract_id: __contract_id, identity: __identity, value: __src }
    const __t  = __r.timings
    __timing   = `stat;dur=${__t.stat_ms.toFixed(2)}, cache;desc="hit=${__t.cache_hit}";dur=${__t.redis_ms.toFixed(2)}, disk;dur=${__t.disk_ms.toFixed(2)}, render;dur=${__t.render_ms.toFixed(2)}`
  } catch (e) {
    // - disk read / stat / substitute failed. fall back to the last good rendered payload.       - \\
    // - prod with no fallback → 503. dev with no fallback → 500. NEVER serve plain template in prod. - \\
    if (__rendered_fallback?.contract_id === __contract_id) {
      console.log(`[ - LUAEGISINIT - ] WARN: source unreadable (${(e as Error).message}), serving in-memory fallback`)
      __src      = __rendered_fallback.value
      __identity = __rendered_fallback.identity
      __timing   = `error;desc="${(e as Error).message.replace(/[",;]/g, ' ')}"`
    } else if (__use_artifact) {
      console.log(`[ - LUAEGISINIT - ] FATAL: no payload available (${(e as Error).message}) — refusing to serve plain source`)
      return new NextResponse('-- unavailable\n', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    } else {
      console.log(`[ - LUAEGISINIT - ] FATAL: cannot render template: ${(e as Error).message}`)
      return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }
  }

  // - ETag binds the file revision and render contract, so a rebuild or secret/origin rotation revalidates. - \\
  const __etag = `"${__identity}"`

  // - If-None-Match short-circuit. CF (or any cache) sends back the previous ETag on revalidate; if it - \\
  // - matches we skip the 254KB body and return 304. typical 304 = ~5-10ms vs ~100-400ms full transfer. - \\
  const __if_none_match = req.headers.get('if-none-match')
  if (__if_none_match === __etag) {
    const __total_ms = performance.now() - __t_total
    return new NextResponse(null, {
      status : 304,
      headers: {
        'Cache-Control'    : `public, max-age=${__EDGE_MAX_AGE_S}, s-maxage=${__EDGE_CDN_MAX_AGE_S}, must-revalidate`,
        'CDN-Cache-Control': `public, s-maxage=${__EDGE_CDN_MAX_AGE_S}`,
        'ETag'             : __etag,
        'Server-Timing'    : `${__timing}, total;dur=${__total_ms.toFixed(2)}, 304_match;dur=0`,
      },
    })
  }

  // - self-heal signing (2026-07-02): HMAC(bsdata_master, body) in x-lg-sig so the loader can verify - \\
  // - this loadstring'd bootstrap wasn't tampered in transit. same master the loader bakes (from      - \\
  // - BOOTSTRAP_SECRET), keyed as raw bytes to match the loader's hmac_sha256.hex. loader = optional.  - \\
  const __bs_master = createHmac('sha256', req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')).update('bsdata-master-v1').digest('hex')
  const __body_sig  = createHmac('sha256', Buffer.from(__bs_master, 'hex')).update(__src).digest('hex')

  const __total_ms = performance.now() - __t_total
  return new NextResponse(__src, {
    status : 200,
    headers: {
      'Content-Type'     : 'text/plain; charset=utf-8',
      'x-lg-sig'         : __body_sig,
      // - Caches may store the latest body, but max-age=0 requires origin revalidation before reuse. - \\
      'Cache-Control'    : `public, max-age=${__EDGE_MAX_AGE_S}, s-maxage=${__EDGE_CDN_MAX_AGE_S}, must-revalidate`,
      // - CDN-Cache-Control also disables a stale Cloudflare hit for an old `v` query value. - \\
      'CDN-Cache-Control': `public, s-maxage=${__EDGE_CDN_MAX_AGE_S}`,
      'ETag'             : __etag,
      // - Server-Timing exposes per-phase ms breakdown to anyone with the response. safe to ship:    - \\
      // - cache hit/miss + Redis latency are diagnostic, not security-sensitive. lets the operator   - \\
      // - confirm in DevTools / curl -i whether slowness is Redis (cache;dur high) vs disk (disk;dur - \\
      // - high) vs network-only (handler returns fast).                                               - \\
      'Server-Timing'    : `${__timing}, total;dur=${__total_ms.toFixed(2)}`,
    },
  })

}
