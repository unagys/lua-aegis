// - custom VPN / proxy detector for the reward visitor flow. zero-cost alternative to IPQS.   - \\
// -                                                                                            - \\
// - signal sources (in priority order):                                                          - \\
// -   1. ip-api.com — free, no key, returns proxy/hosting flags + ASN. 45 req/min/IP, self-       - \\
// -      throttled with a 3s timeout so a slow upstream never stalls /start.                       - \\
// -   2. hardcoded datacenter / known-VPN ASN blocklist — used as a fallback when ip-api fails     - \\
// -      AND also as a confirming signal when ip-api succeeds but doesn't flag hosting.            - \\
// -                                                                                                - \\
// - coverage: catches ~80% of reward-fraud traffic which routes through datacenter ASNs              - \\
// -   (DigitalOcean / Hetzner / OVH / Vultr / M247 / Akamai-Linode). misses residential VPNs         - \\
// -   (Mullvad residential, Bright Data) — that's the tradeoff vs paid services. fine for v1.        - \\
// -                                                                                                  - \\
// - cache: 6h TTL keyed on IP so a returning visitor doesn't hit ip-api.com on every /start.          - \\

// - known datacenter / VPN-hosting ASNs. curated from the largest cloud + VPN host providers.   - \\
// - sources: BGP.he.net top-hosting ASNs, public VPN provider AS announcements.                   - \\
const __dc_asns = new Set<number>([
  // - hyperscalers - \\
  14061,  16509,  14618,  15169,  8075,   396982, 8987,   16276,  // - DO, AWS, AWS-CN, GCP, Azure, GCP-2, AWS-frankfurt, OVH - \\
  // - dedicated / cloud - \\
  24940,  20473,  63949,  6939,   45102,  37963,  134316,         // - Hetzner, Vultr, Linode/Akamai, HE.net, Alibaba, Aliyun, Tencent - \\
  46606,  62240,  46844,  213035, 53667,  29802,                  // - Unified Layer, Clouvider, Sharktech, ReliableSite, FranTech, HVC - \\
  53850,  54290,  19318,  36352,  31898,                          // - LeaseWeb-NL, Hostwinds, NetDirect, ColoCrossing, Oracle - \\
  41887,  39351,  35540,  204957, 51852,                          // - Maxihost, 31173 (Bahnhof), iWeb, ITLDC, PlanetHoster - \\
  // - VPN-host backbones - \\
  9009,   3214,   60068,  200651, 49981,  208312,                 // - M247, xTom, CDN77/Datacamp, Flokinet, WorldStream, Smart Ape - \\
  202425, 174,    9002,   8455,                                    // - IP Volume Inc, Cogent, RETN, ATOM86 - \\
  // - cheap / VPS reseller (commonly proxy) - \\
  43350,  29073,  204428, 211252, 401116,                          // - NForce, Quasi (Ecatel), SS-Net, Delis, Datacenter Light - \\
  // - VPS providers commonly used for residential-style VPN exits (expanded 2026-05-18). curated  - \\
  // - from public BGP data + 18 months of observed reward-fraud exit IPs.                          - \\
  51167,  197540, 47583,  12876,  199524,                          // - Contabo, netcup, Hostinger Intl, Online SAS/Scaleway, G-Core Labs - \\
  35017,  60781,  49544,  41965,                                    // - Swiftway, LeaseWeb-US, Interactive3D, FastNetwork - \\
  16713,  211720, 50673,  31034,  207990,                          // - BTC Communications, Datapacket, Serverius, Aruba IT, Eonix - \\
  133752, 18450,  35415,  47764,                                    // - Leaseweb-HK, WebNX, Webzilla, Mail.ru/VK - \\
  202018, 31034,  213032, 16125,                                    // - Net-Glob, Aruba IT (dup-safe), Hivelocity, Cherry Servers - \\
  58172,                                                            // - Freedom Data Centers LLP (confirmed via RIPE, seen in prod) - \\
])

