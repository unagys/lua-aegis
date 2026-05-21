-- =========================================================
-- 034_session_binding.sql
-- =========================================================
-- v9 heartbeat binding: the (ip_hash, hwid_hash, executor_label) tuple captured at
-- /v9/auth/start is enforced on every subsequent /v9/heartbeat call. mismatch =
-- 401 + force-expire + audit log. defeats portable-session attacks where a leaked
-- session_id is moved to a different machine.
--
-- bound_* are TOP-LEVEL columns (not metadata JSONB) so they're immutable from the
-- /actions endpoint which mutates metadata for kick scheduling — keeping bindings
-- separate prevents an authenticated dashboard call from accidentally clearing them.
--
-- additive, all nullable. existing v8 sessions write null and are exempt from the
-- binding check (v8 controllers don't read these columns).

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS bound_ip_hash   TEXT NULL,
  ADD COLUMN IF NOT EXISTS bound_hwid_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS bound_executor  TEXT NULL;

-- partial index: only non-null bound rows. used by audit queries that surface
-- "sessions where binding mismatch occurred" — never used in the heartbeat hot path
-- (that's a primary-key lookup by session_id).
CREATE INDEX IF NOT EXISTS idx_sessions_bound
  ON sessions (bound_ip_hash, bound_hwid_hash)
  WHERE bound_ip_hash IS NOT NULL;
