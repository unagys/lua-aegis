// - rewards DB row interfaces — one row per (project_id, slug) in rewards;            - \\
// - chains of checkpoints + per-owner provider credentials live in sibling tables.      - \\
// - timestamps written by Postgres triggers; surfaced here as ISO strings.              - \\

import type { reward_provider } from '@/models/idx/rewards.models'

// - 'processing' is a short-lived intermediate set by /finish's CAS guard. it blocks concurrent  - \\
// - /finish calls from both inserting a users row for the same click_token. winner flips         - \\
// - in_progress → processing → completed; loser sees 'processing' and is rejected with INVALID_STATE - \\
// - (or, if the winner has already landed, redirected to respond_with_existing).                     - \\
export type reward_click_status = 'in_progress' | 'processing' | 'completed' | 'abandoned' | 'blocked'

export type reward_blacklist_kind = 'visitor' | 'ip' | 'discord' | 'asn'

// !!! REWARDS !!! \\

export interface reward_row {

  // - identity - \\
  id          : string
  owner_id    : string
  project_id  : string
  script_id  ?: string | null                                          // - null = falls back to project's first script at issuance - \\
  name        : string
  slug        : string                                                 // - human-friendly /ad-reward/<slug> page URL piece - \\
  slug_token  : string                                                 // - opaque 32-hex for API routes /api/v3/r/<slug_token>/* - \\
  link        : string
  active      : boolean
  start_token : string

  // - settings (column suffix matches DB; mapped to reward_settings at the API boundary) - \\
  reward_duration_s      : number
  allow_extend           : boolean
  max_keys_per_day       : number
  max_hours_ceiling      : number
  allow_forget           : boolean
  block_vpn              : boolean
  block_incognito        : boolean
  block_adblock          : boolean                                    // - migration 101: opt-in, default false. gated at /start on the fingerprint adblock tell - \\
  require_dc_oauth2      : boolean
  require_discord_server : boolean
  require_server_tag     : boolean                                     // - migration 096: visitor must wear the server's Discord tag - \\
  discord_server_id      : string | null
  discord_server_invite  : string | null
  fingerprinting         : boolean
  blocked_browsers       : string[]
  blocked_countries      : string[]
  cooldown_s             : number

  created_at: string
  updated_at: string

}

// !!! PROVIDER CREDENTIALS !!! \\

export interface reward_provider_credential_row {

  id        : string
  owner_id  : string
  provider  : reward_provider
  label     : string
  config    : Record<string, unknown>
  is_active : boolean
  created_at: string
  updated_at: string

}

// !!! CHECKPOINTS !!! \\

export interface reward_checkpoint_row {

  id            : string
  reward_id     : string
  position      : number
  name          : string
  url           : string
  provider      : reward_provider
  credential_id?: string | null
  finish_token  : string
  anti_bypass   : boolean
  // - provider token entered directly on the checkpoint (e.g. Linkvertise anti_bypass_token). - \\
  // - migration 048 added the column. wins over reward_provider_credentials.config when set.   - \\
  provider_token?: string | null
  // - per-provider sub-flags (jsonb). Lootlabs: { lootlabs_advanced: boolean }. migration 050. - \\
  provider_flags?: Record<string, unknown>
  created_at    : string
  updated_at    : string

}

// !!! VISITOR FLOW !!! \\

export interface reward_click_row {

  // - identity - \\
  id              : string
  reward_id       : string
  click_token     : string

  visitor_id     ?: string | null
  ip_hash        ?: string | null
  country_code   ?: string | null
  browser        ?: string | null
  device_tab_type?: string | null

  // - defense signals (security gates evaluated at /start) - \\
  vpn_score      ?: number | null               // - IPQS fraud_score 0-100 (numeric). dashboard fraud distribution. - \\
  vpn_flagged     : boolean                     // - boolean derived from vpn_score for fast filter. - \\
  is_incognito   ?: boolean | null              // - client-computed via storage quota heuristic at /init. - \\
  turnstile_ok   ?: boolean | null              // - Cloudflare Turnstile siteverify result. - \\
  discord_user_id?: string | null