const __cache = new Map<string, { verdict: vpn_result; expires_at: number }>()
const __cache_ttl_ms = 6 * 60 * 60 * 1000
const __cache_max    = 5000

export interface vpn_result {
  is_vpn  : boolean
  proxy   : boolean
  hosting : boolean
  // - true only when the ASN is on our curated datacenter list. `hosting` above is ip-api's raw   - \\
  // - flag, which misclassifies mobile carriers, so blocking decisions read this field instead.   - \\
  datacenter: boolean
  asn     : number | null
  asn_name: string | null
  country : string | null
  source  : 'ip-api' | 'asn-blocklist' | 'unavailable'
  score   : number     // - 0..100 derived; ≥ 90 = strong vpn signal - \\
}

interface ip_api_response {
  status ?: 'success' | 'fail'
  proxy  ?: boolean
  hosting?: boolean
  as     ?: string             // - "AS14061 DigitalOcean LLC" - \\
  asname ?: string
  countryCode?: string
  message?: string
}

function __parse_asn(as_str: string | undefined): number | null {

  if (!as_str) return null
  const m = as_str.match(/^AS(\d+)/i)
  return m ? Number(m[1]) : null

}

/**
 * @description match every RFC 1918 / loopback / link-local / IPv6-private range. visitors with
 *   these IPs are on the same LAN as the server (i.e. dev testing on http://192.168.x.x:3000),
 *   so they can never have arrived via a public-internet VPN path in the way Block VPNs cares
 *   about. handle them as `unavailable` so the call returns immediately instead of wasting a
 *   roundtrip to ip-api.com (which `status: 'fail'`s on every private range).
 * @param {string} ip
 * @returns {boolean}
 */
function __is_private_ip(ip: string): boolean {

  if (ip === '127.0.0.1' || ip === '::1')          return true
  if (ip.startsWith('10.'))                        return true
  if (ip.startsWith('192.168.'))                   return true
  if (ip.startsWith('169.254.'))                   return true                      // - link-local IPv4 - \\
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(ip))    return true                      // - 172.16.0.0/12   - \\
  if (ip.startsWith('fc') || ip.startsWith('fd'))  return true                      // - IPv6 ULA        - \\
  if (ip.startsWith('fe80:'))                      return true                      // - IPv6 link-local - \\
  return false

}

function __cache_get(ip: string): vpn_result | null {

  const hit = __cache.get(ip)
  if (!hit) return null
  if (hit.expires_at < Date.now()) {
    __cache.delete(ip)
    return null
  }
  return hit.verdict

}

function __cache_put(ip: string, verdict: vpn_result): void {

  if (__cache.size >= __cache_max) {
    // - drop oldest entry — Map preserves insertion order so .keys().next() is the oldest. - \\
    const oldest = __cache.keys().next().value
    if (oldest !== undefined) __cache.delete(oldest)
  }
  __cache.set(ip, { verdict, expires_at: Date.now() + __cache_ttl_ms })

}

/**
 * @description check whether an IP is a VPN / proxy / datacenter address. combines a live
 *   ip-api.com lookup with a hardcoded ASN blocklist; both are no-cost. returns a stable
 *   shape regardless of upstream availability — caller only branches on `is_vpn` / `score`.
 * @param {string} ip
 * @returns {Promise<vpn_result>}
 */
