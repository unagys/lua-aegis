-- - 126 — invite rewards economy: rate / points / cash "gaji" layer on top of migration 125. additive  - \\
-- - only. an inviter now earns an owner-configured VALUE per qualified invite (rate), accrued into a    - \\
-- - per-project wallet, then redeemed into whitelist_days / free_key / discord_role (points) or paid    - \\
-- - out (cash, opt-in). all value rewards are owner-funded and gated by a budget cap — over-cap earns   - \\
-- - are recorded as qualified-but-unpaid (budget_exhausted) so the owner is never silently overspent.   - \\
-- - legacy reward_types (whitelist_days / free_key / discord_role) keep their exact migration-125        - \\
-- - behaviour. run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                             - \\

-- - widen the reward_type check to admit the two economy currencies. the inline check from 125 is      - \\
-- - auto-named invite_reward_configs_reward_type_check; drop-if-exists then re-add.                     - \\
do $$
begin
  alter table public.invite_reward_configs drop constraint if exists invite_reward_configs_reward_type_check;
exception when others then null;
end $$;

alter table public.invite_reward_configs
  add constraint invite_reward_configs_reward_type_check
  check (reward_type in ('whitelist_days', 'free_key', 'discord_role', 'points', 'cash'));

-- - economy config columns. rate_per_invite is the value earned per qualified invite (falls back to     - \\
-- - reward_amount when 0). budget_cap is the owner-funded ceiling in the reward_currency unit (0 =       - \\
-- - unlimited, only allowed for points). points redeem into redeem_reward_type at points_per_unit each. - \\
alter table public.invite_reward_configs
  add column if not exists reward_currency      text   not null default 'points' check (reward_currency in ('points', 'cash')),
  add column if not exists rate_per_invite      int    not null default 0,
  add column if not exists redeem_reward_type   text   not null default 'whitelist_days' check (redeem_reward_type in ('whitelist_days', 'free_key', 'discord_role')),
  add column if not exists points_per_unit      int    not null default 1,
  add column if not exists budget_cap           bigint not null default 0,
  add column if not exists budget_spent         bigint not null default 0,
  add column if not exists payout_enabled       boolean not null default false,
  add column if not exists min_payout_threshold bigint not null default 0,
  add column if not exists maturation_days      int    not null default 7,
  add column if not exists payout_provider      text   not null default 'paypal';

