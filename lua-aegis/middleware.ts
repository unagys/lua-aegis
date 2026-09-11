import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify, SignJWT }       from 'jose'
import { req_secret,
         req_secret_strict }        from '@/lib/env'
import { env }                      from '@/lib/env'
import { __maintenance_page_path,
         __maintenance_retry_after_s,
         maintenance_dashboard_allowed,
         maintenance_dashboard_host_allowed,
         maintenance_enabled }      from '@/lib/maintenance_mode'
import { err_response }             from '@/models/idx/response.models'
import { verify_csrf }              from '@core/security/csrf_token'
import { clear_auth_cookies }       from '@core/security/cookies'
import { __session_ttl_s,
         __refresh_ttl_s } from '@/lib/constants'

// - detect production outside cookies module - \\
const __is_prod = process.env.NODE_ENV === 'production'

// !!! 4-SUBDOMAIN ROUTING (PR-2) !!! \\
// - production hosts: api.luaegis.net / ads.luaegis.net / loader.luaegis.net / luaegis.net.        - \\
// - middleware reads the Host header and rejects requests whose pathname doesn't belong on that    - \\
// - host (404). dev / preview deployments serve every path on one host (typically localhost), so   - \\
// - the host filter only runs when __is_prod.                                                       - \\
// - host names can be overridden via the same NEXT_PUBLIC_*_URL env that controls the URLs the     - \\
// - app advertises — so a self-hosted deploy doesn't have to use luaegis.net.                       - \\

function __host_from(url: string): string {
  try { return new URL(url).host.toLowerCase() } catch { return '' }
}

const __HOST_API      = __host_from(env.api_url)        // - 'api.luaegis.net'    in prod, '192.168.1.5:3000' in dev - \\
const __HOST_ADS      = __host_from(env.ads_url)
const __HOST_LOADER   = __host_from(env.loader_url)
const __HOST_APP      = __host_from(env.app_url)
const __HOST_DOCS     = __host_from(env.docs_url)
const __HOST_SDK      = __host_from(env.sdk_url)
const __HOST_REDIRECT = __host_from(env.redirect_url)
const __HOST_CUSTOMER_E2E = process.env.NODE_ENV !== 'production'
  && process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
  ? __host_from(process.env.E2E_LOADER_ORIGIN ?? '')
  : ''

type __subdomain = 'api' | 'ads' | 'loader' | 'docs' | 'sdk' | 'redirect' | 'auth' | 'e2e' | 'main' | 'unknown'

// - regional auth-node hosts (from AUTH_NODES, e.g. sg1-auth.luaegis.net). these serve ONLY the     - \\
// - loader's v9 auth surface — dashboard, marketing, /api/v3, login etc. all 404 here. derived from  - \\
// - the same AUTH_NODES list /server/sync advertises, so there's a single source of truth. a node    - \\
// - host that collides with another subdomain (api/ads/loader/app/…) is dropped — that subdomain's   - \\
// - broader rules win, and we only lock down hosts dedicated to auth nodes.                           - \\
const __strip_port = (s: string) => s.split(':')[0]
const __KNOWN_SUBDOMAIN_HOSTS = new Set(
  [env.api_url, env.ads_url, env.loader_url, env.docs_url, env.sdk_url, env.redirect_url, env.app_url]
    .map(u => __strip_port(__host_from(u)))
    .filter(Boolean),
)
const __AUTH_HOSTS = new Set(
  env.auth_nodes
    .map(u => __strip_port(__host_from(u)))
    .filter(h => h && !__KNOWN_SUBDOMAIN_HOSTS.has(h) && h !== 'www.luaegis.net'),
)

// - regex matchers per subdomain. dev path resolution is identical across hosts so these all run    - \\
// - against the same routes. matchers err on the side of permissive: missing match = 404 in prod.   - \\
const __is_loader_path = (p: string): boolean =>
  p.startsWith('/scripts/v4/') ||
  p.startsWith('/api/v4/')      ||
  p.startsWith('/api/v8/')      ||
  p.startsWith('/api/v9/')      ||
  p.startsWith('/ws/session/')  ||
  p === '/server/sync'

const __is_ads_path = (p: string): boolean =>
  p.startsWith('/ad-reward/')   ||
  p.startsWith('/api/v3/r/')    ||
  p.startsWith('/ads/')

// - api subdomain owns /api/v3/* EXCEPT /api/v3/r/* (reward public, lives on ads.luaegis.net),    - \\
// - plus the Pet Finder v1 surface (/api/v1/pet_finder/*) which the in-game hub calls on api.*.     - \\
const __is_api_path = (p: string): boolean =>
  (p.startsWith('/api/v3/') && !p.startsWith('/api/v3/r/')) ||
  p.startsWith('/api/v1/pet_finder/')

// - auth subdomain (regional auth node) owns exactly what the loader fetches against a resolved node: - \\
// -   /api/v9/*           — v9 auth flow (init/start/heartbeat/pl/proxy/script_serve)                 - \\
// -   /scripts/v4/req/*   — bootstrap modules the loader re-fetches from the resolved node            - \\
// -   /ws/session/*       — heartbeat WebSocket upgrade                                                - \\
// -   /server/sync        — node list + clock skew (entry point to node selection)                    - \\
// -   /api/v3/keys/check  — public SDK key pre-flight (signed + rate-limited + read-only), geo-routed  - \\
// - nothing else (dashboard / marketing / other /api/v3 / login) is reachable on an auth host.        - \\
const __is_auth_path = (p: string): boolean =>
  p.startsWith('/api/v9/')         ||
  p.startsWith('/scripts/v4/req/') ||
  p.startsWith('/ws/session/')     ||
  p === '/server/sync'             ||
  p === '/api/v3/keys/check'

// - docs subdomain owns the public documentation site rooted at /docs. - \\
const __is_docs_path = (p: string): boolean =>
  p === '/docs' || p.startsWith('/docs/')

// - sdk subdomain owns the public Roblox SDK surface (key check, etc.) rooted at /sdk. - \\
const __is_sdk_path = (p: string): boolean =>
  p.startsWith('/sdk/')

// - redirect subdomain owns short-link vanity routes. each entry is a top-level path that 302s    - \\
// - to an external destination (e.g. /discord → discord.gg/qeMAFDWrn6). add new paths here as the - \\
// - corresponding route handler under app/<path>/route.ts is created.                              - \\
const __redirect_paths = new Set(['/discord'])
const __is_redirect_path = (p: string): boolean => __redirect_paths.has(p)

// - Payment processors must reach storefront webhooks only through the API host. - \\
const __is_store_webhook_path = (p: string): boolean =>
  /^\/api\/v3\/store\/s\/[^/]+\/webhook\/[^/]+\/?$/.test(p)

// - main subdomain (luaegis.net) gets everything not claimed by the others, plus a few system    - \\
// - paths (cron, init_, health, schedule). dashboard + marketing pages live here.                - \\
// - EXCEPTION: /api/v3/keys/check. the SDK home_base = app_url = luaegis.net is the FALLBACK for   - \\
// - the geo-routed key pre-flight. without this, a /server/sync miss or a single-node hiccup falls  - \\
// - back to home_base and 404s here → SDK reports REQUEST_FAILED. it's already public + signed +    - \\
// - rate-limited + read-only (in __public_paths + __is_auth_path), so serving it on main is safe.    - \\
const __is_main_path = (p: string): boolean =>
  p === '/api/v3/keys/check' ||
  // - public storefront XHR + Discord OAuth callback are same-origin on the buyer-facing /store pages. - \\
  (p.startsWith('/api/v3/store/s/') && !__is_store_webhook_path(p)) ||
  p.startsWith('/api/v3/store/claim/') ||
  // - public end-user invite-rewards XHR + Discord OAuth callback are same-origin on the apex /invite pages. - \\
  p.startsWith('/api/v3/invites/') ||
  (!__is_api_path(p) && !__is_ads_path(p) && !__is_loader_path(p) && !__is_docs_path(p) && !__is_sdk_path(p) && !__is_redirect_path(p))

