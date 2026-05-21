# 02 — Data model (Postgres migrations 050-053)

## Migration 050 — rewards + checkpoints + provider credentials

```sql
-- =========================================================
-- 050_rewards.sql
-- =========================================================
-- Lua-aegis rewards subsystem. One reward = one "ad-locker flow" attached to
-- a project. Exactly one reward per project can be active at a time
-- (UNIQUE partial index enforces this). Each reward has an ordered chain of
-- checkpoints (Linkvertise step, Work.ink step, etc.).

CREATE TABLE rewards (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id             uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id           uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                 text NOT NULL,
  slug                 text NOT NULL UNIQUE,            -- public URL piece: /r/<slug>
  link                 text NOT NULL,                   -- denormalized public URL for the dashboard
  active               boolean NOT NULL DEFAULT false,  -- only one TRUE per project_id at a time
  start_token          text NOT NULL,                   -- 32-hex; signs click_tokens

  -- - settings (mirrors reward_settings in models/idx/rewards.models.ts) - \\
  reward_duration_s    integer NOT NULL DEFAULT 21600,  -- 6 hours
  allow_extend         boolean NOT NULL DEFAULT true,
  max_keys_per_day     integer NOT NULL DEFAULT 0,      -- 0 = unlimited
  max_hours_ceiling    integer NOT NULL DEFAULT 0,      -- 0 = no cap; tops out reward_duration
  allow_forget         boolean NOT NULL DEFAULT true,
  block_vpn            boolean NOT NULL DEFAULT true,
  block_incognito      boolean NOT NULL DEFAULT true,
  require_dc_oauth2    boolean NOT NULL DEFAULT false,
  fingerprinting       boolean NOT NULL DEFAULT false,
  blocked_browsers     text[] NOT NULL DEFAULT '{}',
  blocked_countries    text[] NOT NULL DEFAULT '{}',
  cooldown_s           integer NOT NULL DEFAULT 3600,   -- 1 hour

  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- - only one reward per project may be active. - \\
CREATE UNIQUE INDEX rewards_one_active_per_project
  ON rewards (project_id) WHERE active = true;
CREATE INDEX ON rewards (owner_id);

-- - per-owner provider credentials. one row per (owner, provider) pair. - \\
-- - kept separate from checkpoints so rotating an API key updates every checkpoint - \\
-- - using that provider in one place. - \\
CREATE TABLE reward_provider_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider      text NOT NULL,             -- matches __PROVIDERS[].adapter id
  label         text NOT NULL,             -- owner's name for it ("My main Linkvertise account")
  config        jsonb NOT NULL,            -- { publisher_id, anti_bypass_token, api_key, ... }
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON reward_provider_credentials (owner_id, provider);

-- - ordered chain. each checkpoint references one provider credential. - \\
CREATE TABLE reward_checkpoints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_id        uuid NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  position         integer NOT NULL,                  -- 1-indexed; UI's `order` field
  name             text NOT NULL,
  url              text NOT NULL,                     -- destination URL (linkvertise short link / etc.)
  provider         text NOT NULL,                     -- duplicated for fast lookup (matches adapter id)
  credential_id    uuid REFERENCES reward_provider_credentials(id),
  finish_token     text NOT NULL,                     -- 32-hex; verifier checks against this
  anti_bypass      boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON reward_checkpoints (reward_id, position);
```

## Migration 051 — visitor flow tables

