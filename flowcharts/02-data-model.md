# 02 — Data Model

ER diagram of the production schema after migration 015. All numeric timestamps are unix seconds (`bigint`); creation audit is `timestamptz`.

## Schema

```mermaid
erDiagram
  accounts ||--o{ projects        : owns
  projects ||--o{ scripts         : contains
  projects ||--o{ unused_keys     : holds
  projects ||--o{ users           : whitelists
  projects ||--o{ sessions        : runtime
  projects ||--o{ activity        : logs
  projects ||--o{ analytics         : rolls_up
  projects ||--o{ analytics_monthly : archives
  scripts  ||--o{ unused_keys     : binds
  scripts  ||--o{ users           : binds
  scripts  ||--o{ sessions        : runs
  scripts  ||--o{ activity        : logs
  users    ||--o{ activity        : "may_link"
  users    ||--o{ sessions        : "active_in"

  accounts {
    uuid id PK
    text discord_id UK
    text email
    timestamptz created_at
  }

  projects {
    uuid id PK
    uuid owner_id FK
    text name
    text description
    jsonb settings
    timestamptz created_at
  }

  scripts {
    uuid id PK
    uuid project_id FK
    text name
    text version
    boolean ffa_mode
    boolean dev_consoles
    boolean fast_mode
    boolean heartbeat
    boolean script_enabled
    bigint total_executions "lifetime exec counter, FFA + whitelisted"
  }

  unused_keys {
    text key PK
    uuid project_id FK
    uuid script_id FK
    text key_note
    bigint key_expire "null = permanent"
    uuid owner_id FK
    timestamptz created_at
  }

  users {
    uuid id PK
    uuid project_id FK
    uuid script_id FK
    text user_key
    text discord_id
    text fingerprint "HWID hash; null = no_hwid"
    text status "no_hwid|active|reset|banned"
    bigint total_executions
    int total_resets
    text ban_reason
    bigint ban_until
    text unban_token
    text banned_ip_hash
    bigint last_reset
    bigint key_expire
    text key_note
    text note
    bigint last_seen_at
    text last_executor
    text last_place_id
    text last_login_ip_hash
    timestamptz created_at
    timestamptz updated_at
  }

  sessions {
    text session_id PK
    uuid project_id FK
    uuid script_id FK
    uuid user_id FK
    text key_value
    text hwid_hash
    text ip_hash
    text place_id
    boolean started
    bigint expires_at
    int executions
    timestamptz created_at
  }

  activity {
    bigserial id PK
    text kind "always 'exec' (CHECK)"
    uuid project_id FK
    uuid script_id FK
    uuid user_id FK
    text hwid_hash
    text ip_hash
    text place_id
    text executor
    text region
    text device
    jsonb metadata
    timestamptz created_at "rolling 24h retention via pg_cron"
  }

  analytics {
    uuid project_id FK
    date day
    bigint exec_count
    bigint ffa_count
    bigint unique_users
    jsonb by_script "top 100 only"
    jsonb by_place "top 100 only"
    jsonb by_region "top 100 only"
    jsonb by_device "top 100 only"
    jsonb by_executor "top 100 only"
    timestamptz updated_at "rolled into analytics_monthly after 90d"
  }

  analytics_monthly {
    uuid project_id FK
    date year_month "first day of month, e.g. 2026-04-01"
    bigint exec_count
    bigint ffa_count
    bigint unique_users
    timestamptz archived_at "compacted from analytics; no jsonb breakdowns"
  }
```

## Key invariants

- **`unused_keys.key`** is globally unique (PK).
- **`users` (project_id, user_key)** is unique → one row per claimed key per project.
- **`users` (project_id, fingerprint)** is unique *when fingerprint is non-null* → one HWID per project.
- **`sessions.session_id`** is a UUID; rows are short-lived (TTL via `expires_at`).
- **`activity.kind`** is locked to `'exec'` only (CHECK constraint, migration 009). Append-only.
- **`analytics`** is incremented atomically via the `analytics_increment(...)` Postgres function (migration 012). Never read-modify-write.

## Counter sources of truth (3-tier strategy)

| Counter | Source of truth | Tier | How it updates |
|---|---|---|---|
| `users.total_executions` | per-claimed-user atomic counter | COLD (lifetime) | RPC `user_increment_total_executions(uuid)` on each successful exec |
| `users.total_resets` | per-user atomic counter | COLD (lifetime) | bumped in HWID-reset DAL function |
| `users.last_seen_at` | per-user timestamp | COLD (lifetime) | updated on exec via the same RPC |
| `scripts.total_executions` | per-script atomic counter (FFA + whitelisted) | COLD (lifetime) | RPC `script_increment_total_executions(uuid)` on every exec |
| `analytics` daily rollups | `analytics` table | WARM (forever, tiny: rows = `projects × days`) | RPC `analytics_increment(...)` on every exec |
| activity feed (recent execs) | `activity` rows | HOT (24h, pg_cron purges hourly) | INSERT per exec |
| **Total Executions per script (Script Detail stat)** | `scripts.total_executions` | COLD | O(1) read; counts FFA + whitelisted execs |
| **Active Sessions per script** | `sessions` count | LIVE | `WHERE started=true AND expires_at > now()` |
| **Execution Chart (24h)** | `activity` aggregated by hour | HOT | grouped read |
| **Execution Chart (7d/30d)** | `analytics.execs_total` per day | WARM | direct read |

**Why three tiers and not one big append-only table?**
At 100 exec/sec a single-tier `activity` table would grow to 3 B rows/year. Hot-tier rotation + cold-tier counters keeps disk usage flat (~4 GB steady state) while preserving every dashboard feature.
