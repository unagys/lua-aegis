# 10 — Implementation roadmap (5-day plan)

The single most important file. Open this at 9am tomorrow and start at Phase 1.

---

## Phase 1 — DB + DAL (day 1)

### Migrations (additive, in order)

#### `migrations/050_rewards_core.sql`

```sql
-- =========================================================
-- 050_rewards_core.sql
-- =========================================================
-- Rewards subsystem: per-owner reward flows that gate access to a project's
-- script_key through a chain of ad-locker checkpoints (Linkvertise, Work.ink,
-- Lootlabs, etc.). Mirrors the jnkie.com Service+Provider+Integration model.

CREATE TABLE rewards (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id         uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name               text NOT NULL,
  slug               text NOT NULL UNIQUE,
  active             boolean NOT NULL DEFAULT true,
  start_token        text NOT NULL,                  -- click-token signing secret per reward
  reward_duration_h  integer NOT NULL DEFAULT 6,     -- default key TTL in hours
  allow_extend       boolean NOT NULL DEFAULT false,
  max_keys_per_day   integer,                        -- null = unlimited
  cooldown_seconds   integer NOT NULL DEFAULT 0,
  block_vpn          boolean NOT NULL DEFAULT true,
  block_incognito    boolean NOT NULL DEFAULT false,
  require_dc_oauth2  boolean NOT NULL DEFAULT false,
  fingerprinting     boolean NOT NULL DEFAULT true,
  blocked_browsers   text[]  NOT NULL DEFAULT '{}',
  blocked_countries  text[]  NOT NULL DEFAULT '{}',
  user_time_options  jsonb,                          -- [{label, hours, required_checkpoints}]
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON rewards (owner_id);
CREATE INDEX ON rewards (project_id);

CREATE TABLE reward_integrations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type          text NOT NULL,             -- 'linkvertise' | 'workink' | 'lootlabs' | ...
  name          text NOT NULL,
  config        jsonb NOT NULL,            -- {api_key, anti_bypass_token, publisher_id, ...}
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON reward_integrations (owner_id, type);

CREATE TABLE reward_checkpoints (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_id        uuid NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  position         integer NOT NULL,       -- ordered checkpoint chain
  integration_id   uuid NOT NULL REFERENCES reward_integrations(id),
  name             text NOT NULL,
  finish_token     text NOT NULL,
  url              text NOT NULL,          -- destination URL (linkvertise short link / workink link / etc.)
  anti_bypass      boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON reward_checkpoints (reward_id, position);
```

#### `migrations/051_rewards_clicks_completions.sql`

```sql
-- =========================================================
-- 051_rewards_clicks_completions.sql
-- =========================================================
-- Audit trail of every user that started a reward flow. One click row per
-- session; multiple completion rows (one per checkpoint passed). Reward flow
-- marks itself 'completed' only when all checkpoints in the reward's chain
-- have a matching completion row for this click.

CREATE TABLE reward_clicks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_id       uuid NOT NULL REFERENCES rewards(id) ON DELETE CASCADE,
  click_token     text NOT NULL UNIQUE,          -- random 32-char; embedded in every step redirect
  visitor_id      text,                          -- FingerprintJS visitor id
  ip_hash         text,                          -- sha256(ip + secret)
  country_code    text,
  user_agent      text,
  vpn_score       integer,                       -- IPQS fraud_score
  vpn_flagged     boolean NOT NULL DEFAULT false,
  is_incognito    boolean,
  turnstile_ok    boolean,
  discord_user_id text,                          -- if Discord OAuth gate satisfied
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  abandoned_at    timestamptz,
  status          text NOT NULL DEFAULT 'in_progress'  -- 'in_progress' | 'completed' | 'abandoned' | 'blocked'
);
CREATE INDEX ON reward_clicks (reward_id, started_at);
CREATE INDEX ON reward_clicks (status);

CREATE TABLE reward_completions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  click_id        uuid NOT NULL REFERENCES reward_clicks(id) ON DELETE CASCADE,
  checkpoint_id   uuid NOT NULL REFERENCES reward_checkpoints(id),
  verified_at     timestamptz NOT NULL DEFAULT now(),
  provider_hash   text,                          -- linkvertise hash / work.ink token / lootlabs encrypted data
  raw_response    jsonb
);
CREATE UNIQUE INDEX ON reward_completions (click_id, checkpoint_id);
```

