import type { reward_checkpoint_row } from '@/models/db'

// - verification outcome. THREE states, not a boolean: a provider that is unreachable is not the      - \\
// - same thing as a visitor who failed the check. 'rejected' means the provider actively said no      - \\
// - (bypass / expired / already consumed). 'unavailable' means we never got a usable answer (timeout, - \\
// - non-2xx, redirect, unparseable body) — the caller must fail closed WITHOUT accusing the visitor.  - \\

export type verify_status = 'verified' | 'rejected' | 'unavailable'

export interface verify_result {
  status  : verify_status
  detail ?: string
}

// - owner-facing connection test. one row per check so the dashboard can render a flat list. - \\

export type selftest_status = 'pass' | 'warn' | 'fail'

export interface selftest_check {
  id     : string
  label  : string
  status : selftest_status
  detail : string
}

export interface selftest_result {
  ok     : boolean
  checks : selftest_check[]
}

/**
 * @description build a verify_result without repeating the object shape at every return site.
 * @param {verify_status} status
 * @param {string}        detail
 * @returns {verify_result}
 */
export function verdict(status: verify_status, detail?: string): verify_result {

  return detail ? { status, detail } : { status }

}

// - provider adapter interface — each ad-locker provider implements this twice:    - \\
// -   1. build_redirect_url: the URL we 302 the visitor to when their step is up    - \\
// -   2. verify_completion : called on /callback to confirm the visitor actually    - \\
// -      completed the ad. returns true to consume the proof and unlock the next    - \\
// -      step; false rejects with status='blocked'.                                  - \\

export interface provider_adapter {

  id: string

  /**
   * @description compute the URL we redirect the visitor to for this checkpoint
   * @param {reward_checkpoint_row}      checkpoint
   * @param {string}                     click_token  - the visitor's session token (32-hex)
   * @param {Record<string, unknown>}    config       - the provider credential config JSON
   * @returns {string}
   */
  build_redirect_url(
    checkpoint : reward_checkpoint_row,
    click_token: string,
    config     : Record<string, unknown>,
  ): string

  /**
   * @description verify the visitor actually completed the ad
   * @param {string}                     click_token   - our session token
   * @param {string}                     returned_hash - the proof string returned in the callback URL
   * @param {Record<string, unknown>}    config        - the provider credential config JSON
   * @returns {Promise<verify_result>} 'verified' consumes the hash, 'rejected' is a real failure,
   *   'unavailable' means the provider never answered — the caller must not blame the visitor.
   */
  verify_completion(
    click_token  : string,
    returned_hash: string,
    config       : Record<string, unknown>,
  ): Promise<verify_result>

  /**
   * @description optional owner-facing connection test. probes the provider with throwaway input so a
   *   bad token / drifted API contract surfaces in the dashboard instead of in visitor complaints.
   *   never mutates reward state. adapters without a testable surface omit this.
   * @param {reward_checkpoint_row}   checkpoint
   * @param {Record<string, unknown>} config
   * @returns {Promise<selftest_result>}
   */
  selftest?(
    checkpoint: reward_checkpoint_row,
    config    : Record<string, unknown>,
  ): Promise<selftest_result>

}
