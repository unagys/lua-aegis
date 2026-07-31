// - Geo node selection for /server/sync. Resolve a continent from cf-ipcountry and prefer the - \\
// - closest relay by the sgN-auth, usN-auth, or euN-auth hostname convention.                  - \\

type continent = 'AS' | 'EU' | 'NA' | 'SA' | 'OC' | 'AF' | 'AN'

// - Continent-to-region mapping. Africa and Europe share EU; Oceania, Asia, and Antarctica share SG; - \\
// - North and South America share US. SG remains the home-region fallback.                           - \\
const __home_region_token = 'sg'

const __continent_region: Readonly<Record<continent, string>> = {
  AS: 'sg',
  OC: 'sg',
  AN: 'sg',
  EU: 'eu',
  AF: 'eu',
  NA: 'us',
  SA: 'us',
}

// - ISO 3166-1 alpha-2 to continent. Unknown countries fall back to every compatible live node. - \\
const __country_continent: Readonly<Record<string, continent>> = {
  // - Asia. - \\
  ID: 'AS', MY: 'AS', SG: 'AS', TH: 'AS', VN: 'AS', PH: 'AS', KH: 'AS', LA: 'AS', MM: 'AS', BN: 'AS',
  CN: 'AS', HK: 'AS', MO: 'AS', TW: 'AS', JP: 'AS', KR: 'AS', KP: 'AS', MN: 'AS',
  IN: 'AS', PK: 'AS', BD: 'AS', LK: 'AS', NP: 'AS', BT: 'AS', MV: 'AS', AF: 'AS',
  KZ: 'AS', UZ: 'AS', TM: 'AS', KG: 'AS', TJ: 'AS',
  AE: 'AS', SA: 'AS', QA: 'AS', KW: 'AS', BH: 'AS', OM: 'AS', YE: 'AS', JO: 'AS',
  IL: 'AS', LB: 'AS', SY: 'AS', IQ: 'AS', IR: 'AS', TR: 'AS', GE: 'AS', AM: 'AS', AZ: 'AS',
  // - Oceania. - \\
  AU: 'OC', NZ: 'OC', FJ: 'OC', PG: 'OC', NC: 'OC', PF: 'OC', GU: 'OC', SB: 'OC', VU: 'OC', WS: 'OC', TO: 'OC',
  // - Europe. - \\
  GB: 'EU', IE: 'EU', FR: 'EU', DE: 'EU', NL: 'EU', BE: 'EU', LU: 'EU', CH: 'EU', AT: 'EU',
  ES: 'EU', PT: 'EU', IT: 'EU', GR: 'EU', MT: 'EU', CY: 'EU',
  SE: 'EU', NO: 'EU', DK: 'EU', FI: 'EU', IS: 'EU',
  PL: 'EU', CZ: 'EU', SK: 'EU', HU: 'EU', RO: 'EU', BG: 'EU', HR: 'EU', SI: 'EU', RS: 'EU',
  BA: 'EU', MK: 'EU', AL: 'EU', ME: 'EU', XK: 'EU',
  UA: 'EU', BY: 'EU', RU: 'EU', MD: 'EU', LT: 'EU', LV: 'EU', EE: 'EU',
  // - Africa. - \\
  ZA: 'AF', NG: 'AF', EG: 'AF', KE: 'AF', GH: 'AF', MA: 'AF', DZ: 'AF', TN: 'AF', LY: 'AF',
  ET: 'AF', TZ: 'AF', UG: 'AF', SN: 'AF', CI: 'AF', CM: 'AF', AO: 'AF', ZM: 'AF', ZW: 'AF', MZ: 'AF',
  // - North America. - \\
  US: 'NA', CA: 'NA', MX: 'NA', GT: 'NA', CR: 'NA', PA: 'NA', DO: 'NA', JM: 'NA', HN: 'NA',
  SV: 'NA', NI: 'NA', CU: 'NA', HT: 'NA', PR: 'NA', TT: 'NA', BS: 'NA', BZ: 'NA',
  // - South America. - \\
  BR: 'SA', AR: 'SA', CL: 'SA', CO: 'SA', PE: 'SA', VE: 'SA', EC: 'SA', BO: 'SA', PY: 'SA', UY: 'SA', GY: 'SA', SR: 'SA',
}

/**
 * @description derive the sg, us, or eu region token from a conventional auth-node hostname.
 * @param {string} url - auth node base URL
 * @returns {string | null}
 */
function node_region(url: string): string | null {

  const __m = url.match(/^https?:\/\/([a-z]+)\d/i)
  return __m ? __m[1].toLowerCase() : null

}

/**
 * @description select compatible auth nodes for /server/sync by client country.
 *   Prefer the client's region and include the SG home region as a fallback. An empty input remains
 *   empty so the loader stays on its sealed origin instead of reviving a drained node.
 * @param {string} country - ISO alpha-2 country from cf-ipcountry
 * @param {readonly string[]} nodes - compatible configured auth nodes
 * @param {readonly string[]} drained - unavailable nodes to exclude
 * @returns {string[]}
 */
export function select_geo_nodes(
  country : string,
  nodes   : readonly string[],
  drained : readonly string[] = [],
): string[] {

  const __drained = new Set(drained)
  const __live    = nodes.filter(u => !__drained.has(u))
  // - Never re-advertise a drained node. An empty pool keeps the loader on its sealed origin. - \\
  const __pool    = __live
  if (__pool.length <= 1) return __pool

  const __continent = __country_continent[country?.toUpperCase()]
  if (!__continent) return __pool

  const __token    = __continent_region[__continent]
  const __regional = __pool.filter(u => node_region(u) === __token)
  if (__regional.length === 0) return __pool
  if (__token === __home_region_token) return __regional

  // - Include the SG home region as a healthy-race fallback for non-SG clients. - \\
  const __home = __pool.filter(u => node_region(u) === __home_region_token)

  return [...__regional, ...__home]

}
