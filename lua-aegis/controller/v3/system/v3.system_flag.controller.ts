import { NextRequest, NextResponse } from 'next/server'
import * as middleware                from '@core/security/requestGuard'
import * as rate_limit                from '@core/security/rateLimit'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'

// - GET /api/init_/country — comprehensive ISO 3166-1 alpha-2 country list with flag + name.    - \\
// - data is static (changes when ISO publishes a new code, rare) so the response is identical    - \\
// - for every caller. served behind the dashboard auth gate via middleware, but the underlying    - \\
// - data is non-sensitive.                                                                        - \\
// -                                                                                                - \\
// - flag emoji is generated programmatically from the alpha-2 code via regional-indicator code     - \\
// - points (U+1F1E6..U+1F1FF). every officially-assigned alpha-2 has a flag — no hand-maintained   - \\
// - emoji table needed.                                                                            - \\
// - country name comes from Intl.DisplayNames('en', { type: 'region' }) — Node 13+ ships this      - \\
// - built-in, no extra dep.                                                                         - \\

// - canonical alpha-2 list. mirrors the keys of region_map's __alpha2_to_numeric so the dashboard - \\
// - map + the flag-fetch list stay in sync (a country present in one but not the other would     - \\
// - render with a missing flag, or paint without being clickable).                                 - \\
const __ISO_ALPHA2: readonly string[] = [
  'AF','AL','AQ','DZ','AS','AD','AO','AG','AZ','AR','AU','AT','BS','BH','BD','AM',
  'BB','BE','BM','BT','BO','BA','BW','BV','BR','BZ','IO','SB','VG','BN','BG','MM',
  'BI','BY','KH','CM','CA','CV','KY','CF','LK','TD','CL','CN','TW','CX','CC','CO',
  'KM','YT','CG','CD','CK','CR','HR','CU','CY','CZ','BJ','DK','DM','DO','EC','SV',
  'GQ','ET','ER','EE','FO','FK','GS','FJ','FI','AX','FR','GF','PF','TF','DJ','GA',
  'GE','GM','PS','DE','GH','GI','KI','GR','GL','GD','GP','GU','GT','GN','GY','HT',
  'HM','VA','HN','HK','HU','IS','IN','ID','IR','IQ','IE','IM','IL','IT','CI','JM',
  'JP','KZ','JO','KE','KP','KR','KW','KG','LA','LB','LS','LV','LR','LY','LI','LT',
  'LU','MO','MG','MW','MY','MV','ML','MT','MQ','MR','MU','MX','MC','MN','MD','ME',
  'MS','MA','MZ','OM','NA','NR','NP','NL','CW','AW','SX','BQ','NC','VU','NZ','NI',
  'NE','NG','NU','NF','NO','MP','UM','FM','MH','PW','PK','PA','PG','PY','PE','PH',
  'PN','PL','PT','GW','TL','PR','QA','RE','RO','RU','RW','BL','SH','KN','AI','LC',
  'MF','PM','VC','SM','ST','SA','SN','RS','SC','SL','SG','SK','VN','SI','SO','ZA',
  'ZW','ES','SS','SD','EH','SR','SJ','SZ','SE','CH','SY','TJ','TH','TG','TK','TO',
  'TT','AE','TN','TR','TM','TC','TV','UG','UA','MK','EG','GB','GG','JE','US','BF',
  'UY','UZ','VE','WF','WS','YE','ZM',
]

// - regional-indicator code points for A..Z start at U+1F1E6. mapping each ASCII letter A-Z to   - \\
// - its regional-indicator counterpart, then joining two of them, produces the canonical flag    - \\
// - emoji for that ISO 3166-1 alpha-2 code.                                                       - \\
const __REGIONAL_INDICATOR_A = 0x1F1E6
const __ASCII_A              = 'A'.charCodeAt(0)

function __code_to_flag(code: string): string {

  if (code.length !== 2) return ''
  const c0 = code.charCodeAt(0) - __ASCII_A
  const c1 = code.charCodeAt(1) - __ASCII_A
  if (c0 < 0 || c0 > 25 || c1 < 0 || c1 > 25) return ''
  return String.fromCodePoint(__REGIONAL_INDICATOR_A + c0, __REGIONAL_INDICATOR_A + c1)

}

// - Intl.DisplayNames is built into Node 13+ and every modern browser. one instance reused for   - \\
// - every code below. fallback to the bare alpha-2 if a code somehow has no display name.         - \\
const __display_names = new Intl.DisplayNames(['en'], { type: 'region' })

export interface system_flag_entry {

  code: string
  name: string
  flag: string

}

// - precomputed at module load · the list is static so doing this once amortises across every    - \\
// - request without an LRU cache.                                                                  - \\
const __FLAGS: readonly system_flag_entry[] = __ISO_ALPHA2
  .map(code => ({
    code,
    name: __display_names.of(code) ?? code,
    flag: __code_to_flag(code),
  }))
  .sort((a, b) => a.name.localeCompare(b.name))

/**
 * @description GET /api/init_/country — returns the full ISO 3166-1 alpha-2 country list with
 *   each country's flag emoji + English display name. used by the rewards dashboard's Top Region
 *   map to resolve flag + name for any visitor's country code, beyond the curated 53-entry list
 *   that powers the country-block dropdown.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { flags: system_flag_entry[] } | 429
 */
export async function handle_system_flag(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`system_flag:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ flags: __FLAGS }), { headers: hdrs })

}
