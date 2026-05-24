// - per-token scope enforcement for developer_api_tokens. each token row has an `access` array  - \\
// - drawn from { 'admin' | 'update_script' | 'read_only' | 'delete' }. a request is allowed iff  - \\
// - AT LEAST ONE of the token's scopes covers the (method, path) combination — scope semantics    - \\
// - are additive (union), not restrictive. admin is the wildcard.                                  - \\
// -                                                                                                   - \\
// - scope definitions:                                                                                 - \\
// -   admin          → all methods, all paths. wildcard.                                                - \\
// -   read_only      → GET only, all paths. no side-effects.                                            - \\
// -   delete         → DELETE only, all paths.                                                          - \\
// -   update_script  → PUT/PATCH on /api/v3/projects/{uuid}/scripts/* only. tight scope for CI tools.   - \\
// -                                                                                                     - \\
// - bot-internal traffic (login_key Bearer + valid X-Aegis-Bot-Secret) is EXEMPT from scope checks      - \\
// - in apiKeyAuth.ts — the bot is trusted with full admin equivalence.                                  - \\

export type token_access = 'admin' | 'update_script' | 'read_only' | 'delete'

const __read_methods    = new Set(['GET', 'HEAD'])
const __delete_methods  = new Set(['DELETE'])
const __update_methods  = new Set(['PUT', 'PATCH'])
const __update_path_re  = /^\/api\/v3\/projects\/[^/]+\/scripts(\/|$)/

/**
 * @description check whether one of the token's scopes allows the given (method, path).
 *   admin shortcuts; otherwise tries each scope until one matches. unknown / empty scope list
 *   denies (no implicit-allow).
 * @param {token_access[]} scopes - the access[] array on the developer_api_tokens row
 * @param {string}         method - HTTP verb, upper-case (GET/POST/PUT/PATCH/DELETE)
 * @param {string}         path   - request pathname (no query string)
 * @returns {boolean} true = allowed, false = scope-denied
 */
export function token_scope_allows(scopes: readonly token_access[], method: string, path: string): boolean {

  if (!Array.isArray(scopes) || scopes.length === 0) return false
  const __m = method.toUpperCase()

  for (const s of scopes) {

    if (s === 'admin')                                                    return true
    if (s === 'read_only'     && __read_methods.has(__m))                 return true
    if (s === 'delete'        && __delete_methods.has(__m))               return true
    if (s === 'update_script' && __update_methods.has(__m) && __update_path_re.test(path)) return true

  }
  return false

}

// !!! IP ALLOWLIST !!! \\
// - developer_api_tokens.allowlist[] holds optional IP / CIDR rules entered by the owner on the    - \\
// - dashboard. empty array = no restriction (token works from anywhere). non-empty = client IP     - \\
// - must match at least one rule. supports IPv4 exact ("203.0.113.42"), IPv4 CIDR ("10.0.0.0/8"),  - \\
// - and IPv6 / mixed exact strings. IPv6 CIDR not supported yet — would require a real ip library; - \\
// - dashboards historically use IPv4 for allowlists so the trade-off is acceptable for v1.          - \\

/**
 * @description parse "1.2.3.4" → 32-bit unsigned int, or null if malformed.
 * @param {string} ip
 * @returns {number | null}
 */
function __ipv4_to_int(ip: string): number | null {

  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const v = parseInt(p, 10)
    if (v < 0 || v > 255)    return null
    n = ((n << 8) | v) >>> 0
  }
  return n

}

/**
 * @description test whether `ip` falls inside the IPv4 CIDR `cidr` ("10.0.0.0/8"). false for any
 *   malformed input — strict, no implicit-allow on parse errors.
 * @param {string} ip
 * @param {string} cidr
 * @returns {boolean}
 */
function __ipv4_in_cidr(ip: string, cidr: string): boolean {

  const __slash = cidr.indexOf('/')
  if (__slash < 0) return false
  const __net   = cidr.slice(0, __slash)
  const __bits  = parseInt(cidr.slice(__slash + 1), 10)
  if (!Number.isInteger(__bits) || __bits < 0 || __bits > 32) return false

  const __ip_int  = __ipv4_to_int(ip)
  const __net_int = __ipv4_to_int(__net)
  if (__ip_int === null || __net_int === null) return false

  const __mask = __bits === 0 ? 0 : (~0 << (32 - __bits)) >>> 0
  return (__ip_int & __mask) === (__net_int & __mask)

}

/**
 * @description test whether the request's client IP is allowed by the token's allowlist. empty
 *   allowlist returns true (no restriction). otherwise the IP must exact-match a rule OR fall
 *   inside an IPv4 CIDR rule. IPv6 currently only matches by exact string.
 * @param {string}   client_ip - the resolved client IP (typically from get_client_ip())
 * @param {string[]} allowlist - the allowlist[] array on the developer_api_tokens row
 * @returns {boolean} true = allowed, false = ip-not-in-allowlist
 */
export function ip_in_allowlist(client_ip: string, allowlist: readonly string[]): boolean {

  if (!Array.isArray(allowlist) || allowlist.length === 0) return true   // - empty = no restriction - \\
  if (!client_ip) return false                                            // - missing IP can't pass a non-empty allowlist - \\

  for (const rule of allowlist) {
    const __r = rule.trim()
    if (!__r) continue
    if (__r === client_ip) return true
    if (__r.includes('/') && __ipv4_in_cidr(client_ip, __r)) return true
  }
  return false

}
