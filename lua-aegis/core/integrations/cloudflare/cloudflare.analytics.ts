// - cloudflare edge health for the daily report. reads the zone through the REST api (identity, plan, - \\
// - security posture) and the graphql analytics api (traffic, cache, threats, status codes, firewall). - \\
// - read-only: this module never mutates a zone. every probe is independent and returns a neutral      - \\
// - value on failure, and the whole module no-ops when the credentials are absent, so an unconfigured  - \\
// - or rate-limited cloudflare never fails the report — it just prints "not configured".               - \\

const __rest_api    = 'https://api.cloudflare.com/client/v4'
const __graphql_api = 'https://api.cloudflare.com/client/v4/graphql'
const __timeout_ms  = 12000

// - one hour of edge traffic. - \\
export interface cf_hour {
  hour    : number
  requests: number
  cached  : number
  threats : number
  bytes   : number
}

export interface cloudflare_health {
  configured        : boolean
  zone_name         : string | null
  zone_status       : string | null
  zone_plan         : string | null
  development_mode  : boolean | null
  under_attack      : boolean | null
  ssl_mode          : string | null
  always_use_https  : string | null
  min_tls           : string | null
  requests_total    : number
  cached_requests   : number
  encrypted_requests: number
  bytes_total       : number
  cached_bytes      : number
  threats_total     : number
  uniques           : number
  hourly            : cf_hour[]
  status_codes      : [string, number][]
  status_classes    : [string, number][]
  countries         : [string, number][]
  firewall_actions  : [string, number][]
  firewall_rules    : [string, number][]
  probe_errors      : string[]
}

/**
 * @description the configured api token, or an empty string when cloudflare is not wired up.
 * @returns {string}
 */
function __token(): string {

  return (process.env.CLOUDFLARE_API_TOKEN ?? '').trim()

}

/**
 * @description the configured zone id, or an empty string.
 * @returns {string}
 */
function __zone(): string {

  return (process.env.CLOUDFLARE_ZONE_ID ?? '').trim()

}

/**
 * @description a neutral snapshot, used when cloudflare is unconfigured or every probe failed.
 * @param {boolean} configured - whether credentials were present.
 * @param {string[]} errors - probe failures to surface in the report.
 * @returns {cloudflare_health}
 */
function __empty(configured: boolean, errors: string[] = []): cloudflare_health {

  return {
    configured,
    zone_name         : null,
    zone_status       : null,
    zone_plan         : null,
    development_mode  : null,
    under_attack      : null,
    ssl_mode          : null,
    always_use_https  : null,
    min_tls           : null,
    requests_total    : 0,
    cached_requests   : 0,
    encrypted_requests: 0,
    bytes_total       : 0,
    cached_bytes      : 0,
    threats_total     : 0,
    uniques           : 0,
    hourly            : [],
    status_codes      : [],
    status_classes    : [],
    countries         : [],
    firewall_actions  : [],
    firewall_rules    : [],
    probe_errors      : errors,
  }

}

/**
 * @description timeout-bounded json fetch against the cloudflare api. null on any failure.
 * @param {string} url - absolute url.
 * @param {RequestInit} [init] - fetch options; the auth header is added here.
 * @returns {Promise<unknown | null>}
 */
