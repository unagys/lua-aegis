-- =========================================================
-- 032_auth_nonces.sql
-- =========================================================
-- DB-backed nonce store for the v9 auth protocol. replaces the in-memory Map in
-- core/security/requestGuard.ts which is per-process and lets a multi-instance
-- deploy be replayed across instances within the 60s timestamp tolerance window.
--
-- usage: insert (nonce, scope, expires_at). PK conflict = nonce already consumed.
-- the controller treats a conflict as an authentication failure (replay attempt).
--
-- additive, idempotent. safe to re-run.

CREATE TABLE IF NOT EXISTS auth_nonces (
  nonce       TEXT        PRIMARY KEY,
  -- scope namespaces a nonce so the same value isn't shared across endpoints by accident.
  -- 'init' | 'start' | 'heartbeat' | 'preload' (one bucket per v9 endpoint).
  scope       TEXT        NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);

ALTER TABLE auth_nonces ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_auth_nonces" ON auth_nonces FOR ALL USING (false);

-- index on expires_at — the purge cron (033) sweeps by this column. PK already covers
-- lookups by nonce so we don't need a second index there.
CREATE INDEX IF NOT EXISTS idx_auth_nonces_expires
  ON auth_nonces (expires_at);