#### `migrations/052_rewards_webhooks.sql`

```sql
-- =========================================================
-- 052_rewards_webhooks.sql
-- =========================================================
-- Shop webhook receivers. External stores (SellAuth, Sellix, custom) POST
-- order events here with an HMAC signature; we verify, evaluate the rule,
-- and auto-generate a Key on match.

CREATE TABLE reward_webhooks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name         text NOT NULL,
  store_type   text NOT NULL,           -- 'sellauth' | 'sellix' | 'custom'
  secret       text NOT NULL,           -- HMAC shared secret
  algorithm    text NOT NULL DEFAULT 'sha256',  -- 'sha1' | 'sha256' | 'sha512'
  rule         jsonb,                   -- custom-condition tree
  reward_id    uuid REFERENCES rewards(id),
  action       jsonb NOT NULL,          -- { type: 'generate_key', validity_hours: 720, is_premium: true }
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reward_webhook_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id   uuid NOT NULL REFERENCES reward_webhooks(id) ON DELETE CASCADE,
  external_id  text,                    -- order id from store; idempotency key
  signature_ok boolean NOT NULL,
  rule_matched boolean NOT NULL,
  body         jsonb,
  generated_key_id uuid,
  received_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON reward_webhook_events (webhook_id, external_id) WHERE external_id IS NOT NULL;
```

### DAL files

Follow the existing `core/database/dal/*.ts` pattern with `__assert_not_production` guards on destructive ops. Run `npm run db:backup` before applying migrations.

- `core/database/dal/rewards.ts`
- `core/database/dal/reward_integrations.ts`
- `core/database/dal/reward_checkpoints.ts`
- `core/database/dal/reward_clicks.ts`
- `core/database/dal/reward_completions.ts`
- `core/database/dal/reward_webhooks.ts`

---

## Phase 2 — Admin CRUD (day 2)

REST endpoints under `/api/v3/rewards/*` (the existing `v3.rewards.controller.ts` is the seed):

```
GET    /api/v3/rewards/[uuid]                     -- (already) list all rewards for owner
POST   /api/v3/rewards                            -- create reward
GET    /api/v3/rewards/[uuid]/[reward_id]         -- detail
PUT    /api/v3/rewards/[uuid]/[reward_id]         -- update
DELETE /api/v3/rewards/[uuid]/[reward_id]         -- delete

GET    /api/v3/rewards/[uuid]/integrations
POST   /api/v3/rewards/[uuid]/integrations
PUT    /api/v3/rewards/[uuid]/integrations/[id]
DELETE /api/v3/rewards/[uuid]/integrations/[id]

POST   /api/v3/rewards/[uuid]/[reward_id]/checkpoints
PUT    /api/v3/rewards/[uuid]/[reward_id]/checkpoints/[id]
DELETE /api/v3/rewards/[uuid]/[reward_id]/checkpoints/[id]

GET    /api/v3/rewards/[uuid]/[reward_id]/analytics?period=7d|14d|30d
```

All endpoints reuse the existing JWT cookie auth + CSRF middleware. Pattern: thin route.ts → controller function.

---

## Phase 3 — Public flow (day 3-4)

Public REST endpoints (no JWT — uses `click_token` as opaque session identifier). Add their paths to `__public_paths` in `middleware.ts` so middleware doesn't enforce JWT.

```
GET  /api/v3/r/[slug]                  -- bootstrap: returns reward metadata + Turnstile sitekey
POST /api/v3/r/[slug]/start            -- {turnstile_token, visitor_id} → returns {click_token, first_step}
GET  /api/v3/r/[slug]/step/[idx]?ct=<click_token>  -- returns 302 to provider URL OR the next checkpoint
GET  /api/v3/r/[slug]/callback?ct=<click_token>&step=<idx>&hash=<provider_hash>
                                       -- provider redirected user back; we verify, mark complete, redirect to next or finish
GET  /api/v3/r/[slug]/finish?ct=<click_token>      -- if all steps done, mint key + render success page
```

### Public landing page

`app/r/[slug]/page.tsx` — renders the chain UI. Reuse the existing squircle modals + dashboard look:
- Top: project logo + reward name.
- Center: chain of N circular "checkpoint nodes", current one highlighted, completed ones with checkmark.
- Bottom: big "Continue" CTA → redirects to current step's provider URL.
- After finish: show the key string with a "Copy" button + countdown timer to expiry.

