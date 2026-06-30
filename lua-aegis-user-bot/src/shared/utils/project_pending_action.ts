import { randomBytes } from 'node:crypto'

// - in-memory pending-action cache for the project-picker dropdown flow. when a session command is  - \\
// -  invoked without `panel:` and the guild's logged-in account has multiple projects (each surfaced - \\
// -  through one or more bot panels), the command stashes a pending_action here and renders a select - \\
// -  menu picker. the picker handler later pops by nonce to dispatch the original action against the  - \\
// -  chosen project. records auto-expire after 10 minutes.                                             - \\
// - the cache is process-local — bot restarts drop pending picks. nonces are 8 base64url chars (48     - \\
// -  bits of entropy) so guessing is impractical even within the 10-minute window.                      - \\
// - project_names is included so the dispatcher can format result messages with the user-facing name   - \\
// -  without re-hitting the dashboard's me_projects endpoint.                                          - \\

export type pending_action_kind =
  | 'view' | 'shutdown' | 'message' | 'kill' | 'notify' | 'hwid'
  | 'whitelist' | 'mass_whitelist' | 'unwhitelist' | 'blacklist' | 'unblacklist'
  | 'bulk_key'

export interface pending_action {
  kind         : pending_action_kind
  user_id      : string                   // - target Discord user (or invoker for mass_whitelist where the role drives the action) -\\
  invoker_id   : string                   // - clicker check: only the original slash invoker may pick -\\
  project_names: Record<string, string>   // - project_uuid → project_name for the projects shown -\\
  message_text?: string                   // - message_session / notify_session payload -\\
  session_id  ?: string                   // - kill_session / notify_session payload -\\
  // - whitelist family — pre-resolved before the picker so the dispatcher doesn't refetch role members. -\\
  expire_days ?: number                   // - whitelist / mass_whitelist (omit = permanent) | blacklist (ban duration in days) -\\
  user_note   ?: string                   // - whitelist / mass_whitelist (admin-visible note)          -\\
  role_id     ?: string                   // - mass_whitelist (the source role, for result labels)       -\\
  role_name   ?: string                   // - mass_whitelist (display label)                            -\\
  member_ids  ?: string[]                 // - mass_whitelist (snapshotted at slash time so the picker doesn't refetch the guild) -\\
  ban_reason  ?: string                   // - blacklist (operator-supplied reason; max 256 chars)        -\\
  amount      ?: number                   // - bulk_key (how many keys to generate)                       -\\
}

interface __record extends pending_action {
  expires_at: number
}

const __cache  = new Map<string, __record>()
const __ttl_ms = 10 * 60 * 1000  // - 10 minutes — long enough for human deliberation -\\

/**
 * @description sweep expired entries on every access. keeps the map bounded without a periodic timer.
 * @returns {void}
 */
function __sweep(): void {

  const __now = Date.now()
  for (const [k, v] of __cache.entries()) {
    if (v.expires_at < __now) __cache.delete(k)
  }

}

/**
 * @description short, URL-safe random nonce. 8 base64url chars from 6 bytes (48 bits of entropy).
 * @returns {string}
 */
function __nonce(): string {

  return randomBytes(6).toString('base64url')

}

/**
 * @description store a pending action and return its nonce. callers embed the nonce in the picker
 *   select-menu's custom_id (`project_pick:<nonce>`); the select handler later calls
 *   pop_pending(nonce) to retrieve and remove the record before dispatching.
 * @param {pending_action} action
 * @returns {string}
 */
export function stash_pending(action: pending_action): string {

  __sweep()
  const __id = __nonce()
  __cache.set(__id, { ...action, expires_at: Date.now() + __ttl_ms })
  return __id

}

/**
 * @description retrieve and delete a pending action by nonce. returns null if missing or expired —
 *   callers should treat that as "session timed out, ask user to re-run the slash command".
 * @param {string} nonce
 * @returns {pending_action | null}
 */
export function pop_pending(nonce: string): pending_action | null {

  __sweep()
  const __r = __cache.get(nonce)
  if (!__r) return null
  __cache.delete(nonce)
  const { expires_at, ...action } = __r
  return action

}