// - is the request's Host one of the recognised subdomains? unknown hosts (e.g. preview deploys, - \\
// - direct-IP probes) are passed through without filtering so we don't 404 on legitimate test traffic. - \\
function __subdomain_for(host: string): __subdomain {
  const __h = host.toLowerCase().split(':')[0]
  const __strip = (s: string) => s.split(':')[0]
  // - The isolated customer-path runtime uses one RFC1918 host for SDK, loader, and auth. - \\
  if (__HOST_CUSTOMER_E2E && __h === __strip(__HOST_CUSTOMER_E2E)) return 'e2e'
  // - auth nodes checked first: a dedicated regional-auth host must never fall through to 'main'. - \\
  if (__AUTH_HOSTS.has(__h))            return 'auth'
  if (__h === __strip(__HOST_API))      return 'api'
  if (__h === __strip(__HOST_ADS))      return 'ads'
  if (__h === __strip(__HOST_LOADER))   return 'loader'
  if (__h === __strip(__HOST_DOCS))     return 'docs'
  if (__h === __strip(__HOST_SDK))      return 'sdk'
  if (__h === __strip(__HOST_REDIRECT)) return 'redirect'
  if (__h === __strip(__HOST_APP))      return 'main'
  if (__h === 'www.luaegis.net')        return 'main'
  return 'unknown'
}

// - protected route patterns - \\
// - /onboarding holds the forced-migration "set your password" wizard. it's protected (cookie required) - \\
// - but reachable while secured=false because the softener gate below only blocks mutating /api/v3.     - \\
const __protected_prefixes = ['/scripts', '/dashboard', '/keys', '/analytics', '/sync', '/onboarding', '/collaboration', '/marketplace', '/api/v3']
// - M-4 fix: /terms, /privacy-policy, /cookies added so middleware runs on them — earns the CSP +    - \\
// - HSTS + X-Frame-Options headers (clickjacking shield) the rest of the site already has. matcher    - \\
// - extended below in the same direction.                                                              - \\
// - /api/v3/billing/paypal/webhook is public (no cookie / no CSRF): PayPal calls it directly and it   - \\
// - authenticates itself by verifying the PayPal transmission signature server-side.                   - \\
// - storefront (self-serve checkout) public surfaces: the buyer-facing /store pages, the availability + - \\
// - intent endpoints (no cookie — a buyer isn't a dashboard user), and the processor webhook (auth is    - \\
// - the HMAC signature). /api/v3/store/manage/* is deliberately NOT here — it stays cookie + CSRF gated.   - \\
const __public_paths       = ['/login', '/reset-password', '/verify-email', '/verified', '/terms', '/privacy-policy', '/cookies', '/docs', '/sdk/', '/discord', '/contact', '/checkout', '/buy', '/api/v3/auth', '/api/v3/execute', '/api/v3/keys/validate', '/api/v3/keys/check', '/api/v3/billing/paypal/webhook', '/api/v3/store/s/', '/api/v3/store/claim/', '/store/', '/scripts/v4/loaders', '/scripts/v4/req', '/ad-reward/', '/api/v3/r/', '/ads/callback/', '/ads/postback/', '/api/cron/']
// - end-user invite-rewards public surfaces: the /invite/<slug> page + its no-cookie API (info / oauth /   - \\
// - me / link). the per-project config + attribute endpoints are NOT here — config stays cookie+CSRF, and  - \\
// - attribute is Bearer-gated below.                                                                       - \\
__public_paths.push('/invite/', '/api/v3/invites/')

const __normal_middleware_exact_paths = new Set([
  '/',
  '/login',
  '/reset-password',
  '/terms',
  '/privacy-policy',
  '/cookies',
  '/contact',
  '/checkout',
  '/discord',
  '/buy',
  __maintenance_page_path,
])
const __normal_middleware_prefixes = [
  '/onboarding',
  '/dashboard',
  '/scripts',
  '/keys',
  '/analytics',
  '/sync',
  '/collaboration',
  '/marketplace',
  '/ad-reward',
  '/invite',
  '/store',
  '/ads',
  '/api/v1/pet_finder',
  '/api/v3',
  '/api/v4',
  '/api/v8',
  '/api/v9',
]
const __maintenance_dashboard_prefixes = [
  '/dashboard',
  '/analytics',
  '/integrations',
  '/keys',
  '/marketplace',
  '/project',
  '/rewards',
  '/settings',
  '/sync',
  '/users',
  '/versions',
]
const __maintenance_backend_prefixes = [
  '/api',
  '/ads',
  '/scripts/v4',
  '/sdk',
  '/server',
  '/system',
  '/ws',
]
const __maintenance_backend_subdomains = new Set<__subdomain>(['api', 'loader', 'sdk', 'auth', 'e2e'])

function __path_matches_prefix(pathname: string, prefix: string): boolean {

  return pathname === prefix || pathname.startsWith(`${prefix}/`)

}

function __normally_managed_path(pathname: string): boolean {

  if (__normal_middleware_exact_paths.has(pathname)) return true
  return __normal_middleware_prefixes.some(prefix => __path_matches_prefix(pathname, prefix))

}

function __maintenance_dashboard_path(pathname: string): boolean {

  if (pathname === '/scripts') return true
  if (pathname.startsWith('/scripts/') && !pathname.startsWith('/scripts/v4/')) return true
  return __maintenance_dashboard_prefixes.some(prefix => __path_matches_prefix(pathname, prefix))

}

function __maintenance_backend_path(pathname: string, subdomain: __subdomain): boolean {

  if (__maintenance_backend_subdomains.has(subdomain)) return true
  return __maintenance_backend_prefixes.some(prefix => __path_matches_prefix(pathname, prefix))

}

// - bot-facing routes — auth via `Authorization: Bearer <api_key>` (apiKeyAuth middleware on the route).      - \\
// - middleware lets these through (no cookie + no CSRF) ONLY when an Authorization header is present.        - \\
// - update this list whenever a new bot endpoint is added; otherwise the bot's request 401s before the route. - \\
// - L-4 fix: the `users/<id>` regex was `[^/]+` for the identifier, which also swallowed sibling routes - \\
// - like users/keys, users/import, users/compensate. those are cookie-only today so it wasn't exploitable, - \\
// - but the broad shape was latent risk if a future bot route ever lived under users/. now constrained to  - \\
// - the actual identifier shapes: UUID (whitelist users.id), Discord snowflake (17-20 digits), or the      - \\
// - `key:<hex>`/`script:<hex>` resolver prefix the bot uses for keyed/scripted lookups.                     - \\
const __bot_route_patterns: RegExp[] = [
  // - /me/* is bot-reachable EXCEPT /me/credentials + /me/avatar: those are cookie-only mutation        - \\
  // - endpoints, and the Bearer bypass below skips CSRF — so they must fall through to the normal        - \\
  // - cookie+CSRF gate (a bot api_key must not set another account's password or avatar).                - \\
  /^\/api\/v3\/me(?!\/(?:credentials|avatar)(?:\/|$))(\/|$)/,
  // - panel-button + per-session ops (no v3-redesign equivalents — kept as canonical paths). -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/redeem$/,
  /^\/api\/v3\/projects\/[^/]+\/sessions\/[^/]+\/(shutdown|message)$/,
  // - v3 redesign: REST-style user family + project add-ons. all Bearer-auth, identifier-flexible.   -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/?$/,                                       // - POST/PATCH/DELETE/GET on the collection -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/get_sessions$/,                            // - GET ?discord_id= alias                  -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{17,20}|[A-Za-z0-9]{32})(\/(shutdown|message|reset-hwid|stats|sessions|ban|unban|keys))?$/, // - GET single OR POST/GET sub-action; identifier shape: UUID / Discord snowflake / 32-char script_key (matches resolve_user_identifier) -\\
  /^\/api\/v3\/projects\/[^/]+\/(analytics|audit|webhooks)$/,                     // - per-project add-ons                     -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/keys\/mass_generate$/,                     // - bot /bulk_key — bulk key generation (dual-auth) -\\
  /^\/api\/v3\/projects\/[^/]+\/invites\/attribute$/,                             // - user-bot invite-join attribution (Bearer)        -\\
  /^\/api\/v3\/projects\/[^/]+\/invites\/reverse$/,                               // - user-bot invite reversal on leave / ban (Bearer) -\\
]

