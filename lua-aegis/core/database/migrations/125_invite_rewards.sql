-- - 125 — discord invite rewards (end-user layer). additive only. a whitelist holder in a project's  - \\
-- - discord server invites a friend; when the invited account does a real action (redeem a key, or    - \\
-- - executes) the inviter earns a reward the owner configures (default: extra whitelist days). an     - \\
-- - invite only pays out AFTER the invitee qualifies — never on a bare join — so alt-farming a fresh  - \\
-- - account never pays. separate from the platform referral (dev→dev) and invite_codes (admin).       - \\
-- -                                                                                                     - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                        - \\

-- - per-project config. one row per project. slug drives the public /invite/<slug> page; slug_token   - \\
-- - is the opaque id used in the public API URLs so the raw project uuid never leaks.                   - \\
create table if not exists public.invite_reward_configs (
  project_id                   uuid        primary key references public.projects(id) on delete cascade,
  enabled                      boolean     not null default false,
  slug                         text        not null,
  slug_token                   text        not null,
  qualify_mode                 text        not null default 'redeem' check (qualify_mode in ('join', 'redeem', 'redeem_exec')),
  reward_type                  text        not null default 'whitelist_days' check (reward_type in ('whitelist_days', 'free_key', 'discord_role')),
  reward_amount                int         not null default 3,
  milestones                   jsonb       not null default '[]'::jsonb,
  per_inviter_cap              int         not null default 10,
  min_invitee_account_age_days int         not null default 7,
  invitee_bonus_enabled        boolean     not null default false,
  invitee_bonus_amount         int         not null default 0,
  reward_role_id               text        null,
  rules_text                   text        null,
  invite_channel_id            text        null,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now()
);

create unique index if not exists invite_reward_configs_slug_uidx       on public.invite_reward_configs (slug);
create unique index if not exists invite_reward_configs_slug_token_uidx on public.invite_reward_configs (slug_token);

-- - one active personal invite link per (project, owner). the user-bot's join-diff resolves a used   - \\
-- - invite_code back to the owner_discord_id here.                                                     - \\
create table if not exists public.invite_links (
  invite_code      text        primary key,
  project_id       uuid        not null references public.projects(id) on delete cascade,
  guild_id         text        not null,
  owner_discord_id text        not null,
  created_at       timestamptz not null default now(),
  constraint invite_links_project_owner_uniq unique (project_id, owner_discord_id)
);

create index if not exists invite_links_project_idx on public.invite_links (project_id);

-- - one attribution row per invited account (unique per project). set-once. status walks             - \\
-- - pending → qualified (inviter paid out) → reversed. reward_amount is stamped at qualify time.       - \\
create table if not exists public.invite_attributions (
  id                 uuid        primary key default gen_random_uuid(),
  project_id         uuid        not null references public.projects(id) on delete cascade,
  invitee_discord_id text        not null,
  inviter_discord_id text        not null,
  status             text        not null default 'pending' check (status in ('pending', 'qualified', 'reversed')),
  reward_type        text        null,
  reward_amount      int         not null default 0,
  invite_code        text        null,
  created_at         timestamptz not null default now(),
  qualified_at       timestamptz null,
  constraint invite_attributions_invitee_uniq unique (project_id, invitee_discord_id),
  constraint invite_attributions_no_self check (inviter_discord_id <> invitee_discord_id)
);

create index if not exists invite_attributions_inviter_status_idx
  on public.invite_attributions (project_id, inviter_discord_id, status);

-- - idempotency + audit: exactly one ledger row per qualified attribution (unique attribution_id).    - \\
create table if not exists public.invite_reward_ledger (
  id                 uuid        primary key default gen_random_uuid(),
  project_id         uuid        not null,
  attribution_id     uuid        not null references public.invite_attributions(id) on delete cascade,
  inviter_discord_id text        not null,
  reward_type        text        not null,
  reward_amount      int         not null,
  applied_user_id    uuid        null,
  created_at         timestamptz not null default now(),
  constraint invite_reward_ledger_attribution_uniq unique (attribution_id)
);

