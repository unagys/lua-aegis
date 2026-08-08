// - lua-aegis shared constants - \\

import __allowed_executor_uas from '@/models/executor-useragent/allowed.json'

export const __app_name    = 'Lua Aegis'
export const __app_version = '0.1.0'

// - the single Discord id allowed into the operator-only exec-fingerprint logs (page + WS + API). - \\
export const __OPERATOR_DISCORD_ID = '1118453649727823974'

// - key format — 32 mixed-case alphanumeric, no prefix (≈190 bits entropy).             - \\
// - validator pattern is intentionally wider than the canonical generator alphabet so     - \\
// - historical ad-reward rows (charset included digits) keep passing SDK / loader checks.  - \\
// - new keys use __key_alphabet (letters only) — see core/integrations/rewards/key_gen.ts.   - \\
export const __key_pattern   = /^[a-zA-Z0-9]{32}$/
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
// - /keys/check per-IP: mobile CGNAT puts many players behind one IP, and the SDK's home_base       - \\
// - fallback doubles hits into the same bucket; 5/10s caused widespread false check failures (429). - \\
// - endpoint is read-only + signed + latency-floored, and the per-script/per-key buckets above       - \\
// - still gate enumeration, so a looser per-IP bucket is safe.                                        - \\
export const __rl_key_check      = { window_ms: 10_000, max: 30  } // - 30 checks / 10s per-IP (CGNAT-tolerant) - \\
export const __rl_key_generate   = { window_ms: 60_000, max: 10 }  // - 10 keys / min - \\
export const __rl_ver_restore    = { window_ms: 60_000, max: 10 }  // - 10 version restores / min per-IP - \\
export const __rl_api_public     = { window_ms: 60_000, max: 60 }  // - 60 req / min - \\
// - coarse per-IP DB-flood guard for the developer REST API (64-hex token) path only. the real     - \\
// - throttle is the per-account / per-plan limit (Pro 60/s, Pro+ 120/s, Max none); this just bounds  - \\
// - junk-token floods before they hit the token-hash lookup. ceiling sits above Pro+ (120/s) so a    - \\
// - legit client is never capped here. Max is effectively unlimited (no per-plan cap above this).    - \\
export const __rl_api_dev_ip     = { window_ms: 1_000, max: 200 }  // - 200 req / s per ip (dev API DB guard) - \\
export const __rl_admin_invite   = { window_ms: 60_000, max: 30 }  // - 30 invite codes / min (bot) - \\
export const __rl_admin_account  = { window_ms: 60_000, max: 60 }  // - 60 account-admin ops / min (bot) - \\
export const __rl_ads_callback   = { window_ms: 10_000, max: 5  }  // - 5 callbacks / 10s per ip — protects /ads/callback - \\
export const __rl_ads_postback   = { window_ms: 10_000, max: 30 }  // - 30 postbacks / 10s per ip — Lootlabs can fire bursty - \\
// - owner-triggered provider connection test. each run makes an outbound call to a third party, so   - \\
// - the ceiling is deliberately low: it exists to stop the button from being used as an SSRF-ish      - \\
// - request amplifier, not to inconvenience an owner debugging their setup.                            - \\
export const __rl_reward_selftest = { window_ms: 60_000, max: 10 }  // - 10 provider self-tests / min per ip - \\

// - reward public funnel (/b, /i, /s, /f). these four ran with NO rate limit at all, which is what   - \\
// - made a reused session token cheap to scale. ceilings sit far above a real visitor: a human loads  - \\
// - the landing page once and starts one flow, while a farm needs volume to be worth running.         - \\
// - NOTE: the limiter is in-memory per process (see core/security/rateLimit.ts). with one PM2 process - \\
// - these are the real numbers; if the app is ever scaled to N instances the effective ceiling is     - \\
// - N× these values until the limiter moves to Redis.                                                  - \\
export const __rl_rwd_bootstrap  = { window_ms: 60_000,    max: 20 }  // - 20 bootstraps / min per ip - \\
export const __rl_rwd_init       = { window_ms: 60_000,    max: 30 }  // - 30 inits / min per ip - \\
export const __rl_rwd_start      = { window_ms: 60_000,    max: 10 }  // - 10 starts / min per ip - \\
export const __rl_rwd_finish     = { window_ms: 60_000,    max: 10 }  // - 10 finishes / min per ip - \\
// - one attestation per checkpoint hop, so the ceiling tracks the checkpoint chain length rather - \\
// - than the flow count. generous enough for a long chain, tight enough to stop a spray.          - \\
export const __rl_rwd_attest     = { window_ms: 60_000,    max: 40 }  // - 40 attestations / min per ip - \\
// - the farm-hostile one: keyed on the SERVER-DERIVED network prefix + reward, so rotating cookies,   - \\
// - visitor ids or fingerprints does not move the bucket. only changing network does.                  - \\
export const __rl_rwd_start_pfx  = { window_ms: 3_600_000, max: 20 }  // - 20 starts / hour per ip-prefix + reward - \\

