import { NextRequest }                  from 'next/server'
import __allowed_executor_fingerprints from '@/models/executor-fingerprint/allowed.json'

// !!! REPLAY PROTECTION !!! \\
// - DEPRECATED: this in-memory nonce map is per-process (per-Lambda on serverless) — replaying  - \\
// - the same nonce against N instances within the timestamp window passes N times, defeating    - \\
// - the gate. all production callers must use `consume_nonce_db` from `core/security/nonce_store - \\
// - which performs an atomic Postgres INSERT keyed on the nonce value. left here for local-only - \\
// - test fixtures and never imported by handlers — direct import is a code review red flag.    - \\

const __used_nonces = new Map<string, number>()

const __nonce_ttl_ms = 5 * 60 * 1000

// - periodic cleanup - \\
function purge_expired_nonces() {
  const now = Date.now()
  for (const [nonce, ts] of __used_nonces) {
    if (now - ts > __nonce_ttl_ms) __used_nonces.delete(nonce)
  }
}

/**
 * @deprecated use `consume_nonce_db` from `core/security/nonce_store` — this in-memory variant
 *   is per-process and broken under serverless / multi-instance deploys (CRITICAL audit finding).
 * @param {string | null} nonce
 * @returns {boolean}
 */
export function consume_nonce(nonce: string | null): boolean {
  if (!nonce || nonce.length < 16 || nonce.length > 128) return false
  if (__used_nonces.has(nonce)) return false
  __used_nonces.set(nonce, Date.now())
  if (__used_nonces.size > 50_000) purge_expired_nonces()
  return true
}

// !!! REQUEST GUARD !!! \\

export type guard_error =
  | 'missing_content_type'
  | 'content_too_large'
  | 'suspicious_agent'

/**
 * @description validate an incoming API request for common abuse vectors
 * @param {NextRequest} req
 * @param {{ max_body_kb?: number; require_json?: boolean }} opts
 * @returns {{ ok: true } | { ok: false; error: guard_error }}
 */
export function guard_request(
  req     : NextRequest,
  opts   ?: { max_body_kb?: number; require_json?: boolean },
): { ok: true } | { ok: false; error: guard_error } {
  const max_kb       = opts?.max_body_kb ?? 512
  const require_json = opts?.require_json ?? true

  // - block missing content-type on write methods - \\
  if (require_json && ['POST', 'PUT', 'PATCH'].includes(req.method)) {
    const ct = req.headers.get('content-type') ?? ''
    if (!ct.includes('application/json')) return { ok: false, error: 'missing_content_type' }
  }

  // - block oversized bodies - \\
  const cl = parseInt(req.headers.get('content-length') ?? '0', 10)
  if (cl > max_kb * 1024) return { ok: false, error: 'content_too_large' }

  return { ok: true }
}

/**
 * @description extract real client IP from request headers — anti-spoofing.
 *   only trusts proxy headers when TRUSTED_PROXY env names a known reverse proxy
 *   (cloudflare | vercel). without a trusted proxy declaration, all client-supplied
 *   x-forwarded-for / x-real-ip headers are ignored — they're trivially spoofable
 *   and would bypass IP-based rate limits.
 *
 *   PRODUCTION HARDENED: previously fell back to User-Agent when TRUSTED_PROXY was
 *   unset — a typo / missing env in deploy collapsed every IP rate-limit bucket
 *   (rotate UA → unlimited) and made `bound_ip_hash` written at /v9/start equal to
 *   hash(UA). a CRITICAL audit finding closed by failing closed in production: if
 *   TRUSTED_PROXY isn't set we throw at request time so the deploy is loud-broken
 *   instead of silently downgraded.
 *
 *   In dev (NODE_ENV !== 'production') we still tolerate UA fallback so localhost /
 *   curl works without proxy config.
 *
 * @param {NextRequest} req
 * @returns {string}
 * @throws {Error} when running in production with no TRUSTED_PROXY configured
 */
