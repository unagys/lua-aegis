import type { NextRequest } from 'next/server'

// - map a request's edge-detected country → nearest server region. shared by every account-creation     - \\
// - path (email/password sign-up + Discord first-login) so a new account's geo-routing is consistent     - \\
// - regardless of which method created it.                                                                - \\

// !!! REGION MAP — ISO 3166-1 alpha-2 → nearest server region !!! \\
const __country_to_region: Record<string, string> = {
  ID: 'asia-id',  // - indonesia - \\
  MY: 'asia-id',  // - malaysia → asia-id - \\
  SG: 'asia-sg',  // - singapore - \\
  TH: 'asia-sg',  // - thailand - \\
  PH: 'asia-sg',  // - philippines - \\
  VN: 'asia-sg',  // - vietnam - \\
  JP: 'asia-jp',  // - japan - \\
  KR: 'asia-jp',  // - south korea - \\
  CN: 'asia-jp',  // - china - \\
  TW: 'asia-jp',  // - taiwan - \\
  HK: 'asia-jp',  // - hong kong - \\
  AU: 'ap-aus',   // - australia - \\
  NZ: 'ap-aus',   // - new zealand - \\
  US: 'us-east',  // - united states - \\
  CA: 'us-east',  // - canada - \\
  MX: 'us-east',  // - mexico - \\
  BR: 'us-east',  // - brazil - \\
  GB: 'eu-west',  // - united kingdom - \\
  DE: 'eu-west',  // - germany - \\
  FR: 'eu-west',  // - france - \\
  NL: 'eu-west',  // - netherlands - \\
  RU: 'eu-east',  // - russia - \\
  PL: 'eu-east',  // - poland - \\
  TR: 'eu-east',  // - turkey - \\
  IN: 'ap-ind',   // - india - \\
  AE: 'me-uae',   // - UAE - \\
  SA: 'me-uae',   // - saudi arabia - \\
}

/**
 * @description resolve the nearest server region from request headers (Cloudflare / Vercel / generic
 *   proxy), falling back to us-east when the country is unknown.
 * @param {NextRequest} req
 * @returns {string} region slug
 */
export function resolve_region(req: NextRequest): string {

  const country =
    req.headers.get('cf-ipcountry')          ??   // - cloudflare - \\
    req.headers.get('x-vercel-ip-country')   ??   // - vercel - \\
    req.headers.get('x-country-code')        ??   // - generic proxy - \\
    null

  if (country) {
    const region = __country_to_region[country.toUpperCase()]
    if (region) return region
  }

  return 'us-east'  // - default fallback - \\

}
