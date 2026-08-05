import { NextRequest, NextResponse }       from 'next/server'
import * as models                          from '@/models'
import * as middleware                      from '@core/security/requestGuard'
import * as rate_limit                      from '@core/security/rateLimit'
import { __rl_ads_callback,
         __rl_ads_postback,
         __rl_rwd_bootstrap,
         __rl_rwd_init,
         __rl_rwd_start,
         __rl_rwd_start_pfx,
         __rl_rwd_finish,
         __rl_rwd_attest }                  from '@/lib/constants'
import * as env                             from '@/lib/env'
import * as rewards                         from '@core/database/dal/rewards'
import * as reward_checkpoints              from '@core/database/dal/reward_checkpoints'
import * as reward_credentials              from '@core/database/dal/reward_provider_credentials'
import * as reward_clicks                   from '@core/database/dal/reward_clicks'
import * as reward_completions              from '@core/database/dal/reward_completions'
import * as reward_blacklist                from '@core/database/dal/reward_blacklist'
import * as blacklist_config                from '@core/blacklist/blacklist_config'
import * as reward_postbacks                from '@core/database/dal/reward_postbacks'
import * as reward_signal_log               from '@core/database/dal/reward_signal_log'
import { read_visitor_discord }             from '@/controller/v3/rewards/v3.rewards_oauth.controller'
import { evaluate_signals,
         visitor_err_code }                 from '@core/security/userscript_defense'
import { detect_bot_signals,
         type bot_verdict }                  from '@core/security/bot_signals'
import { proj_users_cache_invalidate }       from '@core/cache/projects_users_cache'
import { account_details_cache_invalidate }  from '@core/cache/account_details_cache'
import { rewards_overview_cache_invalidate } from '@core/cache/rewards_overview_cache'
import * as postback_token_cache             from '@core/cache/postback_token_cache'
import { hmac_sign, sha256 }                  from '@core/crypto/hash'
import * as projects                        from '@core/database/dal/projects'
import * as users                           from '@core/database/dal/users'
import * as plan_enforcement                from '@core/security/plan_enforcement'
import * as reward_session_store            from '@core/security/reward_session_store'
import * as reward_step_nonce               from '@core/security/reward_step_nonce'
import * as reward_callback_gate            from '@core/security/reward_callback_gate'
import * as reward_prefix_ledger            from '@core/security/reward_prefix_ledger'
import { hash_ip }                          from '@core/crypto/hash'
import { get_provider_adapter,
         is_retired_provider }              from '@core/integrations/rewards'
import type { verify_result }               from '@core/integrations/rewards'
import * as reward_attest                   from '@core/security/reward_attest'
import { check_vpn, vpn_verdict }            from '@core/integrations/rewards/vpn_custom'
import { verify_turnstile }                  from '@core/integrations/rewards/turnstile'
import { check_guild_member,
         check_server_tag,
         fetch_guild_info }                 from '@core/integrations/discord_guild'
import { generate_hex_token,
         generate_script_key }              from '@core/integrations/rewards/key_gen'
import { normalize_browser,
         detect_device_type }               from '@core/integrations/rewards/ua_detect'
import { ip_prefix }                        from '@core/integrations/rewards/ip_prefix'
import type { reward_row,
              reward_click_row,
              reward_checkpoint_row,
              reward_blacklist_kind }       from '@/models/db'
import type { reward_bootstrap_secret,
              reward_start_response,
              reward_finish_response,
              reward_my_keys_entry }        from '@/models'
import { encrypt_bootstrap }                 from '@/lib/bootstrap_crypto'
import { discord_guild_icon_url }            from '@/lib/discord_avatar'
import * as wire                             from '@core/integrations/rewards/wire_crypto'
import { debug_event }                       from '@core/observability/debug_event'

// - public flow controllers — no JWT cookie, no CSRF. each endpoint is gated through         - \\
// - middleware.ts's __public_paths allowlist. auth is via the per-session click_token        - \\
// - which the visitor carries from /start through every /step + /callback.                   - \\
// -                                                                                          - \\
// - Phase 1 + Phase 2 scope: no Turnstile / IPQS / FingerprintJS / Discord OAuth gates       - \\
// - yet. their call sites exist as `// TODO v1.1` markers and the in-place feature flags     - \\
// - leave the flow open for trusted traffic. each marker is the seam to drop the verify      - \\
// - call into.                                                                               - \\

// !!! HELPERS !!! \\

const __SESSION_SECRET = () => env.session_secret()
const __APP_URL        = () => env.req_secret('APP_URL', 'http://localhost:3000')

// - cookie that carries the click_token across the provider redirect. Linkvertise (and most  - \\
// - lockers) only accept a static destination URL — the owner can't preset a per-visitor ct  - \\
// - in the query, so we stash it here at /start and read it on /callback as a fallback.      - \\
const __ct_cookie = (slug: string) => `__aegis_rwd_ct_${slug}`

// - per-slug fingerprint cookie. carries the FULL JSON payload posted to /init so /start can         - \\
// - read it ONCE to derive the short visitor_id (32-hex identity used by blacklist/cooldown/cap      - \\
// - lookups). full payload is NOT persisted to DB (migration 062 dropped reward_clicks.fingerprint). - \\
// - ~1-2KB JSON per visitor; well under the 4KB cookie limit. httpOnly so client JS can't tamper.    - \\
const __fp_cookie      = (slug: string) => `__aegis_rwd_fp_${slug}`
const __session_cookie = (slug: string) => `__aegis_rwd_session_${slug}`
const __FP_COOKIE_MAX_BYTES = 3500    // - safety margin below the 4KB browser cookie cap - \\

/**
 * @description compose the per-checkpoint effective config — checkpoint.provider_token takes
 *   precedence over the linked credential's config because that's the simpler one-token-per-
 *   checkpoint UX exposed in the dashboard. callers pass the merged object to the adapter.
 *   `owner_id` is injected automatically so Lootlabs's postback-lookup path knows whose
 *   reward_postbacks rows to scan.
 * @param {reward_row}                          reward
 * @param {string | null | undefined}           provider_token
 * @param {Record<string, unknown> | undefined} cred_config
 * @returns {Record<string, unknown>}
 */
function resolve_provider_config(
  reward        : reward_row,
  provider_token: string | null | undefined,
  cred_config   : Record<string, unknown> | undefined,
): Record<string, unknown> {

  // - reward_start_token surfaced for adapters that need to build URLs back into our own         - \\
  // - /ads/callback path (e.g. the Demo adapter that skips the third-party ad hop).              - \\
  const base: Record<string, unknown> = {
    ...(cred_config ?? {}),
    owner_id          : reward.owner_id,
    reward_start_token: reward.start_token,
  }
  if (provider_token && provider_token.length > 0) {
    // - map a raw inline token to the keys the existing adapters look up. Linkvertise reads        - \\
    // - anti_bypass_token; Work.ink reads api_key; Lootlabs reads api_token. setting all three     - \\
    // - keeps the inline path provider-agnostic without per-provider branching in the controller.  - \\
    return { ...base, anti_bypass_token: provider_token, api_key: provider_token, api_token: provider_token }
  }
  return base

}

/**
 * @description a checkpoint is "verified" when its adapter runs a REAL provider-side completion
 *   check whose proof a replayer can't forge: Linkvertise / Work.ink with anti_bypass on
 *   (callback-hash), or Lootlabs with the Advanced postback. everything else (Lockr + the GPL
 *   shorteners) is trust-redirect — verify_completion is a no-op — so the server-side probes are
 *   the ONLY completion evidence for those, and the velocity floor + probe enforce must apply.
 * @param {reward_checkpoint_row} cp
 * @returns {boolean}
 */
function __is_verified_checkpoint(cp: reward_checkpoint_row): boolean {

  const flags = (cp.provider_flags ?? {}) as { lootlabs_advanced?: boolean }
  return cp.provider === 'Lootlabs'
    ? flags.lootlabs_advanced === true
    : (cp.provider === 'Linkvertise' || cp.provider === 'Work.ink') && cp.anti_bypass === true

}

/**
 * @description strip the full /init fingerprint payload to a compact, signal-bearing subset
 *   before persisting to reward_clicks.fingerprint. drops ~80% of byte count by removing
 *   spoofable/low-signal fields (fonts list, vendorFlavors, languages, hwConcurrency, etc.).
 *   keeps visitor hash + headless evidence + stable platform anchors — everything downstream
 *   probes / forensics actually need. used by /start to slim the cookie payload at persistence.
 * @param {Record<string, unknown> | null} fp  raw payload as posted to /init
 * @returns {Record<string, unknown> | null}   slim payload (or null pass-through)
 */
// - multi-signal adblock threshold · require ≥N INDEPENDENT detectors to agree before the gate blocks. - \\
// - default 2 keeps false positives low (privacy browsers — Brave shields / Firefox ETP — usually trip - \\
// - only ONE detector) now that block_adblock is default-on; a real ad blocker trips cosmetic + network - \\
// - + bait-js together. tune via env REWARDS_ADBLOCK_MIN_SIGNALS (min 1).                               - \\
const __adblock_min_signals = Math.max(1, parseInt(process.env.REWARDS_ADBLOCK_MIN_SIGNALS ?? '2', 10) || 2)

/**
 * @description count how many INDEPENDENT adblock detectors fired in the client fingerprint. the
 *   client folds its verdicts into the single `ext_diag:<tells>` entry in private_mode.signals:
 *   `adblock` (cosmetic bait hidden), `adblock_net` (ad-path request dropped / faked-instant timing),
 *   `adblock_js` (served bait .js never set its flag). exact-token match on the `+`-split tells — NOT
 *   substring — so each detector counts at most once.
 * @param {Record<string, unknown> | null} fp - decrypted /init fingerprint payload
 * @returns {number} 0-3
 */
function __fp_adblock_score(fp: Record<string, unknown> | null): number {

  const priv = (fp?.private_mode ?? {}) as { signals?: unknown }
  const sigs = Array.isArray(priv.signals) ? priv.signals : []
  const ext  = sigs.find(s => typeof s === 'string' && s.startsWith('ext_diag:')) as string | undefined
  if (!ext) return 0
  const tells = new Set(ext.slice('ext_diag:'.length).split('+'))
  let score = 0
  if (tells.has('adblock'))     score++
  if (tells.has('adblock_net')) score++
  if (tells.has('adblock_js'))  score++
  return score

}

/**
 * @description whether the fingerprint shows an ad blocker with enough confidence to gate on. true
 *   only when ≥ __adblock_min_signals independent detectors agree — a single-signal hit (the common
 *   privacy-browser false positive) is NOT enough. used ONLY when the reward has block_adblock on.
 * @param {Record<string, unknown> | null} fp - decrypted /init fingerprint payload
 * @returns {boolean}
 */
function __fp_has_adblock(fp: Record<string, unknown> | null): boolean {

  return __fp_adblock_score(fp) >= __adblock_min_signals

}

/**
 * @description detect whether the client fingerprint flagged a userscript manager / link-bypass
 *   userscript (izen.lol-style) running in the page. the client probe (_fingerprint.ts
 *   __detect_userscript) folds its verdict into private_mode.signals as `us_diag:<tells>` (or
 *   `us_diag:none`). we scan for any us_diag carrying real tells. SPOOFABLE (a page-mode userscript
 *   could suppress the probe), so callers treat it as a SOFT signal — log always, hard-block only
 *   behind the REWARDS_BLOCK_USERSCRIPT opt-in.
 * @param {Record<string, unknown> | null} fp - decrypted /init fingerprint payload
 * @returns {boolean}
 */
function __fp_has_userscript(fp: Record<string, unknown> | null): boolean {

  const priv = (fp?.private_mode ?? {}) as { signals?: unknown }
  const sigs = Array.isArray(priv.signals) ? priv.signals : []
  return sigs.some(s => typeof s === 'string' && s.startsWith('us_diag:') && s !== 'us_diag:none')

}

function slim_fingerprint(
  fp : Record<string, unknown> | null,
  bot?: bot_verdict | null,
): Record<string, unknown> | null {

  // - return the bot verdict on its own when the client posted no fingerprint cookie. otherwise the - \\
  // - http-layer signals (which we want to persist regardless of fp_payload availability) get lost. - \\
  if (!fp) {
    if (!bot) return null
    return {
      v         : 1,
      bot_score : bot.score,
      bot_sigs  : bot.signals,
      bot_verdict: bot.verdict,
      bot_ua_class: bot.ua_class,
    }
  }
  const fpjs     = (fp.fpjsComponents ?? {}) as Record<string, unknown>
  const headless = (fp.headless       ?? {}) as { score?: number; signals?: string[] }
  const priv     = (fp.private_mode   ?? {}) as { is_private?: boolean; score?: number; signals?: string[] }
  return {
    v             : 1,
    hash          : fp.hash,
    visitorId     : fp.visitorId,
    confidence    : fp.confidence,
    headless_score: headless.score   ?? 0,
    headless_sigs : headless.signals ?? [],
    // - persist the private-mode detector verdict + which tell fired (quota_low, safari_open-    - \\
    // - database_throw, chrome_filesystem_blocked). gives us forensic clustering material and    - \\
    // - lets us tune the threshold without redeploying.                                          - \\
    is_private    : priv.is_private  ?? false,
    private_score : priv.score       ?? 0,
    private_sigs  : priv.signals     ?? [],
    // - clean adblock boolean lifted from private_sigs (ext_diag:…+adblock+…) for forensics +    - \\
    // - clustering. the block_adblock gate reads the same source via __fp_has_adblock.            - \\
    adblock       : Array.isArray(priv.signals) && (priv.signals as unknown[]).some(s => typeof s === 'string' && s.includes('adblock')),
    // - clean userscript boolean lifted from private_sigs (us_diag:<tells>) for forensics + clustering. - \\
    // - the start-gate reads the same source via __fp_has_userscript. izen.lol-style bypass tool tell.  - \\
    userscript    : Array.isArray(priv.signals) && (priv.signals as unknown[]).some(s => typeof s === 'string' && s.startsWith('us_diag:') && s !== 'us_diag:none'),
    // - http-layer bot detector output (core/security/bot_signals.ts). hard signals (curl /        - \\
    // - python-requests / Selenium / Playwright UA) block at /start; soft signals (missing sec-     - \\
    // - fetch-* on a Chrome 90+ UA) are persisted but stay below the block threshold by design.    - \\
    bot_score    : bot?.score    ?? 0,
    bot_sigs     : bot?.signals  ?? [],
    bot_verdict  : bot?.verdict  ?? 'allow',
    bot_ua_class : bot?.ua_class ?? 'unknown',
    webdriver     : fp.webdriver,
    lies          : fp.lies          ?? [],
    platform      : fp.platform,
    tz            : fp.timezone,
    tz_offset     : fp.timezoneOffset,
    screen        : fpjs.screenResolution,
    color_depth   : fpjs.colorDepth,
    touch         : fpjs.touchSupport,
    audio         : fpjs.audio,
    canvas_hash   : fp.canvasHash,
    wd            : `${fp.webglVendor ?? ''}|${fp.webglRenderer ?? ''}`,
  }

}

/**
 * @description compute the 16-hex-char UA hash used by sv-header-consistency probe. binds the
 *   visitor's browser FAMILY + device class (normalized, not the raw UA) at /start and compares
 *   against the same hash computed at /callback. normalizing kills the in-app-webview / "open in
 *   browser" UA drift that false-positived honest mobile users, while a different browser family
 *   or device class still flips the hash. 64 bits, ~92% smaller than persisting raw UA.
 * @param {string} ua        from req.headers.get('user-agent')
 * @param {string} _platform unused — kept so the /start call site stays unchanged
 * @returns {Promise<string>} 'v2:'-prefixed 16-hex-char prefix of sha256(`${family}|${device}`)
 */
async function compute_ua_hash(ua: string, _platform: string): Promise<string> {
  // - normalize before hashing: bind browser FAMILY + device class, not the raw UA. provider lockers - \\
  // - open in an in-app webview or 'open in browser' -> the raw UA string changes but the family +    - \\
  // - device class don't, so this kills the webview FP while a totally different browser (Chrome ->   - \\
  // - Firefox) or device class still flips the hash. /start and the /callback probe use the same      - \\
  // - normalize_browser/detect_device_type helpers, so they agree by construction. the 'v2:' prefix   - \\
  // - marks the normalized format so the probe can skip pre-deploy raw-UA hashes (no in-flight FP).   - \\
  const __fam = normalize_browser(ua) ?? 'unknown'
  const __dev = detect_device_type(ua)
  return 'v2:' + (await sha256(`${__fam}|${__dev}`)).slice(0, 16)
}

