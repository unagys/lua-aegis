# Ad Reward System Architecture — lua-aegis

> Status: production state after Round 8 (migrations 058 → 067 + Redis nonces + sessions cache + reward read cache + script cache + cap-counter cache)
> Last updated: post Round 8 ship

## Goals (north star)

Three pillars setiap decision dievaluasi:

1. **🛡️ AMAN** — 8/8 anti-bypass probes active, multi-layer defense, dispute evidence ready
2. **📚 LENGKAP** — forensic + analytics + dispute data captured (full information density)
3. **💾 HEMAT** — bounded storage via retention + cache offload + smart compression (no info loss)

## High-level flow

```
visitor  →  /r/<slug>           page renders (Turnstile + bootstrap)
          → /api/v3/r/<slug>/init     fingerprint stash di cookie (no DB write)
          → /api/v3/r/<slug>/bootstrap encrypted policy blob
          → /api/v3/r/<slug>/start     create reward_clicks row + gates
          → /api/v3/r/<slug>/step/:n   redirect ke provider link
              ↓ visitor watches Linkvertise / Lootlabs / Work.ink / Demo ad
              ↓ provider redirects back to /ads/callback/:start_token/:finish_token?...
          → /ads/callback         run 8 anti-bypass probes, write reward_signal_log if triggered
          → /api/v3/r/<slug>/step/:n+1  next checkpoint
              ↓ repeat for N checkpoints
          → /api/v3/r/<slug>/finish    issue key (users row dengan reward_id), update click status='completed'
visitor receives reward key
```

## Database schema overview

9 tables prefixed `reward_*` + integration dengan `users` table:

| table | purpose | retention |
|---|---|---|
| `rewards` | reward configuration (settings, providers, blocked countries, etc.) | permanent (owner-managed) |
| `reward_checkpoints` | per-reward checkpoint chain (1:N from rewards) | permanent (config) |
| `reward_provider_credentials` | owner's API tokens for ad providers (Linkvertise, Lootlabs, etc.) | permanent (config) |
| `reward_clicks` | per-visitor session execution state | **differential**: abandoned 2d, completed 7d, blocked 30d |
| `reward_completions` | per-checkpoint completion record (1-3 rows per click) | **CASCADE** with reward_clicks |
| `reward_signal_log` | anti-bypass audit log (aggregate, 1 row per /callback only when triggered) | 14 days |
| `reward_postbacks` | async provider callbacks (Lootlabs primarily) | 90 days |
| `reward_blacklist` | per-reward manual ban list (visitor / IP / discord / ASN) | indefinite (manual + expiry-based purge) |
| `reward_analytics_daily` | nightly pre-aggregated stats (top regions, browsers, VPN, etc.) | permanent (small) |
| `users` (reward keys subset) | issued reward keys (rows where `reward_id IS NOT NULL`) | **7 days post key_expire** |

## Per-row column inventory

### `reward_clicks` (Round 5 schema)

```
identity:
  id                  uuid PK
  reward_id           uuid FK
  click_token         text (unique, 32 hex)
  visitor_id          text? (32-hex short identity from fingerprint hash)
  ip_hash             text?
  country_code        text? (cf-ipcountry)
  browser             text? (normalized: Chrome / Firefox / ...)
  device_tab_type     text? (mobile / desktop)
  discord_user_id     text?

defense signals:
  vpn_score           int?  (IPQS fraud_score 0-100; fraud distribution analytics)
  vpn_flagged         bool  (derived boolean for fast filter)
  is_incognito        bool? (client-computed via storage quota heuristic)
  turnstile_ok        bool? (Cloudflare Turnstile siteverify result)

anti-bypass + forensic:
  ua_hash             text? (16-hex prefix of sha256(`${ua}|${platform}`); sv-header-consistency probe)
  fingerprint         jsonb? (slim_fingerprint output — canvas/audio/headless/lies/etc.)

lifecycle:
  started_at          timestamptz
  finished_at         timestamptz?
  abandoned_at        timestamptz?
  status              text (in_progress | completed | blocked | abandoned)
```

### `reward_completions` (Round 5 schema)