// - http methods that modify state and require csrf validation - \\
const __mutating_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// - constant-time string compare. middleware runs on the edge runtime where node:crypto's          - \\
// - timingSafeEqual isn't available, so we XOR-accumulate over the full length instead of using === - \\
// - which short-circuits on the first differing byte and leaks a timing oracle. - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  let __diff = 0
  for (let __i = 0; __i < a.length; __i++) __diff |= a.charCodeAt(__i) ^ b.charCodeAt(__i)
  return __diff === 0

}

// - read-only gate: when a cookie session's account plan has expired, every state-changing v3      - \\
// - request is rejected EXCEPT these (renewing must always work even while expired). auth / public  - \\
// - paths already short-circuit earlier, and bot (Bearer) writes are gated in api_key_gate instead. - \\
const __readonly_exempt_patterns: RegExp[] = [
  /^\/api\/v3\/accounts\/[^/]+\/redeem$/,
  // - buying, cancelling, or renewing a plan must work while expired (same recovery logic as redeem). - \\
  /^\/api\/v3\/billing\/(checkout\/(create|capture|cancel)|subscription\/create)$/,
]
const __plan_expired_msg = 'Your plan has expired — the account is read-only. Renew to make changes.'

/**
 * @description whether a mutating v3 request must be blocked because the session's plan has expired.
 *   exp_unix is the account.expiry_date_unix carried in the JWT (unix s; 0 = never expires).
 * @param {string}  pathname
 * @param {string}  method
 * @param {unknown} exp_unix - JWT claim
 * @returns {boolean}
 */
function read_only_blocked(pathname: string, method: string, exp_unix: unknown): boolean {
  if (!pathname.startsWith('/api/v3/'))            return false
  if (!__mutating_methods.has(method))             return false
  if (__readonly_exempt_patterns.some(rx => rx.test(pathname))) return false
  return typeof exp_unix === 'number' && exp_unix > 0 && Math.floor(Date.now() / 1000) > exp_unix
}

/**
 * @description 402 PLAN_EXPIRED envelope (clean keys so the client can branch on code). built inline
 *   here to keep the edge middleware free of the node-side models barrel.
 * @returns {NextResponse}
 */
function plan_expired_json(): NextResponse {
  return NextResponse.json(
    { success: false, error: __plan_expired_msg, code: 'PLAN_EXPIRED', requestid: crypto.randomUUID() },
    { status: 402 },
  )
}

// - forced-migration read-only softener (migration 108). a legacy account that hasn't set a password +  - \\
// - verified email (secured=false) may READ the dashboard but cannot mutate anything until it does. the  - \\
// - one exemption is the set-credentials endpoint itself — the escape hatch out of the gate. only an     - \\
// - EXPLICIT secured===false blocks: a pre-108 session with no claim (undefined) passes and is re-minted - \\
// - with a real claim by /auth/me, so a missed mint site can never hard-lock a legitimate user.          - \\
const __secured_exempt_patterns: RegExp[] = [
  /^\/api\/v3\/me\/credentials$/,
]
const __credentials_required_msg = 'Set a password to continue — your account is read-only until then.'

/**
 * @description whether a mutating v3 request must be blocked because the session hasn't secured yet
 *   (no password + verified email). reads the `secured` JWT claim; blocks only on an explicit false.
 * @param {string}  pathname
 * @param {string}  method
 * @param {unknown} secured - JWT claim
 * @returns {boolean}
 */
function credentials_required_blocked(pathname: string, method: string, secured: unknown): boolean {
  if (!pathname.startsWith('/api/v3/'))            return false
  if (!__mutating_methods.has(method))             return false
  if (__secured_exempt_patterns.some(rx => rx.test(pathname))) return false
  return secured === false
}

/**
 * @description 403 CREDENTIALS_REQUIRED envelope. the dashboard branches on the code to route the user
 *   to /onboarding/secure.
 * @returns {NextResponse}
 */
function credentials_required_json(): NextResponse {
  return NextResponse.json(
    { success: false, error: __credentials_required_msg, code: 'CREDENTIALS_REQUIRED', requestid: crypto.randomUUID() },
    { status: 403 },
  )
}

/**
 * @description Edge-runtime account-status gate. middleware can't import the node-only ban_cache /
 *   supabase directly, so it delegates to the node-side internal endpoint via fetch. returns ban status
 *   + the account's live cred_epoch (used to evict a stolen session after a password reset). fail-open
 *   on network error / non-200 / missing key — a transient infra blip must not lock everyone out.
 * @param {string} account_id
 * @returns {Promise<{ banned: boolean; cred_epoch: number | null }>}
 */
async function __account_status_via_internal(account_id: string): Promise<{ banned: boolean; cred_epoch: number | null }> {

  const internal_key = process.env.INTERNAL_API_KEY ?? ''
  if (!internal_key) return { banned: false, cred_epoch: null }   // - misconfig → fail-open - \\

  const __ctl = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), 1500)

  try {
    const __res = await fetch(`${env.app_url}/api/internal/ban-check/${encodeURIComponent(account_id)}`, {
      method : 'GET',
      headers: { 'x-internal-key': internal_key },
      signal : __ctl.signal,
      cache  : 'no-store',
    })
    if (!__res.ok) return { banned: false, cred_epoch: null }
    const __body = await __res.json().catch(() => null) as { banned?: boolean; cred_epoch?: number | null } | null
    return {
      banned    : __body?.banned === true,
      cred_epoch: typeof __body?.cred_epoch === 'number' ? __body.cred_epoch : null,
    }
  } catch (e) {
    console.log('[ - MW_ACCOUNT_STATUS - ] internal fetch failed:', (e as Error).message)
    return { banned: false, cred_epoch: null }
  } finally {
    clearTimeout(__timer)
  }

}

// - hot-path account-status cache: __account_status_via_internal does a node-side fetch. calling it on - \\
// - every protected request would add a round-trip (slow). cache the verdict briefly (best-effort, per - \\
// - edge isolate) so a ban / password-reset propagates within __status_cache_ttl_ms while fetching at  - \\
// - most once per account per window. memory bounded via FIFO evict.                                    - \\
const __status_cache         = new Map<string, { banned: boolean; cred_epoch: number | null; exp_ms: number }>()
const __status_cache_ttl_ms  = 60_000
const __status_cache_cap     = 10_000

/**
 * @description Cached wrapper over __account_status_via_internal for the auth hot-path. Returns the
 *   cached status when fresh, otherwise fetches once and memoizes for __status_cache_ttl_ms. Inherits
 *   fail-open semantics — any infra error resolves to { banned:false, cred_epoch:null }.
 * @param {string} account_id
 * @returns {Promise<{ banned: boolean; cred_epoch: number | null }>}
 */
