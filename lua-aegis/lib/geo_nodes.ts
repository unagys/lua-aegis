// - geo node selection buat /server/sync. resolve benua dari cf-ipcountry, pilih relay terdekat   - \\
// - dari env.auth_nodes by hostname convention (sgN-auth / usN-auth / euN-auth). loader random-pick - \\
// - dari list yang dibalikin — kalau kita balikin 1 node terdekat, pilihannya jadi geo-correct.     - \\
// - benua nggak ketemu / nggak ada node cocok → balikin SEMUA node (perilaku lama, aman).           - \\

type continent = 'AS' | 'EU' | 'NA' | 'SA' | 'OC' | 'AF' | 'AN'

// - benua → region-token node. afrika+eropa share node EU; oceania+asia+antarktika share SG;        - \\
// - amerika utara+selatan share US. token dicocokin ke awalan hostname node.                          - \\
// - region-token home-base: sg = origin Hostinger, selalu hidup, jadi kandidat cadangan region lain. - \\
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

// - ISO 3166-1 alpha-2 → benua. nggak exhaustive; negara di luar map jatuh ke fallback all-nodes.   - \\
const __country_continent: Readonly<Record<string, continent>> = {
  // - asia - \\
  ID: 'AS', MY: 'AS', SG: 'AS', TH: 'AS', VN: 'AS', PH: 'AS', KH: 'AS', LA: 'AS', MM: 'AS', BN: 'AS',
  CN: 'AS', HK: 'AS', MO: 'AS', TW: 'AS', JP: 'AS', KR: 'AS', KP: 'AS', MN: 'AS',
  IN: 'AS', PK: 'AS', BD: 'AS', LK: 'AS', NP: 'AS', BT: 'AS', MV: 'AS', AF: 'AS',
  KZ: 'AS', UZ: 'AS', TM: 'AS', KG: 'AS', TJ: 'AS',
  AE: 'AS', SA: 'AS', QA: 'AS', KW: 'AS', BH: 'AS', OM: 'AS', YE: 'AS', JO: 'AS',
  IL: 'AS', LB: 'AS', SY: 'AS', IQ: 'AS', IR: 'AS', TR: 'AS', GE: 'AS', AM: 'AS', AZ: 'AS',
  // - oceania - \\
  AU: 'OC', NZ: 'OC', FJ: 'OC', PG: 'OC', NC: 'OC', PF: 'OC', GU: 'OC', SB: 'OC', VU: 'OC', WS: 'OC', TO: 'OC',
  // - eropa - \\
  GB: 'EU', IE: 'EU', FR: 'EU', DE: 'EU', NL: 'EU', BE: 'EU', LU: 'EU', CH: 'EU', AT: 'EU',
  ES: 'EU', PT: 'EU', IT: 'EU', GR: 'EU', MT: 'EU', CY: 'EU',
  SE: 'EU', NO: 'EU', DK: 'EU', FI: 'EU', IS: 'EU',
  PL: 'EU', CZ: 'EU', SK: 'EU', HU: 'EU', RO: 'EU', BG: 'EU', HR: 'EU', SI: 'EU', RS: 'EU',
  BA: 'EU', MK: 'EU', AL: 'EU', ME: 'EU', XK: 'EU',
  UA: 'EU', BY: 'EU', RU: 'EU', MD: 'EU', LT: 'EU', LV: 'EU', EE: 'EU',
  // - afrika - \\
  ZA: 'AF', NG: 'AF', EG: 'AF', KE: 'AF', GH: 'AF', MA: 'AF', DZ: 'AF', TN: 'AF', LY: 'AF',
  ET: 'AF', TZ: 'AF', UG: 'AF', SN: 'AF', CI: 'AF', CM: 'AF', AO: 'AF', ZM: 'AF', ZW: 'AF', MZ: 'AF',
  // - amerika utara - \\
  US: 'NA', CA: 'NA', MX: 'NA', GT: 'NA', CR: 'NA', PA: 'NA', DO: 'NA', JM: 'NA', HN: 'NA',
  SV: 'NA', NI: 'NA', CU: 'NA', HT: 'NA', PR: 'NA', TT: 'NA', BS: 'NA', BZ: 'NA',
  // - amerika selatan - \\
  BR: 'SA', AR: 'SA', CL: 'SA', CO: 'SA', PE: 'SA', VE: 'SA', EC: 'SA', BO: 'SA', PY: 'SA', UY: 'SA', GY: 'SA', SR: 'SA',
}

/**
 * @description ambil region-token ('sg'|'us'|'eu') dari hostname node — cocokin awalan host
 *   sebelum digit (sg2-auth → 'sg', us1-auth → 'us'). null kalau nggak ngikut konvensi.
 * @param {string} url - base-url node (https://sg2-auth.luaegis.net)
 * @returns {string | null}
 */
function node_region(url: string): string | null {

  const __m = url.match(/^https?:\/\/([a-z]+)\d/i)
  return __m ? __m[1].toLowerCase() : null

}

/**
 * @description pilih node yang dibalikin /server/sync berdasar negara client (cf-ipcountry).
 *   buang node yang lagi drained (penuh/maintenance), lalu prioritaskan relay region client.
 *   balikin relay region + node home-base (sg) sebagai cadangan — SDK race-probe dan pakai yang
 *   tercepat sehat, jadi relay mati nggak matiin regionnya. region sg dapat node sg doang;
 *   region nggak punya relay / negara nggak dikenal → semua node live (SDK race buat nemu tercepat).
 * @param {string} country - ISO alpha-2 dari cf-ipcountry ('XX' kalau nggak ada)
 * @param {readonly string[]} nodes - daftar auth node dari env
 * @param {readonly string[]} drained - node yang lagi penuh/maintenance (di-skip)
 * @returns {string[]}
 */
export function select_geo_nodes(
  country : string,
  nodes   : readonly string[],
  drained : readonly string[] = [],
): string[] {

  const __drained = new Set(drained)
  const __live    = nodes.filter(u => !__drained.has(u))
  // - semua node drained → abaikan drain biar customer tetap dapat node (better than nothing). - \\
  const __pool    = __live.length > 0 ? __live : [...nodes]
  if (__pool.length <= 1) return __pool

  const __continent = __country_continent[country?.toUpperCase()]
  if (!__continent) return __pool

  const __token    = __continent_region[__continent]
  const __regional = __pool.filter(u => node_region(u) === __token)
  if (__regional.length === 0) return __pool
  if (__token === __home_region_token) return __regional

  // - tambah node home-base (sg = origin) sebagai kandidat cadangan. >1 kandidat bikin loader     - \\
  // - race-probe /system/health dan pilih yang sehat — relay mati nggak lagi matiin satu region.   - \\
  const __home = __pool.filter(u => node_region(u) === __home_region_token)

  return [...__regional, ...__home]

}
