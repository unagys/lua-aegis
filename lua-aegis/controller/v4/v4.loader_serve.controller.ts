// - v4 loader serve — serves the _bsdata0 bootstrap at /scripts/v4/loaders/:script_id.lua - \\
// - on cache miss the bootstrap fetches the full loader from /api/v8/init/:uuid.lua - \\

import { NextRequest, NextResponse }      from 'next/server'
import * as projects_dal                   from '@core/database/dal/projects'
import { build_bootstrap }                from '@core/loader/build_bootstrap'
import { inspect_auth_nodes }             from '@core/loader/auth_nodes'
import { is_cache_enabled,
         is_fmt1_rekey_enabled }          from '../v9/_v9_rekey'
import { env }                            from '@/lib/env'
import { select_geo_nodes }               from '@/lib/geo_nodes'
import { is_dev_enabled }                 from '@core/cache/loader_dev'
import { verify_dev_token }               from '@core/auth/dev_loader_token'
import { customer_e2e_runtime_origin }    from '@core/loader/customer_e2e_build'

// - standard UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx - \\
const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// - bootstrap output cache. closes H-4: without this, every loader fetch ran a fresh DB read +     - \\
// - build_bootstrap (~10-20ms CPU: AK1 encrypt × 2, HMAC-SHA256 × 2, SHA1, randomBytes × 9, XOR     - \\
// - encode, ~20 Lua-escape ops). a botnet hitting one script with rotating IPs amplified the cost   - \\
// - by N. with this cache a single script gets ONE build per 5 min instead of N builds per second.   - \\
// -                                                                                                    - \\
// - safety: the bsdata seed/build_ts inside the cached bootstrap is also cached — N concurrent         - \\
// - sessions share the same seed for up to 5 min. legitimate anti-replay still works because the      - \\
// - /api/v9/auth/init nonce store (DB-backed) is single-use per request regardless of seed reuse.     - \\
// -                                                                                                     - \\
// - staleness: a script config edit (rename, flag flip) takes up to 5 min to propagate. acceptable     - \\
// - for the use case (loader configs change infrequently); shorter TTL kills the hit rate.              - \\
const __BOOTSTRAP_TTL_MS      = 5 * 60 * 1000
const __BOOTSTRAP_CACHE_LIMIT = 256

interface __bootstrap_cache_entry {
  src       : string
  expires_at: number
  node_key  : string
}

const __bootstrap_cache = new Map<string, __bootstrap_cache_entry>()


/**
 * @description GET /scripts/v4/loaders/:script_id.lua
 *   serves the full patched loader lua source for a script.
 *   script_id = UUID of the script (stable, shareable URL).
 *   no auth required — the URL itself is the access token.
 *   optional query: key=<32-char> — embeds key in entry-point (personalized loader)
 *
 * @param {NextRequest}                   req
 * @param {{ script_id: string }} params  - script_id.lua segment from Next.js
 * @returns {NextResponse} 200 lua source | 400 | 404 | 429 | 500
 */