/**
 * @description read the click_token from the per-slug ct cookie. /start now writes it AES-GCM
 *   encrypted (wire.cookie_encrypt) so the Application tab shows an opaque blob instead of the
 *   live session token. decrypt here; tolerate a legacy plaintext value so sessions started
 *   before this rollout still resolve until their 30-min cookie expires (a raw 32-hex token
 *   fails cookie_decrypt → we fall back to the raw value).
 * @param {NextRequest} req
 * @param {string}      slug  reward slug · the ct cookie is namespaced per-slug
 * @returns {string}          click_token, or '' when the cookie is absent
 */
function __ct_from_cookie(req: NextRequest, slug: string): string {

  const raw = req.cookies.get(__ct_cookie(slug))?.value ?? ''
  if (!raw) return ''
  return wire.cookie_decrypt(raw) ?? raw

}

/**
 * @description derive the 32-hex visitor_id from the per-slug fingerprint cookie /init stashed.
 *   /start uses the same fallback chain (body.visitor_id || fp.visitorId.slice(0,32)) to populate
 *   reward_clicks.visitor_id, so /my-keys (and any other server-side identity-by-fp lookup) MUST
 *   reuse this derivation or anon flows (require_dc_oauth2=false) end up unreachable.
 * @param {NextRequest} req
 * @param {string}      slug  reward slug · the fp cookie is namespaced per-slug
 * @returns {string | null}   32-hex visitor_id, or null when cookie is missing / malformed / lacks visitorId
 */
function __visitor_id_from_fp_cookie(req: NextRequest, slug: string): string | null {

  const raw = req.cookies.get(__fp_cookie(slug))?.value ?? ''
  if (!raw) return null
  // - cookie value is AES-GCM ciphertext via wire.cookie_encrypt (handle_init write site). decrypt - \\
  // - before JSON parsing. plaintext fallback removed — cookies set before the encryption rollout   - \\
  // - will fail to decrypt and be treated as missing, which is the safe default.                    - \\
  const pt = wire.cookie_decrypt(raw)
  if (!pt) return null
  try {
    const fp = JSON.parse(pt) as Record<string, unknown>
    const v  = typeof fp.visitorId === 'string' ? fp.visitorId.slice(0, 32) : null
    return v && v.length > 0 ? v : null
  } catch {
    return null
  }

}

/**
 * @description load a reward by its opaque slug_token (the value in /api/v3/r/<slug_token>/*) and
 *   reject early if missing. shared by every public-flow handler so the rejection envelope is
 *   uniform. the human-friendly `slug` does NOT travel under public API URLs anymore — only the
 *   page route /ad-reward/<slug> uses it, and the server component resolves it to slug_token
 *   before any client API call fires.
 * @param {string} slug_token  32-char hex; comes from URL params (still keyed `slug` in routes
 *                              for Next.js param-name continuity but semantically a token)
 * @returns {Promise<reward_row | { error: NextResponse }>}
 */
async function load_reward_or_404(slug_token: string): Promise<reward_row | { error: NextResponse }> {

  const r = await rewards.reward_by_slug_token(slug_token).catch(() => null)
  if (!r) return { error: NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 }) }
  // - `active` is NOT gated on the visitor flow. it was briefly enforced as an owner kill-switch and - \\
  // - that took every live reward offline: the column defaults to false, no dashboard control sets   - \\
  // - it, so 39 of 40 production rewards started answering 404 and the landing page rendered         - \\
  // - "Unable to load reward". re-enabling this gate requires all three first: a migration flipping  - \\
  // - the column default to true, a backfill of existing rows, and a dashboard toggle that lets an   - \\
  // - owner actually turn a reward back on. until then the public link is the only switch.           - \\
  return r

}

/**
 * @description uniform rejection for a session token that fails the /b binding. every cause —
 *   unknown token, expired, wrong reward, wrong network, already-used /s — collapses into one
 *   response so a prober can't map the failure surface. the visitor's fix is always the same:
 *   reload the landing page and solve the captcha again.
 * @param {(payload: unknown, init?: ResponseInit) => NextResponse} enc  endpoint's encrypt helper
 * @returns {NextResponse}
 */
function __session_rejected(enc: (payload: unknown, init?: ResponseInit) => NextResponse): NextResponse {

  return enc(models.err_response('Session expired, please refresh the page', 'SESSION_INVALID'), { status: 403 })

}

/**
 * @description hash the caller's network prefix (/24 v4, /64 v6) with the session secret. same
 *   derivation the click row stores as fingerprint.ipp, so the values compare directly.
 * @param {NextRequest} req
 * @returns {Promise<string>}
 */
async function __prefix_hash_of(req: NextRequest): Promise<string> {

  return await hash_ip(ip_prefix(middleware.get_client_ip(req)), __SESSION_SECRET())

}

/**
 * @description check the /b-issued binding for this session token. a Redis outage degrades to the
 *   previous stateless behaviour (logged, allowed) rather than taking the funnel down — the store
 *   is a hardening layer, not the only gate.
 * @param {string} st           session token from the request envelope
 * @param {string} reward_id    reward resolved from the URL
 * @param {string} prefix_hash  caller's hashed network prefix
 * @returns {Promise<boolean>}  true when the request may proceed
 */
async function __session_ok(st: string, reward_id: string, prefix_hash: string): Promise<boolean> {

  const v = await reward_session_store.session_assert(st, reward_id, prefix_hash)
  if (v === 'unavailable') {
    console.error('[ - REWARDS - ] session store unavailable · session binding not enforced this request')
    return true
  }
  return v === 'ok'

}

function redirect(req: NextRequest, url: string): NextResponse {

  // - 302 instead of 307: the visitor's GET → GET redirect is the only flow here, and 302 is - \\
  // - what the provider's anti-bypass docs assume. NextResponse.redirect coerces to 307 by    - \\
  // - default; pass status explicitly.                                                         - \\
  // -                                                                                           - \\
  // - NextResponse.redirect requires absolute URLs (since Next 14). resolve relative paths     - \\
  // - against the actual `Host` header — NOT req.nextUrl, which the custom server (server.ts)  - \\
  // - locks to the bind address `0.0.0.0` regardless of the inbound Host. otherwise visitors    - \\
  // - land on `http://0.0.0.0:3000/r/.../done` and the browser can't resolve that.               - \\
  if (/^https?:\/\//.test(url)) {
    return NextResponse.redirect(url, { status: 302 })
  }

  // - production redirects must use the configured ads origin. trusting Host or X-Forwarded-Host - \\
  // - there lets a forged header turn every relative error redirect into an external redirect.    - \\
  if (env.env.is_production) {
    return NextResponse.redirect(new URL(url.startsWith('/') ? url : `/${url}`, env.env.ads_url), { status: 302 })
  }

  const fwd_host  = req.headers.get('x-forwarded-host')
  const fwd_proto = req.headers.get('x-forwarded-proto')
  const host      = fwd_host ?? req.headers.get('host') ?? req.nextUrl.host
  const host_only = host.split(':')[0]
  const is_private =
    host_only === 'localhost' ||
    host_only.startsWith('127.') ||
    host_only.startsWith('10.') ||
    host_only.startsWith('192.168.') ||
    host_only === '0.0.0.0' ||
    /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host_only)
  const proto    = fwd_proto ?? (is_private ? 'http' : 'https')
  const absolute = `${proto}://${host}${url.startsWith('/') ? url : `/${url}`}`
  return NextResponse.redirect(absolute, { status: 302 })

}

/**
 * @description whether this request is a browser top-level navigation rather than an XHR. providers
 *   redirect the visitor's whole tab into /ads/*, so an error there must render a page, not JSON.
 * @param {NextRequest} req
 * @returns {boolean}
 */
function __wants_html(req: NextRequest): boolean {

  return (req.headers.get('accept') ?? '').toLowerCase().includes('text/html')

}

/**
 * @description fail a public /ads/* request in the shape the caller can actually use: a themed
 *   landing-page redirect for a browser navigation, the normal JSON envelope for everything else.
 *   an unknown slug falls back to /ad-reward/not-found, which renders the themed "Reward not found"
 *   state rather than leaking raw JSON into the visitor's tab.
 * @param {NextRequest}   req
 * @param {string | null} slug     reward slug when known
 * @param {string}        code     machine code, also used as the ?err= value
 * @param {string}        message  human message for the JSON envelope
 * @param {number}        status   HTTP status for the JSON envelope
 * @returns {NextResponse}
 */
function __public_fail(req: NextRequest, slug: string | null, code: string, message: string, status: number): NextResponse {

  if (__wants_html(req)) {
    const err  = encodeURIComponent(code.toLowerCase())
    const path = slug ? `/ad-reward/${slug}?err=${err}` : `/ad-reward/not-found?err=${err}`
    return redirect(req, path)
  }
  return NextResponse.json(models.err_response(message, code), { status })

}

// !!! /init !!! \\

