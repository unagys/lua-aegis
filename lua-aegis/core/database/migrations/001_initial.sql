-- lua-aegis — initial schema migration
-- run this once against your Supabase project via the SQL editor or CLI:
--   supabase db push   (if using local dev + supabase CLI)
-- or paste into: Supabase Dashboard → SQL Editor → Run

-- =========================================================
-- extensions
-- =========================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =========================================================
-- accounts
-- =========================================================

CREATE TABLE IF NOT EXISTS accounts (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  discord_id       TEXT        UNIQUE NOT NULL,
  username         TEXT        NOT NULL,
  handle           TEXT,
  email            TEXT,
  avatar           TEXT,
  plan             TEXT        NOT NULL DEFAULT 'free'
                               CHECK (plan IN ('free', 'basic', 'pro', 'enterprise')),
  api_key          TEXT        UNIQUE,
  server_region    TEXT        NOT NULL DEFAULT 'us-east',
  reg_date_unix    BIGINT      NOT NULL,
  expiry_date_unix BIGINT      NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
-- - service_role bypasses RLS automatically in Supabase - \\
-- - deny all direct anon/authenticated access (everything goes through API routes) - \\
CREATE POLICY "deny_all_accounts" ON accounts FOR ALL USING (false);

-- =========================================================
-- invite_codes
-- =========================================================

CREATE TABLE IF NOT EXISTS invite_codes (
  uuid        UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  invite_code TEXT    UNIQUE NOT NULL,
  used        BOOLEAN NOT NULL DEFAULT false,
  used_by     UUID    REFERENCES accounts(id) ON DELETE SET NULL,
  created_at  BIGINT  NOT NULL,          -- unix timestamp
  plan_type   INT     NOT NULL,          -- 1 = starter, 2 = pro, 3 = business
  created_by  TEXT    NOT NULL           -- discord id
);

ALTER TABLE invite_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_invite_codes" ON invite_codes FOR ALL USING (false);

-- =========================================================
-- projects
-- =========================================================

CREATE TABLE IF NOT EXISTS projects (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID        NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  description TEXT,
  settings    JSONB       NOT NULL DEFAULT
                          '{"instance_limit":10,"rbx_account_limit":10,"hwid_reset_cd_h":24,"allow_hwid_reset":true,"allow_hwid_cloned_keys":false,"hwidless":false,"exec_logs_wh":null,"alert_logs_wh":null,"deploy_logs_wh":null}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_projects" ON projects FOR ALL USING (false);

-- =========================================================
-- scripts
-- =========================================================

CREATE TABLE IF NOT EXISTS scripts (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT        NOT NULL,
  version         TEXT        NOT NULL DEFAULT '0001',
  status          TEXT        NOT NULL DEFAULT 'active'
                              CHECK (status IN ('active', 'inactive', 'draft')),
  ffa_mode        BOOL        NOT NULL DEFAULT false,
  dev_consoles    BOOL        NOT NULL DEFAULT false,
  heartbeat       BOOL        NOT NULL DEFAULT true,
  fast_mode       BOOL        NOT NULL DEFAULT false,
  auto_sec_update BOOL        NOT NULL DEFAULT false,
  file_path       TEXT,
  file_size_bytes BIGINT,
  checksum        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE scripts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_scripts" ON scripts FOR ALL USING (false);

-- =========================================================
-- license_keys
-- =========================================================

CREATE TABLE IF NOT EXISTS license_keys (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  key_value   TEXT        UNIQUE NOT NULL,
  label       TEXT        NOT NULL,
  project_id  UUID        NOT NULL REFERENCES projects(id)  ON DELETE CASCADE,
  script_id   UUID        NOT NULL REFERENCES scripts(id)   ON DELETE CASCADE,
  owner_id    UUID        REFERENCES accounts(id)           ON DELETE SET NULL,
  status      TEXT        NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'expired', 'banned', 'paused')),
  hwid        TEXT,
  hwid_limit  INT         NOT NULL DEFAULT 3,
  executions  INT         NOT NULL DEFAULT 0,
  note        TEXT,
  expires_at  TIMESTAMPTZ,
  created_by  UUID        REFERENCES accounts(id)           ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE license_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_license_keys" ON license_keys FOR ALL USING (false);

-- =========================================================
-- hwid_entries
-- =========================================================

CREATE TABLE IF NOT EXISTS hwid_entries (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id     UUID        NOT NULL REFERENCES license_keys(id) ON DELETE CASCADE,
  hwid_hash  TEXT        NOT NULL,
  ip_hash    TEXT,
  label      TEXT,
  status     TEXT        NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'banned')),
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (key_id, hwid_hash)
);

ALTER TABLE hwid_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_hwid_entries" ON hwid_entries FOR ALL USING (false);

-- =========================================================
-- whitelist_sessions
-- =========================================================

CREATE TABLE IF NOT EXISTS whitelist_sessions (
  session_id TEXT    PRIMARY KEY,
  script_id  UUID    NOT NULL REFERENCES scripts(id)       ON DELETE CASCADE,
  key_id     UUID    NOT NULL REFERENCES license_keys(id)  ON DELETE CASCADE,
  key_value  TEXT    NOT NULL,
  hwid_hash  TEXT    NOT NULL,
  key_label  TEXT    NOT NULL,
  executions INT     NOT NULL DEFAULT 0,
  started    BOOL    NOT NULL DEFAULT false,
  expires_at BIGINT  NOT NULL,
  created_at BIGINT  NOT NULL
);

ALTER TABLE whitelist_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_whitelist_sessions" ON whitelist_sessions FOR ALL USING (false);

-- =========================================================
-- exec_logs
-- =========================================================

CREATE TABLE IF NOT EXISTS exec_logs (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  event      TEXT        NOT NULL,
  key_id     UUID        REFERENCES license_keys(id) ON DELETE SET NULL,
  script_id  UUID        REFERENCES scripts(id)      ON DELETE SET NULL,
  ip_hash    TEXT,
  hwid_hash  TEXT,
  place_id   TEXT,
  metadata   JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE exec_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_exec_logs" ON exec_logs FOR ALL USING (false);

-- =========================================================
-- indexes — covering the most-hit query patterns
-- =========================================================

CREATE INDEX IF NOT EXISTS idx_license_keys_value     ON license_keys (key_value);
CREATE INDEX IF NOT EXISTS idx_license_keys_script     ON license_keys (script_id);
CREATE INDEX IF NOT EXISTS idx_whitelist_sessions_exp  ON whitelist_sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_exec_logs_key           ON exec_logs (key_id);
CREATE INDEX IF NOT EXISTS idx_exec_logs_created       ON exec_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scripts_project         ON scripts (project_id);
CREATE INDEX IF NOT EXISTS idx_hwid_entries_key        ON hwid_entries (key_id);
CREATE INDEX IF NOT EXISTS idx_accounts_discord        ON accounts (discord_id);

-- =========================================================
-- seed invite codes (used by sign-up flow)
-- =========================================================

INSERT INTO invite_codes (code, uses_max, uses_count)
VALUES
  ('ATMC-FREE-2026', 999, 0),
  ('BETA-TESTER-ID', 999, 0)
ON CONFLICT (code) DO NOTHING;

-- =========================================================
-- helper functions
-- =========================================================

CREATE OR REPLACE FUNCTION increment_key_executions(p_key_id UUID)
RETURNS VOID AS $$
  UPDATE license_keys
  SET    executions = executions + 1,
         updated_at = now()
  WHERE  id = p_key_id;
$$ LANGUAGE SQL SECURITY DEFINER;
