import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify, SignJWT }       from 'jose'
import { req_secret,
         req_secret_strict }        from '@/lib/env'
import { __session_ttl_s,
         __refresh_ttl_s,
         __loader_allowed_ua_patterns } from '@/lib/constants'

// - detect production outside cookies module - \\
const __is_prod = process.env.NODE_ENV === 'production'

// - protected route patterns - \\
const __protected_prefixes = ['/scripts', '/dashboard', '/keys', '/analytics', '/api/v3']
// - M-4 fix: /terms, /privacy-policy, /cookies added so middleware runs on them — earns the CSP +    - \\
// - HSTS + X-Frame-Options headers (clickjacking shield) the rest of the site already has. matcher    - \\
// - extended below in the same direction.                                                              - \\
const __public_paths       = ['/login', '/terms', '/privacy-policy', '/cookies', '/api/v3/auth', '/api/v3/execute', '/api/v3/keys/validate', '/api/v3/keys/check', '/scripts/v4/loaders', '/scripts/v4/req', '/ad-reward/', '/api/v3/r/', '/ads/callback/', '/ads/postback/', '/api/cron/']

// - bot-facing routes — auth via `Authorization: Bearer <api_key>` (apiKeyAuth middleware on the route).      - \\
// - middleware lets these through (no cookie + no CSRF) ONLY when an Authorization header is present.        - \\
// - update this list whenever a new bot endpoint is added; otherwise the bot's request 401s before the route. - \\
// - L-4 fix: the `users/<id>` regex was `[^/]+` for the identifier, which also swallowed sibling routes - \\
// - like users/keys, users/import, users/compensate. those are cookie-only today so it wasn't exploitable, - \\
// - but the broad shape was latent risk if a future bot route ever lived under users/. now constrained to  - \\
// - the actual identifier shapes: UUID (whitelist users.id), Discord snowflake (17-20 digits), or the      - \\
// - `key:<hex>`/`script:<hex>` resolver prefix the bot uses for keyed/scripted lookups.                     - \\
const __bot_route_patterns: RegExp[] = [
  /^\/api\/v3\/me(\/|$)/,
  // - panel-button + per-session ops (no v3-redesign equivalents — kept as canonical paths). -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/redeem$/,
  /^\/api\/v3\/projects\/[^/]+\/sessions\/[^/]+\/(shutdown|message)$/,
  // - v3 redesign: REST-style user family + project add-ons. all Bearer-auth, identifier-flexible.   -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/?$/,                                       // - POST/PATCH/DELETE/GET on the collection -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/get_sessions$/,                            // - GET ?discord_id= alias                  -\\
  /^\/api\/v3\/projects\/[^/]+\/users\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{17,20}|[A-Za-z0-9]{32})(\/(shutdown|message|reset-hwid|stats|sessions|ban|unban))?$/, // - GET single OR POST/GET sub-action; identifier shape: UUID / Discord snowflake / 32-char script_key (matches resolve_user_identifier) -\\
  /^\/api\/v3\/projects\/[^/]+\/(analytics|audit|webhooks)$/,                     // - per-project add-ons                     -\\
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

    // - attach new access token cookie - \\
    res.cookies.set('__atmc__sess__', new_access, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'strict',
      path    : '/',
      maxAge  : __session_ttl_s,
    })

    // - rotate refresh token - \\
    res.cookies.set('__atmc__ref__', new_refresh, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'strict',
      path    : '/',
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
// - exceptions: 2 static loader source files that change only when template hash bumps. long CDN-tier  - \\
// - cache (1h) saves R2/disk I/O on the hot loader-fetch path.                                          - \\
// - notable NON-exceptions (worth documenting why):                                                      - \\
// -   /scripts/v4/loaders/<uuid>.lua  → bsdata is fresh per request (build_ts + seed for anti-replay)   - \\
// -   /api/v9/pl, /api/v8/pl          → cache key needs to include `gyj` header for security; CF's      - \\
// -                                      `Vary: gyj` support is unreliable, and hit rate on rotating    - \\
// -                                      build tokens is near-zero anyway. not worth the risk.            - \\
const __CACHE_LONG = 'public, max-age=600, s-maxage=3600'    // - browser 10min, CDN 1h     - \\
const __CDN_LONG   = 'public, max-age=3600'                  // - CDN-tier explicit         - \\
const __NO_STORE   = 'no-store, private'

function apply_cf_cache_headers(res: NextResponse, pathname: string): NextResponse {

  // - shared static loader sources: same bytes for every request (only app_url substituted server- - \\
  // - side, which never changes per env). safe for long CDN cache. Cache-Tag enables targeted purge - \\
  // - via CF API on template version bump.                                                           - \\
  if (pathname === '/scripts/v4/req/luaegisinit.luau') {
    res.headers.set('Cache-Control',                __CACHE_LONG)
    res.headers.set('CDN-Cache-Control',            __CDN_LONG)
    res.headers.set('Cloudflare-CDN-Cache-Control', __CDN_LONG)
    res.headers.set('Cache-Tag',                    'aegis-loader-template')
    return res
  }
  if (pathname === '/scripts/v4/req/_ui.message.luau') {
    res.headers.set('Cache-Control',                __CACHE_LONG)
    res.headers.set('CDN-Cache-Control',            __CDN_LONG)
    res.headers.set('Cloudflare-CDN-Cache-Control', __CDN_LONG)
    res.headers.set('Cache-Tag',                    'aegis-ui-module')
    return res
  }

  // - default for API + dashboard + everything else under matcher: never cache, never store.        - \\
  // - sets THREE headers for redundancy:                                                             - \\
  // -   Cache-Control      → browsers + transparent proxies                                           - \\
  // -   CDN-Cache-Control  → standardized CDN tier directive (RFC 9213)                               - \\
  // -   Cloudflare-CDN-Cache-Control → CF-specific, takes precedence on Cloudflare                    - \\
  // - all three say no-store so a CF page rule / origin rule / account-level cache override can't    - \\
  // - silently start caching auth responses without us noticing.                                      - \\
  res.headers.set('Cache-Control',                __NO_STORE)
  res.headers.set('CDN-Cache-Control',            'no-store')
  res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  return res

}

/**
 * @description apply security + CF cache response headers to every outgoing response. pathname
 *   is required so the cache helper can route static-loader paths to the long-cache branch.
 * @param {NextResponse} res
 * @param {string}       pathname
 * @returns {NextResponse}
 */
function apply_security_headers(res: NextResponse, pathname: string, nonce: string): NextResponse {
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
  res.headers.set('Content-Security-Policy',
    "default-src 'self'; " +
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${__cf_ts}${__dev ? " 'unsafe-eval'" : ''}; ` +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' blob: data: cdn.discordapp.com; " +
    "font-src 'self'; " +
    `connect-src 'self' ${__cf_ts}; ` +
    `frame-src ${__cf_ts}; ` +
    "frame-ancestors 'none'; " +
    "object-src 'none'; " +
    "form-action 'self'; " +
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

  // - per-request CSP nonce. encoded as base64 to fit CSP source-list shape. propagated to Next.js  - \\
  // - via the `x-nonce` request header so that the App Router can render <Script nonce={nonce}>     - \\
  // - elements (and headOnly() helpers) with the same value our CSP allows.                         - \\
  const __nonce_bytes = new Uint8Array(16)
  crypto.getRandomValues(__nonce_bytes)
  const __nonce = btoa(String.fromCharCode(...__nonce_bytes))

  // - v8 deprecation pass-through: don't touch auth, just add headers and let the route handler  - \\
  // - own the response body. matcher routes /api/v8/* through here; everything below is JWT path. - \\
  if (pathname.startsWith('/api/v8/')) {
    const __res = NextResponse.next()
    __res.headers.set('Deprecation', 'true')
    __res.headers.set('Sunset',      __v8_sunset_iso)
    __res.headers.set('Link',        '</api/v9/auth/init>; rel="successor-version"')
    __res.headers.set('x-aegis-deprecation', `v8 sunset ${__v8_sunset_iso}; migrate to v9`)
    return apply_security_headers(__res, pathname, __nonce)
  }

  // - bot-facing routes with Bearer auth — skip cookie JWT + CSRF, route handles its own auth. - \\
  const __auth_header = req.headers.get('authorization') ?? ''
  const __has_bearer  = __auth_header.toLowerCase().startsWith('bearer ')
  if (__has_bearer && __bot_route_patterns.some(rx => rx.test(pathname))) {
    return apply_security_headers(NextResponse.next(), pathname, __nonce)
  }

  // - root URL `/` is now the marketing landing page (public). dashboard moved to `/dashboard`.    - \\
  // - signed-in users navigating to `/` still see the marketing surface — no auto-redirect into    - \\
  // - the app, by design (lets users return to the marketing site without logging out).             - \\
  // - helper to forward the per-request CSP nonce to Next.js via x-nonce request header.            - \\
  const __next_with_nonce = () => {
    const __req_headers = new Headers(req.headers)
    __req_headers.set('x-nonce', __nonce)
    return NextResponse.next({ request: { headers: __req_headers } })
  }

  // - loader-serve UA gate: a browser visiting /scripts/v4/loaders/<id>.lua won't have a roblox / -  \\
  // - executor UA, so it has no business hitting the route handler. rewrite it to /forbidden so   - \\
  // - the styled page from /app/forbidden renders WITHOUT changing the URL bar. executors / curl  - \\
  // - / Roblox client (Accept != text/html) fall through to the route handler's plain text 403.    - \\
  if (pathname.startsWith('/scripts/v4/loaders')) {
    const __accept = req.headers.get('accept') ?? ''
    if (__accept.includes('text/html')) {
      const __ua    = req.headers.get('user-agent') ?? ''
      const __ua_ok = __loader_allowed_ua_patterns.some(re => re.test(__ua))
      if (!__ua_ok) {
        const url = req.nextUrl.clone()
        url.pathname = '/forbidden'
        return apply_security_headers(NextResponse.rewrite(url), pathname, __nonce)
      }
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
          return apply_security_headers(NextResponse.redirect(url), pathname, __nonce)
        } catch {
          // - invalid token, let through to login - \\
        }
      }
    }
    return apply_security_headers(__next_with_nonce(), pathname, __nonce)
  }

  // - check protected routes - \\
  const is_protected = __protected_prefixes.some(p => pathname.startsWith(p))
  if (!is_protected) return apply_security_headers(__next_with_nonce(), pathname, __nonce)

  const token = req.cookies.get('__atmc__sess__')?.value

  if (!token) {
    // - api requests: return 401 with the canonical v3 envelope so clients reading - \\
    // - json.error / json.code / json.requestid get the values (not mangled keys).   - \\
    if (pathname.startsWith('/api/')) {
      return apply_security_headers(
        NextResponse.json({ success: false, error: 'Unauthorized', code: '401', requestid: crypto.randomUUID() }, { status: 401 }),
        pathname,
        __nonce,
      )
    }
    // - page requests: redirect to login - \\
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    return apply_security_headers(NextResponse.redirect(url), pathname, __nonce)
  }

  try {
    const secret      = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })

    // - csrf: double-submit cookie validation on protected api mutations - \\
    if (pathname.startsWith('/api/') && __mutating_methods.has(req.method)) {
      const header_csrf = req.headers.get('x-csrf-token')
      const cookie_csrf = req.cookies.get('__csrf_token__')?.value
      if (!header_csrf || !cookie_csrf || !__ct_equal(header_csrf, cookie_csrf)) {
        return apply_security_headers(
          NextResponse.json({ success: false, error: 'Invalid CSRF token', code: '403', requestid: crypto.randomUUID() }, { status: 403 }),
          pathname,
          __nonce,
        )
      }
    }

    // - read-only gate: block the write if the account's plan has expired (exp_unix from JWT). - \\
    if (read_only_blocked(pathname, req.method, (payload as Record<string, unknown>).exp_unix)) {
      return apply_security_headers(plan_expired_json(), pathname, __nonce)
    }

    return apply_security_headers(__next_with_nonce(), pathname, __nonce)
  } catch {
    // - access token invalid/expired — try silent refresh first - \\
    const refresh_token = req.cookies.get('__atmc__ref__')?.value

    if (refresh_token) {
      const next      = __next_with_nonce()
      const refreshed = await try_silent_refresh(refresh_token, next)
      if (refreshed) {
        // - same read-only gate on the just-refreshed session (exp_unix carried in the token). - \\
        if (read_only_blocked(pathname, req.method, refreshed.exp_unix)) {
          return apply_security_headers(plan_expired_json(), pathname, __nonce)
        }
        return apply_security_headers(next, pathname, __nonce)
      }
    }

    // - no valid refresh token — full logout - \\
    if (pathname.startsWith('/api/')) {
      return apply_security_headers(
        NextResponse.json({ success: false, error: 'Unauthorized', code: '401', requestid: crypto.randomUUID() }, { status: 401 }),
        pathname,
        __nonce,
      )
    }
    const url = req.nextUrl.clone()
    url.pathname = '/login'
    const res = NextResponse.redirect(url)
    res.cookies.delete('__atmc__sess__')
    res.cookies.delete('__atmc__ref__')
    return apply_security_headers(res, pathname, __nonce)
  }
}

export const config = {
  matcher: [
    '/',                                  // - root — public marketing landing page (CSP nonce still applied) - \\
    '/login',
    '/terms',                             // - M-4 fix: marketing legal pages need CSP/HSTS/X-Frame-Options too - \\
    '/privacy-policy',
    '/cookies',
    '/dashboard/:path*',
    '/scripts/:path*',
    '/keys/:path*',
    '/analytics/:path*',
    '/ad-reward/:path*',                  // - public reward landing + done pages (allowlisted via __public_paths) - \\
    '/ads/:path*',                        // - opaque /ads/callback/<...>/<...> + /ads/postback/<...> (public)     - \\
    '/api/v3/:path*',
    '/api/v8/:path*',                     // - deprecation header injection + cache no-store - \\
    '/api/v9/:path*',                     // - cache no-store on every v9 auth response      - \\
  ],
}