### Server-side flow logic (sketch)

```ts
// /api/v3/r/[slug]/start
async function handle_start(req: NextRequest, { slug }: { slug: string }) {
  // 1. fetch reward by slug
  // 2. verify Turnstile token via siteverify
  // 3. fetch IPQS for client IP → reject if fraud_score >= 90
  // 4. create reward_clicks row with click_token + visitor_id + ip_hash
  // 5. return { click_token, first_step_url, total_steps }
}

// /api/v3/r/[slug]/callback
async function handle_callback(req: NextRequest, { slug }: { slug: string }) {
  // 1. parse query: ct, step, hash
  // 2. SELECT reward_clicks WHERE click_token = ct
  // 3. verify (visitor_id, ip_hash) hasn't drifted from start (anti-bypass)
  // 4. SELECT checkpoint at position=step → integration → provider type
  // 5. dispatch to ProviderAdapter.verify_completion(ct, hash, integration.config)
  // 6. if true: INSERT reward_completions; if last step → /finish redirect; else → next step
  // 7. if false: mark click as 'blocked', log
}

// /api/v3/r/[slug]/finish
async function handle_finish(req: NextRequest, { slug }: { slug: string }) {
  // 1. verify all checkpoints completed for this click
  // 2. compute validity_minutes from reward.reward_duration_h
  //    (or from user_time_options if multi-tier)
  // 3. generate user_key (32-char alphanumeric)
  // 4. INSERT users row with reward_id link
  // 5. UPDATE reward_clicks SET finished_at = now(), status = 'completed'
  // 6. render success page with key + copy button
}
```

---

## Phase 4 — Analytics, webhooks, bot, abuse (day 5+)

### Analytics aggregation

Daily rollup cron writes into `reward_analytics_daily` materialized view:

```sql
CREATE TABLE reward_analytics_daily (
  reward_id        uuid REFERENCES rewards(id) ON DELETE CASCADE,
  date             date NOT NULL,
  registered_visitor integer NOT NULL DEFAULT 0,
  total_completed    integer NOT NULL DEFAULT 0,
  canceled           integer NOT NULL DEFAULT 0,
  blacklisted        integer NOT NULL DEFAULT 0,
  top_regions        jsonb,         -- [{country_code, count}, ...]
  vpn_status         jsonb,         -- [{vpn_flagged: bool, count}]
  top_browsers       jsonb,         -- [{browser, count}]
  PRIMARY KEY (reward_id, date)
);
```

Run nightly via cron (Railway scheduled job or Vercel cron):
```sql
INSERT INTO reward_analytics_daily ...
SELECT ... FROM reward_clicks WHERE started_at >= '<yesterday>' AND ...
```

Matches the existing `reward_chart_day` + `reward_analytics` model.

### Shop webhooks

`/api/v3/rewards/webhooks/[id]` endpoint:
1. Read raw body bytes (Next.js: `await req.text()` then parse).
2. Verify HMAC: `verify_webhook_signature(raw_body, headers['x-signature'], webhook.secret, webhook.algorithm)`.
3. Check idempotency: `SELECT FROM reward_webhook_events WHERE external_id = body.order.id`.
4. Evaluate rule against body via tree-walker.
5. If matched + action.type === 'generate_key': INSERT users row + INSERT reward_webhook_events.
6. Return 200 with the generated key value (or 200 + no-op if duplicate).

### Discord bot

Add commands to `lua-aegis-user-bot/src/features/commands/rewards/` mirroring the `whitelist/` shape. See file 08 for full command catalog.

### Anti-bypass refinement

- Wire IPQS + FingerprintJS Pro keys to env vars.
- Tune `fraud_score` thresholds based on real traffic (start with 75/90, adjust after week 1).
- Ship Discord OAuth2 gate when `require_dc_oauth2=true` on the reward.
- Set up logging dashboard to monitor `reward_clicks` by status to spot abuse trends.

---

## What's deliberately NOT in v1

- Streak rewards (`streak_enabled`).
- Multi-tier "earn 4h / 24h / 7d" picker (`user_time_options` schema is reserved in v1 but UI deferred).
- Provider statistics API integration (audit only, deferred).
- Telegram / Email integrations.
- `/setroles` Discord auto-role-assignment on key redemption.

Ship v1 lean. Add these in subsequent sprints based on user feedback.
