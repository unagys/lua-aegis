-- - 142 - preserve the real ISO code used by Invite Rewards cash amounts. This migration is additive. - \\
-- - Audit existing cash rows and run npm run db:backup before applying it outside development.          - \\

alter table public.invite_reward_configs
  add column if not exists cash_currency_code text not null default 'IDR';

alter table public.invite_wallets
  add column if not exists currency_code text;

alter table public.invite_wallet_ledger
  add column if not exists currency_code text;

alter table public.invite_payouts
  add column if not exists currency_code text;

-- - Existing cash rows predate ISO storage. Their documented compatibility currency is IDR. - \\
update public.invite_wallets
   set currency_code = 'IDR'
 where currency = 'cash' and currency_code is null;

update public.invite_wallet_ledger
   set currency_code = 'IDR'
 where currency = 'cash' and currency_code is null;

update public.invite_payouts
   set currency_code = 'IDR'
 where currency = 'cash' and currency_code is null;

alter table public.invite_reward_configs
  add constraint invite_reward_configs_cash_currency_code_check
  check (cash_currency_code ~ '^[A-Z]{3}$') not valid;
alter table public.invite_reward_configs
  validate constraint invite_reward_configs_cash_currency_code_check;

alter table public.invite_wallets
  add constraint invite_wallets_currency_code_check
  check ((currency = 'cash' and currency_code is not null and currency_code ~ '^[A-Z]{3}$') or (currency = 'points' and currency_code is null)) not valid;
alter table public.invite_wallets
  validate constraint invite_wallets_currency_code_check;

alter table public.invite_wallet_ledger
  add constraint invite_wallet_ledger_currency_code_check
  check ((currency = 'cash' and currency_code is not null and currency_code ~ '^[A-Z]{3}$') or (currency = 'points' and currency_code is null)) not valid;
alter table public.invite_wallet_ledger
  validate constraint invite_wallet_ledger_currency_code_check;

alter table public.invite_payouts
  add constraint invite_payouts_currency_code_check
  check (currency <> 'cash' or (currency_code is not null and currency_code ~ '^[A-Z]{3}$')) not valid;
alter table public.invite_payouts
  validate constraint invite_payouts_currency_code_check;

