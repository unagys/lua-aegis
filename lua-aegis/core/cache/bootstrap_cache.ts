interface bootstrap_cache_entry {
  src       : string
  expires_at: number
  node_key  : string
}

export const __bootstrap_cache_ttl_ms = 5 * 60 * 1000
const __bootstrap_cache_limit = 256
const __bootstrap_cache       = new Map<string, bootstrap_cache_entry>()

function __cache_key(script_id: string, country: string): string {

  return `${script_id}|${country}`

}

/**
 * @description read a valid loader bootstrap from this process cache.
 * @param {string} script_id
 * @param {string} country
 * @param {string} node_key
 * @param {number} now_ms
 * @returns {string | null}
 */
export function bootstrap_cache_get(
  script_id: string,
  country  : string,
  node_key : string,
  now_ms   : number,
): string | null {

  const __cached = __bootstrap_cache.get(__cache_key(script_id, country))
  if (!__cached || __cached.node_key !== node_key || now_ms >= __cached.expires_at) return null
  return __cached.src

}

/**
 * @description store a loader bootstrap in this process cache.
 * @param {string} script_id
 * @param {string} country
 * @param {string} node_key
 * @param {string} src
 * @param {number} now_ms
 * @returns {void}
 */
export function bootstrap_cache_set(
  script_id: string,
  country  : string,
  node_key : string,
  src      : string,
  now_ms   : number,
): void {

  if (__bootstrap_cache.size >= __bootstrap_cache_limit) {
    const __oldest = __bootstrap_cache.keys().next().value
    if (__oldest !== undefined) __bootstrap_cache.delete(__oldest)
  }
  __bootstrap_cache.set(__cache_key(script_id, country), {
    src,
    expires_at: now_ms + __bootstrap_cache_ttl_ms,
    node_key,
  })

}

/**
 * @description drop every country variant of a script bootstrap from this process cache.
 * @param {string} script_id
 * @returns {void}
 */
export function invalidate_bootstrap_cache(script_id: string): void {

  for (const __key of __bootstrap_cache.keys()) {
    if (__key.startsWith(`${script_id}|`)) __bootstrap_cache.delete(__key)
  }

}
