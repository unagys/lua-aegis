// - parse the bot-facing API's `expire_time` input into a unix-seconds timestamp.                  - \\
// - accepted shapes:                                                                                 - \\
// -   * unix seconds (number or numeric string ≥ 10^9, ≤ now+10y)                                    - \\
// -   * relative `+Nd` / `+Nh` / `+Nm` (days, hours, minutes from now)                               - \\
// -   * ISO 8601 datetime ("2026-12-31T00:00:00Z" or "2026-12-31")                                    - \\
// - returns `null` for "never expires" when the input is null/undefined/'permanent'/'never'.          - \\
// - returns `{ ok: false }` for unparseable / past / absurdly far-future input — caller surfaces 422. - \\

export interface parsed_expire_ok {
  ok    : true
  expire: number | null   // - unix seconds, or null = permanent -\\
}

export interface parsed_expire_err {
  ok      : false
  message : string
}

const __MIN_FUTURE_SEC = 60                       // - reject expire times less than 60s in the future -\\
const __MAX_FUTURE_SEC = 10 * 365 * 86400         // - reject expire times more than 10 years out      -\\
const __UNIX_FLOOR     = 1_000_000_000            // - any number ≥ this is treated as unix seconds    -\\

const __relative_re = /^\+(\d+)\s*([dhm])$/i      // - +30d / +12h / +90m -\\

/**
 * @description coerce a user-supplied `expire_time` into a unix-seconds timestamp or "permanent" (null).
 *   accepts numbers, numeric strings, `+Nd|h|m`, ISO datetimes, or the literal strings 'never'/'permanent'.
 * @param {string | number | null | undefined} raw
 * @returns {parsed_expire_ok | parsed_expire_err}
 */
export function parse_expire_time(raw: string | number | null | undefined): parsed_expire_ok | parsed_expire_err {

  if (raw === null || raw === undefined || raw === '') {
    return { ok: true, expire: null }
  }

  if (typeof raw === 'string') {
    const __trim = raw.trim().toLowerCase()
    if (__trim === 'never' || __trim === 'permanent' || __trim === '0') {
      return { ok: true, expire: null }
    }
  }

  const __now = Math.floor(Date.now() / 1000)

  // - relative shorthand -\\
  if (typeof raw === 'string') {
    const __m = raw.trim().match(__relative_re)
    if (__m) {
      const __n    = parseInt(__m[1], 10)
      const __unit = __m[2].toLowerCase()
      const __sec  = __unit === 'd' ? __n * 86400 : __unit === 'h' ? __n * 3600 : __n * 60
      const __exp  = __now + __sec
      return __validate_window(__exp, __now)
    }
  }

  // - numeric (unix seconds) -\\
  const __as_num = typeof raw === 'number' ? raw : Number(raw)
  if (Number.isFinite(__as_num) && __as_num >= __UNIX_FLOOR) {
    return __validate_window(Math.floor(__as_num), __now)
  }

  // - small positive number → treat as days from now (e.g., 30 → 30 days) -\\
  if (Number.isFinite(__as_num) && __as_num > 0 && __as_num < __UNIX_FLOOR) {
    return __validate_window(__now + Math.floor(__as_num) * 86400, __now)
  }

  // - ISO datetime -\\
  if (typeof raw === 'string') {
    const __ms = Date.parse(raw)
    if (!Number.isNaN(__ms)) {
      return __validate_window(Math.floor(__ms / 1000), __now)
    }
  }

  return { ok: false, message: `Could not parse expire_time: ${JSON.stringify(raw)}` }

}

/**
 * @description common bounds check for parsed expire timestamps.
 * @param {number} exp - unix seconds candidate
 * @param {number} now - unix seconds current time
 * @returns {parsed_expire_ok | parsed_expire_err}
 */
function __validate_window(exp: number, now: number): parsed_expire_ok | parsed_expire_err {

  if (exp < now + __MIN_FUTURE_SEC) {
    return { ok: false, message: 'expire_time must be at least 60 seconds in the future' }
  }
  if (exp > now + __MAX_FUTURE_SEC) {
    return { ok: false, message: 'expire_time must be within 10 years from now' }
  }
  return { ok: true, expire: exp }

}