-- - Stamp config currency on every economy earn while retaining the current locks and idempotency keys. - \\
create or replace function public.invite_try_qualify(
  p_project_id         uuid,
  p_invitee_discord_id text,
  p_ip_prefix_hash     text,
  p_visitor_hash       text
)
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
  v_cluster   int;
  v_recent    int;
  v_deficit   bigint;
  v_applied_amt bigint;
  v_existing_currency text;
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

  if v_cfg.reward_type = 'cash' then
    select currency_code into v_existing_currency
      from public.invite_wallets
     where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id
     for update;

    if found and v_existing_currency is distinct from v_cfg.cash_currency_code then
      return jsonb_build_object('qualified', false, 'reason', 'currency_mismatch');
    end if;
  end if;

  -- - stamp the identity we saw at qualify time so the cluster cap has something to count. - \\
  update public.invite_attributions
     set status         = 'qualified',
         qualified_at   = now(),
         ip_prefix_hash = coalesce(p_ip_prefix_hash, ip_prefix_hash),
         visitor_hash   = coalesce(p_visitor_hash,   visitor_hash)
   where id = v_att.id;

  select count(*) into v_count
    from public.invite_attributions
   where project_id = p_project_id and inviter_discord_id = v_att.inviter_discord_id and status = 'qualified';

  -- - beyond the count cap → qualified but zero reward, no ledger, no payout. - \\
  if v_cfg.per_inviter_cap > 0 and v_count > v_cfg.per_inviter_cap then
    update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
    return jsonb_build_object('qualified', true, 'capped', true, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  -- - CLUSTER CAP: N qualified invitees sharing a machine or a network prefix with the same inviter is - \\
  -- - the signature of one person cycling alt accounts. either signal counts, because they catch        - \\
  -- - different farms: the HWID catches one PC behind many IPs, the prefix catches many PCs on one      - \\
  -- - connection. counted only when a signal was actually captured, so 'join' mode (which never sees    - \\
  -- - the invitee's device at all) is unaffected.                                                       - \\
  if v_cfg.max_per_ip_prefix > 0 and (p_ip_prefix_hash is not null or p_visitor_hash is not null) then
    select count(*) into v_cluster
      from public.invite_attributions
     where project_id         = p_project_id
       and inviter_discord_id = v_att.inviter_discord_id
       and status             = 'qualified'
       and (
            (p_ip_prefix_hash is not null and ip_prefix_hash = p_ip_prefix_hash)
         or (p_visitor_hash   is not null and visitor_hash   = p_visitor_hash)
       );

    if v_cluster > v_cfg.max_per_ip_prefix then
      update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
      return jsonb_build_object('qualified', true, 'cluster_capped', true, 'inviter_discord_id', v_att.inviter_discord_id);
    end if;
  end if;

  -- - VELOCITY CAP: a burst of qualifies in one hour is a script, not a community. - \\
  if v_cfg.max_qualify_per_hour > 0 then
    select count(*) into v_recent
      from public.invite_attributions
     where project_id         = p_project_id
       and inviter_discord_id = v_att.inviter_discord_id
       and status             = 'qualified'
       and qualified_at       > now() - interval '1 hour';

    if v_recent > v_cfg.max_qualify_per_hour then
      update public.invite_attributions set reward_amount = 0, reward_type = v_cfg.reward_type where id = v_att.id;
      return jsonb_build_object('qualified', true, 'velocity_capped', true, 'inviter_discord_id', v_att.inviter_discord_id);
    end if;
  end if;

  select coalesce(sum((m->>'bonus')::int), 0) into v_milestone
    from jsonb_array_elements(coalesce(v_cfg.milestones, '[]'::jsonb)) as m
   where (m->>'count')::int = v_count;

  v_is_econ := v_cfg.reward_type in ('points', 'cash');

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
        'currency_code',      (case when v_cfg.reward_currency = 'cash' then v_cfg.cash_currency_code else null end),
        'reward_amount',      0
      );
    end if;

    update public.invite_attributions set reward_type = v_cfg.reward_type, reward_amount = v_amount where id = v_att.id;
    update public.invite_reward_configs set budget_spent = budget_spent + v_amount, updated_at = now() where project_id = p_project_id;

    insert into public.invite_wallets(project_id, owner_discord_id, balance, lifetime_earned, currency, currency_code)
         values (p_project_id, v_att.inviter_discord_id, v_amount, v_amount, v_cfg.reward_currency, case when v_cfg.reward_currency = 'cash' then v_cfg.cash_currency_code else null end)
    on conflict (project_id, owner_discord_id) do update
       set balance         = invite_wallets.balance + excluded.balance,
           lifetime_earned = invite_wallets.lifetime_earned + excluded.lifetime_earned,
           updated_at      = now();

    -- - settle any outstanding clawback deficit out of this earn before the inviter can spend it. - \\
    select clawback_deficit into v_deficit
      from public.invite_wallets
     where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id
     for update;

    if coalesce(v_deficit, 0) > 0 then
      v_applied_amt := least(v_deficit, v_amount);
      update public.invite_wallets
         set balance          = greatest(balance - v_applied_amt, 0),
             clawback_deficit = clawback_deficit - v_applied_amt,
             updated_at       = now()
       where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id;

      insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, currency_code, ref, idempotency_key)
           values (p_project_id, v_att.inviter_discord_id, 'clawback', v_applied_amt, v_cfg.reward_currency, case when v_cfg.reward_currency = 'cash' then v_cfg.cash_currency_code else null end, 'deficit:' || v_att.id::text, 'deficit:' || v_att.id::text)
      on conflict (idempotency_key) where idempotency_key is not null do nothing;
    end if;

    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, currency_code, ref, idempotency_key)
         values (p_project_id, v_att.inviter_discord_id, 'earn', v_amount, v_cfg.reward_currency, case when v_cfg.reward_currency = 'cash' then v_cfg.cash_currency_code else null end, v_att.id::text, 'earn:' || v_att.id::text)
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
        'currency_code',      (case when v_cfg.reward_currency = 'cash' then v_cfg.cash_currency_code else null end),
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


