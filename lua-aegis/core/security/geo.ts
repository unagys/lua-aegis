import { NextRequest } from 'next/server'

// - ip-api.com free tier: 45 req/min, no api key, returns countryCode - \\
const __geo_url = 'http://ip-api.com/json/'

// - in-memory cache: ip → country code, ttl 10 minutes - \\
const __geo_cache = new Map<string, { code: string; exp: number }>()
const __geo_ttl   = 10 * 60 * 1000

/**
 * @description resolve ISO 3166-1 alpha-2 country code from request
 *   checks proxy headers first (cloudflare / vercel / x-country-code),
 *   then falls back to ip-api.com geolocation with a 10-min in-process cache.
 *   never throws — returns 'XX' if all methods fail.
 * @param {NextRequest} req
 * @returns {Promise<string>} two-letter uppercase country code or 'XX'
 */
export async function resolve_country(req: NextRequest): Promise<string> {

  // - fast path: trust reverse proxy header (cloudflare / vercel) - \\
  const header_country =
    req.headers.get('cf-ipcountry')        ??
    req.headers.get('x-vercel-ip-country') ??
    req.headers.get('x-country-code')      ??
    null

  if (header_country && header_country.length === 2 && header_country !== 'XX') {
    return header_country.toUpperCase()
  }

  // - extract client ip for fallback lookup - \\
  const ip =
    req.headers.get('cf-connecting-ip')     ??
    req.headers.get('x-real-ip')            ??
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    null

  // - skip loopback / private ips — would return wrong result from external api - \\
  if (!ip || __is_private_ip(ip)) return 'XX'

  // - check in-process cache - \\
  const cached = __geo_cache.get(ip)
  if (cached && cached.exp > Date.now()) return cached.code

  // - fallback: ip-api.com — fields=countryCode keeps response minimal - \\
  try {
    const res = await fetch(`${__geo_url}${encodeURIComponent(ip)}?fields=countryCode`, {
      signal: AbortSignal.timeout(2000),
    })
    if (!res.ok) return 'XX'
    const json = await res.json() as { countryCode?: string }
    const code = typeof json.countryCode === 'string' && json.countryCode.length === 2
      ? json.countryCode.toUpperCase()
      : 'XX'
    __geo_cache.set(ip, { code, exp: Date.now() + __geo_ttl })
    return code
  } catch {
    return 'XX'
  }

}

/**
 * @description returns true for loopback and RFC-1918 private addresses
 * @param {string} ip
 * @returns {boolean}
 */
function __is_private_ip(ip: string): boolean {

  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true
  if (ip.startsWith('10.'))                                      return true
  if (ip.startsWith('192.168.'))                                 return true

  const parts = ip.split('.').map(Number)
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true

  return false

}