```sql
-- =========================================================
-- 051_reward_flow.sql
-- =========================================================
-- Visitor flow audit. One row per click_token in reward_clicks (one per
-- visitor session). Multiple completions per click (one per checkpoint
-- passed). Keys are issued into the existing `users` table once all
-- checkpoints in the reward's chain have a matching completion row.

CREATE TABLE reward_clicks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_id       uuid NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  click_token     text NOT NULL UNIQUE,          -- 32-hex; embedded in every step redirect
  visitor_id      text,                          -- FingerprintJS visitor id (server-side resolved)
  ip_hash         text,                          -- sha256(ip + SESSION_SECRET) — match existing convention
  country_code    text,                          -- ISO 3166-1 alpha-2
  user_agent      text,
  browser         text,                          -- normalized name matching __browser_options
  device_tab_type text,                          -- 'mobile' | 'desktop' | 'tablet' (drives charts.tab_type pie)
  vpn_score       integer,                       -- IPQS fraud_score, 0..100
  vpn_flagged     boolean NOT NULL DEFAULT false,
  is_incognito    boolean,
  turnstile_ok    boolean,
  discord_user_id text,                          -- if Discord OAuth gate satisfied
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  abandoned_at    timestamptz,
  status          text NOT NULL DEFAULT 'in_progress'
                  -- 'in_progress' | 'completed' | 'abandoned' | 'blocked'
);
CREATE INDEX ON reward_clicks (reward_id, started_at DESC);
CREATE INDEX ON reward_clicks (status);
CREATE INDEX ON reward_clicks (visitor_id) WHERE visitor_id IS NOT NULL;

CREATE TABLE reward_completions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  click_id        uuid NOT NULL REFERENCES reward_clicks(id) ON DELETE CASCADE,
  checkpoint_id   uuid NOT NULL REFERENCES reward_checkpoints(id),
  verified_at     timestamptz NOT NULL DEFAULT now(),
  provider_hash   text,                          -- linkvertise hash / work.ink token / lootlabs data
  duration_s      integer,                       -- seconds between checkpoint redirect → callback
  raw_response    jsonb
);
CREATE UNIQUE INDEX ON reward_completions (click_id, checkpoint_id);

-- - issued keys point back to the click that earned them. - \\
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS reward_click_id uuid REFERENCES reward_clicks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reward_id       uuid REFERENCES rewards(id)       ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS users_reward_id ON users (reward_id);
```

## Migration 052 — blacklist

```sql
-- =========================================================
-- 052_reward_blacklist.sql
-- =========================================================
-- Per-reward blacklist of visitor_ids, ip_hashes, and discord_user_ids.
-- Adds onto the existing project_banned_hwids (migration 037) — that's the
-- HWID-level ban which applies to script execution, while this table is the
-- claim-time ban applied at /api/v3/r/* before a key is issued.

CREATE TABLE reward_blacklist (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_id        uuid NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  kind             text NOT NULL,                 -- 'visitor' | 'ip' | 'discord' | 'asn'
  value            text NOT NULL,                 -- the visitor_id / ip_hash / discord_user_id / asn-number
  reason           text,
  expires_at       timestamptz,                   -- null = permanent
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON reward_blacklist (reward_id, kind, value);
```

## Migration 053 — analytics rollup

```sql
-- =========================================================
-- 053_reward_analytics.sql
-- =========================================================
-- Daily rollup that feeds the dashboard charts. Computed by a nightly cron
-- so the dashboard never reads raw reward_clicks (which can be millions of
-- rows). Schema exactly matches the existing reward_chart_day +
-- reward_region_stat + reward_pie_stat shapes in
-- models/idx/analytics.models.ts.

CREATE TABLE reward_analytics_daily (
  reward_id              uuid REFERENCES rewards(id) ON DELETE CASCADE,
  date                   date NOT NULL,
  registered_visitor     integer NOT NULL DEFAULT 0,
  total_completed        integer NOT NULL DEFAULT 0,
  canceled               integer NOT NULL DEFAULT 0,
  blacklisted            integer NOT NULL DEFAULT 0,
  top_regions            jsonb,        -- [{code: 'US', name: '...', flag: '🇺🇸', count: 123}]
  tab_type               jsonb,        -- [{name: 'Desktop', value: 456}, {name: 'Mobile', value: 123}]
  vpn_status             jsonb,        -- [{name: 'Clean', value: 850}, {name: 'VPN/Proxy', value: 50}]
  top_browser            jsonb,        -- [{name: 'Chrome', value: 700}, ...]
  PRIMARY KEY (reward_id, date)
);
```

## Pre-migration safety

Always run [`npm run db:backup`](../../lua-aegis/scripts/db_backup.mjs) before applying. Wrap any destructive future migration with the `__assert_not_production()` guard per [`CLAUDE.md`](../../CLAUDE.md).
