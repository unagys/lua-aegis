-- - migration 131 · invite reversal + clawback + farm caps.                                            - \\
-- -                                                                                                     - \\
-- - migration 126 built the economy but left the exit door open: invite_attributions.status has a        - \\
-- - 'reversed' value that NOTHING ever writes. an invitee could join, qualify the inviter, and walk      - \\
-- - straight back out with the reward already paid. this migration adds the reversal path plus the two   - \\
-- - caps that make alt-farming expensive: same-network clustering and per-hour qualify velocity.         - \\
-- -                                                                                                       - \\
-- - ADDITIVE ONLY. no column is dropped, no existing row is rewritten, and every new column carries a     - \\
-- - default so existing rows stay valid. BACK UP FIRST (npm run db:backup in lua-aegis/).                  - \\

-- - attribution: when and why it was reversed, plus the network / device identity captured at qualify - \\
-- - time. the hashes are nullable because 'join' mode never sees the invitee's browser at all.         - \\
alter table public.invite_attributions
  add column if not exists reversed_at    timestamptz,
  add column if not exists reverse_reason text,
  add column if not exists ip_prefix_hash text,
  add column if not exists visitor_hash   text;

create index if not exists invite_attributions_cluster_idx
  on public.invite_attributions (project_id, inviter_discord_id, ip_prefix_hash)
  where ip_prefix_hash is not null;

create index if not exists invite_attributions_qualified_at_idx
  on public.invite_attributions (project_id, inviter_discord_id, qualified_at)
  where status = 'qualified';

-- - a clawback can exceed the current balance when the inviter already spent the reward. the shortfall - \\
-- - parks here instead of driving the wallet negative, and the next earn absorbs it.                    - \\
alter table public.invite_wallets
  add column if not exists clawback_deficit bigint not null default 0;

-- - farm caps. both are per inviter and both DEGRADE rather than reject: the attribution still         - \\
-- - qualifies (so the invitee is not punished for someone else's farming) but pays zero.               - \\
alter table public.invite_reward_configs
  add column if not exists max_per_ip_prefix    int not null default 3,
  add column if not exists max_qualify_per_hour int not null default 10;

-- - qualify, now with identity capture + the two caps. the original two-argument signature is kept as - \\
-- - a thin delegate so existing callers keep working while the bot / web paths move to the four-arg   - \\
-- - form that can pass the invitee's network prefix and visitor hash.                                  - \\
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

      insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref, idempotency_key)
           values (p_project_id, v_att.inviter_discord_id, 'clawback', v_applied_amt, v_cfg.reward_currency, 'deficit:' || v_att.id::text, 'deficit:' || v_att.id::text)
      on conflict (idempotency_key) where idempotency_key is not null do nothing;
    end if;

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

-- - back-compat delegate for callers that have no visitor identity to pass. - \\
create or replace function public.invite_try_qualify(p_project_id uuid, p_invitee_discord_id text)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.invite_try_qualify(p_project_id, p_invitee_discord_id, null::text, null::text);
$$;

-- - reverse a qualified attribution and take the reward back.                                          - \\
-- -                                                                                                     - \\
-- - idempotent on the attribution row (a second call finds status <> 'qualified' and no-ops) and on the  - \\
-- - ledger (idempotency_key 'clawback:<attribution_id>'). the wallet never goes negative: whatever the   - \\
-- - inviter already spent parks in clawback_deficit and is absorbed by their next earn.                  - \\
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

    insert into public.invite_wallet_ledger(project_id, owner_discord_id, kind, amount, currency, ref, idempotency_key)
         values (p_project_id, v_att.inviter_discord_id, 'clawback', v_amount, coalesce(v_cfg.reward_currency, 'points'), v_att.id::text, 'clawback:' || v_att.id::text)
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

-- - keep every state-changing invite RPC behind the server-side service role. - \\
revoke execute on function public.invite_try_qualify(uuid, text, text, text)    from public, anon, authenticated;
revoke execute on function public.invite_try_qualify(uuid, text)                from public, anon, authenticated;
revoke execute on function public.invite_reverse_attribution(uuid, text, text)   from public, anon, authenticated;

grant execute on function public.invite_try_qualify(uuid, text, text, text)    to service_role;
grant execute on function public.invite_try_qualify(uuid, text)                to service_role;
grant execute on function public.invite_reverse_attribution(uuid, text, text)   to service_role;