-- - one wallet per (project, inviter). balance is spendable value; lifetime_earned is the all-time      - \\
-- - total (drives the leaderboard + never decreases). currency is set on first earn.                    - \\
create table if not exists public.invite_wallets (
  project_id       uuid        not null references public.projects(id) on delete cascade,
  owner_discord_id text        not null,
  balance          bigint      not null default 0,
  lifetime_earned  bigint      not null default 0,
  currency         text        not null default 'points' check (currency in ('points', 'cash')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (project_id, owner_discord_id)
);

-- - append-only audit + idempotency. earn rows carry idempotency_key 'earn:<attribution_id>' so a        - \\
-- - double qualify credits exactly once. redeem / payout / clawback rows record every balance move.      - \\
create table if not exists public.invite_wallet_ledger (
  id               uuid        primary key default gen_random_uuid(),
  project_id       uuid        not null,
  owner_discord_id text        not null,
  kind             text        not null check (kind in ('earn', 'redeem', 'payout', 'clawback', 'adjust')),
  amount           bigint      not null,
  currency         text        not null default 'points',
  ref              text        null,
  idempotency_key  text        null,
  created_at       timestamptz not null default now()
);

create unique index if not exists invite_wallet_ledger_idem_uidx  on public.invite_wallet_ledger (idempotency_key) where idempotency_key is not null;
create index        if not exists invite_wallet_ledger_owner_idx  on public.invite_wallet_ledger (project_id, owner_discord_id, created_at);

-- - cash payout requests. status walks pending → paid | failed | reversed. a failed / reversed payout    - \\
-- - refunds the reserved amount back to the wallet via a clawback-style ledger row.                      - \\
create table if not exists public.invite_payouts (
  id               uuid        primary key default gen_random_uuid(),
  project_id       uuid        not null references public.projects(id) on delete cascade,
  owner_discord_id text        not null,
  amount           bigint      not null,
  currency         text        not null default 'cash',
  status           text        not null default 'pending' check (status in ('pending', 'paid', 'failed', 'reversed')),
  provider         text        not null default 'paypal',
  provider_ref     text        null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  paid_at          timestamptz null
);

create index if not exists invite_payouts_owner_idx on public.invite_payouts (project_id, owner_discord_id, status);

-- - atomic qualify (economy-aware replacement of the 125 RPC). same signature, same legacy behaviour for - \\
-- - whitelist_days / free_key / discord_role. for points / cash it computes the earn value (rate +       - \\
-- - milestone bonus), enforces the owner budget cap under a row lock, credits the wallet, and writes an  - \\
-- - idempotent earn ledger row. over-cap earns return qualified=true, budget_exhausted=true, zero paid.  - \\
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
  v_is_econ   boolean;
  v_amount    bigint;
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

  -- - beyond the count cap → qualified but zero reward, no ledger, no payout. - \\
  if v_cfg.per_inviter_cap > 0 and v_count > v_cfg.per_inviter_cap then
    update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
    return jsonb_build_object('qualified', true, 'capped', true, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  select coalesce(sum((m->>'bonus')::int), 0) into v_milestone
    from jsonb_array_elements(coalesce(v_cfg.milestones, '[]'::jsonb)) as m
   where (m->>'count')::int = v_count;

  v_is_econ := v_cfg.reward_type in ('points', 'cash');

  -- - economy path: rate (fallback reward_amount) + milestone, credited to the inviter wallet under the  - \\
  -- - owner budget cap. never overspends the cap.                                                        - \\
  if v_is_econ then
    v_amount := (case when v_cfg.rate_per_invite > 0 then v_cfg.rate_per_invite else coalesce(v_cfg.reward_amount, 0) end) + coalesce(v_milestone, 0);

    if v_cfg.budget_cap > 0 and (v_cfg.budget_spent + v_amount) > v_cfg.budget_cap then
      update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
      return jsonb_build_object(
        'qualified',          true,
        'budget_exhausted',   true,
        'inviter_discord_id', v_att.inviter_discord_id,
        'reward_type',        v_cfg.reward_type,
        'currency',           v_cfg.reward_currency,
        'reward_amount',      0
      );
    end if;

    update public.invite_attributions set reward_type = v_cfg.reward_type, reward_amount = v_amount where id = v_att.id;
    update public.invite_reward_configs set budget_spent = budget_spent + v_amount, updated_at = now() where project_id = p_project_id;

    insert into public.invite_wallets(project_id, owner_discord_id, balance, lifetime_earned, currency)
         values (p_project_id, v_att.inviter_discord_id, v_amount, v_amount, v_cfg.reward_currency)
    on conflict (project_id, owner_discord_id) do update
       set balance         = invite_wallets.balance + excluded.balance,
           lifetime_earned = invite_wallets.lifetime_earned + excluded.lifetime_earned,
           updated_at      = now();

    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref, idempotency_key)
         values (p_project_id, v_att.inviter_discord_id, 'earn', v_amount, v_cfg.reward_currency, v_att.id::text, 'earn:' || v_att.id::text)
    on conflict (idempotency_key) where idempotency_key is not null do nothing;

    insert into public.invite_reward_ledger(project_id, attribution_id, inviter_discord_id, reward_type, reward_amount, applied_user_id)
         values (p_project_id, v_att.id, v_att.inviter_discord_id, v_cfg.reward_type, v_amount, null)
    on conflict (attribution_id) do nothing;

    select balance into v_amount from public.invite_wallets where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id;
    select guild_id into v_guild from public.invite_links where invite_code = v_att.invite_code;

    return jsonb_build_object(
      'qualified',          true,
      'inviter_discord_id', v_att.inviter_discord_id,
      'invite_code',        v_att.invite_code,
      'reward_type',        v_cfg.reward_type,
      'currency',           v_cfg.reward_currency,
      'reward_amount',      (case when v_cfg.rate_per_invite > 0 then v_cfg.rate_per_invite else coalesce(v_cfg.reward_amount, 0) end) + coalesce(v_milestone, 0),
      'wallet_balance',     v_amount,
      'guild_id',           v_guild
    );
  end if;

  -- - legacy path (unchanged from migration 125). - \\
  v_reward := coalesce(v_cfg.reward_amount, 0) + coalesce(v_milestone, 0);

  update public.invite_attributions
     set reward_type = v_cfg.reward_type, reward_amount = v_reward
   where id = v_att.id;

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

-- - redeem points into a concrete reward. locks the wallet, checks balance for units * points_per_unit,  - \\
-- - debits, writes a redeem ledger row, and (for whitelist_days) extends the inviter's soonest-expiring  - \\
-- - key in place. free_key / discord_role are fulfilled by the caller via needs_* signals. cash wallets  - \\
-- - cannot redeem (payout only). idempotency is by the balance check under the row lock.                 - \\
create or replace function public.invite_wallet_redeem(p_project_id uuid, p_owner_discord_id text, p_units int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg       public.invite_reward_configs%rowtype;
  v_wallet    public.invite_wallets%rowtype;
  v_cost      bigint;
  v_now       bigint := extract(epoch from now())::bigint;
  v_target_id uuid;
  v_guild     text;
begin
  if p_units is null or p_units < 1 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_units');
  end if;

  select * into v_cfg from public.invite_reward_configs where project_id = p_project_id;
  if not found or v_cfg.enabled = false then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if v_cfg.reward_type <> 'points' then
    return jsonb_build_object('ok', false, 'reason', 'not_redeemable');
  end if;

  select * into v_wallet
    from public.invite_wallets
   where project_id = p_project_id and owner_discord_id = p_owner_discord_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_wallet');
  end if;

  v_cost := p_units::bigint * greatest(v_cfg.points_per_unit, 1)::bigint;
  if v_wallet.balance < v_cost then
    return jsonb_build_object('ok', false, 'reason', 'insufficient', 'balance', v_wallet.balance, 'cost', v_cost);
  end if;

  update public.invite_wallets
     set balance = balance - v_cost, updated_at = now()
   where project_id = p_project_id and owner_discord_id = p_owner_discord_id;

  insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref)
       values (p_project_id, p_owner_discord_id, 'redeem', v_cost, 'points', v_cfg.redeem_reward_type || ':' || p_units::text);

  if v_cfg.redeem_reward_type = 'whitelist_days' then
    select id into v_target_id
      from public.users
     where project_id = p_project_id and discord_id = p_owner_discord_id
       and status <> 'banned' and key_expire is not null
     order by key_expire asc
     limit 1;
    if v_target_id is not null then
      update public.users
         set key_expire = greatest(coalesce(key_expire, v_now), v_now) + p_units * 86400,
             updated_at = now()
       where id = v_target_id;
    end if;
  end if;

  select guild_id into v_guild from public.invite_links where project_id = p_project_id and owner_discord_id = p_owner_discord_id limit 1;

  return jsonb_build_object(
    'ok',             true,
    'redeem_type',    v_cfg.redeem_reward_type,
    'units',          p_units,
    'spent',          v_cost,
    'balance',        v_wallet.balance - v_cost,
    'applied_days',   (case when v_cfg.redeem_reward_type = 'whitelist_days' and v_target_id is not null then p_units else 0 end),
    'needs_key',      (v_cfg.redeem_reward_type = 'free_key'),
    'needs_role',     (v_cfg.redeem_reward_type = 'discord_role'),
    'reward_role_id', v_cfg.reward_role_id,
    'guild_id',       v_guild
  );
end;
$$;

-- - reserve a cash payout from matured wallet balance. locks the wallet, computes the matured amount     - \\
-- - (earns older than maturation_days, net of prior redeem / payout / clawback), validates the threshold, - \\
-- - debits the reserved amount, and records a pending payout + ledger row. owner settles it out-of-band.  - \\
create or replace function public.invite_payout_request(p_project_id uuid, p_owner_discord_id text, p_amount bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg      public.invite_reward_configs%rowtype;
  v_wallet   public.invite_wallets%rowtype;
  v_unmatured bigint;
  v_matured  bigint;
  v_payout   uuid;
begin
  if p_amount is null or p_amount < 1 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_amount');
  end if;

  select * into v_cfg from public.invite_reward_configs where project_id = p_project_id;
  if not found or v_cfg.enabled = false or v_cfg.payout_enabled = false or v_cfg.reward_type <> 'cash' then
    return jsonb_build_object('ok', false, 'reason', 'payout_disabled');
  end if;
  if p_amount < greatest(v_cfg.min_payout_threshold, 0) then
    return jsonb_build_object('ok', false, 'reason', 'below_threshold', 'min', v_cfg.min_payout_threshold);
  end if;

  select * into v_wallet
    from public.invite_wallets
   where project_id = p_project_id and owner_discord_id = p_owner_discord_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_wallet');
  end if;

  select coalesce(sum(amount), 0) into v_unmatured
    from public.invite_wallet_ledger
   where project_id = p_project_id and owner_discord_id = p_owner_discord_id
     and kind = 'earn' and created_at > now() - make_interval(days => greatest(v_cfg.maturation_days, 0));

  v_matured := greatest(v_wallet.balance - v_unmatured, 0);
  if p_amount > v_matured then
    return jsonb_build_object('ok', false, 'reason', 'not_matured', 'matured', v_matured, 'balance', v_wallet.balance);
  end if;

  update public.invite_wallets set balance = balance - p_amount, updated_at = now()
   where project_id = p_project_id and owner_discord_id = p_owner_discord_id;

  insert into public.invite_payouts(project_id, owner_discord_id, amount, currency, status, provider)
       values (p_project_id, p_owner_discord_id, p_amount, 'cash', 'pending', v_cfg.payout_provider)
    returning id into v_payout;

  insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref)
       values (p_project_id, p_owner_discord_id, 'payout', p_amount, 'cash', v_payout::text);

  return jsonb_build_object('ok', true, 'payout_id', v_payout, 'amount', p_amount, 'balance', v_wallet.balance - p_amount);
end;
$$;

-- - settle a pending payout. paid → stamp paid_at; failed / reversed → refund the reserved amount to the - \\
-- - wallet via a clawback ledger row. idempotent: a non-pending payout is a no-op.                       - \\
create or replace function public.invite_payout_settle(p_payout_id uuid, p_status text, p_provider_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payout public.invite_payouts%rowtype;
begin
  if p_status not in ('paid', 'failed', 'reversed') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_status');
  end if;

  select * into v_payout from public.invite_payouts where id = p_payout_id for update;
  if not found or v_payout.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;

  update public.invite_payouts
     set status = p_status, provider_ref = p_provider_ref,
         paid_at = (case when p_status = 'paid' then now() else null end), updated_at = now()
   where id = p_payout_id;

  if p_status in ('failed', 'reversed') then
    update public.invite_wallets set balance = balance + v_payout.amount, updated_at = now()
     where project_id = v_payout.project_id and owner_discord_id = v_payout.owner_discord_id;
    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref)
         values (v_payout.project_id, v_payout.owner_discord_id, 'clawback', v_payout.amount, 'cash', v_payout.id::text);
  end if;

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

-- - leaderboard: top inviters for a project by qualified-invite count (universal across reward types),   - \\
-- - with lifetime_earned surfaced when the inviter has an economy wallet.                                - \\
create or replace function public.invite_leaderboard(p_project_id uuid, p_limit int)
returns table(inviter_discord_id text, qualified_count bigint, lifetime_earned bigint)
language sql
stable
security definer
set search_path = public
as $$
  select a.inviter_discord_id,
         count(*)::bigint                     as qualified_count,
         coalesce(w.lifetime_earned, 0)::bigint as lifetime_earned
    from public.invite_attributions a
    left join public.invite_wallets w
      on w.project_id = a.project_id and w.owner_discord_id = a.inviter_discord_id
   where a.project_id = p_project_id and a.status = 'qualified'
   group by a.inviter_discord_id, w.lifetime_earned
   order by qualified_count desc, lifetime_earned desc
   limit greatest(coalesce(p_limit, 10), 1);
$$;

alter table public.invite_wallets        enable row level security;
alter table public.invite_wallet_ledger  enable row level security;
alter table public.invite_payouts        enable row level security;

revoke all on public.invite_wallets       from public, anon, authenticated;
revoke all on public.invite_wallet_ledger from public, anon, authenticated;
revoke all on public.invite_payouts       from public, anon, authenticated;
revoke execute on function public.invite_wallet_redeem(uuid, text, int)     from public, anon, authenticated;
revoke execute on function public.invite_payout_request(uuid, text, bigint) from public, anon, authenticated;
revoke execute on function public.invite_payout_settle(uuid, text, text)    from public, anon, authenticated;
revoke execute on function public.invite_leaderboard(uuid, int)             from public, anon, authenticated;

grant all on public.invite_wallets       to service_role;
grant all on public.invite_wallet_ledger to service_role;
grant all on public.invite_payouts       to service_role;
grant execute on function public.invite_wallet_redeem(uuid, text, int)     to service_role;
grant execute on function public.invite_payout_request(uuid, text, bigint) to service_role;
grant execute on function public.invite_payout_settle(uuid, text, text)    to service_role;
grant execute on function public.invite_leaderboard(uuid, int)             to service_role;
