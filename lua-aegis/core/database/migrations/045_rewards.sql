-- =========================================================
-- 045_rewards.sql
-- =========================================================
-- - lua-aegis rewards subsystem. one reward = one ad-locker flow attached to       - \\
-- - a project. exactly one reward per project may be active at a time (UNIQUE       - \\
-- - partial index enforces this). each reward has an ordered chain of checkpoints   - \\
-- - (Linkvertise step, Work.ink step, etc.).                                         - \\

-- !!! 1. rewards !!! \\

create table if not exists public.rewards (

  -- - identity - \\
  id                   uuid          primary key default gen_random_uuid(),
  owner_id             uuid          not null references public.accounts(id) on delete cascade,
  project_id           uuid          not null references public.projects(id) on delete cascade,
  script_id            uuid                   references public.scripts(id)  on delete set null, -- - nullable: falls back to project's first script at issuance time - \\
  name                 text          not null,
  slug                 text          not null unique,                       -- - public URL piece: /r/<slug> - \\
  link                 text          not null,                              -- - denormalized public URL for the dashboard - \\
  active               boolean       not null default false,                -- - only one TRUE per project_id at a time - \\
  start_token          text          not null,                              -- - 32-hex; signs click_tokens - \\

  -- - settings (mirrors reward_settings in models/idx/rewards.models.ts) - \\
  reward_duration_s    integer       not null default 21600,                -- - 6 hours - \\
  allow_extend         boolean       not null default true,
  max_keys_per_day     integer       not null default 0,                    -- - 0 = unlimited - \\
  max_hours_ceiling    integer       not null default 0,                    -- - 0 = no cap; tops out reward_duration - \\
  allow_forget         boolean       not null default true,
  block_vpn            boolean       not null default true,
  block_incognito      boolean       not null default true,
  require_dc_oauth2    boolean       not null default false,
  fingerprinting       boolean       not null default false,
  blocked_browsers     text[]        not null default '{}',
  blocked_countries    text[]        not null default '{}',
  cooldown_s           integer       not null default 3600,                 -- - 1 hour - \\

  created_at           timestamptz   not null default now(),
  updated_at           timestamptz   not null default now()

);

-- - one active reward per project (partial unique index) - \\
create unique index if not exists rewards_one_active_per_project
  on public.rewards (project_id) where active = true;
create index if not exists idx_rewards_owner   on public.rewards (owner_id);
create index if not exists idx_rewards_project on public.rewards (project_id);

create or replace trigger rewards_updated_at
  before update on public.rewards
  for each row execute procedure public.set_updated_at();

-- !!! 2. reward_provider_credentials !!! \\
-- - per-owner credentials; one row per (owner, provider, label). kept separate     - \\
-- - from checkpoints so rotating an API key updates every checkpoint using that     - \\
-- - provider in one place.                                                          - \\

create table if not exists public.reward_provider_credentials (

  id         uuid         primary key default gen_random_uuid(),
  owner_id   uuid         not null references public.accounts(id) on delete cascade,
  provider   text         not null,                          -- - matches reward_provider id ('Linkvertise', 'Work.ink', ...) - \\
  label      text         not null,                          -- - owner's name for it ('My main Linkvertise account') - \\
  config     jsonb        not null,                          -- - { publisher_id, anti_bypass_token, api_key, ... } - \\
  is_active  boolean      not null default true,
  created_at timestamptz  not null default now(),
  updated_at timestamptz  not null default now()

);

create index if not exists idx_reward_creds_owner on public.reward_provider_credentials (owner_id, provider);

create or replace trigger reward_provider_credentials_updated_at
  before update on public.reward_provider_credentials
  for each row execute procedure public.set_updated_at();

-- !!! 3. reward_checkpoints !!! \\
-- - ordered chain of checkpoints belonging to a reward. each checkpoint dispatches  - \\
-- - the visitor through one ad provider.                                            - \\

create table if not exists public.reward_checkpoints (

  id             uuid         primary key default gen_random_uuid(),
  reward_id      uuid         not null references public.rewards(id) on delete cascade,
  position       integer      not null,                                       -- - 1-indexed; UI's `order` field - \\
  name           text         not null,
  url            text         not null,                                       -- - destination URL (linkvertise short link / etc.) - \\
  provider       text         not null,                                       -- - duplicated for fast lookup (matches reward_provider id) - \\
  credential_id  uuid                  references public.reward_provider_credentials(id) on delete set null,
  finish_token   text         not null,                                       -- - 32-hex; verifier checks against this - \\
  anti_bypass    boolean      not null default true,
  created_at     timestamptz  not null default now(),
  updated_at     timestamptz  not null default now()

);

create unique index if not exists idx_reward_checkpoints_position on public.reward_checkpoints (reward_id, position);
create index        if not exists idx_reward_checkpoints_reward   on public.reward_checkpoints (reward_id);

create or replace trigger reward_checkpoints_updated_at
  before update on public.reward_checkpoints
  for each row execute procedure public.set_updated_at();

-- !!! 4. reward_activate RPC !!! \\
-- - atomic switch: deactivate all siblings in the same project then activate the    - \\
-- - target. wrapped in a function so the controller doesn't need to coordinate the   - \\
-- - two updates across the supabase-js client (no BEGIN/COMMIT exposed there). the   - \\
-- - UNIQUE INDEX above makes the wrong-order case a constraint violation anyway,     - \\
-- - so this function exists to keep the order right and the round-trip atomic.        - \\

create or replace function public.reward_activate(p_reward_id uuid)
returns public.rewards
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project_id uuid;
  v_row        public.rewards;
begin

  select project_id into v_project_id
    from public.rewards
    where id = p_reward_id;

  if v_project_id is null then
    raise exception 'reward % not found', p_reward_id using errcode = 'P0002';
  end if;

  update public.rewards set active = false
    where project_id = v_project_id and id <> p_reward_id and active = true;

  update public.rewards set active = true
    where id = p_reward_id
    returning * into v_row;

  return v_row;

end
$$;
