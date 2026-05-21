# 05 — Heartbeat & Session Lifecycle

How sessions are kept alive while a script is running, and how stale sessions are reaped.

## Heartbeat sequence

```mermaid
sequenceDiagram
  autonumber
  participant Loader as Lua Loader
  participant HB as POST /api/v8/heartbeat
  participant DB as Supabase

  loop every 20 s while script runs
    Loader->>HB: { session_id, ts, hwid }
    HB->>HB: rate-limit check (5 / 15 s per IP)
    HB->>HB: timestamp tolerance (±60 s)
    HB->>DB: session_refresh(session_id, +60 s)
    alt session row not found / expired
      HB-->>Loader: 401 SESSION_EXPIRED → loader kicks player
    else stored hwid != request hwid
      HB-->>Loader: 401 HWID_MISMATCH
    else
      HB-->>Loader: 200 { __status: 'ok', __expires_at }
    end
  end

  Note over Loader: when client stops sending HB → session.expires_at passes → next call returns 401
```

## Session state machine

```mermaid
stateDiagram-v2
  [*] --> PreAuth        : auth_init creates row<br/>(started=false, expires_at=now+30 s)
  PreAuth --> Active     : auth_start succeeds<br/>(started=true, expires_at=now+__auth_active_session_ttl_s)
  PreAuth --> [*]        : 30 s passes without /auth/start<br/>(purged by cron)
  Active --> Active      : heartbeat refresh<br/>(expires_at = now + __hb_extend_s)
  Active --> [*]         : last heartbeat + __hb_extend_s passes<br/>(row eventually purged)
```

## TTL constants

`lib/constants.ts`:

| Constant | Value | Effect |
|---|---|---|
| `__auth_pre_session_ttl_s` | 30 s | client must call `/auth/start` within 30 s of `/auth/init` |
| `__auth_active_session_ttl_s` | 90 s | initial active session TTL — long enough for first heartbeat to fire (heartbeat runs every 20 s) |
| `__hb_extend_s` | 60 s | each heartbeat extends `expires_at` to `now + 60` |
| `__auth_ts_tolerance_s` | 60 s | request `ts` must be within ±60 s of server time |

> Why 90 s for the initial active TTL? The Lua loader fires the first heartbeat within ~20 s of `/auth/start`. 90 s buffer covers slow networks. Setting it any higher (e.g. the old 600 s) caused the "10 ghost sessions" bug — sessions appeared live for 10 minutes after the player stopped because the initial TTL hadn't passed. See [03-key-lifecycle.md](03-key-lifecycle.md).

## Auto-purge cron

```mermaid
flowchart LR
  C[pg_cron job] -- "every 5 min" --> P[purge_expired_sessions()]
  P --> SQL[("DELETE FROM sessions<br/>WHERE expires_at < now()<br/>LIMIT 5000")]
```

- Migration `014_sessions_purge_cron.sql` registers the cron job.
- Batched (LIMIT 5000) so it never holds a long-running transaction.
- `core/database/dal/sessions.ts → sessions_purge_expired(limit)` is the manual-trigger equivalent.
- The auth controllers also fire opportunistic purges (`if (Math.random() < 0.02)`) so the DB stays clean even if cron misses a window.

## What "active sessions" means on the dashboard

`core/database/dal/sessions.ts → session_active_count_by_script(script_id)`:

```sql
SELECT count(*) FROM sessions
WHERE script_id = $1
  AND started   = true
  AND expires_at > extract(epoch from now())::bigint
```

This is the source of truth for the **Active Sessions** stat in the Script Detail modal. It's recomputed on every dashboard read — never denormalized — to avoid the drift bug we hit when `users.active_sessions` was a stored counter.
