// - single source of truth for the dashboard JWT session claim shape. minted at sign-in (email +     - \\
// - password / login key), Discord login, and credential changes; re-checked by middleware + /auth/me. - \\
// - keeping the shape (and the `secured` predicate) in ONE place stops the four mint sites from         - \\
// - silently drifting when a claim is added or the predicate changes.                                   - \\

import { resolve_avatar_url } from '@/lib/account_avatar'

export interface session_claim_input {
  sub           : string
  discord_id    : string | null
  username      : string
  handle        : string | null
  email         : string | null
  avatar        : string | null
  // - migration 109: uploaded custom avatar (relative app path) or null. collapsed with `avatar` +     - \\
  // - discord_id into the single resolved `avatar_url` claim the client renders (see resolve_avatar_url). - \\
  custom_avatar_url: string | null
  role          : string
  exp_unix      : number
  provider      : string
  // - has_password + email_verified collapse to the `secured` claim. callers pass the raw signals so   - \\
  // - the predicate lives here, not at each site (closes the password_set vs password_hash divergence). - \\
  has_password  : boolean
  email_verified: boolean
  cred_epoch    : number
}

/**
 * @description the `secured` predicate, in ONE place so the mint sites AND /auth/me / me-credentials
 *   never drift. an account is secured (full read/write) when it has a recoverable login: a verified
 *   email + password, OR a linked Discord (Discord is a first-class login; email/password stays
 *   optional, for recovery). only an account with NEITHER is browse-only (middleware read-only softener).
 * @param {boolean}        has_password
 * @param {boolean}        email_verified
 * @param {string | null}  discord_id
 * @returns {boolean}
 */
export function is_account_secured(has_password: boolean, email_verified: boolean, discord_id: string | null): boolean {

  return (has_password && email_verified === true) || !!discord_id

}

/**
 * @description build the canonical access/refresh JWT payload from the account's current state.
 *   `secured` = see is_account_secured — drives the middleware read-only softener.
 * @param {session_claim_input} input
 * @returns {Record<string, unknown>} the JWT payload (excluding jose-managed iat/exp/token_type)
 */
export function build_session_claims(input: session_claim_input): Record<string, unknown> {

  return {
    sub       : input.sub,
    discord_id: input.discord_id,
    username  : input.username,
    handle    : input.handle,
    email     : input.email,
    avatar    : input.avatar,
    // - resolved, ready-to-render avatar url: custom upload → discord cdn → deterministic default     - \\
    // - template. always a string, so render sites read user.avatar_url without rebuilding any url.   - \\
    avatar_url: resolve_avatar_url({
      account_id       : input.sub,
      avatar           : input.avatar,
      discord_id       : input.discord_id,
      custom_avatar_url: input.custom_avatar_url,
    }),
    role      : input.role,
    exp_unix  : input.exp_unix,
    provider  : input.provider,
    secured   : is_account_secured(input.has_password, input.email_verified, input.discord_id),
    cred_epoch: input.cred_epoch,
  }

}