export async function handle_loader_serve(
  req   : NextRequest,
  params: { script_id: string },
): Promise<NextResponse> {

  const hdrs: Record<string, string> = {}

  // - browser gate (defense-in-depth) — no executor allowlist / fingerprint check anymore. only      - \\
  // - real browsers are blocked: they send `Accept: text/html`, which executors / Roblox HttpGet      - \\
  // - never do. browsers are normally rewritten to /forbidden by middleware before reaching here;     - \\
  // - this is the fallback in case a text/html request slips past the matcher. every non-browser      - \\
  // - caller passes through and gets the loader.                                                       - \\
  const accept = req.headers.get('accept') ?? ''
  if (accept.includes('text/html')) {
    return new NextResponse('-- forbidden_browser\n', { status: 403, headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  }

  // - strip .lua extension if present - \\
  const script_id = params.script_id.replace(/\.lua$/, '')

  if (!__uuid_re.test(script_id)) {
    return new NextResponse('-- invalid_id\n', { status: 400, headers: hdrs })
  }

  // - fetch the authoritative script state before node inspection or cache work. - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_id)
  } catch {
    return new NextResponse('-- internal\n', { status: 500, headers: hdrs })
  }

  if (!script_row) {
    return new NextResponse('-- not_found\n', { status: 404, headers: hdrs })
  }
  if (script_row.status !== 'active') {
    return new NextResponse('-- script_inactive\n', {
      status : 403,
      headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }

  // - resolve routing and cache keys only after the authoritative status gate. a cached bootstrap    - \\
  // - must stop working immediately after an operator disables its script.                            - \\
  const __want_dev  = req.nextUrl.searchParams.get('dev') === '1' && !!req.nextUrl.searchParams.get('t')
  const __country   = (req.headers.get('cf-ipcountry') ?? 'XX').toUpperCase()
  const __nodes     = await inspect_auth_nodes(env.auth_nodes, env.auth_nodes_drained)
  const __geo_nodes = select_geo_nodes(__country, __nodes.live)
  const __node_key  = `${__nodes.contract_id}|${__geo_nodes.join(',')}|${__nodes.unavailable.join(',')}`
  const __cache_key = `${script_id}|${__country}`

  // - cache fast-path is safe only after the authoritative active-state check above. - \\
  const __now_ms = Date.now()
  const __cached = __want_dev ? undefined : __bootstrap_cache.get(__cache_key)
  if (__cached && __cached.node_key === __node_key && __now_ms < __cached.expires_at) {
    return new NextResponse(__cached.src, {
      status : 200,
      headers: {
        ...hdrs,
        'Content-Type' : 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  }

  let __runtime_loader_url: string
  try {
    __runtime_loader_url = customer_e2e_runtime_origin(
      env.loader_url,
      process.env.LOADER_CUSTOMER_E2E_RUNTIME,
      process.env.E2E_LOADER_ORIGIN,
    )
  } catch (e) {
    console.log('[ - V4 LOADER SERVE - ] invalid customer E2E runtime origin:', (e as Error).message)
    return new NextResponse('-- build_failed\n', { status: 500, headers: hdrs })
  }

  // - shared bootstrap params. PR-2: app_url = loader_url (loader.luaegis.net in prod) so              - \\
  // - /scripts/v4/req/* + /api/v9/* hit the loader subdomain directly; legacy luaegis.net hits get     - \\
  // - 301'd by middleware.                                                                              - \\
  const __bs_params = {
    script_uuid       : script_row.id,
    project_id        : script_row.project_id,
    app_url           : __runtime_loader_url,
    version           : script_row.version,
    heartbeat_interval: script_row.heartbeat ? 20 : 0,
    script_name       : script_row.name,
    preinit_code      : script_row.preinit_code,
    flags_src         : {
      ffa_mode       : script_row.ffa_mode,
      dev_consoles   : script_row.dev_consoles,
      heartbeat      : script_row.heartbeat,
      fast_mode      : script_row.fast_mode,
      auto_sec_update: script_row.auto_sec_update,
      // - bit 5: cache default-ON for format-1 (excl format-2, which uses per-session reblob → never  - \\
      // - cached). tells the loader the blob is cacheable (build-stable cdn_key). /pl + /start derive   - \\
      // - the matching key via the same is_cache_enabled. kill via LUA_AEGIS_CACHE_DISABLE=1.           - \\
      cacheable      : is_cache_enabled() && (script_row.obf_format ?? 1) < 2,
      // - bit 6: the real body rides the /start response for a re-keyed script, so /pl only returns a - \\
      // - marker. same predicate the rekey module uses, so the two can never disagree.                 - \\
      deferred_body  : (script_row.obf_format ?? 1) >= 2 || is_fmt1_rekey_enabled(),
    },
    // - The exact compatible node set rides the signed bootstrap, eliminating discovery latency. - \\
    auth_nodes         : __geo_nodes,
    auth_nodes_drained : __nodes.unavailable,
    auth_nodes_contract: __nodes.contract_id,
  }

  // - DEV path: dev mode ON + valid operator token → serve a bootstrap whose init-fetch points at the  - \\
  // - custom-obf dev artifact (luaegisdev.luau). NOT cached. invalid/expired token falls through to the - \\
  // - normal loader below (no signal, no leak).                                                          - \\
  if (__want_dev) {
    const __dev_t  = req.nextUrl.searchParams.get('t') as string
    const __dev_ok = (await is_dev_enabled().catch(() => false)) && verify_dev_token(__dev_t).ok
    if (__dev_ok) {
      try {
        const __dev_src = build_bootstrap({ ...__bs_params, dev_token: __dev_t })
        return new NextResponse(__dev_src, {
          status : 200,
          headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        })
      } catch (e) {
        console.log('[ - V4 LOADER SERVE - ] dev build_bootstrap failed:', (e as Error).message)
        return new NextResponse('-- build_failed\n', { status: 500, headers: hdrs })
      }
    }
  }

  // - build _bsdata0 bootstrap (normal) - \\
  let bootstrap_src: string
  try {
    bootstrap_src = build_bootstrap(__bs_params)
  } catch (e) {
    console.log('[ - V4 LOADER SERVE - ] build_bootstrap failed:', (e as Error).message)
    return new NextResponse('-- build_failed\n', { status: 500, headers: hdrs })
  }

  // - LRU-evict oldest entry if the cache is at capacity. Map iteration is insertion order, so the - \\
  // - first key is the oldest. capped at __BOOTSTRAP_CACHE_LIMIT to bound memory.                    - \\
  if (__bootstrap_cache.size >= __BOOTSTRAP_CACHE_LIMIT) {
    const __oldest = __bootstrap_cache.keys().next().value
    if (__oldest !== undefined) __bootstrap_cache.delete(__oldest)
  }
  __bootstrap_cache.set(__cache_key, {
    src       : bootstrap_src,
    expires_at: __now_ms + __BOOTSTRAP_TTL_MS,
    node_key  : __node_key,
  })

  return new NextResponse(bootstrap_src, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}

/**
 * @description drop the cached bootstrap for a single script. called by dashboard endpoints that
 *   mutate script config (rename, flag flip) so the change propagates instantly instead of waiting
 *   on the 5-min TTL. silently no-ops when the script isn't cached.
 * @param {string} script_id
 * @returns {void}
 */
export function invalidate_bootstrap_cache(script_id: string): void {

  for (const __key of __bootstrap_cache.keys()) {
    if (__key.startsWith(`${script_id}|`)) __bootstrap_cache.delete(__key)
  }

}
