import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

// - cache-bust: 2026-05-23T04 — force chunk hash change after CF 404 cache incident. safe to remove later. - \\
export const __build_epoch = 1716422400

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const __mutating_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// - localStorage key the layout/session module uses to cache the discord user; we wipe it on revoke - \\
const __SESSION_LS_KEY = '__atmc__dc-user'

// - prevents N concurrent revoke responses from each kicking off their own sign-out + redirect - \\
let __csrf_revoke_in_flight = false

// !!! PR-2: subdomain split — rewrite relative /api/v3/* paths to the api subdomain in prod !!! \\
// - dashboard JS at luaegis.net calls fetch('/api/v3/foo') as a relative URL. with the host-filter   - \\
// - in middleware that path 404s on luaegis.net (api lives at api.luaegis.net). rewriting in the     - \\
// - global fetch interceptor saves us from updating every fetch callsite — call sites stay relative,  - \\
// - the interceptor prepends NEXT_PUBLIC_API_URL when configured.                                      - \\
// -                                                                                                     - \\
// - NOT rewritten: /api/v3/r/* (reward public, served by ads.luaegis.net but called from same-origin   - \\
// - on the reward landing page itself), absolute URLs, non-/api/v3 paths.                               - \\
// - dev (NEXT_PUBLIC_API_URL unset OR equals window.location.origin): no-op, fetch sees the same path. - \\
const __API_BASE = ((): string => {
  if (typeof process === 'undefined') return ''
  const __raw = (process.env.NEXT_PUBLIC_API_URL ?? '').trim()
  if (!__raw) return ''
  if (typeof window !== 'undefined') {
    try {
      const __api_origin = new URL(__raw).origin
      if (__api_origin === window.location.origin) return ''
    } catch { /* malformed — let the rewrite happen and fail visibly */ }
  }
  return __raw.replace(/\/+$/, '')                                  // - trim trailing slash - \\
})()

function __rewrite_api_url(input: RequestInfo | URL): RequestInfo | URL {

  if (!__API_BASE)                  return input
  if (typeof input !== 'string')    return input                    // - Request / URL objects pass through - \\
  if (!input.startsWith('/api/v3/'))return input
  if (input.startsWith('/api/v3/r/'))return input                   // - reward public flow lives on ads subdomain (same-origin on landing) - \\
  return `${__API_BASE}${input}`

}

// - same shape as __API_BASE but for the ads subdomain. used by owner-facing callback / postback URL - \\
// - builders that need an absolute URL pasted into 3rd-party reward provider configs.                 - \\
const __ADS_BASE = ((): string => {
  if (typeof process === 'undefined') return ''
  const __raw = (process.env.NEXT_PUBLIC_ADS_URL ?? '').trim()
  if (!__raw) return ''
  if (typeof window !== 'undefined') {
    try {
      const __ads_origin = new URL(__raw).origin
      if (__ads_origin === window.location.origin) return ''
    } catch { /* malformed — fall through */ }
  }
  return __raw.replace(/\/+$/, '')
})()

/**
 * @description prepend NEXT_PUBLIC_API_URL to a relative API path for top-level navigation
 *   (window.location.href, <a href>, <form action>). these bypass the global fetch interceptor
 *   that handles XHR rewrites, so they need an absolute URL up-front. dev/single-host: returns
 *   the path unchanged.
 * @param {string} path - must start with '/' (relative path)
 * @returns {string}
 */
export function api_url(path: string): string {
  return __API_BASE ? `${__API_BASE}${path}` : path
}

/**
 * @description prepend NEXT_PUBLIC_ADS_URL to a relative ads-subdomain path. used for dashboard-
 *   rendered callback / postback URLs owners paste into Lootlabs / Linkvertise. dev/single-host:
 *   returns the path unchanged.
 * @param {string} path - must start with '/' (relative path)
 * @returns {string}
 */
export function ads_url(path: string): string {
  return __ADS_BASE ? `${__ADS_BASE}${path}` : path
}

// !!! PR-2: CSRF token via header (memory-stored, NOT cookie) !!! \\
// - server returns X-CSRF-Token on sign-in / refresh / /auth/me. we capture it from response       - \\
// - headers and stash in this module-scoped variable. mutating requests echo it via x-csrf-token    - \\
// - request header. cookie-based double-submit was retired because a Domain=.luaegis.net CSRF        - \\
// - cookie would leak the token to ads/loader subdomains. memory storage = ephemeral (gone on tab    - \\
// - close, never persisted to localStorage) so XSS gets one shot, not perpetual access.               - \\
let __csrf_memory_token: string | null = null

/**
 * @description capture rotated X-CSRF-Token from a response. server rotates on every /auth/me poll
 *   (15min TTL) so this fires often.
 * @param {Response} res
 * @returns {void}
 */
function __capture_csrf_from_response(res: Response): void {

  // - header names are case-insensitive; Response.headers.get normalizes. - \\
  const __t = res.headers.get('x-csrf-token')
  if (__t && __t.length > 0) __csrf_memory_token = __t

}

/**
 * @description return the current in-memory CSRF token, or null if /auth/me hasn't issued one yet.
 *   exported for cases that need to inspect the token (e.g. opening a WebSocket with token in query).
 * @returns {string | null}
 */
