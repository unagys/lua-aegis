-- =========================================================
-- 035_project_banned_hwids.sql
-- =========================================================
-- project-scoped HWID blacklist. covers two cases the existing users.user_ban can't:
--   1. FFA executions (no users row) — ban needs a HWID-keyed bucket
--   2. defense in depth on whitelisted bans — even if user record gets compromised, the HWID stays
--      blocked at /v9/init before key resolution
--
-- v9.auth_init checks this table BEFORE resolve_key. v9_tamper_kick writes to this table on every
-- tamper detection regardless of user type. ban_until = NULL means permanent; non-null = unix
-- seconds expiry (used for loader-side tamper reports which carry shorter TTLs).
--
-- additive, idempotent. requires backup before applying (per CLAUDE.md). safe to re-run.

CREATE TABLE IF NOT EXISTS project_banned_hwids (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  hwid_hash  TEXT        NOT NULL,
  ban_reason TEXT        NULL,
  ban_until  BIGINT      NULL,                 -- - unix seconds; NULL = permanent       - \\
  source     TEXT        NOT NULL,             -- - 'tamper_1'..'tamper_5' | 'manual'    - \\
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(project_id, hwid_hash)
);

ALTER TABLE project_banned_hwids ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_project_banned_hwids" ON project_banned_hwids FOR ALL USING (false);

-- - partial index keeps the index small (excludes manually-cleared rows). active-ban check at - \\
-- - runtime adds `ban_until IS NULL OR ban_until > now_unix` to the WHERE clause.              - \\
CREATE INDEX IF NOT EXISTS idx_project_banned_hwids_lookup
  ON project_banned_hwids (project_id, hwid_hash)
  WHERE ban_until IS NULL OR ban_until > 0;