/**
 * @description POST /api/v3/r/<slug>/init — accepts the visitor's full fingerprint payload
 *   from app/r/[slug]/_fingerprint.ts. generates a session UUID, stamps two cookies (session +
 *   fingerprint JSON), and returns { session }. /start reads the fingerprint cookie ONCE to
 *   derive the short visitor_id (32-hex identity) — the full payload is never persisted to DB.
 *
 *   no DB write happens here. the full payload is read-once-and-discarded at /start.
 *
 *   the cookie carries the full JSON (~1-2 KB). guarded by __FP_COOKIE_MAX_BYTES — oversize
 *   payloads are rejected so we don't risk hitting the 4 KB browser cookie limit and silently
 *   dropping the cookie.
 *
 * @param {NextRequest} req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_init(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  // - decrypt the request envelope FIRST so every subsequent response (success or error) can be   - \\
  // - encrypted with the per-session key. shape-level failures get a generic plaintext 400 — same - \\
  // - body for every cause so probers can't distinguish "missing st" from "decrypt failed".        - \\
  const req_env = await wire.read_encrypted_request<{ fingerprint?: Record<string, unknown> }>(req, wire.TAG_I)
  if (!req_env.ok) return req_env.err
  const { body, session_key } = req_env
  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_I, init)

  const __rl_i = rate_limit.check_rate_limit(`rwd_i:${middleware.get_client_ip(req)}`, __rl_rwd_init.window_ms, __rl_rwd_init.max)
  if (!__rl_i.allowed) {
    return enc(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }

  const r = await load_reward_or_404(params.slug)
  if ('error' in r) return enc(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  // - the session token must be one /b minted for THIS reward from THIS network after Turnstile. - \\
  if (!await __session_ok(req_env.session_token, r.id, await __prefix_hash_of(req))) {
    return __session_rejected(enc)
  }

  if (!body.fingerprint || typeof body.fingerprint !== 'object') {
    return enc(models.err_response('fingerprint required', 'BAD_REQUEST'), { status: 400 })
  }

  // - re-serialize so cookie value is deterministic + we can size-check post-stringify. - \\
  const fp_json = JSON.stringify(body.fingerprint)
  if (fp_json.length > __FP_COOKIE_MAX_BYTES) {
    return enc(models.err_response('Fingerprint too large', 'BAD_REQUEST'), { status: 413 })
  }

  const session = crypto.randomUUID()

  const out = enc(models.ok_response({ session }))
  out.cookies.set(__session_cookie(params.slug), session, {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : 30 * 60,
  })
  out.cookies.set(__fp_cookie(params.slug), wire.cookie_encrypt(fp_json), {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : 30 * 60,
  })
  return out

}

// !!! /bootstrap !!! \\

/**
 * @description GET /api/v3/r/<slug>/bootstrap — return the encrypted policy envelope needed by
 *   the landing page (reward + project names, total checkpoints, gating flags). Only
 *   discord_user stays plaintext.
 * @param {NextRequest} req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_bootstrap(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  const __rl_b = rate_limit.check_rate_limit(`rwd_b:${middleware.get_client_ip(req)}`, __rl_rwd_bootstrap.window_ms, __rl_rwd_bootstrap.max)
  if (!__rl_b.allowed) {
    return NextResponse.json(
      models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
      { status: 429, headers: rate_limit.rate_limit_headers(__rl_rwd_bootstrap.max, __rl_b.remaining, __rl_b.reset_ms) },
    )
  }

  const r = await load_reward_or_404(params.slug)
  if ('error' in r) return r.error

  // - Turnstile entry gate. bypassers used to probe /bootstrap to read sitekey + flags; now the - \\
  // - encrypted payload only ships AFTER the visitor solves the widget client-side and presents - \\
  // - the token via the X-Aegis-Turnstile header. gated on TURNSTILE_SECRET_KEY env — unset =   - \\
  // - dev / no-CF setup, skip the check entirely. when set, missing or invalid token → 403.     - \\
  if (process.env.TURNSTILE_SECRET_KEY) {
    const token = req.headers.get('x-aegis-turnstile') ?? ''
    const ok    = await verify_turnstile(token, middleware.get_client_ip(req)).catch(() => false)
    if (!ok) {
      return NextResponse.json(
        models.err_response('Captcha verification required', 'CAPTCHA_REQUIRED'),
        { status: 403 },
      )
    }
  } else if (process.env.NODE_ENV === 'production') {
    // - /b is the ONLY captcha gate in the funnel and it now also mints the session binding, so an - \\
    // - unset secret in production means every downstream check runs on an unverified human. refuse - \\
    // - to serve rather than silently degrade.                                                      - \\
    console.error('[ - REWARDS - ] CRITICAL: TURNSTILE_SECRET_KEY is unset in production · /bootstrap refusing to serve')
    return NextResponse.json(
      models.err_response('Reward is temporarily unavailable', 'REWARD_UNAVAILABLE'),
      { status: 503 },
    )
  }

  const [proj, total, discord, ginfo] = await Promise.all([
    projects.project_by_id(r.project_id, r.owner_id).catch(() => null),
    reward_checkpoints.checkpoint_count(r.id),
    read_visitor_discord(req).catch(() => null),
    // - gated guild identity (name + icon) for the landing's join step. cached 5min via         - \\
    // - fetch_guild_info, so even high traffic hits Discord at most once per guild per window.   - \\
    // - resolved in parallel here; null when there's no server gate or the lookup failed.        - \\
    (r.require_discord_server || r.require_server_tag) && r.discord_server_id
      ? fetch_guild_info(r.discord_server_id).catch(() => null)
      : Promise.resolve(null),
  ])

  const discord_server_name     = ginfo?.name ?? null
  const discord_server_icon_url = ginfo ? discord_guild_icon_url(ginfo.id, ginfo.icon) : null

  // - encrypt every policy / display field so the wire response carries no readable hints about - \\
  // - the reward configuration. only Discord identity stays plaintext (visitor already saw it    - \\
  // - in the OAuth roundtrip — encrypting it adds zero security). OAuth start URL is dropped     - \\
  // - entirely: the landing page rebuilds it from `slug` (already in window.location) so we don't - \\
  // - need to ship it. less wire surface = less for a bypasser to fingerprint.                    - \\
  // - mint a fresh per-page-load session_token + derive the AES key. both ship inside the         - \\
  // - already-encrypted bootstrap payload so they never travel in clear. every subsequent request - \\
  // - carries `st=<session_token>` and we re-derive the key statelessly.                           - \\
  const session_token   = wire.gen_session_token()
  const session_key     = wire.derive_session_key(session_token)
  const session_key_b64 = wire.session_key_to_b64u(session_key)

  // - bind the token to this reward + network prefix. without this the token is a bearer credential - \\
  // - that never expires and works for any reward from anywhere, so one captcha solve funds unlimited - \\
  // - runs. failure to store is logged, not fatal: __session_ok fails open when the store is down.    - \\
  const __bound = await reward_session_store.session_issue(session_token, r.id, await __prefix_hash_of(req))
  if (!__bound) {
    console.error('[ - REWARDS - ] session store unavailable · issued an unbound session token')
  }

  const sensitive: reward_bootstrap_secret = {
    reward_name           : r.name,
    project_name          : proj?.name ?? 'Unknown project',
    total_checkpoints     : total,
    require_dc_oauth2     : r.require_dc_oauth2 || r.require_discord_server || r.require_server_tag,
    require_discord_server: r.require_discord_server,
    require_server_tag    : r.require_server_tag,
    discord_server_invite : r.discord_server_invite,
    discord_server_name,
    discord_server_icon_url,
    fingerprinting        : r.fingerprinting,
    block_incognito       : r.block_incognito,
    allow_extend          : r.allow_extend,
    reward_duration_s     : r.reward_duration_s,
    discord_user          : discord ? { id: discord.discord_id, username: discord.username, avatar: discord.avatar } : null,
    session_token,
    session_key_b64,
  }
  // - single combined base64 blob carrying salt + IV + ciphertext+tag. discord identity, policy    - \\
  // - flags, session creds — all sealed inside. the /b wire response is `{ [daily_d]: <this> }`     - \\
  // - directly — NO api envelope (no `success`, no `data`, no `requestid`). the outer shape is just  - \\
  // - the rotating field key + ciphertext, nothing else to fingerprint.                               - \\
  const blob = await encrypt_bootstrap(sensitive)

  return NextResponse.json({ [wire.daily_name('d')]: blob })

}

// !!! /start !!! \\

interface start_body {
  // - Turnstile gate moved upstream to /bootstrap — by the time /start is called, the visitor   - \\
  // - has already presented a valid token and decrypted the policy blob. no need to recheck.    - \\
  // - IGNORED. kept on the wire shape so existing clients keep serializing fine, but identity is  - \\
  // - now always derived server-side from the httpOnly fingerprint cookie: a client-authored       - \\
  // - visitor_id let a farm reset every per-visitor cap (blacklist, cooldown, max keys) by editing - \\
  // - one field per request.                                                                        - \\
  visitor_id     ?: string
  is_incognito   ?: boolean                  // - heuristic via navigator.storage.estimate().quota     - \\
  // - 'new' (visitor clicked Get New Key / Renew) or 'extend' (visitor clicked +duration on a   - \\
  // - row). default 'new'. plumbed via __aegis_rwd_intent_<slug> cookie so /finish branches:     - \\
  //   - intent='extend' + existing row → user_extend_expire (bump key_expire)                    - \\
  //   - intent='new'    + existing row → user_renew_for_reward (replace user_key + reset expire) - \\
  //   - no existing row              → mint fresh                                                 - \\
  intent         ?: 'new' | 'extend'
}

/**
 * @description POST /api/v3/r/<slug>/start — open a session. validates the visitor through
 *   start-gate checks (blacklist, cooldown, daily cap, blocked country/browser), inserts a
 *   reward_clicks row, and returns the click_token + first step URL. anti-bypass external
 *   calls (Turnstile, IPQS, FingerprintJS) are stubbed in v1; the seams remain for v1.1.
 * @param {NextRequest} req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_start(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  // - decrypt request envelope first so every downstream response can be encrypted with session_key. - \\
  const req_env = await wire.read_encrypted_request<start_body>(req, wire.TAG_S)
  if (!req_env.ok) return req_env.err
  const { body, session_key } = req_env
  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_S, init)

  const r = await load_reward_or_404(params.slug)
  if ('error' in r) return enc(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  // - throttling + identity inputs, resolved before any gate so a flood is rejected cheaply. - \\
  const ip               = middleware.get_client_ip(req)
  const ip_hash_         = await hash_ip(ip, __SESSION_SECRET())
  const __ip_prefix_hash = await hash_ip(ip_prefix(ip), __SESSION_SECRET())

  const __rl_s = rate_limit.check_rate_limit(`rwd_s:${ip}`, __rl_rwd_start.window_ms, __rl_rwd_start.max)
  if (!__rl_s.allowed) {
    return enc(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }
  // - the farm-hostile bucket: prefix is server-derived, so rotating cookies / fingerprints / - \\
  // - session tokens does not move it. only changing network does.                             - \\
  const __rl_sp = rate_limit.check_rate_limit(`rwd_s_pfx:${r.id}:${__ip_prefix_hash}`, __rl_rwd_start_pfx.window_ms, __rl_rwd_start_pfx.max)
  if (!__rl_sp.allowed) {
    return enc(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }

  if (!await __session_ok(req_env.session_token, r.id, __ip_prefix_hash)) {
    return __session_rejected(enc)
  }

  // - identity is server-derived only. see start_body.visitor_id. - \\
  const __visitor_id = __visitor_id_from_fp_cookie(req, params.slug)

  const total = await reward_checkpoints.checkpoint_count(r.id)
  if (total === 0) {
    return enc(models.err_response('Reward has no checkpoints', 'INVALID_STATE'), { status: 409 })
  }

  // - http-layer bot detector. ENFORCE by default · the hard verdict ('block') is reachable ONLY by    - \\
  // - automation-lib / headless UA (score ≥ 0.85). soft signals (missing sec-fetch, sec-ch-ua absent)  - \\
  // - top out at 0.70 by design and never block, so enforcing here cannot false-positive a real        - \\
  // - browser — and Postman / Insomnia are intentionally excluded in bot_signals (owner self-test is   - \\
  // - safe). set REWARDS_BOT_DEFENSE=shadow to fall back to log-only for a deliberate automation test.  - \\
  const __bot        = detect_bot_signals(req.headers)
  const __bot_shadow = process.env.REWARDS_BOT_DEFENSE === 'shadow'
  if (__bot.verdict === 'block') {
    if (!__bot_shadow) {
      return enc(models.err_response('Automated traffic is not allowed', 'BOT_BLOCKED'), { status: 403 })
    }
    console.log(`[ - REWARDS - ] bot shadow-block · score=${__bot.score} ua_class=${__bot.ua_class} sigs=${__bot.signals.join(',')}`)
  }

  // - Discord gates: OAuth establishes visitor identity; optional server gate then verifies       - \\
  // - current guild membership via the user-bot token before any click row is created.            - \\
  const discord = await read_visitor_discord(req).catch(() => null)
  if ((r.require_dc_oauth2 || r.require_discord_server || r.require_server_tag) && !discord) {
    return enc(models.err_response('Sign in with Discord to continue', 'OAUTH_REQUIRED'), { status: 401 })
  }
  if (r.require_discord_server) {
    if (!r.discord_server_id) {
      return enc(models.err_response('Discord server gate is not configured', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
    }
    const member_state = discord
      ? await check_guild_member(r.discord_server_id, discord.discord_id).catch(() => 'unavailable' as const)
      : 'not_member'
    if (member_state === 'not_member') {
      return enc(models.err_response('Join the Discord server to continue', 'DISCORD_SERVER_REQUIRED'), { status: 403 })
    }
    if (member_state !== 'member') {
      return enc(models.err_response('Discord server membership could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
    }
  }
  if (r.require_server_tag) {
    if (!r.discord_server_id) {
      return enc(models.err_response('Discord server gate is not configured', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
    }
    const tag_state = discord
      ? await check_server_tag(r.discord_server_id, discord.discord_id).catch(() => 'unavailable' as const)
      : 'not_wearing'
    if (tag_state === 'not_wearing') {
      return enc(models.err_response('Wear the Discord server tag to continue', 'DISCORD_TAG_REQUIRED'), { status: 403 })
    }
    if (tag_state !== 'wearing') {
      return enc(models.err_response('Discord server tag could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
    }
  }

  // - Turnstile gate ran at /bootstrap time; if we got here the visitor's token already   - \\
  // - cleared siteverify. stamp the click row's turnstile_ok = true when env is configured  - \\
  // - so the analytics rollup's "Clean / VPN" cut stays accurate.                            - \\
  const turnstile_ok: boolean | null = process.env.TURNSTILE_SECRET_KEY ? true : null

  // - signals - \\
  const ua       = req.headers.get('user-agent')
  const browser  = normalize_browser(ua)
  const device   = detect_device_type(ua)

  // - country detection · cf-ipcountry header is the fast path when running behind Cloudflare.   - \\
  // - In any non-Cloudflare environment (LAN dev, port-forwarded, behind nginx-only, behind a    - \\
  // - different CDN) the header is absent and country would always be null — the dashboard's Top  - \\
  // - Region map then receives no data. fall back to ip-api via check_vpn (already cached 6h by   - \\
  // - IP, honours DEV_VPN_OVERRIDE_IP) so country gets populated regardless of CF.                  - \\
  let country: string | null = req.headers.get('cf-ipcountry')
  let vpn: Awaited<ReturnType<typeof check_vpn>> | null = null

  // - run check_vpn ONCE if we need its country, its block verdict, or both. cached internally so - \\
  // - subsequent visitors from the same IP skip the network round-trip. when neither is needed     - \\
  // - (CF country header present AND block_vpn off) we skip entirely.                                - \\
  if (!country || r.block_vpn) {
    vpn = await check_vpn(ip).catch(() => null)
    if (!country && vpn?.country) country = vpn.country
  }

  // - Tier-2 observability: flag /start config-blocks (browser/country/vpn/incognito/adblock) ONLY    - \\
  // - for visitors who already OAuth'd with Discord — a logged-in user hitting these is usually an      - \\
  // - over-strict setting, not an abuser. routine anon/bot blocks stay out of the DM (Redis-only).      - \\
  const __dbg_start_block = (event: string, code: string, extra?: Record<string, unknown>): void => {

    if (!discord) return
    debug_event({
      severity: 'warn',
      domain  : 'adreward',
      event,
      code,
      message : `Discord-logged-in visitor blocked at /start (${code})`,
      endpoint: `/api/v3/r/${params.slug}/start`,
      identity: { discord_id: discord.discord_id, visitor_id: __visitor_id, ip_hash: ip_hash_, reward_id: r.id },
      context : { reward_slug: r.slug, browser, device, country, ...(extra ?? {}) },
    })

  }

  // - blocked browsers / countries (settings live on the reward row) - \\
  if (browser && r.blocked_browsers.includes(browser)) {
    __dbg_start_block('adreward.start_browser_blocked', 'BROWSER_BLOCKED')
    return enc(models.err_response('Your browser is not supported for this reward', 'BROWSER_BLOCKED'), { status: 403 })
  }
  if (country && r.blocked_countries.includes(country)) {
    __dbg_start_block('adreward.start_country_blocked', 'COUNTRY_BLOCKED')
    return enc(models.err_response('Reward is not available in your region', 'COUNTRY_BLOCKED'), { status: 403 })
  }

  // - P0.2: custom VPN check (gated on r.block_vpn). uses the same `vpn` lookup hoisted above so  - \\
  // - we don't double-hit ip-api.com. ASN blocklist — zero-cost, ~80% coverage of reward-fraud     - \\
  // - traffic. when both sources fail we let the visitor through ('unavailable') — graceful         - \\
  // - degradation.                                                                                   - \\
  let vpn_score : number | null = null
  let vpn_flagged                = false
  if (r.block_vpn && vpn) {
    vpn_score   = vpn.score
    vpn_flagged = vpn.is_vpn
    const verdict = vpn_verdict(r.block_vpn, vpn)
    if (verdict === 'vpn_blocked') {
      // - console.error survives prod removeConsole → reveals the VPN-vs-incognito block split and    - \\
      // - whether the trigger was proxy (high confidence) or hosting (datacenter ASN, rare on mobile). - \\
      console.error(`[ - REWARDS - ] /start VPN_BLOCKED reward=${r.slug} device=${device} proxy=${vpn.proxy} hosting=${vpn.hosting} datacenter=${vpn.datacenter} asn=${vpn.asn ?? '-'} (${vpn.asn_name ?? '-'})`)
      __dbg_start_block('adreward.start_vpn_blocked', 'VPN_BLOCKED', { vpn_score: vpn.score, proxy: vpn.proxy, hosting: vpn.hosting, datacenter: vpn.datacenter, asn: vpn.asn ?? null })
      return enc(models.err_response('VPN / proxy traffic is not allowed on this reward', 'VPN_BLOCKED'), { status: 403 })
    }
    if (verdict === 'high_risk') {
      console.error(`[ - REWARDS - ] /start FRAUD_SCORE_HIGH reward=${r.slug} device=${device} score=${vpn.score}`)
      __dbg_start_block('adreward.start_vpn_blocked', 'FRAUD_SCORE_HIGH', { vpn_score: vpn.score })
      return enc(models.err_response('IP flagged as high-risk', 'FRAUD_SCORE_HIGH'), { status: 403 })
    }
  }

  // - P0.2: incognito gate (gated on r.block_incognito). Defense-in-depth via THREE sources:      - \\
  // -   1. body.is_incognito (client-reported · fast, trusts the JS to be honest)                  - \\
  // -   2. fp_payload.private_mode (server-derived from the HttpOnly fp cookie · multi-signal       - \\
  // -      score that catches Firefox / Safari / older Chrome / headless).                          - \\
  // -   3. hw_hash variance: same hardware-stable hash with ≥ 2 distinct visitor_ids in last 1 h     - \\
  // -      = same device cycled through fingerprints = canonical Chrome 147+ incognito signature.    - \\
  // - We parse the fp cookie + extract hw_hash now (originally further down for click_insert) so     - \\
  // - the block path has access to the same signals as the persistence path.                          - \\
  const __fp_cookie_raw_early = req.cookies.get(__fp_cookie(params.slug))?.value ?? ''
  let __fp_payload_early: Record<string, unknown> | null = null
  if (__fp_cookie_raw_early) {
    // - decrypt the AES-GCM cookie value first. null on failed-decrypt is treated as "no cookie". - \\
    const pt = wire.cookie_decrypt(__fp_cookie_raw_early)
    if (pt) {
      try { __fp_payload_early = JSON.parse(pt) as Record<string, unknown> }
      catch { __fp_payload_early = null }
    }
  }
  // - device class (computed line ~582). the CLIENT-side incognito tells — body.is_incognito          - \\
  // - (storage-quota probe; falls back to a 1 GB heap on mobile where performance.memory is absent →   - \\
  // - false-flags low-storage phones) and fp.private_mode.is_private (canvas-noise + mDNS-absent) —    - \\
  // - have NO reliable Chrome 147+ mobile signature (the probe authors' own conclusion, _fingerprint   - \\
  // - .ts §11). on mobile/tablet we trust ONLY the hard automation tells + the server-side hw_hash     - \\
  // - variance probe below; on desktop we keep every tell. removes the dominant mobile false-block.    - \\
  const __is_touch_device = device !== 'desktop'

  const __fp_incognito_early = __fp_payload_early && typeof __fp_payload_early === 'object'
    ? ((__fp_payload_early.headless as { score?: number } | undefined)?.score ?? 0) >= 5   // - hard: soft headless signals are already mobile-gated client-side, so ≥5 needs a real automation tell - \\
      || __fp_payload_early.webdriver === true                                             // - hard: navigator.webdriver - \\
      || (!__is_touch_device && (__fp_payload_early.private_mode as { is_private?: boolean } | undefined)?.is_private === true)
    : false

  // - hw_hash variance query · the SERVER-side incognito defense the probe authors pivoted to.         - \\
  // - Skipped when r.block_incognito is off so we don't pay the indexed roundtrip.                      - \\
  const __hw_hash_early = typeof __fp_payload_early?.hw_hash === 'string'
    ? (__fp_payload_early.hw_hash as string)
    : null
  let __hw_variance = 0
  if (r.block_incognito && __hw_hash_early) {
    __hw_variance = await reward_clicks.click_visitor_variance_for_hw_hash(
      r.id,
      __hw_hash_early,
      3600,                                         // - 1 hour look-back window - \\
      __visitor_id,                                 // - exclude in-flight visitor so first attempt isn't self-counted - \\
    ).catch(() => 0)
  }
  // - ≥2 OTHER distinct visitor_ids on the same hw_hash within 1h = one device cycling fresh           - \\
  // - fingerprints (the real incognito-farm signature). the old ≥1 false-blocked the 2nd honest        - \\
  // - visitor on an identical device model; the section header above already documents the intended ≥2. - \\
  const __hw_variance_blocks = __hw_variance >= 2

  // - client storage-quota self-report trusted on desktop only (mobile fallback false-flags). - \\
  const __client_incognito = !__is_touch_device && body.is_incognito === true

  if (r.block_incognito && (__client_incognito || __fp_incognito_early === true || __hw_variance_blocks)) {
    // - console.error survives the prod removeConsole strip → reveals the real INCOGNITO block-reason - \\
    // - split (device class + which signal fired) so we can verify + tune without guessing.            - \\
    console.error(`[ - REWARDS - ] /start INCOGNITO_BLOCKED reward=${r.slug} device=${device} hw_var=${__hw_variance} fp_tell=${__fp_incognito_early} client_tell=${body.is_incognito === true}`)
    __dbg_start_block('adreward.start_incognito_blocked', 'INCOGNITO_BLOCKED', { hw_variance: __hw_variance, fp_tell: __fp_incognito_early, client_tell: body.is_incognito === true })
    return enc(models.err_response('Private / incognito browsing is not allowed on this reward', 'INCOGNITO_BLOCKED'), { status: 403 })
  }

  // - adblock gate · OPT-IN via r.block_adblock (default off). the bait-div verdict rides in the   - \\
  // - fp cookie's private_mode.signals. kept opt-in because adblock detection false-positives on    - \\
  // - Brave / Firefox ETP / DNS-level blockers — never gate a reward that didn't ask for it. on by   - \\
  // - owner choice only, so the FP risk is the owner's deliberate trade-off, not a default.           - \\
  if (r.block_adblock === true && __fp_has_adblock(__fp_payload_early)) {
    __dbg_start_block('adreward.start_adblock_blocked', 'ADBLOCK_BLOCKED')
    return enc(models.err_response('Disable your ad blocker to continue, then refresh', 'ADBLOCK_BLOCKED'), { status: 403 })
  }

  // - client userscript / link-bypass detector (izen.lol-style). SPOOFABLE → SOFT by default: every  - \\
  // - hit is logged for forensics, but it hard-blocks ONLY when REWARDS_BLOCK_USERSCRIPT=1 (opt-in).  - \\
  // - it catches NAIVE page-mode bypass userscripts; isolated-sandbox scripts + manual copy-paste     - \\
  // - evade it (browser can't reach into them) — so this is a cost-raising layer, not a real gate.    - \\
  // - console.error survives prod removeConsole → the detection rate stays visible for tuning.        - \\
  if (__fp_has_userscript(__fp_payload_early)) {
    // - default ON. spoofable, so it never catches a determined bypasser, but the naive page-mode   - \\
    // - userscripts it does catch are exactly the mass-market tools. set '0' to fall back to log-only. - \\
    const __us_enforce = process.env.REWARDS_BLOCK_USERSCRIPT !== '0'
    console.error(`[ - REWARDS - ] /start userscript-detected reward=${r.slug} device=${device} enforce=${__us_enforce}`)
    __dbg_start_block('adreward.start_userscript', 'USERSCRIPT_DETECTED')
    if (__us_enforce) {
      return enc(models.err_response('Disable bypass tools / userscripts to continue, then refresh', 'USERSCRIPT_BLOCKED'), { status: 403 })
    }
  }

  // - blacklist (visitor / ip / discord). cached bool for the fast path; on a hit, fetch the    - \\
  // - entry (uncached) to surface the remaining hours + ban reason to the visitor.               - \\
  let bl_kind : 'visitor' | 'ip' | 'discord' | null = null
  let bl_value = ''
  // - the 'ip' kind holds either an exact-ip hash or a network-prefix hash; both are distinct       - \\
  // - salted digests so they can share the column without colliding. checking the prefix here is    - \\
  // - what makes the velocity-fail ban survive a DHCP lease change.                                  - \\
  if (__visitor_id && await reward_blacklist.blacklist_check(r.id, 'visitor', __visitor_id))         { bl_kind = 'visitor'; bl_value = __visitor_id }
  else if (await reward_blacklist.blacklist_check(r.id, 'ip', ip_hash_))                             { bl_kind = 'ip';      bl_value = ip_hash_ }
  else if (await reward_blacklist.blacklist_check(r.id, 'ip', __ip_prefix_hash))                     { bl_kind = 'ip';      bl_value = __ip_prefix_hash }
  else if (discord?.discord_id && await reward_blacklist.blacklist_check(r.id, 'discord', discord.discord_id)) { bl_kind = 'discord'; bl_value = discord.discord_id }
  if (bl_kind) {
    const entry = await reward_blacklist.blacklist_active_entry(r.id, bl_kind, bl_value).catch(() => null)
    const hours = entry?.expires_at
      ? Math.max(1, Math.ceil((new Date(entry.expires_at).getTime() - Date.now()) / 3_600_000))
      : 0
    return enc({ ...models.err_response('You are temporarily blacklisted from this reward', 'BLACKLISTED'), blacklist: { hours, reason: entry?.reason ?? null } }, { status: 403 })
  }

  // - resolve flow intent: 'extend' (top up existing key's expire) vs 'new' (mint a fresh key  - \\
  // - value, replacing if a row exists). default 'new' — the bottom CTA + Renew button on the   - \\
  // - landing page sends 'new'; row-level +duration buttons send 'extend'. cooldown + daily-cap - \\
  // - gates apply only to 'new' claims that would actually mint or rotate a key.                - \\
  const intent      = body.intent === 'extend' ? 'extend' : 'new'
  let   will_extend = false

  // - Round 8 (item 5): merged users_active_for_reward call. previously hit PG twice (extend     - \\
  // - resolve + cap check). single call now, both paths read from the same array. saves ~50% of  - \\
  // - users-table egress on every /start.                                                         - \\
  const __need_active_lookup = (intent === 'extend' && r.allow_extend) || (r.max_keys_per_day > 0)
  const __active_users = __need_active_lookup
    ? await users.users_active_for_reward({
        reward_id : r.id,
        discord_id: discord?.discord_id  ?? null,
        visitor_id: __visitor_id,
      }).catch(() => [])
    : []

  if (intent === 'extend' && r.allow_extend) {
    if (__active_users[0]) will_extend = true
  }

  // - cooldown — only completed claims count. anchor the wait calc on `finished_at` (when the - \\
  // - key was issued), not `started_at`, otherwise a long ad flow makes wait_s misleading.    - \\
  // - skip when the visitor is on an extend path: cooldown is a "wait before issuing a NEW key" - \\
  // - gate, and extends top up an existing key (no new issuance).                                - \\
  if (!will_extend && r.cooldown_s > 0) {
    const recent = await reward_clicks.click_within_cooldown(r.id, {
      visitor_id: __visitor_id,
      ip_hash   : ip_hash_,
    }, r.cooldown_s)
    if (recent) {
      const anchor_iso = recent.finished_at ?? recent.started_at
      const wait_s     = Math.max(0, r.cooldown_s - Math.floor((Date.now() - new Date(anchor_iso).getTime()) / 1000))
      // - return the raw remaining seconds as structured data (mirrors the blacklist path) so the - \\
      // - landing page can render a verbose, live-ticking countdown instead of a stale "Ns" string. - \\
      return enc({ ...models.err_response('Cooldown active', 'COOLDOWN_ACTIVE'), cooldown: { wait_s } }, { status: 429 })
    }
    // - the DAL lookup above matches visitor_id FIRST, so a rotated fingerprint cookie walks around - \\
    // - it. the prefix ledger is keyed on the socket address instead and can't be rotated for free.  - \\
    const __pfx_wait_s = await reward_prefix_ledger.prefix_cooldown_remaining_s(r.id, __ip_prefix_hash)
    if (__pfx_wait_s > 0) {
      return enc({ ...models.err_response('Cooldown active', 'COOLDOWN_ACTIVE'), cooldown: { wait_s: __pfx_wait_s } }, { status: 429 })
    }
  }

  // - max_keys_per_day — "Max keys per visitor" cap (legacy column name; semantic is per-visitor - \\
  // - active key count, NOT per-day). counts ACTIVE (non-expired) users rows for this visitor's   - \\
  // - identity on this reward — what the visitor literally sees in their "Your Keys" list.         - \\
  // - extends don't increment because no new row is inserted (top-up on existing row).              - \\
  if (!will_extend && r.max_keys_per_day > 0) {
    if (__active_users.length >= r.max_keys_per_day) {
      return enc(models.err_response('Max keys reached for this reward', 'MAX_KEYS_REACHED'), { status: 429 })
    }
    // - same cap re-applied per network prefix, for the same reason as the cooldown above. counts   - \\
    // - claims in the last 24h rather than currently-active keys, so it is a rolling volume ceiling. - \\
    if (await reward_prefix_ledger.prefix_claims_today(r.id, __ip_prefix_hash) >= r.max_keys_per_day) {
      return enc(models.err_response('Max keys reached for this reward', 'MAX_KEYS_REACHED'), { status: 429 })
    }
  }

  // - all anti-bypass gates (Turnstile, VPN, incognito, Discord OAuth) wired above. the only - \\
  // - remaining seam is FingerprintJS-Pro-equivalent server-side validation, which we replace - \\
  // - by trusting the client-computed visitor_id + is_incognito (zero-cost vs $200/mo Pro).    - \\

  // - reuse the fp_payload + fp_incognito derived early (before the incognito block path) so we    - \\
  // - don't parse the cookie twice. slim_fingerprint + is_incognito column population reads from    - \\
  // - the same source as the block check above — single source of truth.                            - \\
  const fp_payload   = __fp_payload_early
  const fp_incognito = __fp_incognito_early

  // - ua_hash for sv-header-consistency probe: 16-hex-char prefix of sha256(UA|platform). compared  - \\
  // - at /callback. preserves anti-bypass defense without storing raw UA (~200B saved/row).          - \\
  const __ua_now       = req.headers.get('user-agent')          ?? ''
  const __platform_now = req.headers.get('sec-ch-ua-platform')  ?? ''
  const ua_hash        = await compute_ua_hash(__ua_now, __platform_now)

  // - per-plan monthly visitor cap. PLAN_LIMITS[plan].registered_visitors caps the number of      - \\
  // - reward_clicks rows credited to owner_id within the current UTC month. HARD reject when at   - \\
  // - cap: new visitors see a generic "reward unavailable" error and the funnel won't proceed.    - \\
  // - free plan = 0 visitors (reward funnel feature disabled). count is non-atomic but visitor    - \\
  // - traffic is human-paced enough that the race window is irrelevant for monthly caps.           - \\
  const __visitors_cap = await plan_enforcement.visitors_capacity(r.owner_id, 1)
  if (!__visitors_cap.allowed) {
    return enc(
      models.err_response('Reward is temporarily unavailable. Please contact the script owner.', 'REWARD_UNAVAILABLE'),
      { status: 503 },
    )
  }

  const click_token = generate_hex_token()
  // - burn the single /s this captcha solve is allowed. done HERE, immediately before the click row - \\
  // - is created, so a visitor bounced by an earlier gate (cooldown, Discord join, VPN) can retry    - \\
  // - without re-solving, while a successful start permanently spends the token.                     - \\
  const __start_burn = await reward_session_store.session_consume_start(req_env.session_token)
  if (__start_burn === 'invalid') {
    return __session_rejected(enc)
  }
  if (__start_burn === 'unavailable') {
    console.error('[ - REWARDS - ] session store unavailable · single-use /s not enforced this request')
  }
  await reward_clicks.click_insert({
    reward_id      : r.id,
    click_token,
    // - one source of truth shared with /my-keys via __visitor_id_from_fp_cookie. - \\
    visitor_id     : __visitor_id,
    // - persist the hardware-stable hash so future /start requests can detect incognito-cycling   - \\
    // - via the variance index added in migration 070.                                              - \\
    hw_hash        : __hw_hash_early,
    ip_hash        : ip_hash_,
    country_code   : country,
    browser,
    device_tab_type: device,
    vpn_score      : vpn_score,
    vpn_flagged    : vpn_flagged,
    is_incognito   : body.is_incognito ?? fp_incognito ?? null,
    turnstile_ok   : turnstile_ok,
    discord_user_id: discord?.discord_id ?? null,
    ua_hash        : ua_hash,
    fingerprint    : { ...(slim_fingerprint(fp_payload, __bot) ?? {}), ipp: __ip_prefix_hash },
  })

  const resp: reward_start_response = {
    click_token,
    // - step_url points at the obfuscated /p/[idx]?t=<token> endpoint. visitor's browser     - \\
    // - top-level-navigates here (it's not a fetch), so the URL itself stays readable, but    - \\
    // - the rename hides the original /step naming convention from drive-by inspection.       - \\
    step_url: `/api/v3/r/${params.slug}/p/1?t=${click_token}`,
  }
  const out = enc(models.ok_response(resp))
  // - ct + intent must survive the provider's cross-site redirect back to /ads/callback. SameSite=Lax  - \\
  // - drops on lockers that do the final hop via cross-site POST once the cookie is > 2 min old        - \\
  // - (Chrome's Lax+POST window) — real flows straddle that ~2 min line, so ~half bounce at !ct. None  - \\
  // - +Secure sends it regardless of age/method. dev stays lax (None needs Secure). maxAge 70m matches - \\
  // - the in_progress janitor so a slow multi-checkpoint flow can't outlive its own session cookie.    - \\
  const __recovery_cookie = {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' as const : 'lax' as const,
    path    : '/',
    maxAge  : 70 * 60,
  }
  // - stash the click_token so /callback can recover the session after the provider's static redirect. - \\
  out.cookies.set(__ct_cookie(params.slug), wire.cookie_encrypt(click_token), __recovery_cookie)
  // - persist intent so /finish can branch (extend existing key vs mint a fresh one). reset each /start. - \\
  out.cookies.set(`__aegis_rwd_intent_${params.slug}`, intent, __recovery_cookie)
  return out

}

// !!! /step/[idx] !!! \\

/**
 * @description GET /api/v3/r/<slug>/step/<idx>?ct=<click_token> — 302 to provider URL
 * @param {NextRequest} req
 * @param {{ slug: string; idx: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_step(req: NextRequest, params: { slug: string; idx: string }): Promise<NextResponse> {

  // - click_token from `t` query param on first step (set by handle_start's step_url), cookie on  - \\
  // - subsequent steps (handle_callback_opaque redirects to /p/N+1 without re-attaching the token). - \\
  // - this is a navigation endpoint (top-level GET → 302), not a fetch, so the token has to ride   - \\
  // - in the URL — but the param name is renamed from ct to t for parity with the route shortening. - \\
  const ct  = req.nextUrl.searchParams.get('t') ?? __ct_from_cookie(req, params.slug)
  const idx = parseInt(params.idx, 10)
  if (!ct || !Number.isFinite(idx) || idx < 1) {
    return NextResponse.json(models.err_response('Bad step request', 'BAD_REQUEST'), { status: 400 })
  }

  const click = await reward_clicks.click_by_token(ct).catch(() => null)
  if (!click || click.status !== 'in_progress') {
    // - session gone (expired / already finished). navigation endpoint → bounce to the landing    - \\
    // - page with ?err= rather than dumping JSON. params.slug is the slug_token, so resolve the    - \\
    // - human slug (landing route is keyed on it). fall back to JSON only if even that fails.       - \\
    const r0 = await rewards.reward_by_slug_token(params.slug).catch(() => null)
    if (r0) return redirect(req, `/ad-reward/${r0.slug}?err=session_expired`)
    return NextResponse.json(models.err_response('Session not found or finished', 'NOT_FOUND'), { status: 404 })
  }

  const r = await rewards.reward_by_id(click.reward_id).catch(() => null)
  // - params.slug is the URL segment which is the slug_token (not the human slug). compare against - \\
  // - r.slug_token so the click + reward identity check actually passes after the slug_token rollout. - \\
  if (!r || r.slug_token !== params.slug) {
    return NextResponse.json(models.err_response('Session mismatch', 'NOT_FOUND'), { status: 404 })
  }

  const cp = await reward_checkpoints.checkpoint_at_position(r.id, idx).catch(() => null)
  if (!cp) return NextResponse.json(models.err_response('Checkpoint not found', 'NOT_FOUND'), { status: 404 })

  const adapter = get_provider_adapter(cp.provider)
  if (!adapter) {
    // - a retired integration is an owner-fixable configuration problem, not an internal fault. - \\
    if (is_retired_provider(cp.provider)) {
      console.error(`[ - REWARDS - ] retired provider "${cp.provider}" on checkpoint ${cp.id} (reward=${r.slug}) — owner must pick a supported provider`)
      return NextResponse.json(models.err_response('This checkpoint uses a provider that is no longer supported', 'PROVIDER_RETIRED'), { status: 409 })
    }
    return NextResponse.json(models.err_response('Provider adapter missing', 'INTERNAL'), { status: 500 })
  }

  // - look up credential (may be null for stub providers / when owner hasn't picked one) - \\
  const cred = cp.credential_id
    ? await reward_credentials.credential_by_id(cp.credential_id).catch(() => null)
    : null
  const effective_config = resolve_provider_config(r, cp.provider_token, cred?.config)

  const url = adapter.build_redirect_url(cp, click.click_token, effective_config)

  // - dispatch proof for the sv-step-issued probe. written immediately before the 302 so the        - \\
  // - callback can require that WE sent this visitor out for this checkpoint on this click. pinning  - \\
  // - the prefix + UA class here also means a callback replayed from another network or browser     - \\
  // - fails even while the record is still fresh.                                                    - \\
  const __issued = await reward_step_nonce.step_nonce_issue(click.click_token, cp.id, {
    issued_at_ms  : Date.now(),
    ip_prefix_hash: await __prefix_hash_of(req),
    ua_hash       : await compute_ua_hash(req.headers.get('user-agent') ?? '', req.headers.get('sec-ch-ua-platform') ?? ''),
  })
  if (!__issued) {
    console.error(`[ - REWARDS - ] step nonce store unavailable · cp=${cp.position} provider=${cp.provider}`)
  }

  return redirect(req, url)

}

// !!! /ads/callback/<start_token>/<finish_token> !!! \\

/**
 * @description reproduce the redirect for a checkpoint whose durable completion row already exists.
 * @param {NextRequest}           req
 * @param {reward_row}            reward
 * @param {reward_checkpoint_row} checkpoint
 * @param {reward_click_row}      click
 * @returns {Promise<NextResponse>}
 */
