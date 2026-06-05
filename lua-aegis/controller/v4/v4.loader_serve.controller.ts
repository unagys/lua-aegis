// - v4 loader serve — serves the _bsdata0 bootstrap at /scripts/v4/loaders/:script_id.lua - \\
// - on cache miss the bootstrap fetches the full loader from /api/v8/init/:uuid.lua - \\

import { NextRequest, NextResponse }      from 'next/server'
import * as middleware                     from '@core/security/requestGuard'
import * as projects_dal                   from '@core/database/dal/projects'
import { build_bootstrap }                from '@core/loader/build_bootstrap'
import { __loader_allowed_ua_patterns }   from '@/lib/constants'
import { env }                            from '@/lib/env'
import { is_dev_enabled }                 from '@core/cache/loader_dev'
import { verify_dev_token }               from '@core/auth/dev_loader_token'

// - standard UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx - \\
const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// - reject body for the fingerprint gate. returned as 200 + valid lua so that game:HttpGet         - \\
// - + loadstring will execute it — the executor's player gets kicked with a clear, actionable     - \\
// - message instead of the request silently failing or returning an unhandled non-2xx status.     - \\
// - using GetService("Players") (not game.Players) keeps it resilient if Players hasn't replicated - \\
// - to the legacy property path yet on early-join scripts.                                         - \\
const __KICK_MESSAGE = 'Your executor might not be supported, join discord.gg/getsades for more information'
const __KICK_LUA     = `game:GetService("Players").LocalPlayer:Kick(${JSON.stringify(__KICK_MESSAGE)})\n`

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

  // - executor gate — pass if EITHER the UA matches the allowlist OR the request carries a known    - \\
  // - `<name>-fingerprint` header. UA list = models/executor-useragent/allowed.json; fingerprint     - \\
  // - allowlist = models/executor-fingerprint/allowed.json (both compiled at module load).            - \\
  // -                                                                                                  - \\
  // -   UA primary, fingerprint fallback — most legit executors send a recognizable UA so the         - \\
  // -   common path skips the header scan entirely. fingerprint catches executors with quirky or new   - \\
  // -   UAs that aren't in the list yet, as long as their auth-flow fingerprint header is present.     - \\
  // -                                                                                                    - \\
  // -   get_executor_fingerprint returns null when zero known fingerprint headers are present OR when   - \\
  // -   two+ are present (multi-header injection attempt). both cases = kick when UA also missed.       - \\
  // -                                                                                                     - \\
  // - kick payload returned at status 200 so game:HttpGet resolves and the executor actually runs the    - \\
  // - kick line — status 403 would make many executors throw on HttpGet before the kick evaluates.       - \\
  const ua    = req.headers.get('user-agent') ?? ''
  const ua_ok = __loader_allowed_ua_patterns.some(re => re.test(ua))
  if (!ua_ok) {
    const __fp = middleware.get_executor_fingerprint(req)
    if (!__fp) {
      return new NextResponse(__KICK_LUA, { status: 200, headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
    }
  }

  // - strip .lua extension if present - \\
  const script_id = params.script_id.replace(/\.lua$/, '')

  if (!__uuid_re.test(script_id)) {
    return new NextResponse('-- invalid_id\n', { status: 400, headers: hdrs })
  }

  // - cache fast-path: skip the DB read + build_bootstrap CPU work when we already have a fresh     - \\
  // - bootstrap for this script_id. the rate-limit + UA gates above always run, so per-IP abuse is   - \\
  // - still bounded.                                                                                  - \\
  // - DEV LOADER routing flag: an operator dev snippet hits this with ?dev=1&t=<token>. it must NOT use - \\
  // - the shared bootstrap cache (per-token, low-volume, and caching it would pollute what normal users  - \\
  // - get). resolved below, after the script row is fetched.                                              - \\
  const __want_dev = req.nextUrl.searchParams.get('dev') === '1' && !!req.nextUrl.searchParams.get('t')

  const __now_ms = Date.now()
  const __cached = __want_dev ? undefined : __bootstrap_cache.get(script_id)
  if (__cached && __now_ms < __cached.expires_at) {
    return new NextResponse(__cached.src, {
      status : 200,
      headers: {
        ...hdrs,
        'Content-Type' : 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  }

  // - fetch script row - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_id)
  } catch {
    return new NextResponse('-- internal\n', { status: 500, headers: hdrs })
  }

  if (!script_row) {
    return new NextResponse('-- not_found\n', { status: 404, headers: hdrs })
  }

  // - shared bootstrap params. PR-2: app_url = loader_url (loader.luaegis.net in prod) so              - \\
  // - /scripts/v4/req/* + /api/v9/* hit the loader subdomain directly; legacy luaegis.net hits get     - \\
  // - 301'd by middleware.                                                                              - \\
  const __bs_params = {
    script_uuid       : script_row.id,
    project_id        : script_row.project_id,
    app_url           : env.loader_url,
    version           : script_row.version,
    heartbeat_interval: script_row.heartbeat ? 20 : 0,
    script_name       : script_row.name,
    flags_src         : {
      ffa_mode       : script_row.ffa_mode,
      dev_consoles   : script_row.dev_consoles,
      heartbeat      : script_row.heartbeat,
      fast_mode      : script_row.fast_mode,
      auto_sec_update: script_row.auto_sec_update,
    },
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
  __bootstrap_cache.set(script_id, { src: bootstrap_src, expires_at: __now_ms + __BOOTSTRAP_TTL_MS })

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

  __bootstrap_cache.delete(script_id)

}
