// - network-prefix deriver for the reward callback IP-binding gate. binds the visitor to their - \\
// - /24 (v4) or /64 (v6) instead of the exact host so mobile CGNAT / LTE<->WiFi handoff churn  - \\
// - doesn't terminally block honest users, while a cross-network replay (different carrier /   - \\
// - VPN exit) still lands in a different prefix and trips the gate. the EXACT ip_hash column    - \\
// - stays untouched for blacklist + cooldown precision.                                         - \\

/**
 * @description derive the binding prefix of an IP — first 3 octets ('a.b.c.0/24') for IPv4,
 *   first 4 hextets ('a:b:c:d::/64') for IPv6. falls back to the raw ip when unparseable so a
 *   weird input still binds to itself (fail-safe, never throws).
 * @param {string} ip
 * @returns {string}
 */
export function ip_prefix(ip: string): string {

  if (ip.includes('.') && !ip.includes(':')) {
    const __parts = ip.split('.')
    if (__parts.length === 4) return `${__parts[0]}.${__parts[1]}.${__parts[2]}.0/24`
  }
  if (ip.includes(':')) {
    const __h = ip.split(':')
    if (__h.length >= 4) return `${__h[0]}:${__h[1]}:${__h[2]}:${__h[3]}::/64`
  }
  return ip

}