async function __completed_checkpoint_redirect(
  req       : NextRequest,
  reward    : reward_row,
  checkpoint: reward_checkpoint_row,
  click     : reward_click_row,
): Promise<NextResponse> {

  const total = await reward_checkpoints.checkpoint_count(reward.id)
  if (checkpoint.position < total) {
    const next_cp = await reward_checkpoints.checkpoint_at_position(reward.id, checkpoint.position + 1).catch(() => null)
    const next_qs = next_cp?.provider ? `&np=${encodeURIComponent(next_cp.provider)}` : ''
    return redirect(req, `/ad-reward/${reward.slug}?cp=${checkpoint.position}&total=${total}${next_qs}`)
  }
  return redirect(req, `/ad-reward/${reward.slug}?ct=${encodeURIComponent(click.click_token)}`)

}

/**
 * @description GET /ads/callback/<start_token>/<finish_token>?hash=<...> — opaque callback.
 *   the two path segments encode (reward, checkpoint) identity without leaking slug or
 *   position. click_token is recovered from the per-slug cookie set at /start so the URL
 *   stays static per checkpoint (matches Linkvertise's "set one destination URL" model and
 *   most other lockers' constraints).
 * @param {NextRequest}                                       req
 * @param {{ start_token: string; finish_token: string }}     params
 * @returns {Promise<NextResponse>}
 */
