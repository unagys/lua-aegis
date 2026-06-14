// - theme preference cookie — shared by the server (root layout SSR seed) and the client     - \\
// - ThemeProvider. JS-readable + persistent so the dashboard renders the right palette on      - \\
// - first paint with no flash. dashboard-only: marketing + auth surfaces force their own dark.  - \\

export type theme_pref = 'light' | 'dark' | 'system'

// - follows the __atmc__ cookie convention (CLAUDE.md). intentionally NOT __flags__: that cookie - \\
// - is login-only + session-scoped, so theme there would reset on browser restart + re-login.    - \\
export const __THEME_COOKIE = '__atmc__theme'

// - 1 year, in seconds. - \\
export const __THEME_MAX_AGE = 60 * 60 * 24 * 365

const __is_prod = process.env.NODE_ENV === 'production'

/**
 * @description normalize an untrusted cookie value into a theme_pref. unknown / absent → 'system'.
 * @param {string | undefined | null} value - raw cookie value
 * @returns {theme_pref}
 */
export function parse_theme_pref(value: string | undefined | null): theme_pref {

  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system'

}

/**
 * @description resolve the cross-subdomain cookie domain. mirrors core/security/cookies.ts so the
 *   client-written theme cookie is scoped exactly like the session cookies (readable on subdomains).
 * @returns {string | undefined} domain attribute, or undefined in dev (host-only)
 */
export function theme_cookie_domain(): string | undefined {

  if (!__is_prod) return undefined
  const __override = (process.env.NEXT_PUBLIC_COOKIE_DOMAIN ?? '').trim()
  return __override || '.luaegis.net'

}