async function __account_status_cached(account_id: string): Promise<{ banned: boolean; cred_epoch: number | null }> {

  const __now = Date.now()
  const __hit = __status_cache.get(account_id)
  if (__hit && __hit.exp_ms > __now) return { banned: __hit.banned, cred_epoch: __hit.cred_epoch }

  const __status = await __account_status_via_internal(account_id)

  // - FIFO evict to bound memory (same pattern as __ws_session_fails) - \\
  if (__status_cache.size >= __status_cache_cap) {
    const __oldest = __status_cache.keys().next().value
    if (__oldest !== undefined) __status_cache.delete(__oldest)
  }
  __status_cache.set(account_id, { banned: __status.banned, cred_epoch: __status.cred_epoch, exp_ms: __now + __status_cache_ttl_ms })

  return __status

}

async function __maintenance_dashboard_owner(req: NextRequest, res: NextResponse): Promise<NextResponse | null> {

  const __token = req.cookies.get('__atmc__sess__')?.value
  if (__token) {
    try {
      const __secret    = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
      const { payload } = await jwtVerify(__token, __secret, { algorithms: ['HS256'] })
      if (!maintenance_dashboard_allowed(payload.discord_id)) return null

      const __sub = typeof payload.sub === 'string' ? payload.sub : ''
      if (!__sub) return null

      const __status    = await __account_status_cached(__sub)
      const __jwt_epoch = typeof payload.cred_epoch === 'number' ? payload.cred_epoch : 0
      const __stale     = typeof __status.cred_epoch === 'number' && __jwt_epoch < __status.cred_epoch
      if (!__status.banned && !__stale) return res
    } catch {
      // - expired access token may still have a valid refresh token - \\
    }
  }

  const __refresh_token = req.cookies.get('__atmc__ref__')?.value
  if (!__refresh_token) return null

  const __refreshed = await try_silent_refresh(__refresh_token, res)
  if (!__refreshed || !maintenance_dashboard_allowed(__refreshed.discord_id)) return null
  return typeof __refreshed.sub === 'string' && __refreshed.sub ? res : null

}

function __clear_maintenance_session_cookies(res: NextResponse): void {

  const __domain = __is_prod
    ? (process.env.NEXT_PUBLIC_COOKIE_DOMAIN ?? '').trim() || '.luaegis.net'
    : ''
  const __cookie = (name: string, domain: string): string => [
    `${name}=`,
    'Path=/',
    'Max-Age=0',
    'SameSite=Lax',
    domain ? `Domain=${domain}` : '',
    __is_prod ? 'Secure' : '',
  ].filter(Boolean).join('; ')

  for (const __name of ['__atmc__sess__', '__atmc__ref__']) {
    if (__domain) res.headers.append('Set-Cookie', __cookie(__name, __domain))
    res.headers.append('Set-Cookie', __cookie(__name, ''))
  }

}

/**
 * @description silently refresh access token using a valid refresh token.
 *   Re-mints access + refresh tokens and attaches them to the response.
 * @param {string} refresh_token
 * @param {NextResponse} res - response to attach new cookies to
 * @returns {Promise<boolean>} true if refresh succeeded
 */
async function try_silent_refresh(refresh_token: string, res: NextResponse): Promise<Record<string, unknown> | null> {

  try {

    // - SECURITY: JWT_REFRESH_SECRET MUST be its own value, NOT a fallback to JWT_SECRET. if the   - \\
    // - access secret leaks, refresh tokens stay isolated. previously the silent fallback collapsed - \\
    // - the two — anyone who knew JWT_SECRET could mint either token type. req_secret_strict rejects - \\
    // - known-weak fallbacks in production so a missing env errors out loudly instead of quietly     - \\
    // - degrading to dev mode crypto.                                                                  - \\
    const refresh_secret = new TextEncoder().encode(
      req_secret_strict('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me-in-production-0000000000000000'),
    )
    const { payload } = await jwtVerify(refresh_token, refresh_secret, { algorithms: ['HS256'] })

    // - refresh token must have token_type = 'refresh' - \\
    if ((payload as any).token_type !== 'refresh') return null

    // - bail before re-minting if the account is banned OR the refresh token predates a password reset - \\
    // - (cred_epoch bumped). status read goes through the node-side internal endpoint (edge can't talk  - \\
    // - to ioredis/supabase). returning null drops into the caller's clear-cookies + 401/redirect       - \\
    // - branch, so a reset evicts the session instead of it surviving the full 30d refresh TTL.         - \\
    const __sub = (payload as any).sub as string | undefined
    if (__sub) {
      const __st = await __account_status_via_internal(__sub)
      if (__st.banned) return null
      const __rt_epoch = typeof (payload as any).cred_epoch === 'number' ? (payload as any).cred_epoch : 0
      if (typeof __st.cred_epoch === 'number' && __rt_epoch < __st.cred_epoch) return null
    }

    const access_secret = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))

    // - strip JWT-specific claims before re-minting - \\
    const { iat, exp, token_type, ...user_payload } = payload as any

    const new_access = await new SignJWT(user_payload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${__session_ttl_s}s`)
      .sign(access_secret)

    const new_refresh = await new SignJWT({ ...user_payload, token_type: 'refresh' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${__refresh_ttl_s}s`)
      .sign(refresh_secret)

    // - attach refreshed cookies with the SAME attributes set_auth_cookies uses on sign-in:        - \\
    // -   Domain=.luaegis.net (or NEXT_PUBLIC_COOKIE_DOMAIN override) in prod                       - \\
    // -   SameSite=Lax (cross-subdomain navigation must carry the cookie)                           - \\
    // - the previous inline set omitted Domain and used SameSite=Strict, which after a silent       - \\
    // - refresh on api.luaegis.net created a host-only cookie on api.* in addition to the           - \\
    // - Domain=.luaegis.net cookie. clear_auth_cookies (Domain-scoped only) couldn't reach the      - \\
    // - host-only one, so sign-out left the session attached.                                        - \\
    const __domain = (() => {
      if (!__is_prod) return undefined
      const __override = (process.env.NEXT_PUBLIC_COOKIE_DOMAIN ?? '').trim()
      return __override || '.luaegis.net'
    })()

    res.cookies.set('__atmc__sess__', new_access, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      domain  : __domain,
      maxAge  : __session_ttl_s,
    })

    res.cookies.set('__atmc__ref__', new_refresh, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      domain  : __domain,
      maxAge  : __refresh_ttl_s,
    })

    return user_payload as Record<string, unknown>

  } catch {
    return null
  }

}


// !!! CLOUDFLARE CACHE STRATEGY !!! \\
// - reference: https://developers.cloudflare.com/cache/                                              - \\
// - default policy: NO-STORE on every API path. auth responses carry per-request envelope nonces +    - \\
// - mutate sessions, dashboard responses are user-specific — caching any of them is a security/UX     - \\
// - regression. defensive default catches CF account-level "always-cache" misconfig.                   - \\
// -                                                                                                    - \\
// - LOADER BOOTSTRAP EXCEPTION: /scripts/v4/req/luaegisinit.luau + /_ui.message.luau opted back in to  - \\
// - CF edge caching after CF analytics showed 99.94% uncached → 1M+ daily requests hitting VPS origin.  - \\
// - the route handlers set their own `Cache-Control: public, s-maxage=300` + ETag (mtime-keyed) so      - \\
// - deploys propagate within the 5-min CDN window AND CF can do cheap If-None-Match revalidation.       - \\
// - middleware below SKIPS the no-store stamp for those two paths so handler-set headers survive.       - \\
// - other loader endpoints still get no-store:                                                          - \\
// -   /scripts/v4/loaders/<uuid>.lua  → bsdata is fresh per request (build_ts + seed for anti-replay)   - \\
// -   /api/v9/pl, /api/v8/pl          → cache key needs `gyj` header; CF Vary support unreliable        - \\
const __NO_STORE = 'no-store, private'

