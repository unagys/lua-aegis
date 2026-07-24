import type { key_status } from '@/models/idx/licensing.models'

// - whitelist auth API types (v8) - \\

export type whitelist_status =
  | 'ok'
  | 'key_invalid'
  | 'key_expired'
  | 'key_banned'
  | 'hwid_mismatch'
  | 'token_invalid'
  | 'script_invalid'

export interface whitelist_init_response {
  __status          : whitelist_status
  __session_token   : string          // - XOR-encoded pre-auth session ID (30s TTL) - \\
  __hwid            : string          // - hashed executor fingerprint - \\
  __key_label       : string
  __key_status      : key_status
  __key_expire      : number | null   // - unix seconds, null = never - \\
  __total_executions: number
  __script_name     : string
  __script_version  : string
  __expires_at      : number          // - session pre-auth TTL, unix seconds - \\
  __server_time     : number          // - authoritative unix timestamp from server - \\
  __dev_consoles    : boolean         // - when false: loader prints verbose debug output - \\
  __fast_mode       : boolean         // - fast mode flag — exposed for debug display - \\
  __heartbeat       : boolean         // - heartbeat enabled flag — exposed for debug display - \\
  __region          : string          // - ISO 3166-1 alpha-2 country code from server IP detection - \\
  __discord_id      : string          // - Discord snowflake from users.discord_id, '' if not linked - \\
  __discord_username: string          // - Discord display name, 'Unknown' if not linked - \\
  // - LGS_* macro feeds — added to back loader macros that previously read undefined fields. - \\
  // -   __user_note         → LGS_Keynote / LGS_UserNote          (users.note, '' for FFA)    - \\
  // -   __is_whitelisted    → LGS_PREMIUM / LGS_IsUserPremium     (true for resolved=users)   - \\
  // -   __total_sessions    → LGS_TotalSessions                   (users.total_sessions ctr)  - \\
  // -   __script_executions → LGS_ScriptExecutions                (scripts.total_executions)  - \\
  __user_note        : string          // - admin-editable note from users.note; '' if none / FFA  - \\
  __is_whitelisted   : boolean         // - true when key resolved from users table, false for FFA - \\
  __total_sessions   : number          // - per-user session counter; 0 for FFA (no user_id)       - \\
  __script_executions: number          // - per-script execution counter from scripts table        - \\
  __testing_mode    ?: boolean         // - operator testing-mode: when true the loader streams verbose flow to /api/v9/tlog - \\
  __daily_debug     ?: boolean         // - prod daily-debug: when true the loader fires one post-handoff /api/v9/dbg beacon - \\
}

export interface whitelist_start_response {
  __status    : 'ok'
  __session_id: string   // - raw session UUID (for subsequent heartbeats) - \\
  __executions: number
  __expires_at: number
}

export interface heartbeat_response {
  __status    : 'ok'
  __expires_at: number     // - updated TTL after refresh - \\
  __messages ?: string[]   // - toast messages enqueued by bot /message_session; loader displays each via SetCore('SendNotification') - \\
}