-- - Preserve the stamped cash code on reversal ledger entries. - \\
create or replace function public.invite_reverse_attribution(
  p_project_id         uuid,
  p_invitee_discord_id text,
  p_reason             text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_att      public.invite_attributions%rowtype;
  v_cfg      public.invite_reward_configs%rowtype;
  v_wallet   public.invite_wallets%rowtype;
  v_amount   bigint;
  v_take     bigint;
  v_deficit  bigint;
  v_target   uuid;
  v_now      bigint := extract(epoch from now())::bigint;
begin
  select * into v_att
    from public.invite_attributions
   where project_id = p_project_id and invitee_discord_id = p_invitee_discord_id
   for update;

  if not found then
    return jsonb_build_object('reversed', false, 'reason', 'not_found');
  end if;
  if v_att.status = 'reversed' then
    return jsonb_build_object('reversed', false, 'reason', 'already_reversed');
  end if;

  select * into v_cfg from public.invite_reward_configs where project_id = p_project_id;

  -- - a pending attribution never paid anything, so reversing it is just bookkeeping. - \\
  if v_att.status <> 'qualified' then
    update public.invite_attributions
       set status = 'reversed', reversed_at = now(), reverse_reason = left(coalesce(p_reason, 'reversed'), 200)
     where id = v_att.id;
    return jsonb_build_object('reversed', true, 'clawed_back', 0, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  -- - MATURATION WINDOW: only claw back rewards that are still inside the hold. an earn the inviter    - \\
  -- - has legitimately held past maturation (and may already have cashed out) is not retroactively     - \\
  -- - taken — that would punish honest inviters for an invitee who left months later.                  - \\
  if found and coalesce(v_cfg.maturation_days, 0) > 0
     and v_att.qualified_at is not null
     and v_att.qualified_at < now() - make_interval(days => v_cfg.maturation_days) then
    update public.invite_attributions
       set status = 'reversed', reversed_at = now(), reverse_reason = left(coalesce(p_reason, 'reversed'), 200)
     where id = v_att.id;
    return jsonb_build_object('reversed', true, 'clawed_back', 0, 'matured', true, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  v_amount := coalesce(v_att.reward_amount, 0);

  update public.invite_attributions
     set status = 'reversed', reversed_at = now(), reverse_reason = left(coalesce(p_reason, 'reversed'), 200)
   where id = v_att.id;

  if v_amount <= 0 then
    return jsonb_build_object('reversed', true, 'clawed_back', 0, 'inviter_discord_id', v_att.inviter_discord_id);
  end if;

  -- - economy currencies: debit the wallet, park any shortfall, and release the budget. - \\
  if v_att.reward_type in ('points', 'cash') then
    select * into v_wallet
      from public.invite_wallets
     where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id
     for update;

    v_take    := least(coalesce(v_wallet.balance, 0), v_amount);
    v_deficit := v_amount - v_take;

    if found then
      update public.invite_wallets
         set balance          = balance - v_take,
             clawback_deficit = clawback_deficit + v_deficit,
             updated_at       = now()
       where project_id = p_project_id and owner_discord_id = v_att.inviter_discord_id;
    end if;

    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, currency_code, ref, idempotency_key)
         values (p_project_id, v_att.inviter_discord_id, 'clawback', v_amount, coalesce(v_cfg.reward_currency, 'points'), case when v_att.reward_type = 'cash' then coalesce(v_wallet.currency_code, v_cfg.cash_currency_code) else null end, v_att.id::text, 'clawback:' || v_att.id::text)
    on conflict (idempotency_key) where idempotency_key is not null do nothing;

    update public.invite_reward_configs
       set budget_spent = greatest(budget_spent - v_amount, 0), updated_at = now()
     where project_id = p_project_id;

    return jsonb_build_object(
      'reversed',           true,
      'clawed_back',        v_take,
      'deficit',            v_deficit,
      'inviter_discord_id', v_att.inviter_discord_id
    );
  end if;

  -- - whitelist_days: take the granted days back off the key we extended, floored at now so a reversal - \\
  -- - can shorten a key but never retro-expire one the inviter earned elsewhere.                        - \\
  if v_att.reward_type = 'whitelist_days' then
    select applied_user_id into v_target
      from public.invite_reward_ledger
     where attribution_id = v_att.id;

    if v_target is not null then
      update public.users
         set key_expire = greatest(coalesce(key_expire, v_now) - v_amount * 86400, v_now),
             updated_at = now()
       where id = v_target;
    end if;
  end if;

  return jsonb_build_object('reversed', true, 'clawed_back', v_amount, 'inviter_discord_id', v_att.inviter_discord_id);
end;
$$;


-- - Preserve the wallet cash code on payout and refund rows. - \\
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

  insert into public.invite_payouts(project_id, owner_discord_id, amount, currency, currency_code, status, provider)
       values (p_project_id, p_owner_discord_id, p_amount, 'cash', coalesce(v_wallet.currency_code, v_cfg.cash_currency_code), 'pending', v_cfg.payout_provider)
    returning id into v_payout;

  insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, currency_code, ref)
       values (p_project_id, p_owner_discord_id, 'payout', p_amount, 'cash', coalesce(v_wallet.currency_code, v_cfg.cash_currency_code), v_payout::text);

  return jsonb_build_object('ok', true, 'payout_id', v_payout, 'amount', p_amount, 'balance', v_wallet.balance - p_amount, 'currency_code', coalesce(v_wallet.currency_code, v_cfg.cash_currency_code));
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
    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, currency_code, ref)
         values (v_payout.project_id, v_payout.owner_discord_id, 'clawback', v_payout.amount, 'cash', v_payout.currency_code, v_payout.id::text);
  end if;

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

-- - leaderboard: top inviters for a project by qualified-invite count (universal across reward types),   - \\
-- - with lifetime_earned surfaced when the inviter has an economy wallet.                                - \\

-- - Keep each replaced state-changing function restricted to the server-side service role. - \\
revoke execute on function public.invite_try_qualify(uuid, text, text, text)  from public, anon, authenticated;
revoke execute on function public.invite_reverse_attribution(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.invite_payout_request(uuid, text, bigint) from public, anon, authenticated;
revoke execute on function public.invite_payout_settle(uuid, text, text) from public, anon, authenticated;

grant execute on function public.invite_try_qualify(uuid, text, text, text)  to service_role;
grant execute on function public.invite_reverse_attribution(uuid, text, text) to service_role;
grant execute on function public.invite_payout_request(uuid, text, bigint) to service_role;
grant execute on function public.invite_payout_settle(uuid, text, text) to service_role;
