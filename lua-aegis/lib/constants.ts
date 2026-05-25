// - lua-aegis shared constants - \\

import __allowed_executor_uas from '@/models/executor-useragent/allowed.json'
import { existsSync, readFileSync } from 'node:fs'
import { join }                     from 'node:path'

// - minimum loader version the server will accept at /v9/auth/init. written by build_loader.ts as  - \\
// - a unix-seconds timestamp. loaders baked before this value get OUTDATED_LOADER kick. fallback 0 - \\
// - means all loaders are accepted until the first build-loader run.                                 - \\
const __min_lv_path = join(process.cwd(), 'core', 'loader', '.min_loader_version')
export const __MIN_LOADER_VERSION: number = (() => {
  try {
    if (!existsSync(__min_lv_path)) return 0
    const raw = readFileSync(__min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? 0 : n
  } catch {
    return 0
  }
})()

export const __app_name    = 'Lua Aegis'
export const __app_version = '0.1.0'

// - key format — 32 mixed-case letters, no prefix (≈182 bits entropy) - \\
export const __key_pattern   = /^[a-zA-Z]{32}$/
export const __key_length    = 32
export const __key_alphabet  = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
export const __key_max_hwids = 3

// - max unclaimed keys an account can hold in `unused_keys` at any time. enforced at every    - \\
// - insert path (single generate, mass generate, import) so the table can't grow unboundedly. - \\
// - claiming a key (moves to `users`) frees one slot back; expired-but-unclaimed keys still    - \\
// - count toward the cap until they get deleted, which is intentional pressure to clean up.    - \\
export const __unused_keys_per_account_cap = 1000

// - script limits - \\
export const __script_max_size_bytes = 5 * 1024 * 1024  // - 5 MB - \\
export const __script_allowed_exts   = ['.lua', '.luau'] as const

// - token ttls (seconds) - \\
// - access token: kept long enough that the dashboard stays logged in over multi-day sessions   - \\
// - without forcing a silent refresh on every page nav. refresh token still provides the 30-day - \\
// - back-stop in case the access cookie gets cleared.                                            - \\
export const __session_ttl_s    = 4 * 24 * 3600    // - 4 days - \\
export const __refresh_ttl_s    = 30 * 24 * 3600   // - 30 days - \\
export const __device_id_ttl_s  = 365 * 24 * 3600  // - 1 year - \\
export const __loader_token_s   = 5 * 60           // - 5 min - \\

// - pagination - \\
export const __page_size_default = 20
export const __page_size_max     = 100

// - rate limit buckets - \\
export const __rl_execute        = { window_ms: 10_000, max: 5  }  // - 5 executions / 10s per-IP - \\
// - secondary buckets for /keys/check + /keys/validate. per-IP alone is bypassable by a botnet      - \\
// - rotating IPs, so we stack a per-script bucket (wide radius — catches enumeration touching one   - \\
// - script with many keys) and a per-key bucket (narrow — catches brute force on a specific key).    - \\
// - all three must pass before the controller proceeds.                                                - \\
export const __rl_execute_script = { window_ms: 10_000, max: 100 } // - 100 attempts / 10s per script (across all sources) - \\
export const __rl_execute_key    = { window_ms: 10_000, max: 20  } // - 20 attempts / 10s per key prefix (12 chars)         - \\
// - per-script bucket for /api/v9/script/<session_id>. caps script_uuid enumeration that would     - \\
// - thrash the R2 blob cache (one fetch per unique script). per-IP bucket above is bypassable by    - \\
// - rotating IPs; this bucket trips regardless of source.                                            - \\
export const __rl_script_serve   = { window_ms: 60_000, max: 120 } // - 120 fetches / min per script - \\
export const __rl_key_generate   = { window_ms: 60_000, max: 10 }  // - 10 keys / min - \\
export const __rl_api_public     = { window_ms: 60_000, max: 60 }  // - 60 req / min - \\
export const __rl_admin_invite   = { window_ms: 60_000, max: 30 }  // - 30 invite codes / min (bot) - \\
export const __rl_admin_account  = { window_ms: 60_000, max: 60 }  // - 60 account-admin ops / min (bot) - \\
export const __rl_ads_callback   = { window_ms: 10_000, max: 5  }  // - 5 callbacks / 10s per ip — protects /ads/callback - \\
export const __rl_ads_postback   = { window_ms: 10_000, max: 30 }  // - 30 postbacks / 10s per ip — Lootlabs can fire bursty - \\

// - replay protection window - \\
export const __replay_window_s = 300  // - 5 min - \\

// - heartbeat interval - \\
export const __heartbeat_interval_s = 30

// - suspicious execution threshold - \\
export const __anomaly_exec_threshold   = 100   // - executions / minute - \\
export const __anomaly_country_mismatch = true

// - auth v8 — key + session params - \\
export const __auth_key_len              = 32
export const __auth_uuid_re              = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const __auth_ak1_alpha            = '01379EGIJOQTabkl'
export const __auth_pre_session_ttl_s    = 30    // - 30s — client must call /start within TTL - \\
export const __auth_active_session_ttl_s = 90    // - 90s — heartbeat fires every 20s and extends 60s, so 90s covers first beat + buffer - \\
// - SECURITY: tightened from 60s → 10s. wider window meant longer replay opportunity for any   - \\
// - captured envelope. nonce store is the primary replay defense, but the ts window is the belt: - \\
// - clock-skew across legitimate executor clients is well under 10s.                              - \\
export const __auth_ts_tolerance_s       = 10    // - timestamp freshness ±tolerance - \\

// - rate limit buckets (auth endpoints) - \\
export const __rl_auth_init  = { window_ms: 30_000, max: 10 }  // - 10 req / 30s - \\
export const __rl_auth_start = { window_ms: 30_000, max: 20 }  // - 20 req / 30s - \\
export const __rl_heartbeat  = { window_ms: 15_000, max: 5  }  // - 5 req / 15s - \\

// - per-user execution rate limit. fires at /v9/start once the session has been auth'd and we know  - \\
// - which (user, script) is launching. 60 successful starts/min is generous for normal play (server  - \\
// - hopping, re-execs after death, alt accounts via cloned-keys) while cutting bot-driven exec loops. - \\
export const __rl_script_exec = { window_ms: 60_000, max: 60 }  // - 60 execs / min per (user, script) - \\

// - heartbeat session extension on each valid keepalive - \\
export const __hb_extend_s = 60

// - cdn preload — bootstrap TTL (3 hours) and rate limit - \\
export const __bootstrap_ttl_s = 3 * 60 * 60
export const __rl_preload      = { window_ms: 10_000, max: 20 }  // - 20 req / 10s - \\

// - loader-serve user-agent allowlist — anchored product-token regex. shared by the v4 loader-     - \\
// - serve controller (for non-browser callers) AND middleware (browser → /forbidden rewrite).      - \\
// - SECURITY: previously a string-substring match (`ua.includes('Delta')`) — any UA containing      - \\
// - the literal word "Delta" or "Volt" passed (e.g. `curl -A 'Delta'`). real executor / Roblox      - \\
// - clients emit a `Name/Version` product token, so we require a leading word boundary plus the     - \\
// - `/version` suffix. exact patterns are case-insensitive on the executor names.                    - \\
// -                                                                                                   - \\
// - SOURCE OF TRUTH for the list is models/executor-useragent/allowed.json. compile the JSON entries  - \\
// - to RegExp here so both this constant and the JSON file stay in sync without duplication. add or    - \\
// - remove executors by editing the JSON only.                                                          - \\
export const __loader_allowed_ua_meta: readonly { name: string; match: string; flags: string }[] =
  __allowed_executor_uas.patterns

export const __loader_allowed_ua_patterns: readonly RegExp[] =
  __loader_allowed_ua_meta.map(p => new RegExp(p.match, p.flags))
