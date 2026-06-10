import dns                 from 'node:dns/promises'
import { lookup as __dns_lookup_cb, type LookupAddress, type LookupOptions } from 'node:dns'
import net                 from 'node:net'
import ipaddr              from 'ipaddr.js'
import { Agent, type Dispatcher } from 'undici'

// - SSRF guard for the v9 outbound proxy (/api/v9/proxy). the proxy fetches CUSTOMER-supplied URLs - \\
// - server-side, so without this an attacker could point it at 127.0.0.1, cloud metadata           - \\
// - (169.254.169.254), or RFC1918 internals and reach services that trust the server's IP.          - \\
// -                                                                                                   - \\
// - policy: only http/https, and EVERY resolved address must classify as public unicast. literal-IP  - \\
// - hosts are checked directly; DNS hosts are resolved (all A/AAAA) and each address validated.       - \\
// - IPv4-mapped IPv6 is unwrapped and re-checked as IPv4. anything that isn't 'unicast' (loopback,     - \\
// - private, link-local, ULA, CGNAT, reserved, multicast, 6to4/teredo/nat64 tunnels) is rejected.      - \\
// -                                                                                                      - \\
// - DNS rebinding (closed): assert_url_safe validates at lookup time, but fetch() re-resolves at      - \\
// - connect time, so a TTL-0 record could flip to a private IP between the two. ssrf_safe_dispatcher() - \\
// - re-runs the same unicast-only classification on EVERY resolved address inside undici's connect     - \\
// - lookup hook, right before the socket opens — so the address actually connected to is validated.    - \\

// - hostnames that never make sense as a public target. suffixes cover split-horizon / mDNS names. - \\
const __BLOCKED_HOSTNAMES: ReadonlySet<string> = new Set(['localhost'])
const __BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost'] as const

// - cap on the pre-fetch DNS resolution. dns.lookup runs on the libuv threadpool (default 4 slots);   - \\
// - a host whose authoritative NS deliberately stalls could otherwise pin a slot indefinitely. the     - \\
// - fetch timeout doesn't cover this pre-fetch step, so bound it here.                                  - \\
const __DNS_TIMEOUT_MS = 4_000

/**
 * @description dns.lookup with a hard timeout so a slow/hostile resolver can't pin a threadpool slot.
 * @param {string} host
 * @returns {Promise<LookupAddress[]>}
 */
async function __lookup_all(host: string): Promise<LookupAddress[]> {

  let __timer: ReturnType<typeof setTimeout> | undefined
  const __timeout = new Promise<never>((_, reject) => {
    __timer = setTimeout(() => reject(new Error('dns_timeout')), __DNS_TIMEOUT_MS)
  })
  try {
    return await Promise.race([dns.lookup(host, { all: true }), __timeout])
  } finally {
    if (__timer) clearTimeout(__timer)
  }

}

/**
 * @description classify a single canonical IP literal. returns true when the address is NOT a public
 *   unicast address and must therefore be blocked. unparseable input is treated as blocked.
 * @param {string} addr - canonical IPv4 / IPv6 literal (no brackets)
 * @returns {boolean} true = block
 */
function __is_blocked_address(addr: string): boolean {

  let parsed: ReturnType<typeof ipaddr.parse>
  try {
    parsed = ipaddr.parse(addr)
  } catch {
    return true
  }

  // - IPv4-mapped IPv6 (::ffff:a.b.c.d) tunnels an IPv4 target — unwrap and judge as IPv4 so a - \\
  // - mapped 127.0.0.1 / 10.x can't slip past as a generic IPv6 'unicast'.                      - \\
  if (parsed.kind() === 'ipv6') {
    const __v6 = parsed as ipaddr.IPv6
    if (__v6.isIPv4MappedAddress()) parsed = __v6.toIPv4Address()
  }

  // - allow ONLY globally-routable unicast. every other range (private, loopback, linkLocal,   - \\
  // - uniqueLocal, carrierGradeNat, reserved, multicast, broadcast, unspecified, 6to4/teredo/    - \\
  // - rfc6052 IPv4-embedding tunnels) is a potential internal target → block.                    - \\
  return parsed.range() !== 'unicast'

}