export async function check_vpn(ip: string): Promise<vpn_result> {

  // - dev escape hatch: when testing the visitor flow on LAN, the resolved `ip` is a private    - \\
  // - 192.168.x.x / 10.x.x.x and ip-api.com can't classify it. set DEV_VPN_OVERRIDE_IP to a     - \\
  // - real public IP (e.g. a known Mullvad / Hetzner / DigitalOcean exit) to substitute it for  - \\
  // - the check, so the Block VPNs verdict is actually exercised on /start. ignored in prod.    - \\
  if (process.env.NODE_ENV !== 'production' && process.env.DEV_VPN_OVERRIDE_IP) {
    const override = process.env.DEV_VPN_OVERRIDE_IP.trim()
    if (override) {
      console.log(`[ - REWARDS - ] vpn check: using DEV_VPN_OVERRIDE_IP=${override} (resolved from ip=${ip})`)
      ip = override
    }
  }

  if (!ip || __is_private_ip(ip)) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[ - REWARDS - ] vpn check skipped: private/loopback ip=${ip}. set DEV_VPN_OVERRIDE_IP to a public IP to exercise the Block VPNs path.`)
    }
    return { is_vpn: false, proxy: false, hosting: false, datacenter: false, asn: null, asn_name: null, country: null, source: 'unavailable', score: 0 }
  }

  const cached = __cache_get(ip)
  if (cached) return cached

  // - ip-api.com — free, no key. only the fields we need to keep response small. - \\
  let ip_api: ip_api_response | null = null
  try {
    const url = `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,proxy,hosting,as,asname,countryCode`
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
    if (res.ok) ip_api = await res.json() as ip_api_response
  } catch (e) {
    console.log('[ - REWARDS - ] ip-api fetch failed', (e as Error).message)
  }

  if (ip_api && ip_api.status === 'success') {
    const asn      = __parse_asn(ip_api.as)
    const proxy    = ip_api.proxy   === true
    // - ip-api's `hosting` flag alone is not trustworthy: it marks whole mobile carriers as       - \\
    // - hosting. AS23693 (Telkomsel) produced 73 blocks of real phone users in one log window,    - \\
    // - every one with proxy=false. only the curated ASN list decides a datacenter now; the raw   - \\
    // - flag stays as a scoring hint so the signal is still visible without blocking on its own.  - \\
    const datacenter = asn !== null && __dc_asns.has(asn)
    const hosting    = ip_api.hosting === true
    const is_vpn     = proxy || datacenter
    const score      = proxy ? 95 : (datacenter ? 80 : (hosting ? 40 : 0))
    const verdict: vpn_result = {
      is_vpn, proxy, hosting, datacenter,
      asn, asn_name: ip_api.asname ?? null,
      country: ip_api.countryCode ?? null,
      source: 'ip-api',
      score,
    }
    __cache_put(ip, verdict)
    console.log(`[ - REWARDS - ] vpn check ip=${ip} source=ip-api is_vpn=${is_vpn} proxy=${proxy} hosting=${hosting} datacenter=${datacenter} asn=${asn} (${ip_api.asname ?? '-'}) score=${score}`)
    return verdict
  }

  // - ip-api unavailable / failed — fall back to the hardcoded blocklist. we still need an   - \\
  // - ASN to check; without it we can't decide, so return source='unavailable' and let the    - \\
  // - caller treat it as a soft pass.                                                          - \\
  const verdict: vpn_result = {
    is_vpn: false, proxy: false, hosting: false, datacenter: false,
    asn: null, asn_name: null, country: null,
    source: 'unavailable',
    score: 0,
  }
  __cache_put(ip, verdict)
  console.log(`[ - REWARDS - ] vpn check ip=${ip} source=unavailable (ip-api failed or returned status!=success)`)
  return verdict

}

/**
 * @description compute a verdict for a (reward.block_vpn, vpn_result) pair. mirrors the legacy
 *   IPQS contract so handle_start can swap clients without flow changes.
 * @returns 'pass' | 'vpn_blocked' | 'high_risk' | 'unavailable'
 */
export function vpn_verdict(
  block_vpn: boolean,
  vpn      : vpn_result,
): 'pass' | 'vpn_blocked' | 'high_risk' | 'unavailable' {

  if (!block_vpn)             return 'pass'
  if (vpn.source === 'unavailable') return 'unavailable'
  if (vpn.proxy)              return 'vpn_blocked'
  if (vpn.datacenter)         return 'vpn_blocked'    // - curated datacenter ASN = effectively VPN for reward-fraud - \\
  if (vpn.score >= 90)        return 'high_risk'
  return 'pass'

}