// - link-unlocker / "bypass" services. a visitor routes a provider locker URL through one of these  - \\
// - to resolve our STATIC /ads/callback destination and skip the ad entirely (e.g. izen.lol). a       - \\
// - callback whose Referer host is one of these is 100%-confidence bypass — zero legit traffic ever    - \\
// - originates here — so the sv-provider-origin probe hard-blocks it. owner-extensible: append hosts   - \\
// - as new unlockers surface. matched case-insensitively, exact OR as a parent domain of the ref host. - \\
export const __bypass_referer_hosts: readonly string[] = [
  'izen.lol',
  'bypass.city',
  'bypass.vip',
  'bypass.bot.nu',
]

// - per-provider legit redirect domains for the SHADOW provider-origin allowlist (sv-provider-origin   - \\
// - Tier-2). a real completion's final hop is a cross-site redirect FROM the provider, so its Referer   - \\
// - host is one of these. keyed by the reward_provider union value (e.g. 'Lockr.so'). a provider with   - \\
// - NO entry here is never Tier-2-flagged (can't validate → never block). SEED VALUES ARE UNCONFIRMED:  - \\
// - run SIGNAL_LOG_VERBOSE=1, watch the ref_host logged on passing trust-redirect callbacks, confirm     - \\
// - the real domains, THEN flip REWARDS_PROVIDER_REFERER_ENFORCE=1. until that env flag is set this map   - \\
// - is log-only and cannot false-block anyone. matched case-insensitively, exact OR parent domain.        - \\
export const __provider_referer_allow: Readonly<Record<string, readonly string[]>> = {
  'Lockr.so': ['lockr.so', 'lockr.net'],
  // - the GPL shorteners (Shrtfly / ShortJambo / Cuty.io / ShrinkEarn) are deliberately ABSENT.       - \\
  // - their apex domain is where the locker lives, not necessarily where the FINAL hop is issued from: - \\
  // - the last redirect often comes from a rotating ad-network host, so an apex-only allowlist rejects  - \\
  // - honest completions. a provider with no entry here is never flagged, which is the correct posture  - \\
  // - until real ref_host values are read off SIGNAL_LOG_VERBOSE traffic.                               - \\
}

// - per-provider locker-link host allowlist, enforced when an owner SAVES a checkpoint.                - \\
// -                                                                                                    - \\
// - without this, the provider field is a label and nothing more: an owner (or anyone who reaches an     - \\
// - owner session) could pick 'Lockr.so' and point the checkpoint at a url that redirects straight to    - \\
// - our own /ads/callback. the visitor would then satisfy a "locker" without a locker existing, and       - \\
// - because the trust-redirect providers have no completion api there would be nothing downstream to     - \\
// - contradict it. binding the saved url to the provider's real domains removes that whole class.         - \\
// -                                                                                                       - \\
// - a provider with NO entry here is not host-checked. matching is case-insensitive and accepts           - \\
// - subdomains, because every one of these providers serves lockers from per-campaign subdomains.         - \\
export const __provider_link_hosts: Readonly<Record<string, readonly string[]>> = {
  'Linkvertise': ['linkvertise.com', 'linkvertise.net', 'link-to.net', 'up-to-down.net', 'direct-link.net'],
  'Work.ink'   : ['work.ink', 'workink.net'],
  'Lootlabs'   : ['lootlabs.gg', 'loot-links.com', 'loot-link.com', 'lootdest.com', 'lootdest.org', 'links-loot.com'],
  'Lockr.so'   : ['lockr.so', 'lockr.net'],
  'Shrtfly'    : ['shrtfly.com', 'stfly.biz', 'stfly.vip', 'shrtslug.biz', 'stly.link', 'stfly.cc', 'shrtlk.click', 'srtslug.biz'],
  'ShortJambo' : ['shortjambo.com'],
  'Cuty.io'    : ['cuty.io'],
  'ShrinkEarn' : ['shrinkearn.com', 'tpi.li'],
}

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
export const __auth_active_session_ttl_s = 150   // - /start → first-beat window. covers a slow/retried first heartbeat under load before __hb_extend_s takes over - \\
// - SECURITY: tightened from 60s → 10s. wider window meant longer replay opportunity for any   - \\
// - captured envelope. nonce store is the primary replay defense, but the ts window is the belt: - \\
// - clock-skew across legitimate executor clients is well under 10s.                              - \\
export const __auth_ts_tolerance_s       = 10    // - timestamp freshness ±tolerance - \\

