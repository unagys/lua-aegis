// - v4 loader serve — serves the _bsdata0 bootstrap at /scripts/v4/loaders/:script_id.lua - \\
// - on cache miss the bootstrap fetches the full loader from /api/v8/init/:uuid.lua - \\

import { NextRequest, NextResponse }      from 'next/server'
import * as rate_limit                     from '@core/security/rateLimit'
import * as middleware                     from '@core/security/requestGuard'
import * as projects_dal                   from '@core/database/dal/projects'
import { build_bootstrap }                from '@core/loader/build_bootstrap'
import { __rl_api_public,
         __loader_allowed_ua_patterns }   from '@/lib/constants'
import { env }                            from '@/lib/env'

// - standard UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx - \\
const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// - reject body for both gates (UA + fingerprint). returned as 200 + valid lua so that game:HttpGet  - \\
// - + loadstring will execute it — the executor's player gets kicked with a clear, actionable      - \\
// - message instead of the request silently failing or returning an unhandled non-2xx status.      - \\
// - using GetService("Players") (not game.Players) keeps it resilient if Players hasn't replicated  - \\
// - to the legacy property path yet on early-join scripts.                                          - \\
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

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`loader_serve:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('-- rate_limit\n', { status: 429, headers: hdrs })
  }

  // - user-agent gate — only roblox client + whitelisted executors allowed.                          - \\
  // -   browsers (Accept: text/html) never reach this handler — middleware rewrites them to          - \\
  // -   /forbidden so the same URL bar renders the styled page from /app/forbidden.                  - \\
  // -   executors / curl / non-browser callers fall through here and get the plain 403 lua-comment.  - \\
  // - both gates (UA + fingerprint) return the same kick payload at status 200 so game:HttpGet      - \\
  // - resolves successfully and the executor actually runs the kick line. status 403 would make many - \\
  // - executors throw on HttpGet before our kick code ever evaluates.                                 - \\
  const ua    = req.headers.get('user-agent') ?? ''
  const ua_ok = __loader_allowed_ua_patterns.some(re => re.test(ua))
  if (!ua_ok) {
    return new NextResponse(__KICK_LUA, { status: 200, headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  }

  // - fingerprint gate — every supported executor auto-injects exactly one `<name>-fingerprint`     - \\
  // - HTTP header. allowlist source = models/executor-fingerprint/allowed.json (compiled into        - \\
  // - get_executor_fingerprint via requestGuard). curl / fake clients can spoof a UA but won't have   - \\
  // - a real fingerprint header, so this raises the bar for unattended scrapers.                      - \\
  // -   get_executor_fingerprint returns null when zero matching headers are present OR when two+     - \\
  // -   are present (latter = injection attempt). both cases fail the gate the same way.              - \\
  // - runs AFTER the UA check so a UA failure takes priority — but the kick message + status code     - \\
  // - are identical, so the player just sees "executor not supported, join discord".                  - \\
  const __fp = middleware.get_executor_fingerprint(req)
  if (!__fp) {
    return new NextResponse(__KICK_LUA, { status: 200, headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  }

  // - strip .lua extension if present - \\
  const script_id = params.script_id.replace(/\.lua$/, '')

  if (!__uuid_re.test(script_id)) {
    return new NextResponse('-- invalid_id\n', { status: 400, headers: hdrs })
  }

  // - cache fast-path: skip the DB read + build_bootstrap CPU work when we already have a fresh     - \\
  // - bootstrap for this script_id. the rate-limit + UA gates above always run, so per-IP abuse is   - \\
  // - still bounded.                                                                                  - \\
  const __now_ms = Date.now()
  const __cached = __bootstrap_cache.get(script_id)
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

  // - build _bsdata0 bootstrap - \\
  let bootstrap_src: string
  try {
    bootstrap_src = build_bootstrap({
      script_uuid       : script_row.id,
      project_id        : script_row.project_id,
      // - PR-2: bootstrap uses loader_url (loader.luaegis.net in prod) for /scripts/v4/req/* fetches - \\
      // - + all /api/v9/* calls. legacy deployed loaders hitting luaegis.net/scripts/v4/* get 301'd  - \\
      // - to loader.* by middleware; new bootstraps point there directly.                            - \\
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
    })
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