export async function handle_callback_opaque(
  req   : NextRequest,
  params: { start_token: string; finish_token: string },
): Promise<NextResponse> {

  // - P1.7: rate limit per IP. provider redirects naturally rate-limit themselves; this    - \\
  // - protects against an attacker brute-forcing the (start_token, finish_token) tuples.    - \\
  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`ads_cb:${ip}`, __rl_ads_callback.window_ms, __rl_ads_callback.max)
  if (!rl.allowed) {
    // - a browser landed here from the provider, so a raw JSON 429 would be a dead end. send the - \\
    // - navigation to the themed landing page and keep the envelope for programmatic callers.    - \\
    if (__wants_html(req)) return __public_fail(req, null, 'RATE_LIMIT', 'Rate limit exceeded', 429)
    return NextResponse.json(
      models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
      { status: 429, headers: rate_limit.rate_limit_headers(__rl_ads_callback.max, rl.remaining, rl.reset_ms) },
    )
  }

  // - resolve (reward, checkpoint) via the opaque tokens. defense-in-depth: assert the   - \\
  // - checkpoint actually belongs to the reward — without this, an attacker who knew      - \\
  // - one valid start_token and one valid finish_token from a different reward could      - \\
  // - splice them.                                                                         - \\
  const r = await rewards.reward_by_start_token(params.start_token).catch(() => null)
  if (!r) return __public_fail(req, null, 'NOT_FOUND', 'Callback not found', 404)

  const cp = await reward_checkpoints.checkpoint_by_finish_token(params.finish_token).catch(() => null)
  if (!cp || cp.reward_id !== r.id) {
    return __public_fail(req, null, 'NOT_FOUND', 'Callback mismatch', 404)
  }

  // - ct can come from query (legacy stepping) or from the cookie set at /start (the      - \\
  // - typical path — provider destination URLs are static and can't carry a per-visitor    - \\
  // - token). cookie name uses slug_token to match /start (which keys cookies on the URL    - \\
  // - param, not the DB slug).                                                                - \\
  const ct = req.nextUrl.searchParams.get('ct') ?? __ct_from_cookie(req, r.slug_token)
  // - providers spell the proof differently: ?hash= (Linkvertise), ?key= / ?token=         - \\
  // - (Work.ink), ?data= (Lootlabs Redirect API). Lootlabs Postback path doesn't put       - \\
  // - anything on the redirect — we still accept the empty string and let the adapter      - \\
  // - look up the postback row by click_token.                                              - \\
  const hash = req.nextUrl.searchParams.get('hash')
            ?? req.nextUrl.searchParams.get('key')
            ?? req.nextUrl.searchParams.get('token')
            ?? req.nextUrl.searchParams.get('data')
            ?? ''

  if (!ct) {
    // - no session cookie. visitor either hit /callback directly (shared/bookmarked link) or  - \\
    // - the browser dropped the cookie across the provider's redirect. send them back to the   - \\
    // - landing page rather than returning JSON 400 — they arrived here via a top-level         - \\
    // - navigation and expect an HTML response, plus the landing page can restart the flow.    - \\
    return redirect(req, `/ad-reward/${r.slug}`)
  }

  const click = await reward_clicks.click_by_token(ct).catch(() => null)
  if (!click || click.status !== 'in_progress' || click.reward_id !== r.id) {
    // - session gone: expired, already finished, or the cookie was spliced from another reward.   - \\
    // - this is a top-level navigation (provider redirected the browser here), so bounce back to   - \\
    // - the landing page with ?err= instead of dumping raw JSON. the landing page surfaces a       - \\
    // - friendly message + lets the visitor restart the flow.                                       - \\
    return redirect(req, `/ad-reward/${r.slug}?err=session_expired`)
  }

  // - tuple-binding: the visitor's NETWORK PREFIX (/24 v4, /64 v6) must match the value stamped at   - \\
  // - /start. binding at the prefix instead of the exact host lets mobile CGNAT / LTE<->WiFi handoff  - \\
  // - churn through host-octet changes WITHIN the same carrier, while a cross-network replay          - \\
  // - (different carrier / VPN exit) still lands in a different prefix and is blocked. the exact      - \\
  // - ip_hash is still computed below for evaluate_signals + adapter cross-checks, and stays the      - \\
  // - blacklist/cooldown key elsewhere. legacy rows with no stored prefix fall through (PASS) — the   - \\
  // - velocity floor + provider verify still gate them. set REWARDS_IP_BINDING_OFF=1 to disable.      - \\
  const current_ip_hash    = await hash_ip(middleware.get_client_ip(req), __SESSION_SECRET())
  const __cur_prefix_hash  = await hash_ip(ip_prefix(middleware.get_client_ip(req)), __SESSION_SECRET())
  const __stored_prefix    = (click.fingerprint as { ipp?: string } | null)?.ipp ?? null
  if (
    process.env.REWARDS_IP_BINDING_OFF !== '1' &&
    __stored_prefix &&
    __stored_prefix !== __cur_prefix_hash
  ) {
    await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
    // - a roaming phone hits this legitimately, so name the cause instead of the generic blocked panel. - \\
    return __public_fail(req, r.slug, 'NETWORK_CHANGED', 'Network changed mid-session', 403)
  }

  const adapter = get_provider_adapter(cp.provider)
  if (!adapter) {
    // - retired integration: the owner has to swap the provider. never mint a key, never blame the - \\
    // - visitor, and give the dashboard a code it can explain.                                     - \\
    if (is_retired_provider(cp.provider)) {
      console.error(`[ - REWARDS - ] retired provider "${cp.provider}" on checkpoint ${cp.id} (reward=${r.slug}) — callback refused`)
      return __public_fail(req, r.slug, 'PROVIDER_RETIRED', 'This checkpoint uses a provider that is no longer supported', 409)
    }
    return __public_fail(req, r.slug, 'INTERNAL', 'Provider adapter missing', 500)
  }

  // - IDEMPOTENT REPLAY: a completion row for (click, checkpoint) is durable proof this checkpoint - \\
  // - was ALREADY legitimately cleared (we only insert after a passing verify). on a refresh, a    - \\
  // - back-button, or a provider double-fire the single-use proof is gone (Work.ink burned the     - \\
  // - token, Linkvertise's 10s hash expired, the Lootlabs postback was consumed), so re-verifying  - \\
  // - would falsely 'Verification failed' an honest user. when the row exists we skip probes +     - \\
  // - verify and replay the same redirect the first pass produced. NO bypass: a replayer firing    - \\
  // - captured tuples from another machine ran their OWN /start = a different click.id with no      - \\
  // - prior row, so they fall through to the full ip-binding + defense + verify path unchanged.     - \\
  // - no key is minted here (that's /finish, which re-counts rows independently), so replay grants  - \\
  // - nothing new.                                                                                  - \\
  const __already_done = await reward_completions.completion_exists(click.id, cp.id).catch(() => false)
  if (__already_done) {
    return __completed_checkpoint_redirect(req, r, cp, click)
  }

  // - provider redirects can double-fire before the first request inserts reward_completions. both - \\
  // - requests used to pass the fast idempotency check above; the first consumed the nonce/provider  - \\
  // - token, then the second treated that consumption as a bypass and blocked the valid click.       - \\
  // - serialize the one-time proof work, and let the duplicate replay the durable completion result. - \\
  const __callback_gate = await reward_callback_gate.callback_gate_acquire(click.click_token, cp.id)
  if (__callback_gate.status === 'busy') {
    await reward_callback_gate.callback_gate_wait(click.click_token, cp.id)
    const __completed_by_owner = await reward_completions.completion_exists(click.id, cp.id).catch(() => false)
    if (__completed_by_owner) return __completed_checkpoint_redirect(req, r, cp, click)
    return redirect(req, `/ad-reward/${r.slug}?err=provider_unavailable`)
  }

  const __callback_gate_owner = __callback_gate.status === 'acquired'
    ? __callback_gate.owner_token
    : null
  const __callback_return = async (response: NextResponse): Promise<NextResponse> => {

    if (__callback_gate_owner) {
      await reward_callback_gate.callback_gate_release(click.click_token, cp.id, __callback_gate_owner)
    }
    return response

  }

  // - a completion may have landed between the fast-path read and lock acquisition. re-check under - \\
  // - the gate before touching any one-time provider proof.                                         - \\
  const __done_after_gate = await reward_completions.completion_exists(click.id, cp.id).catch(() => false)
  if (__done_after_gate) {
    return __callback_return(await __completed_checkpoint_redirect(req, r, cp, click))
  }

  const cred = cp.credential_id
    ? await reward_credentials.credential_by_id(cp.credential_id).catch(() => null)
    : null
  const provider_flags   = cp.provider_flags ?? {}
  const effective_config = {
    ...resolve_provider_config(r, cp.provider_token, cred?.config),
    expected_ip_hash: click.ip_hash ?? null,
    ...provider_flags,
  }
  const lootlabs_advanced = provider_flags.lootlabs_advanced === true
  const is_lootlabs       = cp.provider === 'Lootlabs'
  const should_verify     = is_lootlabs ? lootlabs_advanced : cp.anti_bypass

  // - owner misconfiguration, not a bypass attempt: Linkvertise Anti-Bypass is on but no token was - \\
  // - saved, so every visitor would fail after watching the ad. keep the click retryable.             - \\
  const __cfg_token              = (effective_config as { anti_bypass_token?: unknown }).anti_bypass_token
  const __missing_provider_token =
    should_verify &&
    cp.provider === 'Linkvertise' &&
    !(typeof __cfg_token === 'string' && __cfg_token.trim().length > 0)
  if (__missing_provider_token) {
    console.error(`[ - REWARDS - ] linkvertise: checkpoint ${cp.id} (reward=${r.slug} cp=${cp.position}) has anti_bypass ON with no Anti-Bypass token — every callback fails until the owner pastes it`)
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=provider_setup`))
  }

  // - Linkvertise stores a completion hash for only 10 seconds. consume that one-shot proof as soon - \\
  // - as reward/click/checkpoint/idempotency binding is complete, before Redis probes and signal-log - \\
  // - writes can spend the provider's entire window. probes still run before completion persistence. - \\
  const __early_verify: verify_result | null = should_verify && cp.provider === 'Linkvertise'
    ? await adapter.verify_completion(click.click_token, hash, effective_config)
        .catch(e => ({ status: 'unavailable' as const, detail: `threw:${(e as Error).message}` }))
    : null

  if (__early_verify?.status === 'unavailable') {
    console.error(`[ - REWARDS - ] provider UNAVAILABLE provider=${cp.provider} detail=${__early_verify.detail ?? '-'} (click_token=${click.click_token}) — no key issued, click left retryable`)
    const __setup_error = __early_verify.detail === 'missing_hash' || __early_verify.detail === 'invalid_token'
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=${__setup_error ? 'provider_setup' : 'provider_unavailable'}`))
  }
  if (__early_verify?.status === 'rejected') {
    await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
    console.error(`[ - REWARDS - ] provider REJECTED provider=${cp.provider} detail=${__early_verify.detail ?? '-'} (click_token=${click.click_token})`)
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=verify_failed`))
  }

  // - P1.5: userscript-bypass defense (server-side probes). evaluate_signals runs all 8       - \\
  // - probes; we persist every row to reward_signal_log regardless of shadow mode so the      - \\
  // - dashboard's per-probe trigger-rate chart has data for tuning before enforce is flipped.   - \\
  // - P2.12 HMAC is verified inside the sv-hmac probe.                                            - \\
  const callback_sig = req.nextUrl.searchParams.get('sig') ?? undefined
  const expected_sig = await hmac_sign(
    `${r.start_token}:${cp.finish_token}`,
    env.req_secret('REWARDS_HMAC_SECRET', 'dev-rewards-hmac-secret-change-me-0000000000000000'),
  )
  // - posture: trust-only checkpoints (no provider-side proof) ENFORCE the probe verdict regardless - \\
  // - of the global shadow default — for them the probes are the only completion evidence, so shadow - \\
  // - would mean no defense at all. verified providers keep the env-gated shadow default (their       - \\
  // - provider hash is the real gate; probes stay supplementary until the owner reviews FP + flips    - \\
  // - enforce). escape hatch: REWARDS_USERSCRIPT_DEFENSE=off disables enforcement everywhere. a block  - \\
  // - here only sets the click to 'blocked' (visitor restarts) — it never bans, so FP risk is bounded. - \\
  const __defense_mode = process.env.REWARDS_USERSCRIPT_DEFENSE
  const __trust_only   = !__is_verified_checkpoint(cp)
  // - footgun guard: =off disables probes EVERYWHERE, but on a trust-only checkpoint the probes are - \\
  // - the ONLY completion evidence — so =off there means keys are mintable with no ad view at all.   - \\
  // - this used to log and continue, i.e. the loudest possible warning followed by handing out the   - \\
  // - key anyway. it now refuses the combination outright: to disable defense, disable the reward.   - \\
  if (__defense_mode === 'off' && __trust_only) {
    console.error(`[ - REWARDS - ] CRITICAL: REWARDS_USERSCRIPT_DEFENSE=off on trust-only checkpoint (cp=${cp.position} provider=${cp.provider}) — refusing the callback instead of minting a key with no ad evidence`)
    await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
    // - owner misconfiguration, not visitor behaviour: retrying cannot help, so don't accuse them. - \\
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=provider_setup`))
  }
  // - default ENFORCE for every checkpoint. the old default left VERIFIED checkpoints in shadow, so  - \\
  // - a probe that fired there logged and passed; now only an explicit 'shadow'/'off' does that.      - \\
  // - trust-only checkpoints enforce UNCONDITIONALLY: the probes are their only completion evidence,  - \\
  // - so honouring the escape hatch there would mean no defense at all (and '=off' is already         - \\
  // - refused above). the escape hatch therefore only ever relaxes verified checkpoints.              - \\
  const __enforce_defense = __trust_only
    ? true
    : (__defense_mode !== 'shadow' && __defense_mode !== 'off')
  const verdict = await evaluate_signals({
    req,
    reward                : r,
    checkpoint            : cp,
    click,
    request_ip_hash       : current_ip_hash,
    request_ip_prefix_hash: __cur_prefix_hash,
    expected_sig,
    callback_sig,
    enforce               : __enforce_defense,
    // - sv-provider-origin Tier-2 only validates the Referer domain for trust-redirect checkpoints   - \\
    // - (verified providers gate on the provider hash). same predicate that drives __enforce_defense. - \\
    is_trust_redirect     : __trust_only,
  })

  // - BYPASS FORENSICS (active incident 2026-06-25): when REWARDS_CALLBACK_TRACE=1, log the EXACT      - \\
  // - navigation provenance of every /ads/callback hit. lets us see what an izen.lol bypass actually    - \\
  // - sends (sec-fetch-site / referer) vs a real provider redirect, instead of assuming. console.error  - \\
  // - survives prod removeConsole. set the env, reproduce the bypass once, read PM2 logs, then tighten   - \\
  // - the block precisely. remove this block once the vector is confirmed.                              - \\
  if (process.env.REWARDS_CALLBACK_TRACE === '1') {
    const __po = verdict.probes.find(p => p.probe_id === 'sv-provider-origin')?.raw ?? {}
    console.error(
      `[ - ADS_CB TRACE - ] cp=${cp.position} provider=${cp.provider} trust=${!__is_verified_checkpoint(cp)} ` +
      `block=${verdict.block} reason=${verdict.reason} ` +
      `sfs=${req.headers.get('sec-fetch-site') ?? '-'} sfm=${req.headers.get('sec-fetch-mode') ?? '-'} ` +
      `sfd=${req.headers.get('sec-fetch-dest') ?? '-'} sfu=${req.headers.get('sec-fetch-user') ?? '-'} ` +
      `ref=${req.headers.get('referer') ?? '-'} ct_src=${req.nextUrl.searchParams.get('ct') ? 'query' : 'cookie'} ` +
      `cf=${req.headers.get('cf-ray') ? 'y' : 'n'} ua=${(req.headers.get('user-agent') ?? '-').slice(0, 40)}`,
      __po,
    )
  }

  // - signal log policy (aggregate schema, migrations 061 + 063 + 066):                              - \\
  // -   default → write ONE aggregate row per (click_token, checkpoint_id). UNIQUE constraint        - \\
  // -             (migration 066) dedupes retries / refreshes idempotently.                           - \\
  // -             schema: (reward_id, click_token, checkpoint_id, shadow_mode, triggered_probes[],    - \\
  // -             total_score, blocked, block_reason). per-probe debug evidence (raw) → server log.   - \\
  // -   tuning escape hatch: SIGNAL_LOG_VERBOSE=1 ALSO writes the aggregate row even when nothing      - \\
  // -                        triggered (false-positive baseline) and emits per-probe scores via        - \\
  // -                        console.log → PM2/journalctl. NOT written to DB.                           - \\
  const __signal_log_verbose = process.env.SIGNAL_LOG_VERBOSE === '1'
  const __triggered_probes   = verdict.probes.filter(p => p.triggered).map(p => p.probe_id)
  if (__triggered_probes.length > 0 || __signal_log_verbose) {
    await reward_signal_log.signal_log_insert_one({
      reward_id       : r.id,
      click_token     : click.click_token,
      checkpoint_id   : cp.id,
      shadow_mode     : verdict.shadow_mode,
      triggered_probes: __triggered_probes,
      total_score     : verdict.score,
      blocked         : verdict.block,
      block_reason    : verdict.block ? verdict.reason : null,
    }).catch(() => {})
  }
  if (__signal_log_verbose) {
    for (const p of verdict.probes) {
      console.log(
        `[ - SIGNAL_LOG VERBOSE - ] click=${click.click_token} probe=${p.probe_id} triggered=${p.triggered} score=${p.score_contrib} mode=${p.mode}`,
        p.raw ?? {},
      )
    }
  }

  // - Tier-1 observability: a /callback block means the visitor went out to a provider + came back     - \\
  // - only to be tamper-flagged. DM it when they showed progress (past CP1) or are Discord-logged-in —  - \\
  // - that's the "legit user kena tamper-detect" case the owner wants to know about. anon single-CP     - \\
  // - blocks (likely captured-replay) stay Redis-only.                                                  - \\
  const __dbg_callback_block = (event: string, code: string, message: string, extra?: Record<string, unknown>): void => {

    if (!(cp.position >= 2 || Boolean(click.discord_user_id))) return
    debug_event({
      severity: 'warn',
      domain  : 'adreward',
      event,
      code,
      message,
      endpoint: `/ads/callback (cp ${cp.position})`,
      identity: {
        discord_id : click.discord_user_id ?? null,
        visitor_id : click.visitor_id ?? null,
        ip_hash    : click.ip_hash ?? null,
        reward_id  : r.id,
        click_token: click.click_token,
      },
      context : { checkpoint_position: cp.position, provider: cp.provider, ...(extra ?? {}) },
    })

  }

  if (verdict.block) {
    await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
    __dbg_callback_block('adreward.callback_hard_probe', 'BLOCKED', `Hard-probe block: ${verdict.reason}`, { reason: verdict.reason, score: verdict.score, triggered_probes: __triggered_probes })
    // - bounce to the landing page instead of dumping raw JSON on this top-level nav. only the probes that - \\
    // - actually describe tampering land on the "Bypassing Detected!" panel; the rest get copy that says   - \\
    // - what went wrong and whether retrying helps. the block is identical either way.                      - \\
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=${visitor_err_code(verdict)}`))
  }

  // - Lootlabs has two independent anti-bypass mechanisms:                                       - \\
  // -   Basic (Redirect API / URL Encryptor):                                                     - \\
  // -     destination is encrypted server-side at save time (provider_flags.lootlabs_data) and    - \\
  // -     bound to the owner's api_token. visitor landing on /ads/callback already proves         - \\
  // -     Lootlabs decrypted our token correctly — there's no separate verify step. trust it.     - \\
  // -   Advanced (Postback API):                                                                   - \\
  // -     Lootlabs hits our /ads/postback/<owner_token> S2S after completion. requires a public    - \\
  // -     URL (won't reach a LAN IP from Lootlabs's server). verify_via_postback polls for the     - \\
  // -     matching row up to 20s.                                                                   - \\
  // -                                                                                                - \\
  // - so for Lootlabs we ONLY call the adapter (which polls postback) when Advanced is explicit.    - \\
  // - Basic-only Lootlabs = trust the encrypted redirect. owners can stack both for defence in      - \\
  // - depth in production; dev typically runs Basic-only because Lootlabs can't reach localhost.    - \\
  // - THREE outcomes, not two. an adapter that throws is 'unavailable', never a silent rejection:  - \\
  // -   verified    → continue                                                                      - \\
  // -   rejected    → the provider actively said no. burn the click as 'blocked'.                    - \\
  // -   unavailable → we never got a usable answer (provider down, token wrong, contract drifted).   - \\
  // -                 STILL fail closed (no key), but do not brand the visitor a bypasser: leave the - \\
  // -                 click in_progress so an honest retry works once the owner fixes the setup.     - \\
  const verify: verify_result = __early_verify ?? (should_verify
    ? await adapter.verify_completion(click.click_token, hash, effective_config)
        .catch(e => ({ status: 'unavailable' as const, detail: `threw:${(e as Error).message}` }))
    : { status: 'verified' as const })

  if (verify.status === 'unavailable') {
    console.error(`[ - REWARDS - ] provider UNAVAILABLE provider=${cp.provider} detail=${verify.detail ?? '-'} (click_token=${click.click_token}) — no key issued, click left retryable`)
    __dbg_callback_block('adreward.provider_unavailable', 'PROVIDER_UNAVAILABLE', 'Provider verification could not run', { provider: cp.provider, detail: verify.detail ?? null })
    const __setup_error = cp.provider === 'Linkvertise'
      && (verify.detail === 'missing_hash' || verify.detail === 'invalid_token')
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=${__setup_error ? 'provider_setup' : 'provider_unavailable'}`))
  }
  if (verify.status === 'rejected') {
    await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
    __dbg_callback_block('adreward.provider_verify_fail', 'BLOCKED', 'Provider completion verification failed', { provider: cp.provider, should_verify, detail: verify.detail ?? null })
    // - top-level navigation (the provider redirected the browser here), so bounce to the landing  - \\
    // - page like every other failure branch instead of dumping raw JSON in the visitor's tab.     - \\
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?err=verify_failed`))
  }

  // - persist the pass. duplicate (click_id, checkpoint_id) is unique-indexed; swallow as     - \\
  // - idempotent success so a refreshed callback URL doesn't 500.                              - \\
  // - dispute evidence captured: provider_hash (provider's signed proof), duration_s (elapsed   - \\
  // - between /start and this /callback), raw_response (provider callback body, often null      - \\
  // - until provider-specific wiring populates it). all nullable, minimal-byte adds.             - \\
  try {
    const __started_ms = new Date(click.started_at).getTime()
    await reward_completions.completion_insert({
      click_id     : click.id,
      checkpoint_id: cp.id,
      provider_hash: hash || null,
      duration_s   : Math.max(0, Math.floor((Date.now() - __started_ms) / 1000)),
      raw_response : null,
    })
  } catch (e) {
    const msg = (e as Error).message ?? ''
    if (!msg.includes('duplicate') && !msg.includes('23505')) throw e
  }

  // - the dispatch proof has done its job. consumed HERE rather than at probe time: a transient       - \\
  // - provider-verify failure must leave the visitor able to retry, and once the completion row       - \\
  // - exists a refresh short-circuits into the idempotent replay path above — which returns before    - \\
  // - the probe runs. so the record is still strictly single-use per successful checkpoint.           - \\
  await reward_step_nonce.step_nonce_consume(click.click_token, cp.id)
  // - the client attestation is single-use per checkpoint for the same reason: once this hop is    - \\
  // - banked its evidence must not vouch for the next one.                                          - \\
  await reward_attest.attest_consume(click.click_token, cp.position)

  const total = await reward_checkpoints.checkpoint_count(r.id)
  if (cp.position < total) {
    // - intermediate checkpoint passed: bounce back to the landing page with ?cp=<position>     - \\
    // - so it can flash "Checkpoint N completed!" before auto-advancing to the next step. the    - \\
    // - landing page rebuilds the next-step URL (/p/[idx]) from slug_token + position; the        - \\
    // - click_token still rides the httpOnly __aegis_rwd_ct_<slug> cookie the step handler reads. - \\
    // - also include the next checkpoint's provider name so the completion panel can show the     - \\
    // - "Redirecting to next checkpoint ( <provider> )" line without an extra round-trip.          - \\
    const __next_cp     = await reward_checkpoints.checkpoint_at_position(r.id, cp.position + 1).catch(() => null)
    const __next_qs     = __next_cp?.provider ? `&np=${encodeURIComponent(__next_cp.provider)}` : ''
    return __callback_return(redirect(req, `/ad-reward/${r.slug}?cp=${cp.position}&total=${total}${__next_qs}`))
  }

  // - chain complete: send the visitor back to /r/<slug>?ct=<click_token>. the landing page    - \\
  // - detects ?ct= on mount, POSTs /finish, then renders a "Reward complete" modal with the     - \\
  // - issued key — no dedicated /done route. ct in the URL is consumed once + cleared via       - \\
  // - history.replaceState so a refresh doesn't re-trigger the modal.                            - \\
  return __callback_return(redirect(req, `/ad-reward/${r.slug}?ct=${encodeURIComponent(click.click_token)}`))

}

// !!! /ads/postback/<postback_token> !!! \\

/**
 * @description GET /ads/postback/<postback_token>?click_id=<>&ip=<>&unique_id=<> — Lootlabs
 *   S2S postback intake. Lootlabs hits this when a visitor completes the ad chain. owner
 *   pasted this URL into Lootlabs → Advanced → Postback URL (one URL per account; not
 *   per-reward).
 *
 *   keep this fast: Lootlabs retries on non-2xx, and slow responses cause duplicate fires
 *   even with the (provider, unique_id) UNIQUE constraint. no DB joins, no auth beyond the
 *   token lookup, no audit log.
 *
 * @param {NextRequest}                  req
 * @param {{ postback_token: string }}   params
 * @returns {Promise<NextResponse>}
 */
export async function handle_postback(
  req   : NextRequest,
  params: { postback_token: string },
): Promise<NextResponse> {

  // - P1.7: rate-limit postback intake by source IP. legit providers fire at most a few per - \\
  // - second; bursty 30/10s covers Lootlabs reasonable retry behavior + leaves room for the  - \\
  // - rare flow flood without enabling brute-force of postback_token guessing.                - \\
  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`ads_pb:${ip}`, __rl_ads_postback.window_ms, __rl_ads_postback.max)
  if (!rl.allowed) {
    return new NextResponse('rate_limited', { status: 429 })
  }

  // - cache the postback_token → owner_id resolution. owners rotate this rarely (manual paste     - \\
  // - into Lootlabs dashboard), so 5-min TTL is safe. cache miss falls through to PG. invalidation - \\
  // - happens explicitly in the rotate endpoint (caller's responsibility).                          - \\
  let owner_id = await postback_token_cache.postback_token_owner_get(params.postback_token)
  if (!owner_id) {

    const sb = (await import('@core/database/supabase')).get_supabase()
    // - direct supabase query — no DAL function for this since it's only called from here, - \\
    // - and we want the smallest possible code path.                                         - \\
    const { data, error } = await sb
      .from('accounts')
      .select('id')
      .eq('postback_token', params.postback_token)
      .maybeSingle()

    if (error || !data) {
      // - 404 (not 401) — postback URLs are unguessable; a bad token means the owner          - \\
      // - rotated theirs or pasted a stale value. don't confirm or deny existence.            - \\
      return new NextResponse('not_found', { status: 404 })
    }
    owner_id = (data as { id: string }).id
    // - seed the cache so subsequent postbacks for this same owner skip the PG hop. - \\
    void postback_token_cache.postback_token_owner_seed(params.postback_token, owner_id)
  }

  const click_id  = req.nextUrl.searchParams.get('click_id')  ?? ''
  const ip_raw    = req.nextUrl.searchParams.get('ip')        ?? ''
  const unique_id = req.nextUrl.searchParams.get('unique_id') ?? ''

  if (!click_id || !unique_id) {
    return new NextResponse('bad', { status: 400 })
  }

  // - bind postback to a real, in-progress click that belongs to the SAME owner as the postback_token. - \\
  // - without this, any attacker who learns an owner's postback_token (the only "secret" — pasted into - \\
  // - Lootlabs, displayed in dashboard) can forge S2S postbacks pointing at ANY click_token, including - \\
  // - clicks under rewards they don't own. that bypasses Lootlabs's ad-view requirement entirely and    - \\
  // - lets the attacker mint keys without the visitor watching ads — financial-impact + Lootlabs ToS    - \\
  // - violation risk. legitimate Lootlabs postbacks ALWAYS echo our `puid` which is the click_token, so - \\
  // - cross-checking it against reward_clicks here adds no real failure mode for valid traffic.         - \\
  // - return 200 on any mismatch (instead of 404) so Lootlabs's retry doesn't flood us — the postback   - \\
  // - is genuinely "ack'd and discarded" from their side.                                                - \\
  const click = await reward_clicks.click_by_token(click_id).catch(() => null)
  if (!click) {
    console.log(`[ - REWARDS - ] postback rejected: unknown click_token (owner=${owner_id})`)
    return new NextResponse('ok', { status: 200 })
  }
  if (click.status !== 'in_progress' && click.status !== 'processing') {
    // - terminal state (completed/abandoned/blocked) — postback is stale, drop silently. - \\
    console.log(`[ - REWARDS - ] postback rejected: click in terminal state=${click.status}`)
    return new NextResponse('ok', { status: 200 })
  }
  const __reward = await rewards.reward_by_id(click.reward_id).catch(() => null)
  if (!__reward || __reward.owner_id !== owner_id) {
    // - postback_token belongs to one owner, click belongs to another owner's reward. cross-owner       - \\
    // - forgery — drop. logging owner mismatch so it's discoverable in case of leaked-token incident.   - \\
    console.log(`[ - REWARDS - ] postback rejected: owner mismatch (token_owner=${owner_id}, reward_owner=${__reward?.owner_id})`)
    return new NextResponse('ok', { status: 200 })
  }

  // - hash the IP with the same salt the click row used at /start so verify_completion's   - \\
  // - IP cross-check is a hash-to-hash comparison. raw IP never persists.                    - \\
  const ip_hash = ip_raw ? await hash_ip(ip_raw, __SESSION_SECRET()) : null

  // - DISPATCH BINDING: the visitor must currently be sitting on a Lootlabs checkpoint of THIS reward, - \\
  // - proven by the step-dispatch record /p/[idx] writes just before the 302 out. the owner + click     - \\
  // - checks above already stop cross-owner forgery, but they leave the owner's OWN rewards open: the    - \\
  // - postback token is pasted into a third-party dashboard and shown in ours, so a leak lets somebody   - \\
  // - start a flow and immediately post their own completion without ever loading a locker. requiring a  - \\
  // - live dispatch record closes that, because only our own step handler writes one.                    - \\
  // - a redis outage degrades to the previous behaviour rather than dropping real postbacks on the floor. - \\
  const __cps_for_click = await reward_checkpoints.checkpoints_by_reward(click.reward_id).catch(() => [])
  const __lootlabs_cps  = __cps_for_click.filter(c => c.provider === 'Lootlabs')
  if (__lootlabs_cps.length === 0) {
    console.error(`[ - REWARDS - ] postback rejected: reward has no lootlabs checkpoint (click=${click_id})`)
    return new NextResponse('ok', { status: 200 })
  }
  let __dispatch_seen  = false
  let __store_degraded = false
  for (const c of __lootlabs_cps) {
    const rec = await reward_step_nonce.step_nonce_peek(click.click_token, c.id)
    if (rec === 'unavailable') { __store_degraded = true; break }
    if (rec !== null)          { __dispatch_seen  = true; break }
  }
  if (!__dispatch_seen && !__store_degraded) {
    console.error(`[ - REWARDS - ] postback rejected: no live lootlabs dispatch for this click (click=${click_id})`)
    return new NextResponse('ok', { status: 200 })
  }

  await reward_postbacks.postback_insert_or_ignore({
    owner_id,
    provider : 'Lootlabs',
    click_id,
    ip_hash,
    unique_id,
    raw_query: req.nextUrl.search.slice(1) || null,
  }).catch(e => {
    console.log(`[ - REWARDS - ] postback insert failed`, (e as Error).message)
  })

  // - Lootlabs only checks status code; an empty 200 body keeps the response cheap. - \\
  return new NextResponse('ok', { status: 200 })

}

// !!! /finish !!! \\

interface finish_body {
  click_token: string
}

/**
 * @description POST /api/v3/r/<slug>/finish — verify every checkpoint completed, mint a
 *   users row, and return the script_key. Loader-compatible: the row enters users with
 *   status='no_hwid' so the v9 loader binds on first execution.
 * @param {NextRequest} req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_finish(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  const req_env = await wire.read_encrypted_request<finish_body>(req, wire.TAG_F)
  if (!req_env.ok) return req_env.err
  const { body, session_key } = req_env
  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_F, init)

  const __rl_f = rate_limit.check_rate_limit(`rwd_f:${middleware.get_client_ip(req)}`, __rl_rwd_finish.window_ms, __rl_rwd_finish.max)
  if (!__rl_f.allowed) {
    return enc(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }

  if (!body?.click_token) {
    return enc(models.err_response('click_token required', 'BAD_REQUEST'), { status: 400 })
  }

  const click = await reward_clicks.click_by_token(body.click_token).catch(() => null)
  if (!click) return enc(models.err_response('Session not found', 'NOT_FOUND'), { status: 404 })

  const r = await rewards.reward_by_id(click.reward_id).catch(() => null)
  // - params.slug is the slug_token (URL segment) not the human slug — compare against r.slug_token. - \\
  if (!r || r.slug_token !== params.slug) {
    return enc(models.err_response('Session mismatch', 'NOT_FOUND'), { status: 404 })
  }

  // - NOTE: r.active is deliberately NOT re-checked here. /b and /s already refuse an inactive        - \\
  // - reward, so the only visitor who reaches /f on one is somebody who was mid-flow when the owner   - \\
  // - flipped the switch. they watched the ads; let them claim.                                        - \\
  const __pfx_hash = await __prefix_hash_of(req)
  if (!await __session_ok(req_env.session_token, r.id, __pfx_hash)) {
    return __session_rejected(enc)
  }

  // - idempotent return: if /finish ran already, look up the issued users row and return it. - \\
  if (click.status === 'completed') {
    return await respond_with_existing(click, session_key)
  }
  if (click.status !== 'in_progress') {
    return enc(models.err_response('Session is not active', 'INVALID_STATE'), { status: 409 })
  }

  // - CAS guard: atomically flip status in_progress → processing. only the winning concurrent     - \\
  // - /finish call proceeds past here. losers either redirect to respond_with_existing (if the    - \\
  // - winner has already completed) or get INVALID_STATE so the client can retry shortly.         - \\
  // - closes H-2 double-claim race (migration 056 dropped the per-reward UNIQUE index, so without  - \\
  // - this guard two concurrent /finish calls would each insert a users row → 2 keys / 1 ad chain). - \\
  // - merge note: full body of /finish (checkpoint count, velocity floor + blacklist_upsert from    - \\
  // - main, script_id pick, extend vs new) runs INSIDE the try {} block below; the CAS retry only   - \\
  // - has to handle the lose path here.                                                              - \\
  const __won = await reward_clicks.click_cas_to_processing(click.id).catch(() => false)
  if (!__won) {
    const __re = await reward_clicks.click_by_token(body.click_token).catch(() => null)
    if (__re?.status === 'completed') {
      return await respond_with_existing(__re, session_key)
    }
    return enc(models.err_response('Session is being processed, retry shortly', 'INVALID_STATE'), { status: 409 })
  }

  // - any non-terminal return path inside this try block triggers the rollback in `finally`,    - \\
  // - so subsequent visitor retries find status='in_progress' again. terminal paths              - \\
  // - ('completed' / 'blocked') flip __need_rollback to false before returning so the rollback    - \\
  // - becomes a no-op (rollback is also status-gated to 'processing' → 'in_progress' so it can't  - \\
  // - clobber 'blocked' / 'completed' either way — belt and suspenders).                           - \\
  let __need_rollback = true
  try {

    const total = await reward_checkpoints.checkpoint_count(r.id)
    const done  = await reward_completions.completion_count_by_click(click.id)
    if (done < total) {
      return enc(models.err_response('Checkpoints incomplete', 'INVALID_STATE'), { status: 409 })
    }

    // - Tier-1 observability: a /finish failure means the visitor completed the ENTIRE ad chain (all   - \\
    // - checkpoints done) and still could not claim: the strongest legitimate claim-failure signal.    - \\
    // - extra gate needed; flag every claim-stage failure below.                                        - \\
    const __dbg_finish_fail = (event: string, code: string, message: string, extra?: Record<string, unknown>): void => {

      debug_event({
        severity: 'warn',
        domain  : 'adreward',
        event,
        code,
        message,
        endpoint: `/api/v3/r/${params.slug}/finish`,
        identity: {
          discord_id : click.discord_user_id ?? null,
          visitor_id : click.visitor_id ?? null,
          ip_hash    : click.ip_hash ?? null,
          reward_id  : r.id,
          click_token: click.click_token,
        },
        context : { checkpoints_done: done, total_checkpoints: total, ...(extra ?? {}) },
      })

    }

    if (r.require_discord_server) {
      if (!r.discord_server_id || !click.discord_user_id) {
        return enc(models.err_response('Discord server gate is not configured', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
      }
      const member_state = await check_guild_member(r.discord_server_id, click.discord_user_id).catch(() => 'unavailable' as const)
      if (member_state === 'not_member') {
        __dbg_finish_fail('adreward.finish_discord_recheck', 'DISCORD_SERVER_REQUIRED', 'Visitor not in the Discord server at claim time (finished the ad chain first)')
        return enc(models.err_response('Join the Discord server to claim this key', 'DISCORD_SERVER_REQUIRED'), { status: 403 })
      }
      // - fail CLOSED on 'unavailable' at claim time. failing open would let a non-member who passed - \\
      // - /start then LEFT the server ride a transient Discord blip (429 on the shared bot token /   - \\
      // - 5xx, pinned ~30s by the member-cache) to mint a key — defeating the whole point of the     - \\
      // - claim-time re-check. an honest member only sees a retryable 503 during the rare blip and    - \\
      // - gets their key when they retry after Discord recovers.                                      - \\
      if (member_state !== 'member') {
        return enc(models.err_response('Discord server membership could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
      }
    }

    if (r.require_server_tag) {
      if (!r.discord_server_id || !click.discord_user_id) {
        return enc(models.err_response('Discord server gate is not configured', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
      }
      const tag_state = await check_server_tag(r.discord_server_id, click.discord_user_id).catch(() => 'unavailable' as const)
      if (tag_state === 'not_wearing') {
        __dbg_finish_fail('adreward.finish_discord_recheck', 'DISCORD_TAG_REQUIRED', 'Visitor not wearing the server tag at claim time (finished the ad chain first)')
        return enc(models.err_response('Wear the Discord server tag to claim this key', 'DISCORD_TAG_REQUIRED'), { status: 403 })
      }
      // - fail CLOSED on 'unavailable' (same rationale as the member re-check above): a transient    - \\
      // - blip must not let a non-tag-wearer claim. honest wearers get a retryable 503, not a key.    - \\
      if (tag_state !== 'wearing') {
        return enc(models.err_response('Discord server tag could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
      }
    }

    // - VELOCITY FLOOR: even when the provider has no anti-bypass, a bypasser can capture all the     - \\
    // - (start_token, finish_token) pairs from one legit run and then fire /ads/callback for each on  - \\
    // - subsequent runs without ever visiting the provider. they DID hit /s (so click_token is real)   - \\
    // - but the elapsed time between /s and /f reveals it — a human can't watch 3 ads in 2 seconds.    - \\
    // - the floor is now PER CHECKPOINT rather than all-or-nothing per reward, and no checkpoint is  - \\
    // - exempt. trust-only checkpoints carry the full floor because the probes are their only         - \\
    // - evidence; verified ones carry a smaller floor because the provider hash already proves the    - \\
    // - visit, but zero was too generous — a mixed chain used to let the verified legs contribute      - \\
    // - nothing at all to the required elapsed time.                                                   - \\
    // - tune via REWARDS_MIN_SECONDS_PER_CHECKPOINT (trust-only) and                                    - \\
    // - REWARDS_MIN_SECONDS_PER_CHECKPOINT_VERIFIED. the verified floor stays low enough that Premium   - \\
    // - users who pay to skip the provider timer still clear it.                                        - \\
    const __cps            = await reward_checkpoints.checkpoints_by_reward(r.id).catch(() => [])
    const __floor_trust_s  = Math.max(0, parseInt(process.env.REWARDS_MIN_SECONDS_PER_CHECKPOINT          ?? '25', 10) || 25)
    const __floor_verif_s  = Math.max(0, parseInt(process.env.REWARDS_MIN_SECONDS_PER_CHECKPOINT_VERIFIED ?? '10', 10) || 10)
    // - no checkpoint rows (shouldn't happen, but the read can fail) → assume the strictest floor for - \\
    // - every step rather than silently waiving the gate.                                              - \\
    const __min_total_s    = __cps.length === 0
      ? total * __floor_trust_s
      : __cps.reduce((sum, cp) => sum + (__is_verified_checkpoint(cp) ? __floor_verif_s : __floor_trust_s), 0)
    const __elapsed_s      = Math.floor((Date.now() - new Date(click.started_at).getTime()) / 1000)
    if (__elapsed_s < __min_total_s) {
      await reward_clicks.click_update(click.id, { status: 'blocked', abandoned_at: new Date().toISOString() })
      // - velocity fail = TEMPORARY blacklist only, never a total/permanent ban. duration + reason   - \\
      // - come from core/blacklist/_ad_blacklist.json. scope follows the reward's identity model:      - \\
      // - discord-gated reward → ban the discord id; anonymous reward → ban ip + visitor fingerprint.  - \\
      // - the /start gate already checks all three kinds and auto-releases at expires_at. best-effort: - \\
      // - a duplicate (unique reward_id,kind,value) or transient error must not turn the 403 into 500. - \\
      const __rule       = blacklist_config.ad_velocity_rule()
      const __expires_at = new Date(Date.now() + __rule.seconds * 1000).toISOString()
      const __bl_targets : { kind: reward_blacklist_kind; value: string }[] = []
      if ((r.require_dc_oauth2 || r.require_discord_server || r.require_server_tag) && click.discord_user_id) {
        __bl_targets.push({ kind: 'discord', value: click.discord_user_id })
      } else {
        const __ip_hash = await hash_ip(middleware.get_client_ip(req), __SESSION_SECRET()).catch(() => null)
        if (__ip_hash)        __bl_targets.push({ kind: 'ip',      value: __ip_hash })
        // - ban the /24-or-/64 too: the exact-ip ban alone is shed by a DHCP renew. stored under the - \\
        // - 'ip' kind (checked at /start) so this needs no enum change.                               - \\
        if (__pfx_hash)       __bl_targets.push({ kind: 'ip',      value: __pfx_hash })
        if (click.visitor_id) __bl_targets.push({ kind: 'visitor', value: click.visitor_id })
      }
      await Promise.all(__bl_targets.map(t =>
        reward_blacklist.blacklist_upsert({
          reward_id : r.id,
          kind      : t.kind,
          value     : t.value,
          reason    : __rule.reason,
          expires_at: __expires_at,
        }).catch(() => {})
      ))
      __need_rollback = false
      __dbg_finish_fail('adreward.velocity_fail', 'VELOCITY_FAIL', 'Completed faster than the velocity floor (temp-blacklisted)', { elapsed_s: __elapsed_s, min_total_s: __min_total_s, blacklisted: __bl_targets.map(t => t.kind) })
      return enc(models.err_response('Completed too quickly', 'VELOCITY_FAIL'), { status: 403 })
    }

    // - pick script_id: reward.script_id wins; otherwise project's first script - \\
    let script_id = r.script_id ?? null
    if (!script_id) {
      const proj = await projects.project_by_id(r.project_id, r.owner_id).catch(() => null)
      script_id  = proj?.scripts?.[0]?.id ?? null
    }
    if (!script_id) {
      __dbg_finish_fail('adreward.finish_internal', 'NO_SCRIPT', 'No script available to issue key for (reward/project misconfigured)')
      return enc(models.err_response('No script available to issue key for', 'NO_SCRIPT'), { status: 409 })
    }

    // - clamp duration by max_hours_ceiling - \\
    const max_s        = r.max_hours_ceiling > 0 ? r.max_hours_ceiling * 3600 : Infinity
    const duration_s   = Math.min(r.reward_duration_s, max_s)
    const expires_at_s = Math.floor(Date.now() / 1000) + duration_s

    // - read intent cookie stamped at /start: 'extend' (top up existing key) or 'new' (insert a  - \\
    // - fresh key row). default 'new' if unset (older sessions / direct API hits).                 - \\
    const intent_cookie = req.cookies.get(`__aegis_rwd_intent_${params.slug}`)?.value
    const intent        = intent_cookie === 'extend' ? 'extend' : 'new'

    // - lookup existing rows. with the per-reward unique index dropped (migration 056), multiple  - \\
    // - active rows can exist for the same (reward, identity). 'extend' picks the most recent      - \\
    // - row to top up; 'new' always inserts.                                                        - \\
    let script_key  : string
    let final_expire: number

    const existing = (await users.users_active_for_reward({
      reward_id : r.id,
      discord_id: click.discord_user_id ?? null,
      visitor_id: click.visitor_id      ?? null,
    }).catch(() => []))[0]

    if (existing && intent === 'extend' && r.allow_extend) {
      // - stack: bump key_expire by duration_s, clamped to max_hours_ceiling. preserves user_key, - \\
      // - HWID bind, execution counters. example: max=12h, remaining=11h, add=5h → final=12h.      - \\
      const max_total_s = r.max_hours_ceiling > 0 ? r.max_hours_ceiling * 3600 : 0
      const extended    = await users.user_extend_expire(existing.id, duration_s, max_total_s, click.visitor_id ?? null)
      if (!extended) {
        __dbg_finish_fail('adreward.finish_internal', 'INTERNAL', 'Key extend failed at claim time (DB)', { intent: 'extend' })
        return enc(models.err_response('Extend failed', 'INTERNAL'), { status: 500 })
      }
      script_key   = extended.user_key
      final_expire = extended.key_expire ?? expires_at_s
      // - the issuing owner is the reward owner. busts the owner's dashboard caches so the renewed - \\
      // - expiry shows up immediately in /api/v3/projects/users + /api/v3/accounts/<id>/details +   - \\
      // - /api/v3/rewards/<id> (reward analytics show today's completions).                          - \\
      await Promise.all([
        proj_users_cache_invalidate(r.owner_id),
        account_details_cache_invalidate(r.owner_id),
        rewards_overview_cache_invalidate(r.owner_id),
      ])
    } else {
      // - first-time issue: mint a fresh row. status='no_hwid' so the v9 loader binds on first exec. - \\
      // - P2.14: pull the visitor's Discord profile from the OAuth cookie so the issued users row    - \\
      // - lands with username + avatar prefilled. avoids an extra Discord API roundtrip — the values   - \\
      // - are already inside the verified JWT we minted at /oauth/discord/callback.                     - \\
      const dc_profile = click.discord_user_id
        ? await read_visitor_discord(req).catch(() => null)
        : null
      script_key   = generate_script_key()
      final_expire = expires_at_s
      await users.user_create_from_reward({
        project_id     : r.project_id,
        script_id,
        user_key        : script_key,
        reward_id       : r.id,
        reward_click_id : click.id,
        key_expire      : expires_at_s,
        // - source tag visible in the admin users view + bot redeem flow. literal string —      - \\
        // - reward identification is functional via the reward_id FK column above; key_note is   - \\
        // - purely cosmetic for the dashboard "where did this key come from?" affordance.         - \\
        key_note        : 'Ad Reward',
        discord_id      : click.discord_user_id ?? null,
        discord_username: dc_profile?.username ?? null,
        discord_avatar  : dc_profile?.avatar   ?? null,
        // - pass visitor_id so the visitor-keyed users_active cache is invalidated alongside the  - \\
        // - discord-keyed one. fixes /my-keys returning stale `[]` for up to 60s after issuance    - \\
        // - on require_dc_oauth2=false flows.                                                       - \\
        visitor_id      : click.visitor_id ?? null,
      })
      // - new whitelist row → owner's dashboard caches (users list, account details, rewards    - \\
      // - overview) all become stale. fan-out invalidation matches the user_extend_expire path.   - \\
      await Promise.all([
        proj_users_cache_invalidate(r.owner_id),
        account_details_cache_invalidate(r.owner_id),
        rewards_overview_cache_invalidate(r.owner_id),
      ])
    }

    await reward_clicks.click_update(click.id, {
      status     : 'completed',
      finished_at: new Date().toISOString(),
    })
    // - record the claim against this network prefix so the /start cooldown + per-day cap can see it - \\
    // - even after the visitor rotates their fingerprint cookie.                                      - \\
    await reward_prefix_ledger.prefix_claim_mark(r.id, __pfx_hash, r.cooldown_s)
    __need_rollback = false

    const resp: reward_finish_response = { script_key, expires_at: final_expire }
    return enc(models.ok_response(resp))

  } finally {

    if (__need_rollback) {
      await reward_clicks.click_rollback_processing(click.id).catch(() => {})
    }

  }

}

/**
 * @description on idempotent retry of /finish, fetch the already-issued users row and reply
 *   with the same shape. lookup by (reward_id, reward_click_id) — both indexed in migration 046.
 *   session_key is threaded in from the caller so the response can be encrypted with the same
 *   key as the rest of the /f exchange.
 * @param {reward_click_row} click
 * @param {Uint8Array}       session_key  per-session AES key from wire.read_encrypted_request
 * @returns {Promise<NextResponse>}
 */
async function respond_with_existing(click: reward_click_row, session_key: Uint8Array): Promise<NextResponse> {

  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_F, init)

  // - direct query via supabase (cheap; no new DAL function for a single retry path) - \\
  const sb = (await import('@core/database/supabase')).get_supabase()
  const { data, error } = await sb
    .from('users')
    .select('user_key, key_expire')
    .eq('reward_click_id', click.id)
    .maybeSingle()

  if (error || !data) {
    return enc(models.err_response('Issued key not found', 'NOT_FOUND'), { status: 404 })
  }

  const out: reward_finish_response = {
    script_key: (data as { user_key: string }).user_key,
    expires_at: (data as { key_expire: number | null }).key_expire ?? 0,
  }
  return enc(models.ok_response(out))

}

// !!! /my-keys !!! \\

/**
 * @description GET /api/v3/r/<slug>/my-keys — list active keys for the current visitor.
 *   identity = Discord cookie when present (Discord-gated rewards), else the visitor_id passed
 *   via ?visitor_id= (anonymous flow — comes from FingerprintJS on the landing page; for now
 *   accepted as a plain query param, will be hardened in v1.1).
 *
 *   returns ALL active (key_expire > now) users rows for this reward + identity. visitor's
 *   key history lives server-side here, not in localStorage — sign in on phone, see keys
 *   earned on desktop.
 *
 * @param {NextRequest}      req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_my_keys(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  // - GET with no encrypted body — just `?st=<session_token>`. visitor_id query param (if any) - \\
  // - rides inside the encrypted `b=` envelope when the client wants to scope by an explicit id. - \\
  const req_env = await wire.read_encrypted_request<{ visitor_id?: string }>(req, wire.TAG_K)
  if (!req_env.ok) return req_env.err
  const { body, session_key } = req_env
  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_K, init)

  const r = await load_reward_or_404(params.slug)
  if ('error' in r) return enc(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  const discord = await read_visitor_discord(req).catch(() => null)

  // - SECURITY: visitor_id is identity, so derive it from the server-set HttpOnly fp cookie (the     - \\
  // - SAME derivation /start uses to populate reward_clicks.visitor_id), NOT from the request body.  - \\
  // - the bootstrap session token is identity-unbound (anyone can mint one), so honoring a caller-    - \\
  // - supplied visitor_id would let an attacker list ANOTHER visitor's redeemable keys. a body       - \\
  // - visitor_id is accepted only when it MATCHES the cookie (no-op equal kept for back-compat);      - \\
  // - otherwise we ignore it and fall back to the trusted cookie-derived value.                        - \\
  const __cookie_vid = __visitor_id_from_fp_cookie(req, params.slug)
  const visitor_id   = body.visitor_id && body.visitor_id === __cookie_vid
    ? body.visitor_id
    : __cookie_vid

  // - require SOME identity. anon visitors with no Discord and no visitor_id see empty list - \\
  // - rather than 401 — keeps the landing page simple (it can call /my-keys unconditionally). - \\
  if (!discord && !visitor_id) {
    return enc(models.ok_response({ keys: [] as reward_my_keys_entry[] }))
  }

  const rows = await users.users_active_for_reward({
    reward_id : r.id,
    discord_id: discord?.discord_id ?? null,
    visitor_id,
  }).catch(() => [])

  const keys: reward_my_keys_entry[] = rows.map(u => ({
    script_key: u.user_key,
    expires_at: u.key_expire ?? 0,
    issued_at : Math.floor(new Date(u.created_at).getTime() / 1000),
  }))

  return enc(models.ok_response({ keys }))

}

// !!! /m — membership re-check for the landing's join step !!! \\

/**
 * @description POST /api/v3/r/<slug>/m — lightweight "am I in the gated server yet?" probe. the
 *   landing fires it on tab-return (window focus) and on the manual "I've joined" click. reuses the
 *   already-cached check_guild_member so repeated calls are cheap. UX-only: the real gate still runs
 *   at /start + /finish, so membership is always re-verified server-side before a key is issued.
 * @param {NextRequest} req
 * @param {{ slug: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_membership(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  const req_env = await wire.read_encrypted_request<Record<string, never>>(req, wire.TAG_M)
  if (!req_env.ok) return req_env.err
  const { session_key } = req_env
  const enc = (payload: unknown, init?: ResponseInit) => wire.wrap_encrypted_response(payload, session_key, wire.TAG_M, init)

  const r = await load_reward_or_404(params.slug)
  if ('error' in r) return enc(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  // - no gate requirements → nothing to verify, report satisfied so the client just proceeds. - \\
  const need_join = r.require_discord_server
  const need_tag  = r.require_server_tag
  if (!need_join && !need_tag) {
    return enc(models.ok_response({ satisfied: true, member: true, tag_ok: true }))
  }
  if (!r.discord_server_id) {
    return enc(models.err_response('Discord server gate is not configured', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
  }

  const discord = await read_visitor_discord(req).catch(() => null)
  if (!discord) {
    return enc(models.err_response('Sign in with Discord to continue', 'OAUTH_REQUIRED'), { status: 401 })
  }

  // - run the active checks in parallel. transport / Discord failure → unavailable (NOT a false   - \\
  // - negative); the client shows "couldn't verify, try again" rather than telling them to re-do.  - \\
  const [member_res, tag_res] = await Promise.all([
    need_join ? check_guild_member(r.discord_server_id, discord.discord_id).catch(() => 'unavailable' as const) : Promise.resolve(null),
    need_tag  ? check_server_tag(r.discord_server_id, discord.discord_id).catch(() => 'unavailable' as const)  : Promise.resolve(null),
  ])
  if (need_join && member_res !== 'member' && member_res !== 'not_member') {
    return enc(models.err_response('Discord server membership could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
  }
  if (need_tag && tag_res !== 'wearing' && tag_res !== 'not_wearing') {
    return enc(models.err_response('Discord server tag could not be verified', 'DISCORD_SERVER_UNAVAILABLE'), { status: 503 })
  }
  const member = !need_join || member_res === 'member'
  const tag_ok = !need_tag  || tag_res === 'wearing'
  return enc(models.ok_response({ satisfied: member && tag_ok, member, tag_ok }))

}

// !!! /api/v3/r/<slug>/a — client attestation !!! \\

/**
 * @description POST /api/v3/r/<slug>/a — record the visitor's pre-hop client attestation for one
 *   checkpoint. the landing page calls this immediately before navigating out to the provider, so
 *   /ads/callback can require evidence that was collected on THIS hop rather than trusting the
 *   one-shot /init snapshot. auth is the httpOnly click-token cookie, exactly like /callback.
 *   always answers 200 so a probe failure can never strand the visitor mid-flow — the callback is
 *   the gate, not this endpoint.
 * @param {NextRequest}         req
 * @param {{ slug: string }}    params
 * @returns {Promise<NextResponse>}
 */
export async function handle_attest(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`rwd_at:${ip}`, __rl_rwd_attest.window_ms, __rl_rwd_attest.max)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }

  const found = await load_reward_or_404(params.slug)
  if ('error' in found) return found.error
  const r = found

  const ct = __ct_from_cookie(req, params.slug)
  if (!ct) return NextResponse.json(models.ok_response({ stored: false }))

  const click = await reward_clicks.click_by_token(ct).catch(() => null)
  if (!click || click.status !== 'in_progress' || click.reward_id !== r.id) {
    return NextResponse.json(models.ok_response({ stored: false }))
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.ok_response({ stored: false })) }

  const raw      = (body ?? {}) as Record<string, unknown>
  const position = Number(raw.position)
  if (!Number.isInteger(position) || position < 1 || position > 50) {
    return NextResponse.json(models.ok_response({ stored: false }))
  }

  // - bind the attestation to the network prefix + browser class that produced it, so a record   - \\
  // - minted on one machine cannot vouch for a callback arriving from another.                    - \\
  const stored = await reward_attest.attest_put(click.click_token, position, {
    at_ms         : Date.now(),
    webdriver     : raw.webdriver  === true,
    userscript    : raw.userscript === true,
    tells         : Array.isArray(raw.tells) ? raw.tells.filter((t): t is string => typeof t === 'string').slice(0, 12) : [],
    ip_prefix_hash: await __prefix_hash_of(req),
    ua_hash       : await compute_ua_hash(req.headers.get('user-agent') ?? '', ''),
  })

  return NextResponse.json(models.ok_response({ stored }))

}

// - keep __APP_URL referenced so unused-import warnings don't fire; the constant is        - \\
// - present for future use (when /finish needs to construct an absolute /r/<slug>/done URL - \\
// - for share-back UX). currently the redirect path is relative and the symbol exists for  - \\
// - the seam.                                                                                - \\
void __APP_URL

// - ad-reward privacy policy — static, public content served at GET /api/v3/r/pp. lives here so - \\
// - the copy can change without redeploying the client. English-only per product copy rules.    - \\
const __privacy_policy = {
  title : 'Privacy Policy',
  intro : "To use this key system, we need to collect a little non-personal information from your browser. That way, when you reload the page, you can still see the keys you've already generated and you won't lose your checkpoint progress.",
  sections: [
    { heading: 'What we collect',     body: ["Once you start a reward session, our API records your browser's IP address and gives your browser a randomly generated ID, which we store in your browser's localStorage (kind of like a cookie). We use that ID to remember your session and how far you've gotten. The script owner never sees any of it."] },
    { heading: 'Shared IP addresses', body: ["Any device on the same public IP as your browser gets the same ID. So if someone else is behind that IP, they'll see your progress too."] },
    { heading: 'Where it goes',       body: ['None of this is shared. It stays inside Lua Aegis and never goes to any third parties.'] },
    { heading: 'How long we keep it', body: ['Your IP address and browser ID are deleted from our server after 7 to 10 days of inactivity on the session. Some setups also give you a "Forget Browser" option, which does the same thing as clearing your session data.'] },
    { heading: 'Your choice',         body: [
      "You're free to turn this down. That said, almost every site online does some version of this kind of fingerprinting, so it's really not a big deal.",
      "If you keep using the site, we'll take that as you accepting how we handle privacy and personal data. If you have any questions about what we do with your information, get in touch.",
    ] },
  ],
}

// - ad-reward terms of service — static, public content served at GET /api/v3/r/tos. mirrors the - \\
// - privacy-policy shape so the landing page renders both in-panel with one component.            - \\
const __terms_of_service = {
  title : 'Terms of Service',
  intro : "These terms cover the reward key system on this page. By starting a session and earning a key here, you agree to them. If you don't, please don't use it.",
  sections: [
    { heading: 'What you get',      body: ["This page lets you earn a key for a script by working through a few checkpoints, usually short ad steps. A key is a temporary license to run that script. It isn't something you bought, and it can expire or stop working at any time."] },
    { heading: 'Fair use',          body: [
      'Earn your keys the normal way, by going through the checkpoints yourself.',
      "Please don't use bots, scripts, macros, or other automation to complete or skip checkpoints; don't use VPNs, proxies, or extra browsers to farm keys or get around limits; don't tamper with the page, the ad steps, or our API; and don't sell, trade, or hand out keys you earned here.",
    ] },
    { heading: 'Your key',          body: ["Keys are tied to you and the device or identity you used to earn them, so keep them to yourself. We can't promise how long a key lasts. The script owner sets the duration, and it can change."] },
    { heading: 'About the ads',     body: ["The ad steps come from outside networks we don't run. We're not responsible for their content or for what happens on their sites, so use the same caution you would anywhere else online."] },
    { heading: 'Suspending access', body: ["If we think you're abusing the system, faking checkpoints, or breaking these terms, we can take away your keys and stop you from earning more, without warning."] },
    { heading: 'No guarantees',     body: ["The service is provided as is. We don't promise it will always be online or bug free, or that a key will keep working, and we're not liable for any loss that comes from using it or not being able to use it."] },
    { heading: 'Changes',           body: ["We may update these terms as the service changes. If you keep using the reward system afterward, that counts as accepting the new version."] },
    { heading: 'Questions',         body: ["If something here isn't clear, or you have a question about your keys, get in touch."] },
  ],
}

/**
 * @description serve the ad-reward privacy policy as JSON (static, public). GET /api/v3/r/pp.
 * @param {NextRequest} _req - incoming request (unused; the content is static)
 * @returns {Promise<NextResponse>}
 */
export async function handle_privacy_policy(_req: NextRequest): Promise<NextResponse> {

  return NextResponse.json(models.ok_response(__privacy_policy))

}

/**
 * @description serve the ad-reward terms of service as JSON (static, public). GET /api/v3/r/tos.
 * @param {NextRequest} _req - incoming request (unused; the content is static)
 * @returns {Promise<NextResponse>}
 */
export async function handle_terms_of_service(_req: NextRequest): Promise<NextResponse> {

  return NextResponse.json(models.ok_response(__terms_of_service))

}
