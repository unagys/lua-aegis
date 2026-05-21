-- =========================================================
-- 037_project_banned_hwids_banned_at_ip.sql
-- =========================================================
-- two more data-only fields for admin visibility:
--   banned_at — wall-clock time the ban first fired. semantically distinct from `created_at` only
--               in that it's NEVER overwritten on upsert (ban extension via banned_hwid_add merges
--               ban_until but keeps the ORIGINAL ban time visible). admin asks "when was this player
--               first banned?" → read banned_at, not the system created_at which gets refreshed when
--               the row is bumped.
--   ip_hash   — hashed IP of the request that triggered the ban (passed from v9_tamper_kick which
--               already computes ip_hash for audit). null when the ban came in without an IP context
--               (e.g. legacy manual rows). same hash format as sessions.bound_ip_hash so admins can
--               cross-reference between tables.
--
-- nullable + additive + idempotent.

ALTER TABLE project_banned_hwids
  ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS ip_hash   TEXT        NULL;