/**
 * @description validate that a customer-supplied URL is safe for the server to fetch. enforces
 *   http/https, rejects internal hostnames, and resolves the host to ensure every address is a
 *   public unicast IP. returns the parsed URL on success so the caller fetches the normalized form.
 * @param {string} raw - the customer-supplied target URL
 * @returns {Promise<{ ok: true; url: URL } | { ok: false; reason: string }>}
 */
export async function assert_url_safe(
  raw: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: 'bad_url' }
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'bad_scheme' }

  // - URL.hostname keeps the brackets for IPv6 literals ('[::1]'); strip them before classifying. - \\
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return { ok: false, reason: 'bad_host' }
  if (__BLOCKED_HOSTNAMES.has(host) || __BLOCKED_SUFFIXES.some(s => host.endsWith(s))) {
    return { ok: false, reason: 'blocked_host' }
  }

  // - literal IP host: classify directly, no DNS. - \\
  if (net.isIP(host) !== 0) {
    return __is_blocked_address(host) ? { ok: false, reason: 'private_ip' } : { ok: true, url }
  }

  // - DNS host: resolve every A/AAAA record. one private answer rejects the whole request — defends - \\
  // - against a domain that publishes both a public and an internal address.                         - \\
  let addrs: LookupAddress[]
  try {
    addrs = await __lookup_all(host)
  } catch {
    return { ok: false, reason: 'dns_fail' }
  }
  if (addrs.length === 0) return { ok: false, reason: 'dns_fail' }
  for (const a of addrs) {
    if (__is_blocked_address(a.address)) return { ok: false, reason: 'private_ip' }
  }

  return { ok: true, url }

}

// - connect-time DNS guard. undici resolves the host AGAIN when it opens the socket, so a TTL-0 record - \\
// - that passed assert_url_safe() could rebind to a private IP for the actual connect. this lookup     - \\
// - hook re-runs __is_blocked_address on every answer and returns ONLY a validated address to undici,  - \\
// - so the IP the socket connects to is the IP we classified — closing the rebinding window.           - \\
type __lookup_cb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/**
 * @description undici connect `lookup` hook — resolves all A/AAAA records, blocks the connect if ANY
 *   answer is non-public-unicast, else hands undici a single validated address (matching the requested
 *   family when set). validating every answer (not just the returned one) defends a mixed public/private
 *   record set; returning a pre-resolved address means undici connects to exactly what we classified.
 * @param {string} hostname - the host undici is about to connect to
 * @param {dns.LookupOptions} options - undici-supplied lookup options (family / all)
 * @param {__lookup_cb} callback - node dns.lookup-style callback
 * @returns {void}
 */
function __guarded_lookup(hostname: string, options: LookupOptions, callback: __lookup_cb): void {

  __dns_lookup_cb(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, '', 0)
    const __addrs = addresses as unknown as LookupAddress[]
    if (__addrs.length === 0) {
      return callback(Object.assign(new Error('ssrf_dns_empty'), { code: 'ENOTFOUND' }) as NodeJS.ErrnoException, '', 0)
    }
    for (const a of __addrs) {
      if (__is_blocked_address(a.address)) {
        return callback(Object.assign(new Error('ssrf_blocked_connect_time'), { code: 'ENOTFOUND' }) as NodeJS.ErrnoException, '', 0)
      }
    }
    if (options.all) return callback(null, __addrs)
    const __pick = options.family ? (__addrs.find(a => a.family === options.family) ?? __addrs[0]) : __addrs[0]
    callback(null, __pick.address, __pick.family)
  })

}

// - one shared Agent process-wide; the lookup hook is stateless so a singleton is safe + avoids per- - \\
// - request connection-pool churn.                                                                    - \\
let __ssrf_agent: Agent | null = null

/**
 * @description undici dispatcher whose connector re-validates DNS at connect time (see __guarded_lookup).
 *   pass as `fetch(url, { dispatcher: ssrf_safe_dispatcher() })` for any server-side fetch of a
 *   customer-supplied URL, AFTER assert_url_safe() has approved the URL shape/host.
 * @returns {Dispatcher} the shared SSRF-guarded undici dispatcher
 */
export function ssrf_safe_dispatcher(): Dispatcher {

  if (!__ssrf_agent) __ssrf_agent = new Agent({ connect: { lookup: __guarded_lookup } })
  return __ssrf_agent

}