-- - atomic qualify: flip a pending attribution to qualified EXACTLY once, enforce the per-inviter cap, - \\
-- - compute reward (base + milestone bonus for the exact qualified-count threshold), write the ledger, - \\
-- - and — for whitelist_days — extend one of the inviter's keys directly. free_key / discord_role are  - \\
-- - fulfilled by the caller (needs_key / needs_role signals). locks the config row FOR UPDATE so       - \\
-- - concurrent qualifies for the same project can't race the count. idempotent: a second call for an   - \\
-- - already-qualified attribution returns qualified=false.                                             - \\
create or replace function public.invite_try_qualify(p_project_id uuid, p_invitee_discord_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_att       public.invite_attributions%rowtype;
  v_cfg       public.invite_reward_configs%rowtype;
  v_count     int;
  v_milestone int    := 0;
  v_reward    int;
  v_now       bigint := extract(epoch from now())::bigint;
  v_target_id uuid;
  v_applied   int    := 0;
  v_guild     text;
begin
  select * into v_att
    from public.invite_attributions
   where project_id = p_project_id and invitee_discord_id = p_invitee_discord_id
   for update;

  if not found or v_att.status <> 'pending' then
    return jsonb_build_object('qualified', false);
  end if;

  select * into v_cfg
    from public.invite_reward_configs
   where project_id = p_project_id
   for update;

  if not found or v_cfg.enabled = false then
    return jsonb_build_object('qualified', false, 'reason', 'disabled');
  end if;

  update public.invite_attributions
     set status = 'qualified', qualified_at = now()
   where id = v_att.id;

  select count(*) into v_count
    from public.invite_attributions
   where project_id = p_project_id and inviter_discord_id = v_att.inviter_discord_id and status = 'qualified';

  -- - beyond the cap → qualified but zero reward, no ledger, no key extension. - \\
  if v_cfg.per_inviter_cap > 0 and v_count > v_cfg.per_inviter_cap then
    update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
    return jsonb_build_object('qualified', true, 'capped', true, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  select coalesce(sum((m->>'bonus')::int), 0) into v_milestone
    from jsonb_array_elements(coalesce(v_cfg.milestones, '[]'::jsonb)) as m
   where (m->>'count')::int = v_count;

  v_reward := coalesce(v_cfg.reward_amount, 0) + coalesce(v_milestone, 0);

  update public.invite_attributions
     set reward_type = v_cfg.reward_type, reward_amount = v_reward
   where id = v_att.id;

  -- - whitelist_days: extend the inviter's soonest-expiring non-permanent key in this project. - \\
  if v_cfg.reward_type = 'whitelist_days' then
    select id into v_target_id
      from public.users
     where project_id = p_project_id and discord_id = v_att.inviter_discord_id
       and status <> 'banned' and key_expire is not null
     order by key_expire asc
     limit 1;

    if v_target_id is not null then
      update public.users
         set key_expire = greatest(coalesce(key_expire, v_now), v_now) + v_reward * 86400,
             updated_at = now()
       where id = v_target_id;
      v_applied := v_reward;
    end if;
  end if;

  insert into public.invite_reward_ledger(project_id, attribution_id, inviter_discord_id, reward_type, reward_amount, applied_user_id)
       values (p_project_id, v_att.id, v_att.inviter_discord_id, v_cfg.reward_type, v_reward, v_target_id)
  on conflict (attribution_id) do nothing;

  select guild_id into v_guild from public.invite_links where invite_code = v_att.invite_code;

  return jsonb_build_object(
    'qualified',          true,
    'inviter_discord_id', v_att.inviter_discord_id,
    'invite_code',        v_att.invite_code,
    'reward_type',        v_cfg.reward_type,
    'reward_amount',      v_reward,
    'applied_days',       v_applied,
    'needs_key',          (v_cfg.reward_type = 'free_key'),
    'needs_role',         (v_cfg.reward_type = 'discord_role'),
    'reward_role_id',     v_cfg.reward_role_id,
    'guild_id',           v_guild
  );
end;
$$;

alter table public.invite_reward_configs enable row level security;
alter table public.invite_links          enable row level security;
alter table public.invite_attributions   enable row level security;
alter table public.invite_reward_ledger  enable row level security;

revoke all on public.invite_reward_configs from public, anon, authenticated;
revoke all on public.invite_links          from public, anon, authenticated;
revoke all on public.invite_attributions   from public, anon, authenticated;
revoke all on public.invite_reward_ledger  from public, anon, authenticated;
revoke execute on function public.invite_try_qualify(uuid, text) from public, anon, authenticated;

grant all on public.invite_reward_configs to service_role;
grant all on public.invite_links          to service_role;
grant all on public.invite_attributions   to service_role;
grant all on public.invite_reward_ledger  to service_role;
grant execute on function public.invite_try_qualify(uuid, text) to service_role;