async function __call(url: string, init?: RequestInit): Promise<unknown | null> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __timeout_ms)
  try {
    const __res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${__token()}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      signal : __ctl.signal,
    })
    if (!__res.ok) return null
    return await __res.json()
  } catch {
    return null
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description run one graphql analytics query. returns the `data.viewer.zones[0]` node or null.
 * @param {string} query - graphql document.
 * @param {Record<string, unknown>} variables - query variables.
 * @returns {Promise<Record<string, unknown> | null>}
 */
async function __graphql(query: string, variables: Record<string, unknown>): Promise<Record<string, unknown> | null> {

  const __json = await __call(__graphql_api, { method: 'POST', body: JSON.stringify({ query, variables }) }) as
    { data?: { viewer?: { zones?: Record<string, unknown>[] } } } | null

  const __zones = __json?.data?.viewer?.zones
  return Array.isArray(__zones) && __zones.length > 0 ? __zones[0] : null

}

/**
 * @description sort a tally map into rows, highest first.
 * @param {Map<string, number>} map - field -> count.
 * @param {number} [top] - keep at most this many rows.
 * @returns {[string, number][]}
 */
function __rank(map: Map<string, number>, top = 0): [string, number][] {

  const __rows = [...map.entries()].sort((a, b) => b[1] - a[1])
  return top > 0 ? __rows.slice(0, top) : __rows

}

/**
 * @description zone identity plus the security settings the report cares about. best effort: a failed
 *   probe leaves the fields null.
 * @param {cloudflare_health} out - snapshot to fill in place.
 * @returns {Promise<void>}
 */
async function __load_zone(out: cloudflare_health): Promise<void> {

  const __zone_json = await __call(`${__rest_api}/zones/${__zone()}`) as
    { result?: { name?: string; status?: string; plan?: { name?: string }; development_mode?: number } } | null

  if (!__zone_json?.result) {
    out.probe_errors.push('zone details')
    return
  }

  out.zone_name        = __zone_json.result.name ?? null
  out.zone_status      = __zone_json.result.status ?? null
  out.zone_plan        = __zone_json.result.plan?.name ?? null
  // - cloudflare reports development mode as the seconds remaining, 0 when off. - \\
  out.development_mode = typeof __zone_json.result.development_mode === 'number'
    ? __zone_json.result.development_mode > 0
    : null

  const __settings = await __call(`${__rest_api}/zones/${__zone()}/settings`) as
    { result?: { id?: string; value?: unknown }[] } | null

  if (!Array.isArray(__settings?.result)) {
    out.probe_errors.push('zone settings')
    return
  }

  const __by_id = new Map((__settings.result ?? []).map(__s => [String(__s.id), __s.value]))
  out.ssl_mode         = __by_id.has('ssl') ? String(__by_id.get('ssl')) : null
  out.always_use_https = __by_id.has('always_use_https') ? String(__by_id.get('always_use_https')) : null
  out.min_tls          = __by_id.has('min_tls_version') ? String(__by_id.get('min_tls_version')) : null
  out.under_attack     = __by_id.has('security_level') ? String(__by_id.get('security_level')) === 'under_attack' : null

}

// - hourly traffic, cache, threats and response status for one day. httpRequests1hGroups is available - \\
// - on every plan, which matters: the adaptive datasets are pro+ only and would blank the whole page.  - \\
const __traffic_query = `
query traffic($zone: String!, $from: Time!, $to: Time!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequests1hGroups(
        limit: 24
        filter: { datetime_geq: $from, datetime_lt: $to }
        orderBy: [datetime_ASC]
      ) {
        dimensions { datetime }
        sum {
          requests
          cachedRequests
          encryptedRequests
          bytes
          cachedBytes
          threats
          responseStatusMap { edgeResponseStatus requests }
          countryMap { clientCountryName requests }
        }
        uniq { uniques }
      }
    }
  }
}`

// - firewall decisions for the same window, grouped by action and by the rule that fired. the limit is - \\
// - cloudflare's own ceiling for this dataset, so the grouping is the whole window rather than a page. - \\
const __firewall_query = `
query firewall($zone: String!, $from: Time!, $to: Time!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      firewallEventsAdaptiveGroups(
        limit: 10000
        filter: { datetime_geq: $from, datetime_lt: $to }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { action source ruleId }
      }
    }
  }
}`

/**
 * @description hourly traffic, cache, threats, status codes and geography for the window.
 * @param {cloudflare_health} out - snapshot to fill in place.
 * @param {string} from - iso start.
 * @param {string} to - iso end (exclusive).
 * @returns {Promise<void>}
 */
async function __load_traffic(out: cloudflare_health, from: string, to: string): Promise<void> {

  const __node = await __graphql(__traffic_query, { zone: __zone(), from, to })
  const __groups = (__node?.httpRequests1hGroups ?? []) as {
    dimensions?: { datetime?: string }
    sum?: {
      requests?: number; cachedRequests?: number; encryptedRequests?: number; bytes?: number
      cachedBytes?: number; threats?: number
      responseStatusMap?: { edgeResponseStatus?: number; requests?: number }[]
      countryMap?: { clientCountryName?: string; requests?: number }[]
    }
    uniq?: { uniques?: number }
  }[]

  if (!Array.isArray(__groups) || __groups.length === 0) {
    out.probe_errors.push('traffic analytics')
    return
  }

  const __status  = new Map<string, number>()
  const __classes = new Map<string, number>()
  const __country = new Map<string, number>()

  for (const __g of __groups) {
    const __sum  = __g.sum ?? {}
    const __iso  = __g.dimensions?.datetime ?? ''
    // - the api returns UTC hours; the report is WIB, so shift by +7 before bucketing. - \\
    const __hour = __iso ? (new Date(__iso).getUTCHours() + 7) % 24 : 0

    out.requests_total     += __sum.requests ?? 0
    out.cached_requests    += __sum.cachedRequests ?? 0
    out.encrypted_requests += __sum.encryptedRequests ?? 0
    out.bytes_total        += __sum.bytes ?? 0
    out.cached_bytes       += __sum.cachedBytes ?? 0
    out.threats_total      += __sum.threats ?? 0
    out.uniques            += __g.uniq?.uniques ?? 0

    out.hourly.push({
      hour    : __hour,
      requests: __sum.requests ?? 0,
      cached  : __sum.cachedRequests ?? 0,
      threats : __sum.threats ?? 0,
      bytes   : __sum.bytes ?? 0,
    })

    for (const __s of __sum.responseStatusMap ?? []) {
      const __code = String(__s.edgeResponseStatus ?? 0)
      const __n    = __s.requests ?? 0
      __status.set(__code, (__status.get(__code) ?? 0) + __n)
      const __class = `${__code.slice(0, 1)}xx`
      __classes.set(__class, (__classes.get(__class) ?? 0) + __n)
    }

    for (const __c of __sum.countryMap ?? []) {
      const __name = __c.clientCountryName ?? 'unknown'
      __country.set(__name, (__country.get(__name) ?? 0) + (__c.requests ?? 0))
    }
  }

  out.hourly.sort((a, b) => a.hour - b.hour)
  out.status_codes   = __rank(__status)
  out.status_classes = __rank(__classes)
  // - every country and every rule, not a top-n: the report is meant to total the day. - \\
  out.countries      = __rank(__country)

}

/**
 * @description firewall decisions for the window, grouped by action and by rule.
 * @param {cloudflare_health} out - snapshot to fill in place.
 * @param {string} from - iso start.
 * @param {string} to - iso end (exclusive).
 * @returns {Promise<void>}
 */
async function __load_firewall(out: cloudflare_health, from: string, to: string): Promise<void> {

  const __node = await __graphql(__firewall_query, { zone: __zone(), from, to })
  const __rows = (__node?.firewallEventsAdaptiveGroups ?? []) as {
    count?: number
    dimensions?: { action?: string; source?: string; ruleId?: string }
  }[]

  if (!Array.isArray(__rows)) {
    out.probe_errors.push('firewall events')
    return
  }

  const __actions = new Map<string, number>()
  const __rules   = new Map<string, number>()

  for (const __r of __rows) {
    const __n = __r.count ?? 0
    __actions.set(__r.dimensions?.action ?? 'unknown', (__actions.get(__r.dimensions?.action ?? 'unknown') ?? 0) + __n)
    const __rule = `${__r.dimensions?.source ?? 'unknown'} / ${__r.dimensions?.ruleId ?? 'unknown'}`
    __rules.set(__rule, (__rules.get(__rule) ?? 0) + __n)
  }

  out.firewall_actions = __rank(__actions)
  out.firewall_rules   = __rank(__rules)

}

/**
 * @description the cloudflare edge picture for one window: zone identity and security settings, hourly
 *   traffic and cache, threat volume, response status mix, geography, and firewall decisions. returns an
 *   unconfigured snapshot (never throws) when CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID are unset.
 * @param {string} from - iso start of the window.
 * @param {string} to - iso end of the window, exclusive.
 * @returns {Promise<cloudflare_health>}
 */
export async function cloudflare_health_for_window(from: string, to: string): Promise<cloudflare_health> {

  if (!__token() || !__zone()) return __empty(false)

  const __out = __empty(true)

  await Promise.all([
    __load_zone(__out).catch(() => { __out.probe_errors.push('zone details') }),
    __load_traffic(__out, from, to).catch(() => { __out.probe_errors.push('traffic analytics') }),
    __load_firewall(__out, from, to).catch(() => { __out.probe_errors.push('firewall events') }),
  ])

  return __out

}