export function get_client_ip(req: NextRequest): string {

  const __trust = (process.env.TRUSTED_PROXY ?? '').toLowerCase().trim()

  if (__trust === 'cloudflare') {
    const cf = req.headers.get('cf-connecting-ip')
    if (cf) return cf
  }

  if (__trust === 'vercel') {
    const vc = req.headers.get('x-vercel-forwarded-for')
    if (vc) return vc.split(',')[0].trim()
  }

  // - generic forwarded header is honoured ONLY when a proxy is declared - \\
  if (__trust) {
    const xff = req.headers.get('x-forwarded-for')
    if (xff) return xff.split(',')[0].trim()
    const xrl = req.headers.get('x-real-ip')
    if (xrl) return xrl
  }

  // - no trusted proxy: in production this is a misconfiguration bug. fail loud rather than - \\
  // - silently degrade to UA fallback (which collapses IP-rate-limit buckets).               - \\
  if (process.env.NODE_ENV === 'production') {
    throw new Error('TRUSTED_PROXY env is required in production (must be cloudflare|vercel|<other-proxy-name>) — refusing to fall back to User-Agent which would defeat IP rate limits.')
  }

  // - dev: allow UA fallback so local curl / Studio testing still differentiate clients. - \\
  return req.headers.get('user-agent') ?? '0.0.0.0'

}

// - whitelist of executor fingerprint header names. previously the code accepted ANY header     - \\
// - ending in `-fingerprint`, which let an attacker prepend e.g. `aaaa-fingerprint:<chosen>` and  - \\
// - have iteration return that value first → fully attacker-controlled HWID at /init. now only   - \\
// - this curated set is honoured AND if more than one is present we refuse (no legitimate         - \\
// - executor injects two).                                                                          - \\
// -                                                                                                  - \\
// - SOURCE OF TRUTH = models/executor-fingerprint/allowed.json (imported at the top of this file). - \\
// - compile the JSON entries to a Set here so the JSON and this guard never drift. add or remove    - \\
// - executors by editing the JSON only — this file should not have to change again.                  - \\
const __known_fingerprint_headers: ReadonlySet<string> = new Set(
  __allowed_executor_fingerprints.executors.map(e => e.header.toLowerCase()),
)

/**
 * @description find executor fingerprint header auto-injected by the executor.
 *   only honours headers in `__known_fingerprint_headers` and refuses requests carrying more than
 *   one matching header (no real executor injects two — multiple matches = injection attempt).
 *   value length is bounded 4..512 chars; values outside that are skipped.
 * @param {NextRequest} req
 * @returns {{ fingerprint: string; header_name: string } | null}
 */
export function get_executor_fingerprint(
  req: NextRequest,
): { fingerprint: string; header_name: string } | null {

  let __found: { fingerprint: string; header_name: string } | null = null
  for (const [name, value] of req.headers.entries()) {
    const __lc = name.toLowerCase()
    if (!__known_fingerprint_headers.has(__lc))   continue
    if (value.length < 4 || value.length > 512)   continue
    // - duplicate match → attacker is injecting; refuse the entire fingerprint extraction. - \\
    if (__found !== null) return null
    __found = { fingerprint: value, header_name: __lc }
  }
  return __found

}

// - DISCOVERY-ONLY probe. returns the NAME of a `<name>-fingerprint` header that is NOT in the         - \\
// - allowlist, so the operator dashboard can surface executors worth registering. NEVER feeds HWID /   - \\
// - auth — get_executor_fingerprint above stays the sole authority. the returned name is bounded       - \\
// - (lowercase + strict regex + length cap); callers MUST bucket all unknowns under ONE fixed Redis    - \\
// - key (e.g. 'execlog:unregistered') and NEVER use the name as a dynamic key prefix (key-injection).  - \\
const __unknown_fp_re = /^[a-z0-9]{1,40}-fingerprint$/

/**
 * @description find the first `<name>-fingerprint` request header NOT in the executor allowlist.
 *   read-only telemetry for the operator logs dashboard; returns the sanitized header name or null.
 * @param {NextRequest} req
 * @returns {string | null}
 */
export function get_unknown_fingerprint_header(req: NextRequest): string | null {

  for (const [name] of req.headers.entries()) {
    const __lc = name.toLowerCase()
    if (__known_fingerprint_headers.has(__lc)) continue
    if (!__unknown_fp_re.test(__lc))           continue
    return __lc
  }
  return null

}
