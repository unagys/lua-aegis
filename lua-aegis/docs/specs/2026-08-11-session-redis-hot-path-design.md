# Session Redis Hot Path

**Status:** Approved for production rollout
**Scope:** Session reads and lease renewal only

## Goal

Remove routine Supabase traffic from HTTP heartbeat and WebSocket liveness while keeping PostgreSQL as the durable recovery and revocation authority.

## Data flow

- Session creation and activation remain synchronous PostgreSQL writes.
- An activated session is seeded into `sess:row:<session_id>`.
- Routine session reads use Redis first. A genuine cache miss or Redis outage falls back to PostgreSQL and refills Redis.
- Heartbeats atomically extend the Redis lease. They do not write PostgreSQL on every request.
- PostgreSQL receives a durable lease checkpoint when its stored expiry enters the checkpoint window.
- Revocation, deletion, binding changes, and metadata mutations remain PostgreSQL-first and invalidate Redis after the durable mutation succeeds.
- Revocation and deletion also write a bounded Redis fence so an in-flight PostgreSQL read cannot seed a stale active snapshot after the durable mutation commits.

## Lease model

- The client-visible hot lease keeps the existing heartbeat extension.
- PostgreSQL checkpoints use a 10-minute durable lease.
- Redis keeps the cached record until the durable lease, but stores the shorter hot expiry inside the record.
- An expired cached record is authoritative until its durable lease expires. This prevents a PostgreSQL fallback from reviving an abandoned session during the recovery window.
- A per-session Redis lock allows only one request to perform a checkpoint. The lock is released after a failed checkpoint and consumed after a successful checkpoint.

## Failure behavior

- Redis unavailable: use the existing PostgreSQL renewal path.
- Redis cache miss: use the existing PostgreSQL renewal path.
- PostgreSQL checkpoint unavailable: preserve the valid Redis hot lease and retry the checkpoint on a later heartbeat.
- PostgreSQL reports the row missing or revoked: invalidate Redis and terminate the session normally.
- Redis invalidation and checkpoint finalization use atomic scripts and never recreate a deleted cache row.

## Rollout

`SESSION_REDIS_HOT_PATH=off` is the default. Enable it only after tests and build gates pass. Roll back by setting the flag to `off`; no schema migration is required.

## Verification

- Contract tests cover Redis-first lookup, hot renewal, checkpoint locking, non-resurrection, and PostgreSQL fallback.
- Redis integration verifies hot expiry, durable record lifetime, checkpoint claim/finalization, and invalidation behavior.
- Package tests, no-cache typecheck, lint, loader safety, and production build must pass before rollout.
- Production rollout requires a post-deploy query-rate comparison.