// - bootstrap paths set their own cache headers. anything else under /scripts/v4 stays no-store. - \\
const __LOADER_BOOTSTRAP_CACHEABLE = [
  '/scripts/v4/req/luaegisinit.luau',
  '/scripts/v4/req/_ui.message.luau',
]

function apply_cf_cache_headers(res: NextResponse, pathname: string): NextResponse {

  // - bootstrap loader paths: handler stamps its own ETag + s-maxage. don't override or we'd nuke    - \\
  // - the CF edge cache opt-in and re-impose the 99.94% uncached pattern that brought VPS to its knees. - \\
  if (__LOADER_BOOTSTRAP_CACHEABLE.includes(pathname)) {
    return res
  }

  // - every response under this matcher gets the no-store triple. THREE headers for redundancy:      - \\
  // -   Cache-Control      → browsers + transparent proxies                                           - \\
  // -   CDN-Cache-Control  → standardized CDN tier directive (RFC 9213)                               - \\
  // -   Cloudflare-CDN-Cache-Control → CF-specific, takes precedence on Cloudflare                    - \\
  // - all three say no-store so a CF page rule / origin rule / account-level cache override can't    - \\
  // - silently start caching auth or loader responses without us noticing.                            - \\
  res.headers.set('Cache-Control',                __NO_STORE)
  res.headers.set('CDN-Cache-Control',            'no-store')
  res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  return res

}

/**
 * @description apply CORS headers to a response when the request is hitting the api subdomain
 *   AND the request's Origin is in the allowlist (typically the dashboard origin at luaegis.net).
 *   no-op when off the api subdomain or when no Origin / not-allowlisted — same-origin requests
 *   don't need CORS, and disallowed origins must not receive credentials.
 * @param {NextResponse} res
 * @param {NextRequest}  req
 * @param {'api' | 'ads' | 'loader' | 'main' | 'unknown'} sub
 * @returns {void}
 */
function __apply_cors_headers(res: NextResponse, req: NextRequest, sub: __subdomain): void {

  if (sub !== 'api') return
  const __origin = req.headers.get('origin') ?? ''
  if (!__origin || !env.cors_allowed_origins.includes(__origin)) return
  res.headers.set('Access-Control-Allow-Origin',      __origin)
  res.headers.set('Access-Control-Allow-Credentials', 'true')
  // - expose X-CSRF-Token so dashboard JS at luaegis.net can read the rotated token from api.* responses. - \\
  // - browsers hide ALL non-simple response headers cross-origin unless they appear in this list — without  - \\
  // - it `__capture_csrf_from_response` reads null forever, the in-memory token stays empty, and every       - \\
  // - mutating POST (e.g. /discord/user/details) hits middleware's CSRF gate and 403s.                       - \\
  res.headers.set('Access-Control-Expose-Headers', 'X-CSRF-Token')
  // - Vary so caches don't serve a cached response with the wrong origin echoed back. - \\
  const __vary = res.headers.get('Vary')
  res.headers.set('Vary', __vary ? `${__vary}, Origin` : 'Origin')

}

/**
 * @description apply security + cache response headers to every outgoing response. cache headers
 *   are uniform `no-store` now — loader endpoints used to override to long CDN cache, but that
 *   moved into Redis inside the route handler so deploys take effect instantly without CF purge.
 * @param {NextResponse} res
 * @param {string}       nonce - per-request CSP nonce
 * @returns {NextResponse}
 */