  // - anti-bypass + forensic - \\
  ua_hash        ?: string | null               // - 16-char prefix of sha256(UA|platform); sv-header-consistency probe. - \\
  hw_hash        ?: string | null               // - 32-char sha256 prefix over hardware-stable signals (excl canvas/webgl). - \\
                                                 //   used server-side to detect incognito-cycling: same hw_hash + multiple
                                                 //   visitor_ids in short window = canonical Chrome incognito signature.
  fingerprint    ?: Record<string, unknown> | null // - slim_fingerprint output: canvas_hash/audio/headless/lies/etc. - \\

  // - lifecycle - \\
  started_at  : string
  finished_at?: string | null
  abandoned_at?: string | null
  status      : reward_click_status

}

export interface reward_completion_row {

  id           : string
  click_id     : string
  checkpoint_id: string
  verified_at  : string

  // - dispute evidence + analytics (round 5 restore) - \\
  provider_hash?: string | null                              // - provider's signed proof of completion. - \\
  duration_s   ?: number | null                              // - seconds between /start and this checkpoint /callback. - \\
  raw_response ?: Record<string, unknown> | null             // - provider callback body. usually null. - \\

}

// !!! SIGNAL LOG (userscript-bypass defense) !!! \\
// - aggregate schema: one row per /ads/callback hit (NOT one per probe). row is written only      - \\
// - when at least one probe triggered OR when SIGNAL_LOG_VERBOSE=1. per-probe debug evidence in    - \\
// - verbose mode goes to console.log → server logs, NOT this table — keeps DB writes low.          - \\
// -                                                                                                  - \\
// - reward_signal_mode (hard/soft) lives in code as a probe-classification value at runtime (see    - \\
// - core/security/userscript_defense.ts). it is NOT a DB column — migration 061 removed it.          - \\

export type reward_signal_mode = 'hard' | 'soft'

export interface reward_signal_log_row {

  // - dedup key (migration 071): UNIQUE on (click_token) — exactly ONE row per click_token. callbacks - \\
  // - from later checkpoints merge into the existing row via the signal_log_upsert RPC (probe union,  - \\
  // - MAX score, OR blocked, COALESCE block_reason / checkpoint_id, AND shadow_mode).                  - \\
  id              : number
  reward_id      ?: string | null
  click_token    ?: string | null
  checkpoint_id  ?: string | null          // - first checkpoint that triggered (informational only)   - \\
  shadow_mode     : boolean                // - true only if EVERY merged callback was in shadow mode  - \\
  triggered_probes: string[]               // - UNION of probe_ids across all callbacks for this click - \\
  total_score     : number                 // - MAX soft score across callbacks; >= 0.85 = soft-block  - \\
  blocked         : boolean                // - true if ANY callback's verdict blocked                  - \\
  block_reason   ?: string | null          // - first non-null probe_id that caused a block            - \\
  created_at      : string                 // - first callback's timestamp; not overwritten on merge   - \\

}

// !!! POSTBACKS !!! \\
// - one row per provider postback (Lootlabs). idempotent via UNIQUE(provider, unique_id). - \\
// - look up by (click_id, provider) WHERE consumed_at IS NULL to find a fresh, unclaimed   - \\
// - postback at verify time.                                                                - \\

export interface reward_postback_row {

  id          : string
  owner_id    : string
  provider    : string                              // - 'Lootlabs' for now - \\
  click_id    : string                              // - our click_token (echoed via &puid=) - \\
  ip_hash    ?: string | null                       // - hash_ip() of the IP the provider sent us - \\
  unique_id   : string
  raw_query  ?: string | null
  consumed_at?: string | null
  created_at  : string

}

// !!! BLACKLIST !!! \\

export interface reward_blacklist_row {

  id        : string
  reward_id : string
  kind      : reward_blacklist_kind
  value     : string
  reason   ?: string | null
  expires_at?: string | null
  created_at: string

}
