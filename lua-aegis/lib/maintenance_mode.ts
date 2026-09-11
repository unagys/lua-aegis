// - browser-only maintenance switch; backend traffic stays live. - \\

export const __maintenance_page_path            = '/maintenance'
export const __maintenance_retry_after_s         = 300
export const __maintenance_dashboard_discord_id = '1118453649727823974'

/**
 * @description report whether the browser-only Lua Aegis maintenance switch is enabled.
 * @returns {boolean}
 */
export function maintenance_enabled(): boolean {

  return process.env.MAINTENANCE_UI === 'true'

}

/**
 * @description allow the single Discord identity that may use dashboard UI during maintenance.
 * @param {unknown} discord_id - verified session JWT claim
 * @returns {boolean}
 */
export function maintenance_dashboard_allowed(discord_id: unknown): boolean {

  return typeof discord_id === 'string' && discord_id === __maintenance_dashboard_discord_id

}

/**
 * @description keep shared-host development working while requiring the exact app host in production.
 * @param {boolean} is_production
 * @param {string} subdomain - classified request host
 * @returns {boolean}
 */
export function maintenance_dashboard_host_allowed(is_production: boolean, subdomain: string): boolean {

  return !is_production || subdomain === 'main'

}
