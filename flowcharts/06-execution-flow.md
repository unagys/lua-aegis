# 06 — Per-Execution Logging & 3-Tier Storage

What happens after a successful authentication, and how lua-aegis keeps storage bounded under heavy execution load (≥100 execs/sec).

## Tiered storage strategy

```mermaid
flowchart LR
  Exec[exec event<br/>auth_start success] --> Hot

  subgraph Hot["HOT tier — last 24h"]
    Activity[(activity)]:::hot
  end

  subgraph Warm["WARM tier — last 90 days"]
    Analytics[(analytics)]:::warm
  end

  subgraph Archive["ARCHIVE tier — beyond 90 days"]
    Monthly[(analytics_monthly)]:::archive
  end

  subgraph Counters["COUNTERS — lifetime totals"]
    Users[(users.total_executions)]:::cold
    Scripts[(scripts.total_executions)]:::cold
  end

  Hot     -. read .-> Chart24[24h Chart]
  Warm    -. read .-> Chart90[7d / 30d / 90d Chart, breakdowns]
  Archive -. read .-> AllTime[All-time totals]
  Counters -. O1 read .-> TotalStat[Total Executions stat]

  Warm   -- "rollup-analytics-monthly cron<br/>daily 03:00 UTC" --> Archive

  classDef hot     fill:#ef4444,color:#fff,stroke:#dc2626
  classDef warm    fill:#f59e0b,color:#fff,stroke:#d97706
  classDef archive fill:#8b5cf6,color:#fff,stroke:#7c3aed
  classDef cold    fill:#3b82f6,color:#fff,stroke:#2563eb
```

| Tier | Table | Retention | Read pattern | Write pattern |
|---|---|---|---|---|
| **Hot** | `activity` | 24h (pg_cron `purge-old-activity` hourly) | latest N rows for activity feed; live 24h chart | INSERT per exec |
| **Warm** | `analytics` | 90 days (pg_cron `rollup-analytics-monthly` daily) | `SELECT WHERE day BETWEEN…` for 7d/30d/90d charts + JSON breakdowns | RPC UPSERT per exec; JSONB capped at top-100 keys |
| **Archive** | `analytics_monthly` | unbounded but tiny (rows = `projects × months`; no JSONB blobs) | summed for all-time totals | bulk INSERT once/day from cron |
| **Counters** | `scripts.total_executions`, `users.total_executions` | lifetime | O(1) read for stat widgets | RPC INCREMENT per exec |

At 100 execs/sec, steady-state activity rows: ≈ 8.6M (24h × 86400 × 100). Disk ≈ 4 GB. Without retention this would be 3.15 B rows/year. Analytics warm tier capped at ≈ `projects × 90` rows (each ≤ ~10 KB after top-100 cap on JSONB). Archive tier rows are < 100 bytes each.

## Per-execution sequence

```mermaid
sequenceDiagram
  autonumber
  participant Auth as v8.auth_start.controller
  participant Logger as activity.activity_log_event
  participant SB as Supabase
  participant RPC as analytics_increment(...)
  participant Counter as user_increment_total_executions(uuid)

  Auth->>Logger: activity_log_event(project, script, user_id, hwid, place, executor, region, ...)
  Logger->>SB: INSERT INTO activity (HOT tier; rotates 24h)<br/>fire-and-forget via Promise.resolve(builder).then()
  Logger->>RPC: analytics_increment (WARM tier; daily rollup)
  RPC->>SB: atomic UPSERT into analytics

  Auth->>Counter: user_increment_total_executions(user_id) RPC
  Counter->>SB: UPDATE users SET total_executions += 1, last_seen_at = now()<br/>(COLD tier; lifetime counter)
```

## Why three writes per exec, not one

| Write | Table | Purpose | Read by |
|---|---|---|---|
| **activity row** | `activity` | hot 24h event log; powers activity feed + 24h chart | dashboard activity feed, 24h chart |
| **analytics rollup** | `analytics` | warm daily aggregates with JSON sub-rollups (script/place/region/device/executor) | 7d/30d chart, breakdowns |
| **users counter** | `users.total_executions` | cold lifetime total per claimed user | per-user counter row in dashboard |
| **scripts counter** | `scripts.total_executions` | cold lifetime total per script (FFA + whitelisted) | `Total Executions` stat in Script Detail modal — O(1) read |

All four are best-effort and never block the auth response.

`scripts.total_executions` is the source of truth for the Total Executions stat. It's bumped via `script_increment_total_executions(uuid)` RPC on every successful exec, so FFA-mode scripts (which have no users row) are also counted. `users.total_executions` is only for per-user displays.

## The fire-and-forget bug we fixed

Before:
```ts
void __sb.from('activity').insert({...})   // ❌ never sends — supabase-js builders are lazy
```

After:
```ts
const __ins = __sb.from('activity').insert({...})
void Promise.resolve(__ins).then(res => {
  if (res.error) console.log('[ - ACTIVITY - ] insert failed:', res.error.message)
})                                         // ✅ .then() materializes the request
```

`@supabase/postgrest-js` query builders implement `PromiseLike` and only dispatch the network call when `.then()` fires. The `void` operator alone discards the builder without ever calling `.then`.

## Schema constraint

Migration `009_split_sessions_lock_activity.sql` locks `activity.kind`:
```sql
ALTER TABLE activity ADD CONSTRAINT activity_kind_check CHECK (kind = 'exec');
```

Activity is exec-only. Sessions, heartbeats, auth events live elsewhere (`sessions` table, `audit_log` console, etc.).

## Atomic analytics_increment

Defined in `migration 012_analytics_increment_fn.sql`. Fires a single SQL statement that:
- UPSERTs the `(project_id, day)` row.
- Increments `execs_total` and conditionally `execs_ffa`.
- Merges the script/place/region/device/executor JSON counts via `jsonb_set + coalesce`.

Atomic = no read-modify-write race even under concurrent execs.

## Cleanup

- `activity` rows are deleted hourly via the `purge-old-activity` pg_cron job (`migration 017_activity_hygiene.sql`). Rows older than 24 h are removed in batches of 50 000 to keep transactions short.
- `analytics` rows are kept indefinitely (one row per project per day → tiny — for 1000 projects × 5 years that's ~1.8M rows).
- `users.total_executions` is a per-row counter; rows are deleted only when the user is removed from the project.

If you ever need to audit per-exec history beyond 24 h, the analytics rollup gives you daily aggregates by script/place/region/device/executor — that's the warm tier's purpose.

## Capacity model at 100 exec/sec

| Metric | Value |
|---|---|
| activity inserts per day | 8.64 M |
| activity rows in steady state | 8.64 M (24-hour window) |
| activity disk in steady state | ~4 GB |
| analytics rows added per day | up to (active_projects) |
| users counter writes per day | 8.64 M (RPC; same row updated repeatedly) |
| Total Executions stat read | O(claimed users for the script) — milliseconds even for popular scripts |
| Activity feed read | O(N) on `(script_id, created_at desc)` index — fast |
