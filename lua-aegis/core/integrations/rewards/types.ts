import type { reward_checkpoint_row } from '@/models/db'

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
   * @returns {Promise<boolean>} true on success (consume the hash), false on bypass / expired / invalid
   */
  verify_completion(
    click_token  : string,
    returned_hash: string,
    config       : Record<string, unknown>,
  ): Promise<boolean>

}