```
id              uuid PK
click_id        uuid FK to reward_clicks(id) ON DELETE CASCADE
checkpoint_id   uuid FK to reward_checkpoints(id) ON DELETE CASCADE
verified_at     timestamptz

dispute evidence + analytics:
  provider_hash text? (provider's signed proof; Linkvertise hash, Lootlabs token, etc.)
  duration_s    int?  (seconds between /start and this checkpoint /callback; analytics)
  raw_response  jsonb? (provider callback body; usually null until per-provider wiring)

UNIQUE (click_id, checkpoint_id) — idempotent on refresh
```

### `reward_signal_log` (Round 7 schema — aggregate per (click, checkpoint))

```
id              bigserial PK
reward_id       uuid FK
click_token     text? (matches reward_clicks.click_token, no FK)
checkpoint_id   uuid? FK (round 7 — dedup key)
shadow_mode     bool (was the click evaluated under shadow vs enforce mode)
triggered_probes text[] (probe_ids that fired this callback)
total_score     real (aggregated soft score; >= 0.85 = soft-block)
blocked         bool (final decision; false in shadow even if score crossed)
block_reason    text? (probe_id that caused the block; null when not blocked)
created_at      timestamptz

indexes:
  idx_reward_signal_log_reward_created (reward_id, created_at desc)
  idx_reward_signal_log_blocked (reward_id, created_at desc) where blocked = true
  reward_signal_log_click_checkpoint_uniq UNIQUE (click_token, checkpoint_id) -- round 7 dedup
```

**Dedup semantics (round 7)**: 1 row per (click_token, checkpoint_id). Visitor refreshing `/callback` URL or provider retrying webhook = idempotent — `signal_log_insert_one` swallows SQLSTATE 23505 unique_violation silently. Without this, every retry inflated row count for the same callback evaluation.

### `users` (reward keys — `reward_id IS NOT NULL`)

Slim writes via [`user_create_from_reward`](../core/database/dal/users.ts):
```
populated:        project_id, script_id, user_key, status='no_hwid', key_expire,
                  key_note='Ad Reward', reward_id, reward_click_id, discord_id,
                  discord_username, discord_avatar, created_at, updated_at
NOT populated:    fingerprint, hwid, last_executor, last_place_id, last_login_ip_hash,
                  ban_*, banned_ip_hash, roblox_uids, total_executions, total_resets (defaults to 0)
per-row size:     ~300 B (vs ~1.27 KB for full whitelist row)
```

## Anti-bypass defense (8 probes)

All 8 probes run di [`evaluate_signals()`](../core/security/userscript_defense.ts) at `/ads/callback`. Each probe is either `hard` (any trigger → block) or `soft` (contributes score; aggregate ≥ 0.85 → block). Per-probe evidence aggregated into 1 `reward_signal_log` row.

| # | probe | mode | what it checks |
|---|---|---|---|
| 1 | `sv-hmac` | hard | callback URL HMAC matches expected (start_token + finish_token signed) |
| 2 | `sv-ip-binding` | hard | request IP matches /start IP (hashed) |
| 3 | `sv-vis-binding` | soft | visitor_id matches stored value (fingerprint identity continuity) |
| 4 | `sv-session-window` | hard | flow time in [4s, 30min] (too fast or too slow = bot/abandoned) |
| 5 | `sv-time-min` | hard | time on provider >= 2s (instant callback = bypass tool) |
| 6 | `sv-replay` | hard | reward_completions UNIQUE(click_id, checkpoint_id) catches re-submission |
| 7 | `sv-completion-idempotency` | hard | atomic write detects double-callback race |
| 8 | `sv-header-consistency` | hard | `ua_hash` at /start == sha256(UA + platform) at /callback |

**Shadow mode** (default for new rewards): all 8 probes evaluated + logged, but block decision returns false. Allows owner to review false-positive rate before flipping to enforce.

**Verbose mode** (`SIGNAL_LOG_VERBOSE=1` env): per-probe debug evidence emitted via `console.log` → server logs (PM2/journalctl). NOT written to DB — keeps signal_log compact.

## Retention strategy (HEMAT pillar)

