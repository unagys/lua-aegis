// - users DB row interface — durable claimed-key registry, one row per (project_id, user_key) - \\
// - lifecycle: a row enters here when a fresh key in unused_keys is claimed (HWID first-bind) - \\
// - all numeric timestamps are unix seconds (bigint in PG); created_at/updated_at are timestamptz strings - \\

export type user_status = 'no_hwid' | 'active' | 'reset' | 'banned'

export interface user_row {

  // - identity - \\
  id              : string
  project_id      : string
  script_id       : string
  user_key        : string
  discord_id     ?: string | null
  discord_username?: string | null     // - cached at whitelist/redeem time, propagated from unused_keys on claim - \\
  discord_avatar  ?: string | null     // - CDN URL captured at whitelist/redeem time - \\

  // - hwid + status - \\
  fingerprint?: string | null            // - null when status='no_hwid' or 'reset' - \\
  status      : user_status

  // - counters - \\
  total_executions: number
  total_resets    : number

  // - distinct Roblox UserIds the user has executed under. lifetime, never trimmed by retention. - \\
  // - populated by user_track_roblox_uid() at /v8/start + /v9/start (whitelisted path).           - \\
  roblox_uids?: string[]

  // - ban (durable state, not derived) - \\
  ban_reason    ?: string | null
  ban_until     ?: number | null         // - unix seconds; null when not banned - \\
  unban_token   ?: string | null         // - 32-char token for self-unban link - \\
  banned_ip_hash?: string | null

  // - hwid reset tracking - \\
  last_reset?: number | null              // - unix seconds - \\
  // - deferred HWID-reset alert pointer: set to the just-cleared fingerprint hash at reset time,    - \\
  // - cleared by /v9/init after the next rebind fires the alert webhook. non-null = "an alert is     - \\
  // - pending for this user the next time they bind a fresh HWID."                                    - \\
  pending_reset_old_hwid?: string | null

  // - key meta - \\
  key_expire?: number | null              // - unix seconds; null = permanent - \\
  key_note  ?: string | null              // - locked at generate time - \\
  note      ?: string | null              // - admin-editable - \\

  // - freeze state: frozen_at set = key is paused (blocked at auth via status='frozen'). frozen_remaining_s - \\
  // - snapshots the seconds left at freeze time; unfreeze re-anchors key_expire = now + frozen_remaining_s.   - \\
  frozen_at         ?: number | null       // - unix seconds; null = not frozen - \\
  frozen_remaining_s?: number | null       // - seconds left at freeze; null = permanent key / not frozen - \\

  // - last-seen context (current value only, no history) - \\
  last_seen_at      ?: number | null      // - unix seconds - \\
  last_executor     ?: string | null
  last_place_id     ?: string | null
  last_login_ip_hash?: string | null

  // - rewards binding (set when key was minted by the /r/<slug> flow; null for whitelist/redeem keys) - \\
  reward_id      ?: string | null
  reward_click_id?: string | null

  // - audit - \\
  created_at: string
  updated_at: string

}

// - bot-facing slim shape returned by GET /api/v3/projects/{uuid}/users.                    - \\
// - omits HWID/IP hash fields (sensitive), unban_token (CRITICAL — self-unban capability),  - \\
// - reward linkage (low-value enumeration vector), and discord profile cache (bot resolves   - \\
// - usernames via Discord mention `<@id>` syntax, gak butuh cached profile).                  - \\
// - Dashboard `/api/v3/projects/users` pakai proj_user_entry mapping yang beda — gak kena.    - \\
// - Admin export `/users/keys/export` tetap pake user_row full karena butuh fingerprint.       - \\
export type user_row_slim = Omit<
  user_row,
  | 'fingerprint'
  | 'banned_ip_hash'
  | 'pending_reset_old_hwid'
  | 'last_login_ip_hash'
  | 'unban_token'
  | 'reward_id'
  | 'reward_click_id'
  | 'discord_username'
  | 'discord_avatar'
>

// - narrow display/macro feed: the EXACT fields the loader auth display (LGS_* macros) + the exec/   - \\
// - tamper webhooks read off a user row. returned by users_dal.user_macro_feed_by_id() so the         - \\
// - explicit .select() is compiler-enforced — a missing column becomes a TS error at the call site,   - \\
// - never a silent `undefined`. deliberately NOT used for any auth/ban/expiry decision (those read    - \\
// - the full row fresh via user_by_id). total_sessions lives in the DB (migration 073) but not in     - \\
// - user_row, so it's declared explicitly here.                                                        - \\
export interface user_macro_feed {

  id              : string
  user_key        : string
  discord_id     ?: string | null
  discord_username?: string | null
  discord_avatar  ?: string | null
  note           ?: string | null
  total_executions: number
  total_resets    : number
  total_sessions  : number
  last_executor  ?: string | null
  pending_reset_old_hwid?: string | null

}