function apply_security_headers(res: NextResponse, nonce: string, pathname: string): NextResponse {
  res.headers.set('X-Frame-Options',           'DENY')
  res.headers.set('X-Content-Type-Options',    'nosniff')
  res.headers.set('Referrer-Policy',           'strict-origin-when-cross-origin')
  res.headers.set('X-DNS-Prefetch-Control',    'off')
  res.headers.set('Permissions-Policy',        'camera=(), microphone=(), geolocation=()')
  // - SECURITY HARDENED CSP:                                                                           - \\
  // -  - script-src: per-request nonce + strict-dynamic. dropped 'unsafe-inline' and 'unsafe-eval'.    - \\
  // -    `strict-dynamic` lets nonce'd scripts load further scripts without re-listing every CDN.       - \\
  // -    in dev we still allow 'unsafe-eval' because Next.js HMR uses eval(); production rebuilds     - \\
  // -    bundle everything statically.                                                                  - \\
  // -  - style-src: 'unsafe-inline' kept temporarily — many shadcn/HeroUI components inline styles via  - \\
  // -    style attributes which a strict policy would break. style attribute injection is not the same  - \\
  // -    XSS class as script injection (no JS execution), so retaining is acceptable as a transition.    - \\
  // -  - object-src 'none' added to neutralize plugin-based XSS vectors (Flash, Java applets).            - \\
  // -  - frame-ancestors 'none' added (X-Frame-Options DENY equivalent for modern browsers).              - \\
  // - Cloudflare Turnstile requires its own host in frame-src (the widget renders inside an     - \\
  // - iframe served from challenges.cloudflare.com) AND in script-src (the api.js loader we     - \\
  // - inject in app/ad-reward/[slug]/page.tsx). connect-src too — the widget XHRs back to CF.    - \\
  const __dev    = process.env.NODE_ENV !== 'production'
  const __cf_ts  = 'https://challenges.cloudflare.com'
  // - PR-2 4-subdomain split: dashboard JS on luaegis.net XHRs to api.luaegis.net (and the global   - \\
  // - fetch interceptor in lib/utils.ts rewrites /api/v3/* to it). CSP `'self'` is host-exact, so   - \\
  // - cross-subdomain fetch was silently blocked by the browser — surfaced as login form "Network   - \\
  // - error, please try again" with ZERO requests in DevTools (the request never left the renderer). - \\
  // - widen connect-src to cover api / ads / loader explicitly via env. same widening for form-action - \\
  // - so cross-subdomain <form action="https://api.luaegis.net/...">-style submits aren't blocked.    - \\
  const __subdomain_origins = [env.api_url, env.ads_url, env.loader_url, env.app_url, env.docs_url, env.sdk_url, env.redirect_url]
    .map(u => { try { return new URL(u).origin } catch { return '' } })
    .filter(Boolean)
    .join(' ')
  // - avatars are served from the public cdn custom domain (env.r2_public_url, e.g. cdn.luaegis.net); - \\
  // - allow it in img-src. empty in dev → contributes nothing (avatars are same-origin via the proxy). - \\
  const __cdn_origin = (() => { try { return env.r2_public_url ? new URL(env.r2_public_url).origin : '' } catch { return '' } })()
  // - static asset host (assetPrefix). when NEXT_PUBLIC_STATIC_URL is set, /_s/static/* (JS/CSS/fonts) - \\
  // - load cross-origin from static.luaegis.net, so it must be allowed in script/style/img/font/connect. - \\
  // - empty in dev / when same-origin → contributes nothing (no behaviour change).                        - \\
  const __static_origin = (() => { try { return env.static_url ? new URL(env.static_url).origin : '' } catch { return '' } })()
  const __static_src    = __static_origin ? ' ' + __static_origin : ''
  // - image + font host (images.path + raw /assets). next/image, raw public assets, and the goth  - \\
  // - @font-face cuts (app/styles/fonts.style.css) all load from assets.luaegis.net.               - \\
  const __assets_origin = (() => { try { return env.assets_url ? new URL(env.assets_url).origin : '' } catch { return '' } })()
  const __assets_src    = __assets_origin ? ' ' + __assets_origin : ''
  res.headers.set('Content-Security-Policy',
    "default-src 'self'; " +
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${__cf_ts}${__static_src}${__dev ? " 'unsafe-eval'" : ''}; ` +
    `style-src 'self' 'unsafe-inline'${__static_src}; ` +
    `img-src 'self' blob: data: cdn.discordapp.com${__cdn_origin ? ' ' + __cdn_origin : ''}${__static_src}${__assets_src}; ` +
    `font-src 'self' data:${__static_src}${__assets_src}; ` +
    `connect-src 'self' ${__subdomain_origins} ${__cf_ts}${__static_src}; ` +
    `frame-src ${__cf_ts}; ` +
    "frame-ancestors 'none'; " +
    "object-src 'none'; " +
    `form-action 'self' ${__subdomain_origins}; ` +
    "base-uri 'self'"
  )
  if (process.env.NODE_ENV === 'production') {
    res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  apply_cf_cache_headers(res, pathname)
  return res
}

/**
 * @description JWT auth middleware — protects dashboard routes + v3 API, enforces CSRF
 */
// - v8 endpoints serve old loaders during the v9 deprecation window. attach a Deprecation +     - \\
// - Sunset header so any tooling reading the response can warn ops + project owners ahead of the - \\
// - 410 Gone cutover. format follows draft-ietf-httpapi-deprecation-header.                       - \\
const __v8_sunset_iso = '2026-05-21T00:00:00Z'                       // - 14 days from initial v9 deploy - \\

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const __host    = req.headers.get('host') ?? ''
  const __sub     = __subdomain_for(__host)

  // - per-request CSP nonce. encoded as base64 to fit CSP source-list shape. propagated to Next.js  - \\
  // - via the `x-nonce` request header so that the App Router can render <Script nonce={nonce}>     - \\
  // - elements (and headOnly() helpers) with the same value our CSP allows.                         - \\
  const __nonce_bytes = new Uint8Array(16)
  crypto.getRandomValues(__nonce_bytes)
  const __nonce = btoa(String.fromCharCode(...__nonce_bytes))

  // - one place every middleware return runs through: apply security headers + CORS (CORS no-ops    - \\
  // - when sub != api or origin not in allowlist). saves wiring `req` + `__sub` through 14 callsites. - \\
  const __finalize = (res: NextResponse): NextResponse => {
    apply_security_headers(res, __nonce, pathname)
    __apply_cors_headers(res, req, __sub)
    return res
  }

  const __next_with_nonce = () => {
    const __req_headers = new Headers(req.headers)
    __req_headers.set('x-nonce', __nonce)
    return NextResponse.next({ request: { headers: __req_headers } })
  }

  const __maintenance_response = (res: NextResponse): NextResponse => {
    const __res = __finalize(res)
    __res.headers.set('Cache-Control', 'no-store, max-age=0')
    __res.headers.set('CDN-Cache-Control', 'no-store')
    __res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
    __res.headers.set('Retry-After', String(__maintenance_retry_after_s))
    return __res
  }

  if (maintenance_enabled()) {
    const __is_safe_method = req.method === 'GET' || req.method === 'HEAD'
    if (pathname === __maintenance_page_path && __is_safe_method) {
      const __req_headers = new Headers(req.headers)
      __req_headers.set('x-nonce', __nonce)
      return __maintenance_response(NextResponse.next({
        status : 503,
        request: { headers: __req_headers },
      }))
    }

    const __accept       = req.headers.get('accept') ?? ''
    const __is_dashboard = __maintenance_dashboard_path(pathname)
    const __is_document  = __is_safe_method && __accept.includes('text/html')
    const __is_rsc       = req.headers.get('rsc') === '1'
      || __accept.includes('text/x-component')
      || req.headers.has('next-action')
    const __is_ui        = pathname === __maintenance_page_path
      || __is_dashboard
      || __is_document
      || __is_rsc
    const __is_backend   = __maintenance_backend_path(pathname, __sub)
    const __is_main_host = maintenance_dashboard_host_allowed(__is_prod, __sub)
    const __is_login     = __is_main_host && pathname === '/login' && __is_safe_method
    if (__is_dashboard && !__is_main_host) {
      return __finalize(new NextResponse('Not Found', { status: 404 }))
    }

    if (__is_login) {
      const __dashboard_url = req.nextUrl.clone()
      __dashboard_url.pathname = '/dashboard'
      __dashboard_url.search   = ''
      const __owner_response = await __maintenance_dashboard_owner(
        req,
        NextResponse.redirect(__dashboard_url),
      )
      if (__owner_response) return __finalize(__owner_response)

      const __maintenance_login = req.nextUrl.searchParams.get('maintenance') === '1'
      const __login_url         = req.nextUrl.clone()
      __login_url.searchParams.set('maintenance', '1')
      const __login_response = __maintenance_login
        ? __next_with_nonce()
        : NextResponse.redirect(__login_url)
      __clear_maintenance_session_cookies(__login_response)
      return __finalize(__login_response)
    }

    if (__is_ui && !__is_backend && !__is_login) {
      const __maintenance_owner = __is_dashboard
        ? await __maintenance_dashboard_owner(req, __next_with_nonce())
        : null

      if (!__maintenance_owner) {
        let __res: NextResponse
        if (__is_safe_method) {
          const __url         = req.nextUrl.clone()
          const __req_headers = new Headers(req.headers)
          __url.pathname      = __maintenance_page_path
          __url.search        = ''
          __req_headers.set('x-nonce', __nonce)
          __res = NextResponse.rewrite(__url, {
            status : 503,
            request: { headers: __req_headers },
          })
        } else {
          __res = NextResponse.json(
            err_response('Lua Aegis is under maintenance.', '503'),
            { status: 503 },
          )
        }

        return __maintenance_response(__res)
      }

      return __finalize(__maintenance_owner)
    }
  }

  if (!__normally_managed_path(pathname)) {
    return NextResponse.next()
  }

  // !!! HOST-BASED ROUTING + LEGACY 301 + CORS (prod-only) !!! \\
  if (__is_prod && __sub !== 'unknown') {

    // - backward-compat: luaegis.net/scripts/v4/* + /api/v[489]/* → 301 to loader.luaegis.net. - \\
    // - deployed loaders in the wild bake the old origin; they follow this redirect once and the   - \\
    // - executor caches the 301 so subsequent calls hit loader.* directly.                          - \\
    if (__sub === 'main' && __is_loader_path(pathname)) {
      return NextResponse.redirect(`${env.loader_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - backward-compat: luaegis.net/docs/* → docs.luaegis.net/docs/* (someone pasted an old link). - \\
    if (__sub === 'main' && __is_docs_path(pathname)) {
      return NextResponse.redirect(`${env.docs_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - backward-compat: luaegis.net/sdk/* → sdk.luaegis.net/sdk/* (early-adopter scripts). - \\
    if (__sub === 'main' && __is_sdk_path(pathname)) {
      return NextResponse.redirect(`${env.sdk_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - backward-compat: luaegis.net/discord (and other short links) → redirect.luaegis.net.    - \\
    // - keeps any old pasted "luaegis.net/discord" link working with a single 301 hop into the    - \\
    // - vanity redirector, where the actual external 302 lives.                                    - \\
    if (__sub === 'main' && __is_redirect_path(pathname)) {
      return NextResponse.redirect(`${env.redirect_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - backward-compat: luaegis.net/ad-reward/<slug> → 301 to ads.luaegis.net.                  - \\
    // - reward links stored in DB (rewards.link) before the CRUD fix below baked app_url, so old  - \\
    // - rows still point at the main subdomain. follow the redirect once and the visitor lands on - \\
    // - the right host. ONLY /ad-reward/* (browser-visible, GET-only). /api/v3/r/* and /ads/*      - \\
    // - keep the 404 below because they're called by JS / third-party postbacks that often POST,    - \\
    // - and 301 strips the body — silently breaking them is worse than a clear 404.                  - \\
    if (__sub === 'main' && pathname.startsWith('/ad-reward/')) {
      return NextResponse.redirect(`${env.ads_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - backward-compat: luaegis.net/api/v3/auth/by-discord* → api.luaegis.net (browser-visible OAuth   - \\
    // - callback). narrow to this ONE path because /api/v3/* is normally same-origin XHR (no redirect    - \\
    // - safe to follow) — but THIS path is a Discord-initiated GET that browsers will gladly chase. if   - \\
    // - the Discord portal still has a stale luaegis.net redirect URI registered, or any in-flight       - \\
    // - OAuth init was emitted under the old (wrong) DISCORD_REDIRECT_URI env, this self-heals the       - \\
    // - callback to the right host instead of 404'ing. real fix lives in v3.auth_by_discord.controller   - \\
    // - which now derives __redirect_uri from env.api_url — this is the safety net.                       - \\
    if (__sub === 'main' && pathname === '/api/v3/auth/by-discord') {
      return NextResponse.redirect(`${env.api_url}${pathname}${req.nextUrl.search}`, 301)
    }

    // - docs subdomain root → redirect to /docs landing page. browsers hitting docs.luaegis.net      - \\
    // - expect the docs index, not a bare 404.                                                       - \\
    if (__sub === 'docs' && pathname === '/') {
      return NextResponse.redirect(`${env.docs_url}/docs`, 308)
    }

    // - AI / curl friendliness: if the caller doesn't ask for HTML (curl, AI crawlers, wget,        - \\
    // - LLM scrapers), rewrite to /docs/raw/* which serves the MDX source as text/markdown.         - \\
    // - browsers always send Accept: text/html so they never hit this branch.                         - \\
    if (__sub === 'docs' && __is_docs_path(pathname)) {
      const __accept = req.headers.get('accept') ?? ''
      if (!__accept.includes('text/html')) {
        const __slug    = pathname.slice('/docs'.length) // '' | '/get-started' | '/api-reference/...'
        const __raw_url = new URL(`/docs/raw${__slug}`, req.url)
        return NextResponse.rewrite(__raw_url)
      }
    }

    // - redirect subdomain root → bounce to the main marketing site. someone landing on              - \\
    // - redirect.luaegis.net with no path has no useful destination; send them home.                 - \\
    if (__sub === 'redirect' && pathname === '/') {
      return NextResponse.redirect(env.app_url, 308)
    }

    // - host-path mismatch → 404. dev / unknown hosts pass through.                                 - \\
    if (__sub === 'api'      && !__is_api_path(pathname))      return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'ads'      && !__is_ads_path(pathname))      return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'loader'   && !__is_loader_path(pathname))   return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'docs'     && !__is_docs_path(pathname))     return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'sdk'      && !__is_sdk_path(pathname))      return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'redirect' && !__is_redirect_path(pathname)) return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'auth'     && !__is_auth_path(pathname))     return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'e2e'      && !(__is_sdk_path(pathname) || __is_loader_path(pathname) || __is_auth_path(pathname))) return new NextResponse('Not Found', { status: 404 })
    if (__sub === 'main'     && !__is_main_path(pathname))     return new NextResponse('Not Found', { status: 404 })

    // - CORS preflight on the api subdomain. dashboard JS at luaegis.net does cross-origin fetch to - \\
    // - api.luaegis.net with credentials, so we must echo Access-Control-Allow-Origin (per-origin,    - \\
    // - not '*') and Allow-Credentials.                                                                - \\
    if (__sub === 'api' && req.method === 'OPTIONS') {
      const __origin = req.headers.get('origin') ?? ''
      if (env.cors_allowed_origins.includes(__origin)) {
        return new NextResponse(null, {
          status : 204,
          headers: {
            'Access-Control-Allow-Origin'     : __origin,
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Methods'    : 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers'    : 'Content-Type, X-CSRF-Token, Authorization',
            'Access-Control-Expose-Headers'   : 'X-CSRF-Token',
            'Access-Control-Max-Age'          : '86400',
            'Vary'                            : 'Origin',
          },
        })
      }
    }
  }

  // - v8 deprecation pass-through: don't touch auth, just add headers and let the route handler  - \\
  // - own the response body. matcher routes /api/v8/* through here; everything below is JWT path. - \\
  if (pathname.startsWith('/api/v8/')) {
    const __res = NextResponse.next()
    __res.headers.set('Deprecation', 'true')
    __res.headers.set('Sunset',      __v8_sunset_iso)
    __res.headers.set('Link',        '</api/v9/auth/init>; rel="successor-version"')
    return __finalize(__res)
  }

  // - bot-facing routes with Bearer auth — skip cookie JWT + CSRF, route handles its own auth. - \\
  const __auth_header = req.headers.get('authorization') ?? ''
  const __has_bearer  = __auth_header.toLowerCase().startsWith('bearer ')
  if (__has_bearer && __bot_route_patterns.some(rx => rx.test(pathname))) {
    return __finalize(NextResponse.next())
  }

  // - root URL `/` is now the marketing landing page (public). dashboard moved to `/dashboard`.    - \\
  // - signed-in users navigating to `/` still see the marketing surface — no auto-redirect into    - \\
  // - the app, by design (lets users return to the marketing site without logging out).             - \\
  // - loader-serve browser gate: a browser visiting /scripts/v4/loaders/<id>.lua OR a /scripts/v4/req/* - \\
  // - bootstrap module sends `Accept: text/html` — block it. no executor allowlist anymore: every      - \\
  // - non-browser caller is allowed through. rewrite browsers to /forbidden so the styled page from    - \\
  // - /app/forbidden renders WITHOUT changing the URL bar. executors / curl / Roblox client never      - \\
  // - send `Accept: text/html` (game:HttpGet doesn't), so this can't false-block a real executor.      - \\
  if (pathname.startsWith('/scripts/v4/loaders') || pathname.startsWith('/scripts/v4/req')) {
    const __accept = req.headers.get('accept') ?? ''
    if (__accept.includes('text/html')) {
      const url = req.nextUrl.clone()
      url.pathname = '/forbidden'
      const res = NextResponse.rewrite(url)
      // - force no-store: the /req bootstrap paths sit in __LOADER_BOOTSTRAP_CACHEABLE, so       - \\
      // - apply_cf_cache_headers SKIPS the no-store stamp for them. without this, the /forbidden - \\
      // - page could get edge-cached UNDER the /req URL and then poison real executors. set it   - \\
      // - here first — apply_cf_cache_headers returns the res untouched for cacheable paths.      - \\
      res.headers.set('Cache-Control', 'no-store')
      res.headers.set('CDN-Cache-Control', 'no-store')
      res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
      return __finalize(res)
    }
  }

  // - allow explicitly public paths - \\
  if (__public_paths.some(p => pathname.startsWith(p))) {
    // - if already logged in on login page, redirect to dashboard - \\
    if (pathname.startsWith('/login')) {
      const token = req.cookies.get('__atmc__sess__')?.value
      if (token) {
        try {
          const secret = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
          await jwtVerify(token, secret, { algorithms: ['HS256'] })
          const url = req.nextUrl.clone()
          url.pathname = '/dashboard'
          return __finalize(NextResponse.redirect(url))
        } catch {
          // - invalid token, let through to login - \\
        }
      }
    }
    return __finalize(__next_with_nonce())
  }

  // - check protected routes - \\
  const is_protected = __protected_prefixes.some(p => pathname.startsWith(p))
  if (!is_protected) return __finalize(__next_with_nonce())

  const token = req.cookies.get('__atmc__sess__')?.value

  if (!token) {
    // - api requests: return 401 with the canonical v3 envelope so clients reading - \\
    // - json.error / json.code / json.requestid get the values (not mangled keys).   - \\
    if (pathname.startsWith('/api/')) {
      return __finalize(NextResponse.json({ success: false, error: 'Unauthorized', code: '401', requestid: crypto.randomUUID() }, { status: 401 }))
    }
    // - page requests: redirect to login, carrying the intended destination (relative path only)     - \\
    // - so the login page can bounce back after auth — e.g. landing CTA → /buy → login → /buy.        - \\
    // - preserve the original query string so token-bearing links (e.g. an invitation accept URL)     - \\
    // - survive the login bounce instead of landing on a bare path.                                   - \\
    const url = req.nextUrl.clone()
    const __intended = pathname + (req.nextUrl.search || '')
    url.pathname = '/login'
    url.search   = ''
    url.searchParams.set('next', __intended)
    return __finalize(NextResponse.redirect(url))
  }

  try {
    const secret      = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })

    // - hot-path account-status gate: a banned account OR a session whose JWT predates a password    - \\
    // - reset (cred_epoch bump) must NOT keep using the app for the full token TTL. closes the valid- - \\
    // - token window on EVERY endpoint (not just /auth/me). cached 60s → at most one fetch per account - \\
    // - per minute; fail-open on infra error (null cred_epoch ⇒ don't evict).                          - \\
    const __sub = (payload as Record<string, unknown>).sub as string | undefined
    if (__sub) {
      const __st        = await __account_status_cached(__sub)
      const __jwt_epoch = typeof (payload as Record<string, unknown>).cred_epoch === 'number' ? (payload as Record<string, unknown>).cred_epoch as number : 0
      const __stale     = typeof __st.cred_epoch === 'number' && __jwt_epoch < __st.cred_epoch
      if (__st.banned || __stale) {
        if (pathname.startsWith('/api/')) {
          const __code = __st.banned ? 403 : 401
          return __finalize(NextResponse.json({ success: false, error: __st.banned ? 'Account banned' : 'Session expired', code: String(__code), requestid: crypto.randomUUID() }, { status: __code }))
        }
        const url = req.nextUrl.clone()
        url.pathname = '/login'
        const res = NextResponse.redirect(url)
        clear_auth_cookies(res)
        return __finalize(res)
      }
    }

    // - csrf: HMAC-signed token in x-csrf-token request header, bound to the session's user_id.    - \\
    // - the cookie-based double-submit was retired in PR-2 because a Domain=.luaegis.net cookie     - \\
    // - would leak the token to ads/loader subdomains, defeating its purpose. mint side is in       - \\
    // - core/security/csrf_token.ts; auth controllers return X-CSRF-Token on success and rotate       - \\
    // - on every /auth/me poll (15min TTL).                                                            - \\
    if (pathname.startsWith('/api/') && __mutating_methods.has(req.method)) {
      const __header_csrf = req.headers.get('x-csrf-token')
      const __csrf_ok = __sub ? await verify_csrf(__header_csrf, __sub) : false
      if (!__csrf_ok) {
        return __finalize(NextResponse.json({ success: false, error: 'Invalid CSRF token', code: '403', requestid: crypto.randomUUID() }, { status: 403 }))
      }
    }

    // - read-only gate: block the write if the account's plan has expired (exp_unix from JWT). - \\
    if (read_only_blocked(pathname, req.method, (payload as Record<string, unknown>).exp_unix)) {
      return __finalize(plan_expired_json())
    }

    // - forced-migration softener: block writes until the account has set a password + verified email. - \\
    if (credentials_required_blocked(pathname, req.method, (payload as Record<string, unknown>).secured)) {
      return __finalize(credentials_required_json())
    }

    return __finalize(__next_with_nonce())
  } catch {
    // - access token invalid/expired — try silent refresh first - \\
    const refresh_token = req.cookies.get('__atmc__ref__')?.value

    if (refresh_token) {
      const next      = __next_with_nonce()
      const refreshed = await try_silent_refresh(refresh_token, next)
      if (refreshed) {
        // - a refreshed session must pass the same csrf gate as a valid access-token session. - \\
        if (pathname.startsWith('/api/') && __mutating_methods.has(req.method)) {
          const __refreshed_sub = typeof refreshed.sub === 'string' ? refreshed.sub : ''
          const __csrf_ok       = __refreshed_sub
            ? await verify_csrf(req.headers.get('x-csrf-token'), __refreshed_sub)
            : false
          if (!__csrf_ok) {
            return __finalize(NextResponse.json({ success: false, error: 'Invalid CSRF token', code: '403', requestid: crypto.randomUUID() }, { status: 403 }))
          }
        }
        // - same read-only gate on the just-refreshed session (exp_unix carried in the token). - \\
        if (read_only_blocked(pathname, req.method, refreshed.exp_unix)) {
          return __finalize(plan_expired_json())
        }
        // - and the secured softener on the refreshed claims. - \\
        if (credentials_required_blocked(pathname, req.method, refreshed.secured)) {
          return __finalize(credentials_required_json())
        }
        return __finalize(next)
      }
    }

    // - no valid refresh token — full logout. use the shared clearer so we drop BOTH the           - \\
    // - Domain=.luaegis.net cookies and any lingering host-only variants (pre-PR-2 + buggy         - \\
    // - silent-refresh deposits). cookies.delete() alone targeted only host-only and left the      - \\
    // - domain-scoped ones, which kept users "logged in" after their session expired.              - \\
    if (pathname.startsWith('/api/')) {
      const __res = NextResponse.json({ success: false, error: 'Unauthorized', code: '401', requestid: crypto.randomUUID() }, { status: 401 })
      clear_auth_cookies(__res)
      return __finalize(__res)
    }
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    const res = NextResponse.redirect(url)
    clear_auth_cookies(res)
    return __finalize(res)
  }
}

export const config = {
  matcher: [
    '/',                                  // - root — public marketing landing page (CSP nonce still applied) - \\
    '/login',
    '/reset-password',                    // - public password-reset page (token in query) - \\
    '/terms',                             // - M-4 fix: marketing legal pages need CSP/HSTS/X-Frame-Options too - \\
    '/privacy-policy',
    '/cookies',
    '/contact',                           // - public business contact page - \\
    '/checkout',                          // - public product, pricing, and checkout handoff - \\
    '/discord',                           // - vanity short-link (redirect.luaegis.net/discord → discord invite). main subdomain 301s here too - \\
    '/onboarding/:path*',                 // - forced-migration "set your password" wizard (cookie-auth) - \\
    '/buy',                               // - public checkout entry; visitors connect Discord before payment - \\
    '/dashboard/:path*',
    '/scripts/:path*',
    '/keys/:path*',
    '/analytics/:path*',
    '/sync/:path*',                       // - operator-only exec-fingerprint logs dashboard (cookie-auth) - \\
    '/collaboration/:path*',              // - collaboration invitation accept page (cookie-auth; redirects to /login carrying token) - \\
    '/marketplace/:path*',                // - owner Marketplace hub (cookie-auth dashboard page) - \\
    '/ad-reward/:path*',                  // - public reward landing + done pages (allowlisted via __public_paths) - \\
    '/invite/:path*',                     // - public end-user invite-rewards landing (allowlisted via __public_paths) - \\
    '/store/:path*',                      // - public storefront + claim pages (allowlisted via __public_paths)   - \\
    '/ads/:path*',                        // - opaque /ads/callback/<...>/<...> + /ads/postback/<...> (public)     - \\
    '/api/v1/pet_finder/:path*',          // - Pet Finder (write-on-GET): needs middleware for no-store + api host-routing - \\
    '/api/v3/:path*',
    '/api/v4/:path*',                     // - PR-2: middleware needs to see /api/v4/* for host routing + 301 redirect to loader.* - \\
    '/api/v8/:path*',                     // - deprecation header injection + cache no-store - \\
    '/api/v9/:path*',                     // - cache no-store on every v9 auth response      - \\
    '/((?!_next/|_s/|fonts/).*)',         // - maintenance UI catch-all; normal mode bypasses above - \\
  ],
}
