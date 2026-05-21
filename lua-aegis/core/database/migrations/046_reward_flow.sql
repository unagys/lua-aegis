-- =========================================================
-- 046_reward_flow.sql
-- =========================================================
-- - visitor flow audit. one row per click_token in reward_clicks (one per visitor    - \\
-- - session). multiple completions per click (one per checkpoint passed). keys are    - \\
-- - issued into the existing `users` table once all checkpoints in the reward's       - \\
-- - chain have a matching completion row.                                              - \\

-- !!! 1. reward_clicks !!! \\

create table if not exists public.reward_clicks (

  id              uuid         primary key default gen_random_uuid(),
  reward_id       uuid         not null references public.rewards(id) on delete cascade,
  click_token     text         not null unique,                          -- - 32-hex; embedded in every step redirect - \\

  -- - identity signals - \\
  visitor_id      text,                                                   -- - FingerprintJS visitor id (server-side resolved) - \\
  ip_hash         text,                                                   -- - sha256 prefix (matches hash_ip output) - \\
  country_code    text,                                                   -- - ISO 3166-1 alpha-2 - \\
  user_agent      text,
  browser         text,                                                   -- - normalized name matching __browser_options - \\
  device_tab_type text,                                                   -- - 'mobile' | 'desktop' | 'tablet' - \\

  -- - anti-bypass signals (stamped at start) - \\
  vpn_score       integer,                                                -- - IPQS fraud_score, 0..100 - \\
  vpn_flagged     boolean      not null default false,
  is_incognito    boolean,
  turnstile_ok    boolean,
  discord_user_id text,                                                   -- - if Discord OAuth gate satisfied - \\

  -- - lifecycle - \\
  started_at      timestamptz  not null default now(),
  finished_at     timestamptz,
  abandoned_at    timestamptz,
  status          text         not null default 'in_progress'
                  check (status in ('in_progress', 'completed', 'abandoned', 'blocked'))

);

create index if not exists idx_reward_clicks_reward_started on public.reward_clicks (reward_id, started_at desc);
create index if not exists idx_reward_clicks_status         on public.reward_clicks (status);
create index if not exists idx_reward_clicks_visitor        on public.reward_clicks (visitor_id) where visitor_id is not null;
create index if not exists idx_reward_clicks_ip_hash        on public.reward_clicks (ip_hash)    where ip_hash    is not null;

-- !!! 2. reward_completions !!! \\

create table if not exists public.reward_completions (

  id             uuid         primary key default gen_random_uuid(),
  click_id       uuid         not null references public.reward_clicks(id)      on delete cascade,
  checkpoint_id  uuid         not null references public.reward_checkpoints(id) on delete cascade,
  verified_at    timestamptz  not null default now(),
  provider_hash  text,                                                          -- - linkvertise hash / work.ink token / lootlabs data - \\
  duration_s     integer,                                                       -- - seconds between checkpoint redirect → callback - \\
  raw_response   jsonb

);

create unique index if not exists idx_reward_completions_unique on public.reward_completions (click_id, checkpoint_id);
create index        if not exists idx_reward_completions_click  on public.reward_completions (click_id);

-- !!! 3. users — link issued keys back to the click that earned them !!! \\

alter table public.users
  add column if not exists reward_click_id uuid references public.reward_clicks(id) on delete set null,
  add column if not exists reward_id       uuid references public.rewards(id)       on delete set null;

create index if not exists idx_users_reward_id       on public.users (reward_id)       where reward_id       is not null;
create index if not exists idx_users_reward_click_id on public.users (reward_click_id) where reward_click_id is not null;