All retention via [pg_cron](https://github.com/citusdata/pg_cron). Schedule:

```
*/5  * * * *   reward-janitor              flip stale in_progress (>70m) → abandoned
30 0 * * *     reward-signal-log-purge     delete signal_log > 14 days old
45 0 * * *     reward-clicks-purge         differential: abandoned 2d / completed 7d / blocked 30d
50 0 * * *     reward-postbacks-purge      delete postbacks > 90 days old
55 0 * * *     reward-blacklist-purge      delete expired-only (expires_at < now())
5  1 * * *     reward-users-purge          delete users WHERE reward_id IS NOT NULL AND key_expire < now() - 7d
15 0 * * *     analytics-rollup            nightly rollup to reward_analytics_daily
```

Strategy notes:
- **Differential retention** on reward_clicks bikin storage match data value: abandoned rows die fast (low forensic value), blocked rows live longest (audit/dispute evidence).
- **CASCADE** dari reward_clicks → reward_completions = auto-cleanup tanpa kedua cron.
- **7-day post-expiry** untuk reward users matches Luarmor pattern (dispute window) + bounded growth.
- **Aggregate signal_log** = 1 row per /callback only when triggered (~15-20% of clicks) vs N rows per probe.

## Redis cache layer (write reduction)

Self-hosted Redis di KVM2 (or `REDIS_URL` env). Foundation di [`core/cache/redis.ts`](../core/cache/redis.ts), graceful degradation when unset.

Active migrations:
- **Auth nonces** ([`core/security/nonce_store.ts`](../core/security/nonce_store.ts)): all 4 scopes (`init`, `start`, `heartbeat`, `preload`) flow ke Redis SETNX EX. PG `auth_nonces` fallback aktif kalau Redis down.
  - **99%+ PG write reduction**: 423 nonce inserts/hari testing → 0 post-migration.

- **Sessions row cache + heartbeat TTL refresh** (round 6, P0.2): ([`core/cache/session_cache.ts`](../core/cache/session_cache.ts))
  - Cache key: `sess:row:<session_id>` → full `session_row` JSON, TTL = session lifetime.
  - Heartbeat path: `session_refresh` tries `EXPIRE sess:row:<id>` (atomic TTL refresh on cached row). On hit: returns cached row + bumped `expires_at`, ZERO PG roundtrip.
  - PG fallback path: original `UPDATE sessions SET expires_at` runs when cache miss / Redis down, then seeds Redis for the next heartbeat.
  - Invalidation: `session_force_expire`, `session_delete_by_id`, `session_set_metadata`, `session_set_binding` all DEL the cache. `session_start` eagerly seeds.
  - **95%+ heartbeat egress reduction**: per-heartbeat 5 KB egress drops to 0 (Redis-only) on cache hit.
  - At 10K concurrent script-exec: ~20K sessions UPDATEs/min → ~few per min (only on cache misses / mutations).

Pipeline future:
- **HWID ban set**: load `project_banned_hwids` ke Redis SADD per project, sub-ms SISMEMBER on every /auth_init.
- **Rate limiter shared state**: currently in-memory per-process. Multi-instance ready when migrated.
- **Reward-side cache**: rewards config + checkpoints + blacklist set di Redis (~50% reward egress reduction at 100K visitors/day).

## Provider integration

4 active providers + 1 dev-only:

| provider | adapter pattern | anti-bypass mechanism |
|---|---|---|
| **Linkvertise** | redirect + callback hash | provider API token validation |
| **Work.ink** | redirect + callback token | provider API token |
| **Lootlabs** | redirect + postback (async) | `reward_postbacks` table with idempotency (UNIQUE provider, unique_id) |
| **Demo** | direct redirect | none (dev/testing only) |

Hidden from dropdown (stubs, unconditionally fail verify): Shrtfly, ShrinkEarn, Rinku.pro, Lockr.so, BstShrt. Legacy rows in DB still resolve via registry.

## Cost projection

Per-row size at 100K visitors/day:

| table | per-row | rows steady-state | storage |
|---|---|---|---|
| reward_clicks | ~400 B (with all defense + forensic cols) | 780K (differential retention) | **310 MB** |
| reward_completions | ~150 B | 2M (CASCADE) | **300 MB** |
| reward_signal_log | ~150 B (aggregate) | 210K (14d) | **32 MB** |
| reward users (slim, 7d purge) | ~300 B | 640K | **190 MB** |
| sessions / activity / others | — | TTL-bounded | ~200 MB |
| whitelist users (500K cap) | ~1.27 KB | 500K | ~635 MB |
| **TOTAL @ 100K visitors/day** | — | — | **~1.7 GB** |

Headroom in Supabase Pro 8 GB tier: ~6.3 GB (78% available).

Bill projection:

| traffic | Hostinger KVM | Supabase | total/mo |
|---|---|---|---|
| 1-10K/day | $5-10 | $25 Pro | $30-36 |
| 100K/day | $10 KVM2 | $25 Pro | **$36** |
| 500K/day | $20 KVM4 | $25 Pro + $5 egress | **$51** |

## Migration history (reward subsystem)

```
045  reward subsystem initial schema
046  reward_completions table
047  reward_blacklist table
048  reward_checkpoint provider_token
049  reward_postbacks table
050  reward_checkpoint provider_flags
051  reward_signal_log (per-probe schema)
052  reward_analytics_daily + rollup_reward_analytics_daily()
053  users reward_scope partial indexes
055  reward rollup dedup visitors
056  users drop reward unique (multi-key per visitor)
057  reward_clicks fingerprint jsonb + GIN
058  drop reward_clicks_fingerprint_gin (round 1 cleanup)
059  pg_cron purges for signal_log + clicks
060  round 2: differential retention + drop unused indexes + postbacks/blacklist purges
061  reward_signal_log aggregate schema (1 row per /callback)
062  drop "dead" columns (REVERTED in 063)
063  RESTORE columns with smart compression (ua_hash instead of user_agent raw)
064  reward-users-purge cron (7d post key_expire)
065  drop 8 unused indexes (sessions/scripts/unused_keys/etc.) + script_outbound_messages purge cron
066  signal_log dedup: ADD checkpoint_id column + UNIQUE(click_token, checkpoint_id) partial index
067  composite indexes: (users.reward_id, discord_id) + (reward_clicks.reward_id, visitor_id)
```

## Round 8 summary (most recent)

| change | impact |
|---|---|
| `session_get` Redis-first cache ([sessions.ts](../core/database/dal/sessions.ts)) | server.ts WS 25s tick + every session lookup now sub-ms; ~2-4 GB/mo egress saved at 10K concurrent |
| Merged duplicate `users_active_for_reward` calls at /start | -50% users-table reads per visitor flow |
| Migration 067 — composite indexes on `(reward_id, discord_id)` + `(reward_id, visitor_id)` | direct B-tree seeks for cap-counter queries; ~10× faster at scale |
| Script cache ([script_cache.ts](../core/cache/script_cache.ts)) + 7 invalidation sites in [projects.ts](../core/database/dal/projects.ts) | `script_by_id` hot read on every /auth_init + /script_serve Redis-cached 1h TTL; ~6 GB/mo egress saved |
| `users_active_for_reward` cap-counter cache (60s TTL) | invalidated on user_create_from_reward / user_renew_for_reward / user_extend_expire; ~18 GB/mo egress saved at 100K visitors/day |

## Round 7 summary

| change | impact |
|---|---|
| Reward read cache layer ([`core/cache/reward_cache.ts`](../core/cache/reward_cache.ts)) | ~45% reward egress reduction at scale |
| `rewards`, `reward_checkpoints`, `reward_blacklist`, `reward_provider_credentials` DALs all Redis-cached with TTL + invalidation | hot reads at /bootstrap, /start (×2 + 3× blacklist), /step, /callback all served sub-ms from Redis |
| Migration 066 + DAL idempotency | signal_log dedup — visitor refreshing /callback or provider retrying webhook = 1 row, not N |
| Cache invalidation hooked into all mutation paths (insert/update/delete/reorder/activate) | cache coherence preserved on owner edits |

## Round 6 summary

| change | impact |
|---|---|
| Drop 8 unused indexes (non-users) | ~120 kB freed + write amp gone on sessions/scripts hot tables |
| `script_outbound_messages` purge cron (every 15 min) | Bounds outbound message table; prevents session-death orphans |
| Session row cache in Redis ([`core/cache/session_cache.ts`](../core/cache/session_cache.ts)) | 95% heartbeat PG egress reduction at scale |
| `sessions_dal.session_refresh` Redis-first with PG fallback | Heartbeat = sub-ms Redis EXPIRE instead of PG UPDATE |
| Invalidation on session_force_expire / delete / metadata / binding mutations | Cache coherence preserved |

## Operational runbook

### Verifying Redis is active (nonces + sessions cache)

```bash
redis-cli KEYS "nonce:*"   | head      # should show live nonces (init/start/heartbeat/preload)
redis-cli KEYS "sess:row:*" | head     # should show cached session rows (after round 6)
redis-cli INFO stats | grep instantaneous_ops_per_sec
```

PG `auth_nonces` should have ZERO new inserts after Redis is configured.

PG `sessions` UPDATE rate should drop dramatically after the first heartbeat per session (first heartbeat seeds the cache; subsequent ones hit Redis only):
```sql
-- before/after compare
select n_tup_upd, n_tup_ins from pg_stat_user_tables where relname = 'sessions';
```

### Pulling reward subsystem size

```sql
select
  relname,
  reltuples::bigint as approx_rows,
  pg_size_pretty(pg_total_relation_size(c.oid)) as total_size
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'reward%'
order by pg_total_relation_size(c.oid) desc;
```

### Triggering manual purge

All pg_cron jobs also expose HTTP endpoint fallbacks (manual trigger):
```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  https://your-domain.com/api/cron/reward-clicks-purge?days=7
```

### Tuning probe thresholds

1. Set `SIGNAL_LOG_VERBOSE=1` in env, restart server
2. Let 1-2 weeks of traffic accumulate in server logs
3. Grep logs for probe-specific scores: `pm2 logs | grep "probe=sv-time-min"`
4. Adjust constants in [`core/security/userscript_defense.ts`](../core/security/userscript_defense.ts) (`__soft_block_threshold`, `__session_min_ms`, etc.)
5. Unset `SIGNAL_LOG_VERBOSE`, restart

### Dispute resolution workflow

Visitor complaint "I completed but didn't get a key":

```sql
-- 1. find the click
select id, started_at, status, country_code, browser, ip_hash
from reward_clicks
where discord_user_id = '<user>' and reward_id = '<reward>'
order by started_at desc limit 5;

-- 2. completion record per checkpoint
select checkpoint_id, verified_at, provider_hash, duration_s
from reward_completions
where click_id = '<click_id>'
order by verified_at;

-- 3. anti-bypass log
select shadow_mode, triggered_probes, total_score, blocked, block_reason, created_at
from reward_signal_log
where click_token = '<click_token>';

-- 4. cross-ref Lootlabs postback if relevant
select created_at, unique_id, consumed_at, raw_query
from reward_postbacks
where click_id = '<click_token>';
```

## What's NEXT (future improvements)

| effort | impact | description |
|---|---|---|
| P0.2 Redis sessions heartbeat | 95% PG UPDATE reduction at scale | Migrate session.expires_at refresh to Redis TTL |
| Per-probe analytics dashboard | UX | Build per-reward chart showing trigger rates per probe |
| Provider performance widget | UX | Completion rate per provider (uses restored `duration_s`) |
| Fraud distribution widget | UX | `vpn_score` histogram + geographic heatmap |
| Client-side anti-bypass SDK | Security depth | 10 client probes (canvas tamper, devtools detect, etc.) — v1.2 roadmap |
| Implement 5 stub providers | Coverage | Shrtfly, ShrinkEarn, Rinku.pro, Lockr.so, BstShrt require per-provider API research |
| Partition reward_clicks by month | At 500K+/day | DROP PARTITION beats DELETE on VACUUM I/O |

## Reference

- Anti-bypass design doc: [/learned/planned/06-anti-bypass.md](../learned/planned/06-anti-bypass.md)
- Round 1-5 PR archive: migrations 058-064
- Luarmor comparison: similar callback/postback model, but their session-bound key storage = our `reward-users-purge` cron equivalent.