// - unified per-IP rate limit for every loader-facing endpoint: bootstrap fetch, luaegisinit /        - \\
// - _ui.message fetch, /server/sync, /api/v9/{init,start,heartbeat,pl,script_serve/*}. one number     - \\
// - across the board so client tuning is predictable. 600/min = 10/s headroom. shared egress is the    - \\
// - real constraint here: Roblox game servers NAT every player behind one datacenter IP, and each       - \\
// - new session bursts ~6 hits (loader + luaegisinit + _ui.message + init + start + script_serve).    - \\
// - at 120/min the old cap a busy server with ~20 concurrent starts could trip; 600/min covers ~100   - \\
// - concurrent starts/min plus sustained heartbeats while still cutting brute throughput cold.         - \\
// - defensive per-key + per-script buckets STAY (separate layer protecting against credential brute-   - \\
// - force vs throughput throttle).                                                                       - \\
export const __rl_loader = { window_ms: 60_000, max: 600 }
// - DEPRECATED: per-endpoint per-IP limits replaced by __rl_loader. kept as exports for backward      - \\
// - compatibility with anything that still imports them; remove once all callers migrate.              - \\
export const __rl_auth_init  = __rl_loader
export const __rl_auth_start = __rl_loader
export const __rl_heartbeat  = __rl_loader

// - heartbeat session extension on each valid keepalive. 360s (6min) of slack so a running session    - \\
// - doesn't lapse server-side while the loader is still trying to reach us. heartbeat fires every ~20s, - \\
// - so steady-state TTL stays far ahead; this only governs how long a session survives WITHOUT a beat. - \\
// -                                                                                                      - \\
// - why 360 and not 180: the old window only accounted for the HTTP heartbeat's own retry math. it       - \\
// - ignored the WS→HTTP fallback gap. WS is the primary transport on most executors and suppresses the   - \\
// - HTTP beat entirely. when a WS socket SILENTLY degrades, the worst-case runway from the last good     - \\
// - server-side WS tick refresh is: last-tick age (~25s) + loader silence watchdog (~60s) + first HTTP   - \\
// - beat (~30s) + HTTP retry budget (3 × (interval 30s + cool-off 30s) ≈ 180s) ≈ ~295s. that exceeds     - \\
// - 180s, so the loader's final retry reached the server only to find the row already expired → the      - \\
// - server returned session_not_found and kicked a session whose script was STILL running. 360s clears   - \\
// - that whole window with margin. trade-off: a genuinely-dead session lingers "active" on the dashboard - \\
// - a bit longer (clean exits still delete instantly via the WS sessionkill frame), which is acceptable. - \\
export const __hb_extend_s = 360

// - heartbeat PG-write throttle threshold. when SESSION_REFRESH_THROTTLE=on, session_refresh skips the - \\
// - per-beat PG `expires_at` write while the row is still more than this many seconds from expiry,       - \\
// - bumping only the Redis TTL. PG is rewritten once headroom drops below this, so PG stays > now+thresh - \\
// - while the session beats → the pg_cron purge (expires_at < now) can never delete a live row. must be  - \\
// - comfortably larger than heartbeat_interval × a few retries so transient write failures don't lapse.  - \\
export const __hb_pg_write_threshold_s = 180

// - heartbeat nonce is NOT strictly single-use: Roblox's HTTP layer (and Cloudflare) retries a      - \\
// - timed-out GET with the SAME token, so the retry carries the same nonce. single-use turned that   - \\
// - benign retry into a 'nonce_replay' → instant "Connection Lost" false-kick. allow up to 6 uses    - \\
// - per nonce to absorb realistic retry storms while still bounding replay. heartbeat-only: replaying - \\
// - a beat just refreshes TTL / drains toasts — init/start/proxy stay strictly single-use.            - \\
export const __heartbeat_nonce_max_uses = 6

// - cdn preload — bootstrap TTL (3 hours). per-IP rate limit uses __rl_loader (120/min unified) - \\
export const __bootstrap_ttl_s = 3 * 60 * 60
export const __rl_preload      = __rl_loader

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