export function get_csrf_token(): string | null {

  return __csrf_memory_token

}

/**
 * @description peek at a 403 response. if it's the canonical "Invalid CSRF token" envelope, probe
 *   /auth/me to disambiguate two cases that previously got conflated:
 *     (a) session genuinely revoked server-side → /auth/me returns 401 → sign-out + /login redirect
 *     (b) CSRF header just stale (15-min TTL race, first mutation after page load before the
 *         interceptor captured a token) → /auth/me returns 200 + a fresh X-CSRF-Token header
 *         that this same interceptor captures → in-memory token is healed, user stays signed in
 *   The previous behavior force-called /sign-out on ANY 403/csrf, which logged users out the
 *   moment a single mutating request happened to race a stale token — symptom user saw was
 *   "tiba-tiba ada request ke /api/v3/auth/sign-out, padahal gw gaada klik tombol logout".
 * @param {Response} res
 * @returns {Promise<void>}
 */
async function __maybe_handle_csrf_revoke(res: Response): Promise<void> {

  if (res.status !== 403)        return
  if (__csrf_revoke_in_flight)   return
  if (typeof window === 'undefined') return

  // - v3 envelope shape: { success, error, code, requestid }. older deploys may still emit the      - \\
  // - legacy mangled keys (__error / ______code) during transition; check both.                     - \\
  type __csrf_err = { success?: boolean; error?: string; __error?: string; code?: string | number; ______code?: string | number }
  let body: __csrf_err | null = null
  try {
    body = await res.clone().json() as __csrf_err
  } catch {
    return
  }
  if (!body || body.success !== false) return
  const __err = ((body.error ?? body.__error) ?? '').toLowerCase()
  if (!__err.includes('csrf')) return

  __csrf_revoke_in_flight = true

  // - probe /auth/me. GET, no CSRF required. success → session alive, stale CSRF was the issue,    - \\
  // - and the global interceptor (this same function chain) captured a new X-CSRF-Token from the    - \\
  // - response headers — so the next mutating request will succeed. bail without sign-out.          - \\
  let __session_alive = false
  try {
    const me_res = await fetch('/api/v3/auth/me', { credentials: 'include' })
    __session_alive = me_res.ok
  } catch { /* network failure — treat as not-alive */ }

  if (__session_alive) {
    __csrf_revoke_in_flight = false
    return
  }

  // - session genuinely dead. clear local cache + force sign-out + redirect.                       - \\
  try { window.localStorage.removeItem(__SESSION_LS_KEY) } catch { /* private mode / quota */ }
  __csrf_memory_token = null
  try {
    await fetch('/api/v3/auth/sign-out', { method: 'POST', credentials: 'include' })
  } catch { /* network down — redirect anyway */ }

  window.location.href = '/login'

}

// - install a one-time fetch interceptor on the client so EVERY response — csrf_fetch, plain fetch,    - \\
// - 3rd-party libraries — captures X-CSRF-Token rotations AND runs the CSRF revoke check before its     - \\
// - response reaches the caller. this is what makes the auto-logout + token rotation work without code  - \\
// - changes per call site.                                                                               - \\
if (typeof window !== 'undefined') {
  const __w = window as unknown as { __csrf_fetch_patched__?: boolean }
  if (!__w.__csrf_fetch_patched__) {
    const __orig_fetch = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      // - rewrite /api/v3/* to api.luaegis.net when configured. happens BEFORE the actual fetch so      - \\
      // - third-party code (axios, ofetch, etc.) that hits window.fetch with a relative path also gets   - \\
      // - routed correctly without per-library config.                                                    - \\
      const __resolved = __rewrite_api_url(input)
      // - cross-origin needs credentials:'include' to send cookies. only flip when (a) we rewrote (b)  - \\
      // - caller didn't already specify credentials. mirrors csrf_fetch default.                       - \\
      const __init = (__resolved !== input && (!init || init.credentials === undefined))
        ? { ...(init ?? {}), credentials: 'include' as RequestCredentials }
        : init
      const res = await __orig_fetch(__resolved, __init)
      __capture_csrf_from_response(res)
      await __maybe_handle_csrf_revoke(res)
      return res
    }
    __w.__csrf_fetch_patched__ = true
  }
}

/**
 * @description fetch wrapper that injects the x-csrf-token header on mutating requests. on cross-
 *   subdomain calls (e.g. dashboard JS at luaegis.net → api.luaegis.net) you MUST set credentials
 *   to 'include' so cookies travel; default 'include' here keeps every caller covered. the global
 *   fetch interceptor (installed above) handles token rotation + revoke detection on every response.
 * @param {RequestInfo | URL} input
 * @param {RequestInit}       init
 * @returns {Promise<Response>}
 */
export function csrf_fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {

  const method = (init.method ?? 'GET').toUpperCase()

  if (__mutating_methods.has(method)) {
    const headers = new Headers(init.headers ?? {})
    if (__csrf_memory_token) headers.set('x-csrf-token', __csrf_memory_token)
    return fetch(input, { ...init, headers, credentials: init.credentials ?? 'include' })
  }

  return fetch(input, { ...init, credentials: init.credentials ?? 'include' })

}
