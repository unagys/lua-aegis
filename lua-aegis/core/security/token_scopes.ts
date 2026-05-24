// - per-token scope enforcement for developer_api_tokens. each token row has an `access` array  - \\
// - drawn from { 'admin' | 'update_script' | 'read_only' | 'delete' }. a request is allowed iff  - \\
// - AT LEAST ONE of the token's scopes covers the (method, path) combination — scope semantics    - \\
// - are additive (union), not restrictive. admin is the wildcard.                                  - \\
// -                                                                                                   - \\
// - scope definitions:                                                                                 - \\
// -   admin          → all methods, all paths. wildcard.                                                - \\
// -   read_only      → GET only, all paths. no side-effects.                                            - \\
// -   delete         → DELETE only, all paths.                                                          - \\
// -   update_script  → PUT/PATCH on /api/v3/projects/{uuid}/scripts/* only. tight scope for CI tools.   - \\
// -                                                                                                     - \\
// - bot-internal traffic (login_key Bearer + valid X-Aegis-Bot-Secret) is EXEMPT from scope checks      - \\
// - in apiKeyAuth.ts — the bot is trusted with full admin equivalence.                                  - \\

export type token_access = 'admin' | 'update_script' | 'read_only' | 'delete'

const __read_methods    = new Set(['GET', 'HEAD'])
const __delete_methods  = new Set(['DELETE'])
const __update_methods  = new Set(['PUT', 'PATCH'])
const __update_path_re  = /^\/api\/v3\/projects\/[^/]+\/scripts(\/|$)/

/**
 * @description check whether one of the token's scopes allows the given (method, path).
 *   admin shortcuts; otherwise tries each scope until one matches. unknown / empty scope list
 *   denies (no implicit-allow).
 * @param {token_access[]} scopes - the access[] array on the developer_api_tokens row
 * @param {string}         method - HTTP verb, upper-case (GET/POST/PUT/PATCH/DELETE)
 * @param {string}         path   - request pathname (no query string)
 * @returns {boolean} true = allowed, false = scope-denied
 */
export function token_scope_allows(scopes: readonly token_access[], method: string, path: string): boolean {

  if (!Array.isArray(scopes) || scopes.length === 0) return false
  const __m = method.toUpperCase()

  for (const s of scopes) {

    if (s === 'admin')                                                    return true
    if (s === 'read_only'     && __read_methods.has(__m))                 return true
    if (s === 'delete'        && __delete_methods.has(__m))               return true
    if (s === 'update_script' && __update_methods.has(__m) && __update_path_re.test(path)) return true

  }
  return false

}
