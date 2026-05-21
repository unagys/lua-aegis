-- =========================================================
-- 049_reward_postbacks.sql
-- =========================================================
-- - server-to-server postback intake for providers that don't use a callback-hash       - \\
-- - flow (currently: Lootlabs). owner pastes an opaque /ads/postback/<token> URL into    - \\
-- - the provider's dashboard once; provider then hits us per completed click with         - \\
-- - { click_id, ip, unique_id }. the visitor's later return to /ads/callback/... finds    - \\
-- - the postback row by click_id, consumes it, and issues the key.                         - \\

-- !!! 1. per-owner postback_token on accounts !!! \\
-- - one URL per owner — Lootlabs only allows a single Postback URL per account.          - \\
-- - token is generated lazily on first use via core/integrations/rewards/key_gen.ts       - \\
-- - (32-hex). partial UNIQUE index — NULL is the default until ensure_postback_token().   - \\

alter table public.accounts
  add column if not exists postback_token text;

create unique index if not exists accounts_postback_token_unique
  on public.accounts (postback_token)
  where postback_token is not null;

-- !!! 2. reward_postbacks — received S2S postbacks !!! \\

create table if not exists public.reward_postbacks (

  id          uuid         primary key default gen_random_uuid(),
  owner_id    uuid         not null references public.accounts(id) on delete cascade,
  provider    text         not null,                          -- - 'Lootlabs' for now - \\
  click_id    text         not null,                          -- - our click_token, echoed back via &puid= - \\
  ip_hash     text,                                            -- - visitor ip from provider, hashed via hash_ip() before storage. - \\
                                                               -- - compared to reward_clicks.ip_hash at verify time for fraud check. - \\
  unique_id   text         not null,                          -- - provider idempotency token - \\
  raw_query   text,                                            -- - full query string for forensic / debug - \\
  consumed_at timestamptz,
  created_at  timestamptz  not null default now()

);

-- - idempotency: provider retries collide on (provider, unique_id) and become no-ops.   - \\
create unique index if not exists reward_postbacks_unique
  on public.reward_postbacks (provider, unique_id);

-- - fast verify-time lookup: (click_id, provider) WHERE consumed_at IS NULL.            - \\
create index if not exists reward_postbacks_lookup
  on public.reward_postbacks (click_id, provider)
  where consumed_at is null;

-- - per-owner browsing in the admin UI (future).                                          - \\
create index if not exists reward_postbacks_owner
  on public.reward_postbacks (owner_id, created_at desc);
