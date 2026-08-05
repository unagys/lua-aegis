-- - 133 - platform affiliate program. additive only. verified affiliates earn cash commission on    - \
-- - the first three successful payments from referrals attributed after approval. standard referral - \
-- - credit remains the fallback. cash is held for 30 days, payout is reserved atomically, and every - \
-- - reward mutation has an idempotent reversal path. run `npm run db:backup` before applying.         - \

alter table public.payments
  add column if not exists payer_identity_hash      text,
  add column if not exists payer_email_hash         text,
  add column if not exists checkout_ip_prefix_hash text,
  add column if not exists recurring_amount_cents  int;

create index if not exists payments_payer_identity_idx
  on public.payments (payer_identity_hash, status)
  where payer_identity_hash is not null;

create index if not exists payments_payer_email_idx
  on public.payments (payer_email_hash, status)
  where payer_email_hash is not null;

alter table public.referral_events
  add column if not exists reward_mode                text not null default 'standard',
  add column if not exists program_version            int  not null default 1,
  add column if not exists qualifying_payment_id      uuid references public.payments(id) on delete set null,
  add column if not exists attribution_ip_prefix_hash text,
  add column if not exists base_credit_awarded_cents  int  not null default 0,
  add column if not exists milestone_credit_cents     int  not null default 0,
  add column if not exists reversed_at                timestamptz,
  add column if not exists reverse_reason             text;

do $$
begin
  alter table public.referral_events
    add constraint referral_events_reward_mode_check
    check (reward_mode in ('standard', 'cash'));
exception when duplicate_object then null;
end $$;

create index if not exists referral_events_referrer_ip_idx
  on public.referral_events (referrer_id, attribution_ip_prefix_hash, created_at)
  where attribution_ip_prefix_hash is not null;

create table if not exists public.referral_affiliates (
  account_id                    uuid        primary key references public.accounts(id) on delete cascade,
  status                        text        not null default 'standard' check (status in ('standard', 'under_review', 'verified', 'suspended', 'rejected')),
  primary_channel               text        null check (primary_channel is null or primary_channel in ('discord', 'youtube', 'tiktok', 'website', 'other')),
  source_url                    text        null,
  promotion_description         text        null,
  program_version               int         not null default 1,
  terms_accepted_at             timestamptz null,
  applied_at                    timestamptz null,
  reviewed_at                   timestamptz null,
  rejected_at                   timestamptz null,
  suspended_at                  timestamptz null,
  review_reason                 text        null,
  payout_email_encrypted        text        null,
  payout_email_hash             text        null,
  payout_email_masked           text        null,
  created_at                    timestamptz not null default now(),
  updated_at                    timestamptz not null default now()
);

create table if not exists public.referral_affiliate_audit (
  id          uuid        primary key default gen_random_uuid(),
  account_id  uuid        not null references public.accounts(id) on delete cascade,
  actor_id    uuid        null references public.accounts(id) on delete set null,
  action      text        not null,
  reason      text        null,
  metadata    jsonb       not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists referral_affiliate_audit_account_idx
  on public.referral_affiliate_audit (account_id, created_at desc);

create table if not exists public.referral_milestone_awards (
  id                   uuid        primary key default gen_random_uuid(),
  referrer_id          uuid        not null references public.accounts(id) on delete cascade,
  referral_event_id    uuid        not null references public.referral_events(id) on delete cascade,
  threshold            int         not null,
  credit_cents         int         not null,
  status               text        not null default 'active' check (status in ('active', 'reversed')),
  created_at           timestamptz not null default now(),
  reversed_at          timestamptz null,
  reverse_reason       text        null
);

create unique index if not exists referral_milestone_active_uidx
  on public.referral_milestone_awards (referrer_id, threshold)
  where status = 'active';

create table if not exists public.referral_commissions (
  id                    uuid        primary key default gen_random_uuid(),
  referrer_id           uuid        not null references public.accounts(id) on delete cascade,
  referred_id           uuid        not null references public.accounts(id) on delete cascade,
  referral_event_id     uuid        not null references public.referral_events(id) on delete cascade,
  payment_id            uuid        not null references public.payments(id) on delete cascade,
  payment_sequence      int         not null check (payment_sequence between 1 and 3),
  captured_basis_cents  int         not null check (captured_basis_cents >= 0),
  commission_bps        int         not null check (commission_bps between 0 and 10000),
  commission_cents      int         not null check (commission_cents >= 0),
  status                text        not null default 'pending' check (status in ('pending', 'quarantined', 'reversed')),
  risk_reason           text        null,
  matures_at            timestamptz not null,
  created_at            timestamptz not null default now(),
  released_at           timestamptz null,
  reversed_at           timestamptz null,
  reverse_reason        text        null,
  constraint referral_commissions_payment_uniq unique (payment_id)
);

create index if not exists referral_commissions_referrer_idx
  on public.referral_commissions (referrer_id, status, created_at desc);

create table if not exists public.referral_cash_wallets (
  account_id             uuid        primary key references public.accounts(id) on delete cascade,
  balance_cents          bigint      not null default 0,
  lifetime_earned_cents  bigint      not null default 0,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table if not exists public.referral_cash_ledger (
  id               uuid        primary key default gen_random_uuid(),
  account_id       uuid        not null references public.accounts(id) on delete cascade,
  kind             text        not null check (kind in ('earn', 'payout', 'clawback', 'adjust')),
  amount_cents     bigint      not null,
  ref              text        null,
  idempotency_key  text        null,
  created_at       timestamptz not null default now()
);

create unique index if not exists referral_cash_ledger_idem_uidx
  on public.referral_cash_ledger (idempotency_key)
  where idempotency_key is not null;

create index if not exists referral_cash_ledger_account_idx
  on public.referral_cash_ledger (account_id, created_at desc);

create or replace function public.referral_cash_ledger_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'referral cash ledger is append-only';
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'referral_cash_ledger_append_only_trigger'
       and tgrelid = 'public.referral_cash_ledger'::regclass
       and not tgisinternal
  ) then
    create trigger referral_cash_ledger_append_only_trigger
      before update or delete on public.referral_cash_ledger
      for each row execute function public.referral_cash_ledger_append_only();
  end if;
end $$;

create table if not exists public.referral_payouts (
  id                           uuid        primary key default gen_random_uuid(),
  account_id                   uuid        not null references public.accounts(id) on delete cascade,
  amount_cents                 bigint      not null check (amount_cents > 0),
  currency                     text        not null default 'USD',
  status                       text        not null default 'pending' check (status in ('pending', 'paid', 'failed', 'reversed')),
  provider                     text        not null default 'paypal',
  provider_ref                 text        null,
  destination_email_encrypted text        not null,
  destination_email_hash      text        not null,
  destination_email_masked    text        not null,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),
  paid_at                      timestamptz null
);

create unique index if not exists referral_payouts_one_pending_uidx
  on public.referral_payouts (account_id)
  where status = 'pending';

create index if not exists referral_payouts_status_idx
  on public.referral_payouts (status, created_at desc);

-- - set-once signup attribution. affiliate status is read while the referrer row is locked, so the - \
-- - reward mode is a durable snapshot and can never become cash retroactively.                       - \
create or replace function public.referral_link_new_user(
  p_referred_id               uuid,
  p_referrer_id               uuid,
  p_bonus_obf                 int,
  p_discount_pct              int,
  p_program_version           int,
  p_attribution_ip_prefix_hash text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_mode   text := 'standard';
begin
  if p_referred_id = p_referrer_id then
    return jsonb_build_object('linked', false, 'reason', 'self_referral');
  end if;
  if exists (
    select 1
      from public.accounts referred
      join public.accounts referrer on referrer.id = p_referrer_id
     where referred.id = p_referred_id
       and referred.discord_id is not null
       and referred.discord_id = referrer.discord_id
  ) then
    return jsonb_build_object('linked', false, 'reason', 'self_referral_identity');
  end if;

  perform 1 from public.accounts where id = p_referrer_id for update;
  if not found then
    return jsonb_build_object('linked', false, 'reason', 'referrer_missing');
  end if;

  select status into v_status
    from public.referral_affiliates
   where account_id = p_referrer_id
   for update;
  if v_status = 'verified' then v_mode := 'cash'; end if;

  update public.accounts
     set referred_by                 = p_referrer_id,
         obf_bonus                   = obf_bonus + greatest(coalesce(p_bonus_obf, 0), 0),
         first_purchase_discount_pct = greatest(first_purchase_discount_pct, greatest(coalesce(p_discount_pct, 0), 0)),
         updated_at                  = now()
   where id = p_referred_id and referred_by is null;

  if not found then
    return jsonb_build_object('linked', false, 'reason', 'already_attributed');
  end if;

  insert into public.referral_events(
    referrer_id, referred_id, status, reward_mode, program_version, attribution_ip_prefix_hash
  ) values (
    p_referrer_id, p_referred_id, 'pending', v_mode, greatest(coalesce(p_program_version, 1), 1), p_attribution_ip_prefix_hash
  ) on conflict (referred_id) do nothing;

  return jsonb_build_object('linked', true, 'reward_mode', v_mode);
end;
$$;

-- - process a completed payment. standard mode pays base credit once. cash mode creates one           - \
-- - commission for each of the first three non-reversed payments. risk signals quarantine cash but  - \
-- - never interfere with the referred customer's plan grant.                                         - \
create or replace function public.referral_process_payment(
  p_referred_id        uuid,
  p_payment_id         uuid,
  p_base_credit_cents  int,
  p_base_obf           int,
  p_milestones         jsonb,
  p_commission_bps     int,
  p_payment_limit      int,
  p_maturation_days    int,
  p_ip_signup_limit    int,
  p_velocity_limit     int,
  p_refund_min_payments int,
  p_refund_rate_pct    int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event              public.referral_events%rowtype;
  v_payment            public.payments%rowtype;
  v_affiliate_status   text;
  v_new_count          int := 0;
  v_milestone          int := 0;
  v_threshold          int;
  v_sequence           int;
  v_commission         int;
  v_risk               text := null;
  v_payer_accounts     int := 0;
  v_ip_cluster         int := 0;
  v_recent             int := 0;
  v_money_total        int := 0;
  v_refunded_total     int := 0;
  v_commission_id      uuid;
begin
  select * into v_payment from public.payments where id = p_payment_id;
  if not found or v_payment.account_id <> p_referred_id or v_payment.status <> 'completed' then
    return jsonb_build_object('processed', false, 'reason', 'invalid_payment');
  end if;

  select * into v_event
    from public.referral_events
   where referred_id = p_referred_id
   for update;

  if not found then
    return jsonb_build_object('processed', false, 'reason', 'no_referral');
  end if;

  perform 1 from public.accounts where id = v_event.referrer_id for update;

  select status into v_affiliate_status
    from public.referral_affiliates
   where account_id = v_event.referrer_id
   for update;

  if v_event.attribution_ip_prefix_hash is null and v_payment.checkout_ip_prefix_hash is not null then
    update public.referral_events
       set attribution_ip_prefix_hash = v_payment.checkout_ip_prefix_hash
     where id = v_event.id;
    v_event.attribution_ip_prefix_hash := v_payment.checkout_ip_prefix_hash;
  end if;

  if (v_payment.payer_identity_hash is not null or v_payment.payer_email_hash is not null) and (
    exists (
      select 1 from public.payments
       where account_id = v_event.referrer_id
         and (
           payer_identity_hash = v_payment.payer_identity_hash
           or (v_payment.payer_email_hash is not null and payer_email_hash = v_payment.payer_email_hash)
         )
         and status in ('completed', 'refunded')
    ) or exists (
      select 1 from public.referral_affiliates
       where account_id = v_event.referrer_id
         and payout_email_hash = v_payment.payer_email_hash
    )
  ) then
    return jsonb_build_object('processed', false, 'reason', 'self_payer_identity');
  end if;

  if v_event.status in ('pending', 'reversed') then
    update public.referral_events
       set status                       = 'qualified',
           qualified_at                = now(),
           qualifying_payment_id       = p_payment_id,
           base_credit_awarded_cents   = case when v_event.reward_mode = 'standard' then greatest(coalesce(p_base_credit_cents, 0), 0) else 0 end,
           obf_awarded                  = greatest(coalesce(p_base_obf, 0), 0),
           reversed_at                 = null,
           reverse_reason              = null
     where id = v_event.id;

    select count(*) into v_new_count
      from public.referral_events
     where referrer_id = v_event.referrer_id and status = 'qualified';

    select coalesce((m->>'credit_cents')::int, 0), coalesce((m->>'count')::int, 0)
      into v_milestone, v_threshold
      from jsonb_array_elements(coalesce(p_milestones, '[]'::jsonb)) as m
     where (m->>'count')::int = v_new_count
     limit 1;
    v_milestone := coalesce(v_milestone, 0);

    if v_milestone > 0 then
      insert into public.referral_milestone_awards(referrer_id, referral_event_id, threshold, credit_cents)
           values (v_event.referrer_id, v_event.id, v_threshold, v_milestone)
      on conflict (referrer_id, threshold) where status = 'active' do nothing
      returning credit_cents into v_milestone;
      v_milestone := coalesce(v_milestone, 0);
    end if;

    update public.referral_events
       set milestone_credit_cents = v_milestone,
           credit_awarded_cents   = (case when v_event.reward_mode = 'standard' then greatest(coalesce(p_base_credit_cents, 0), 0) else 0 end) + v_milestone
     where id = v_event.id;

    update public.accounts
       set referral_credit_cents = referral_credit_cents
                                 + (case when v_event.reward_mode = 'standard' then greatest(coalesce(p_base_credit_cents, 0), 0) else 0 end)
                                 + v_milestone,
           obf_bonus             = obf_bonus + greatest(coalesce(p_base_obf, 0), 0),
           updated_at            = now()
     where id = v_event.referrer_id;
  end if;

  if v_event.reward_mode <> 'cash' then
    return jsonb_build_object('processed', true, 'reward_mode', 'standard', 'qualified_count', v_new_count);
  end if;

  if exists (select 1 from public.referral_commissions where payment_id = p_payment_id) then
    return jsonb_build_object('processed', false, 'reason', 'already_processed');
  end if;

  select count(*) + 1 into v_sequence
    from public.referral_commissions
   where referral_event_id = v_event.id and status <> 'reversed';

  if v_sequence > least(greatest(coalesce(p_payment_limit, 3), 1), 3) then
    return jsonb_build_object('processed', true, 'reward_mode', 'cash', 'commissioned', false, 'reason', 'payment_limit');
  end if;

  if v_affiliate_status = 'suspended' then
    v_risk := 'affiliate_suspended';
  elsif coalesce(v_affiliate_status, 'standard') <> 'verified' then
    v_risk := 'affiliate_not_verified';
  elsif v_payment.payer_identity_hash is null then
    v_risk := 'payer_identity_missing';
  end if;

  if v_risk is null and v_payment.payer_identity_hash is not null then
    select count(distinct account_id) into v_payer_accounts
      from public.payments
     where payer_identity_hash = v_payment.payer_identity_hash
       and status in ('completed', 'refunded');
    if v_payer_accounts > 1 then v_risk := 'payer_identity_reused'; end if;
  end if;

  if v_risk is null and v_event.attribution_ip_prefix_hash is not null then
    select count(*) into v_ip_cluster
      from public.referral_events
     where referrer_id = v_event.referrer_id
       and attribution_ip_prefix_hash = v_event.attribution_ip_prefix_hash
       and created_at > now() - interval '24 hours';
    if v_ip_cluster > greatest(coalesce(p_ip_signup_limit, 3), 0) then v_risk := 'ip_cluster'; end if;
  end if;

  if v_risk is null then
    select count(*) into v_recent
      from public.referral_commissions
     where referrer_id = v_event.referrer_id and created_at > now() - interval '1 hour';
    if v_recent >= greatest(coalesce(p_velocity_limit, 10), 1) - 1 then v_risk := 'payment_velocity'; end if;
  end if;

  if v_risk is null then
    select count(*), count(*) filter (where p.status = 'refunded')
      into v_money_total, v_refunded_total
      from public.payments p
      join public.referral_events e on e.referred_id = p.account_id
     where e.referrer_id = v_event.referrer_id and p.status in ('completed', 'refunded');
    if v_money_total >= greatest(coalesce(p_refund_min_payments, 5), 1)
      and v_refunded_total * 100 >= v_money_total * least(greatest(coalesce(p_refund_rate_pct, 20), 0), 100) then
      v_risk := 'refund_rate';
    end if;
  end if;

  v_commission := floor(v_payment.amount_cents::numeric * greatest(coalesce(p_commission_bps, 0), 0) / 10000)::int;

  insert into public.referral_commissions(
    referrer_id, referred_id, referral_event_id, payment_id, payment_sequence,
    captured_basis_cents, commission_bps, commission_cents, status, risk_reason, matures_at
  ) values (
    v_event.referrer_id, v_event.referred_id, v_event.id, p_payment_id, v_sequence,
    v_payment.amount_cents, greatest(coalesce(p_commission_bps, 0), 0), v_commission,
    case when v_risk is null then 'pending' else 'quarantined' end,
    v_risk,
    now() + make_interval(days => greatest(coalesce(p_maturation_days, 30), 0))
  ) returning id into v_commission_id;

  if v_risk is null and v_commission > 0 then
    insert into public.referral_cash_wallets(account_id, balance_cents, lifetime_earned_cents)
         values (v_event.referrer_id, v_commission, v_commission)
    on conflict (account_id) do update
       set balance_cents         = referral_cash_wallets.balance_cents + excluded.balance_cents,
           lifetime_earned_cents = referral_cash_wallets.lifetime_earned_cents + excluded.lifetime_earned_cents,
           updated_at            = now();

    insert into public.referral_cash_ledger(account_id, kind, amount_cents, ref, idempotency_key)
         values (v_event.referrer_id, 'earn', v_commission, v_commission_id::text, 'earn:' || v_commission_id::text)
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;

  return jsonb_build_object(
    'processed', true,
    'reward_mode', 'cash',
    'commissioned', true,
    'commission_id', v_commission_id,
    'commission_cents', v_commission,
    'quarantined', v_risk is not null,
    'risk_reason', v_risk
  );
end;
$$;

-- - reverse a refunded payment. another completed payment keeps the customer qualified; otherwise - \
-- - the standard reward and every no-longer-earned milestone are clawed back.                        - \
create or replace function public.referral_reverse_payment(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_commission        public.referral_commissions%rowtype;
  v_event             public.referral_events%rowtype;
  v_other_payment     uuid;
  v_new_count         int := 0;
  v_milestone_reverse int := 0;
  v_total_reverse     int := 0;
  v_commission_reversed boolean := false;
begin
  select * into v_commission
    from public.referral_commissions
   where payment_id = p_payment_id
   for update;

  if found and v_commission.status <> 'reversed' then
    if v_commission.status = 'pending' and v_commission.commission_cents > 0 then
      insert into public.referral_cash_wallets(account_id, balance_cents, lifetime_earned_cents)
           values (v_commission.referrer_id, -v_commission.commission_cents, 0)
      on conflict (account_id) do update
         set balance_cents = referral_cash_wallets.balance_cents - v_commission.commission_cents,
             updated_at    = now();

      insert into public.referral_cash_ledger(account_id, kind, amount_cents, ref, idempotency_key)
           values (v_commission.referrer_id, 'clawback', v_commission.commission_cents, v_commission.id::text, 'clawback:' || v_commission.id::text)
      on conflict (idempotency_key) where idempotency_key is not null do nothing;
    end if;

    update public.referral_commissions
       set status = 'reversed', reversed_at = now(), reverse_reason = left(coalesce(p_reason, 'refund'), 240)
     where id = v_commission.id;
    v_commission_reversed := true;
  end if;

  select * into v_event
    from public.referral_events
   where qualifying_payment_id = p_payment_id
   for update;

  if not found or v_event.status <> 'qualified' then
    return jsonb_build_object('reversed', v_commission_reversed, 'commission_only', true);
  end if;

  select p.id into v_other_payment
    from public.payments p
   where p.account_id = v_event.referred_id and p.status = 'completed' and p.id <> p_payment_id
   order by p.created_at asc, p.id asc
   limit 1;

  if v_other_payment is not null then
    update public.referral_events set qualifying_payment_id = v_other_payment where id = v_event.id;
    return jsonb_build_object('reversed', true, 'commission_only', true, 'qualification_preserved', true);
  end if;

  perform 1 from public.accounts where id = v_event.referrer_id for update;

  update public.referral_events
     set status = 'reversed', qualifying_payment_id = null, reversed_at = now(),
         reverse_reason = left(coalesce(p_reason, 'refund'), 240)
   where id = v_event.id;

  select count(*) into v_new_count
    from public.referral_events
   where referrer_id = v_event.referrer_id and status = 'qualified';

  select coalesce(sum(credit_cents), 0) into v_milestone_reverse
    from public.referral_milestone_awards
   where referrer_id = v_event.referrer_id and status = 'active' and threshold > v_new_count;

  update public.referral_milestone_awards
     set status = 'reversed', reversed_at = now(), reverse_reason = left(coalesce(p_reason, 'refund'), 240)
   where referrer_id = v_event.referrer_id and status = 'active' and threshold > v_new_count;

  v_total_reverse := greatest(coalesce(v_event.base_credit_awarded_cents, 0), 0) + v_milestone_reverse;

  update public.accounts
     set referral_credit_cents = referral_credit_cents - v_total_reverse,
         obf_bonus             = greatest(obf_bonus - greatest(coalesce(v_event.obf_awarded, 0), 0), 0),
         updated_at            = now()
   where id = v_event.referrer_id;

  return jsonb_build_object(
    'reversed', true,
    'credit_clawback_cents', v_total_reverse,
    'obf_clawback', greatest(coalesce(v_event.obf_awarded, 0), 0),
    'qualified_count', v_new_count
  );
end;
$$;

create or replace function public.referral_affiliate_apply(
  p_account_id             uuid,
  p_primary_channel        text,
  p_source_url             text,
  p_promotion_description  text,
  p_required_customers     int,
  p_clear_days             int,
  p_reapply_days           int,
  p_program_version        int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_affiliate public.referral_affiliates%rowtype;
  v_cleared   int := 0;
begin
  select count(*) into v_cleared
    from public.referral_events e
    join public.payments p on p.id = e.qualifying_payment_id
   where e.referrer_id = p_account_id
     and e.status = 'qualified'
     and p.status = 'completed'
     and e.qualified_at <= now() - make_interval(days => greatest(p_clear_days, 0));

  if v_cleared < greatest(p_required_customers, 1) then
    return jsonb_build_object('ok', false, 'reason', 'not_eligible', 'cleared', v_cleared);
  end if;

  select * into v_affiliate from public.referral_affiliates where account_id = p_account_id for update;
  if found and v_affiliate.status in ('under_review', 'verified', 'suspended') then
    return jsonb_build_object('ok', false, 'reason', v_affiliate.status);
  end if;
  if found and v_affiliate.status = 'rejected'
    and v_affiliate.rejected_at > now() - make_interval(days => greatest(p_reapply_days, 0)) then
    return jsonb_build_object('ok', false, 'reason', 'reapply_cooldown');
  end if;

  insert into public.referral_affiliates(
    account_id, status, primary_channel, source_url, promotion_description,
    program_version, terms_accepted_at, applied_at, updated_at
  ) values (
    p_account_id, 'under_review', p_primary_channel, nullif(p_source_url, ''), p_promotion_description,
    greatest(coalesce(p_program_version, 1), 1), now(), now(), now()
  ) on conflict (account_id) do update
     set status                = 'under_review',
         primary_channel       = excluded.primary_channel,
         source_url            = excluded.source_url,
         promotion_description = excluded.promotion_description,
         program_version       = excluded.program_version,
         terms_accepted_at     = excluded.terms_accepted_at,
         applied_at            = excluded.applied_at,
         reviewed_at           = null,
         rejected_at           = null,
         suspended_at          = null,
         review_reason         = null,
         updated_at            = now();

  insert into public.referral_affiliate_audit(account_id, actor_id, action, metadata)
       values (
         p_account_id,
         p_account_id,
         'applied',
         jsonb_build_object('cleared_customers', v_cleared, 'program_version', greatest(coalesce(p_program_version, 1), 1))
       );

  return jsonb_build_object('ok', true, 'status', 'under_review', 'cleared', v_cleared);
end;
$$;

create or replace function public.referral_affiliate_review(
  p_account_id           uuid,
  p_actor_id             uuid,
  p_action               text,
  p_reason               text,
  p_required_customers   int,
  p_clear_days           int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
  v_next    text;
  v_cleared int := 0;
begin
  select status into v_current from public.referral_affiliates where account_id = p_account_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;

  if p_action = 'approve' then
    select count(*) into v_cleared
      from public.referral_events e
      join public.payments p on p.id = e.qualifying_payment_id
     where e.referrer_id = p_account_id
       and e.status = 'qualified'
       and p.status = 'completed'
       and e.qualified_at <= now() - make_interval(days => greatest(p_clear_days, 0));
    if v_cleared < greatest(p_required_customers, 1) then
      return jsonb_build_object('ok', false, 'reason', 'not_eligible', 'cleared', v_cleared);
    end if;
  end if;

  v_next := case
    when p_action = 'approve'   and v_current = 'under_review' then 'verified'
    when p_action = 'reject'    and v_current = 'under_review' then 'rejected'
    when p_action = 'suspend'   and v_current = 'verified' then 'suspended'
    when p_action = 'reinstate' and v_current = 'suspended' then 'verified'
    else null
  end;
  if v_next is null then return jsonb_build_object('ok', false, 'reason', 'invalid_transition'); end if;

  update public.referral_affiliates
     set status        = v_next,
         reviewed_at   = now(),
         rejected_at   = case when v_next = 'rejected' then now() else null end,
         suspended_at  = case when v_next = 'suspended' then now() else null end,
         review_reason = left(nullif(coalesce(p_reason, ''), ''), 500),
         updated_at    = now()
   where account_id = p_account_id;

  insert into public.referral_affiliate_audit(account_id, actor_id, action, reason)
       values (p_account_id, p_actor_id, p_action, left(nullif(coalesce(p_reason, ''), ''), 500));

  return jsonb_build_object('ok', true, 'status', v_next);
end;
$$;

create or replace function public.referral_commission_release(p_commission_id uuid, p_actor_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_commission public.referral_commissions%rowtype;
begin
  select * into v_commission from public.referral_commissions where id = p_commission_id for update;
  if not found or v_commission.status <> 'quarantined' then
    return jsonb_build_object('ok', false, 'reason', 'not_quarantined');
  end if;
  if not exists (
    select 1 from public.referral_affiliates
     where account_id = v_commission.referrer_id and status = 'verified'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'affiliate_not_verified');
  end if;

  update public.referral_commissions
     set status = 'pending', risk_reason = null, released_at = now()
   where id = p_commission_id;

  insert into public.referral_cash_wallets(account_id, balance_cents, lifetime_earned_cents)
       values (v_commission.referrer_id, v_commission.commission_cents, v_commission.commission_cents)
  on conflict (account_id) do update
     set balance_cents         = referral_cash_wallets.balance_cents + excluded.balance_cents,
         lifetime_earned_cents = referral_cash_wallets.lifetime_earned_cents + excluded.lifetime_earned_cents,
         updated_at            = now();

  insert into public.referral_cash_ledger(account_id, kind, amount_cents, ref, idempotency_key)
       values (v_commission.referrer_id, 'earn', v_commission.commission_cents, v_commission.id::text, 'earn:' || v_commission.id::text)
  on conflict (idempotency_key) where idempotency_key is not null do nothing;

  insert into public.referral_affiliate_audit(account_id, actor_id, action, reason, metadata)
       values (v_commission.referrer_id, p_actor_id, 'commission_released', left(nullif(coalesce(p_reason, ''), ''), 500), jsonb_build_object('commission_id', p_commission_id));

  return jsonb_build_object('ok', true, 'status', 'pending');
end;
$$;

create or replace function public.referral_payout_request(
  p_account_id                  uuid,
  p_amount_cents                bigint,
  p_min_payout_cents            bigint,
  p_destination_email_encrypted text,
  p_destination_email_hash      text,
  p_destination_email_masked    text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet    public.referral_cash_wallets%rowtype;
  v_status    text;
  v_unmatured bigint := 0;
  v_matured   bigint := 0;
  v_payout    uuid;
begin
  if p_amount_cents is null or p_amount_cents < greatest(p_min_payout_cents, 1) then
    return jsonb_build_object('ok', false, 'reason', 'below_threshold', 'min', p_min_payout_cents);
  end if;

  select status into v_status from public.referral_affiliates where account_id = p_account_id for update;
  if v_status <> 'verified' then return jsonb_build_object('ok', false, 'reason', 'not_verified'); end if;
  if exists (
    select 1
      from public.payments p
      join public.referral_events e on e.referred_id = p.account_id
     where e.referrer_id = p_account_id
       and p.status in ('completed', 'refunded')
       and p.payer_email_hash = p_destination_email_hash
  ) then
    return jsonb_build_object('ok', false, 'reason', 'destination_matches_referral_payer');
  end if;
  if exists (select 1 from public.referral_payouts where account_id = p_account_id and status = 'pending') then
    return jsonb_build_object('ok', false, 'reason', 'pending_exists');
  end if;

  select * into v_wallet from public.referral_cash_wallets where account_id = p_account_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_wallet'); end if;

  select coalesce(sum(commission_cents), 0) into v_unmatured
    from public.referral_commissions
   where referrer_id = p_account_id and status = 'pending' and matures_at > now();

  v_matured := greatest(v_wallet.balance_cents - v_unmatured, 0);
  if p_amount_cents > v_matured then
    return jsonb_build_object('ok', false, 'reason', 'not_matured', 'matured', v_matured, 'balance', v_wallet.balance_cents);
  end if;

  update public.referral_cash_wallets
     set balance_cents = balance_cents - p_amount_cents, updated_at = now()
   where account_id = p_account_id;

  update public.referral_affiliates
     set payout_email_encrypted = p_destination_email_encrypted,
         payout_email_hash      = p_destination_email_hash,
         payout_email_masked    = p_destination_email_masked,
         updated_at             = now()
   where account_id = p_account_id;

  insert into public.referral_payouts(
    account_id, amount_cents, destination_email_encrypted, destination_email_hash, destination_email_masked
  ) values (
    p_account_id, p_amount_cents, p_destination_email_encrypted, p_destination_email_hash, p_destination_email_masked
  ) returning id into v_payout;

  insert into public.referral_cash_ledger(account_id, kind, amount_cents, ref, idempotency_key)
       values (p_account_id, 'payout', p_amount_cents, v_payout::text, 'payout:' || v_payout::text)
  on conflict (idempotency_key) where idempotency_key is not null do nothing;

  return jsonb_build_object('ok', true, 'payout_id', v_payout, 'amount_cents', p_amount_cents, 'balance_cents', v_wallet.balance_cents - p_amount_cents);
end;
$$;

create or replace function public.referral_payout_settle(p_payout_id uuid, p_status text, p_provider_ref text, p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payout public.referral_payouts%rowtype;
begin
  if p_status not in ('paid', 'failed', 'reversed') then
    return jsonb_build_object('ok', false, 'reason', 'invalid_status');
  end if;
  if p_status = 'paid' and nullif(btrim(coalesce(p_provider_ref, '')), '') is null then
    return jsonb_build_object('ok', false, 'reason', 'provider_ref_required');
  end if;

  select * into v_payout from public.referral_payouts where id = p_payout_id for update;
  if not found or v_payout.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;
  if p_status = 'paid' and not exists (
    select 1 from public.referral_affiliates
     where account_id = v_payout.account_id and status = 'verified'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'affiliate_not_verified');
  end if;
  if p_status = 'paid' and exists (
    select 1 from public.referral_cash_wallets
     where account_id = v_payout.account_id and balance_cents < 0
  ) then
    return jsonb_build_object('ok', false, 'reason', 'negative_balance');
  end if;

  update public.referral_payouts
     set status = p_status, provider_ref = nullif(p_provider_ref, ''),
         paid_at = case when p_status = 'paid' then now() else null end,
         updated_at = now()
   where id = p_payout_id;

  if p_status in ('failed', 'reversed') then
    update public.referral_cash_wallets
       set balance_cents = balance_cents + v_payout.amount_cents, updated_at = now()
     where account_id = v_payout.account_id;
    insert into public.referral_cash_ledger(account_id, kind, amount_cents, ref, idempotency_key)
         values (v_payout.account_id, 'adjust', v_payout.amount_cents, v_payout.id::text, 'payout_restore:' || v_payout.id::text)
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;

  insert into public.referral_affiliate_audit(account_id, actor_id, action, metadata)
       values (v_payout.account_id, p_actor_id, 'payout_' || p_status, jsonb_build_object('payout_id', p_payout_id, 'provider_ref', p_provider_ref));

  return jsonb_build_object('ok', true, 'status', p_status);
end;
$$;

create or replace function public.referral_cancel_checkout(p_account_id uuid, p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
begin
  select * into v_payment
    from public.payments
   where account_id = p_account_id
     and status = 'created'
     and (order_id = p_reference or subscription_id = p_reference)
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;

  update public.payments
     set status = 'cancelled', updated_at = now()
   where id = v_payment.id;

  update public.accounts
     set referral_credit_cents       = referral_credit_cents + greatest(coalesce(v_payment.credit_applied_cents, 0), 0),
         first_purchase_discount_pct = greatest(first_purchase_discount_pct, greatest(coalesce(v_payment.discount_pct, 0), 0)),
         updated_at                  = now()
   where id = p_account_id;

  return jsonb_build_object('ok', true, 'payment_id', v_payment.id);
end;
$$;

alter table public.referral_affiliates        enable row level security;
alter table public.referral_affiliate_audit   enable row level security;
alter table public.referral_milestone_awards  enable row level security;
alter table public.referral_commissions       enable row level security;
alter table public.referral_cash_wallets       enable row level security;
alter table public.referral_cash_ledger        enable row level security;
alter table public.referral_payouts            enable row level security;

revoke all on public.referral_affiliates       from public, anon, authenticated;
revoke all on public.referral_affiliate_audit  from public, anon, authenticated;
revoke all on public.referral_milestone_awards from public, anon, authenticated;
revoke all on public.referral_commissions      from public, anon, authenticated;
revoke all on public.referral_cash_wallets      from public, anon, authenticated;
revoke all on public.referral_cash_ledger       from public, anon, authenticated;
revoke all on public.referral_payouts           from public, anon, authenticated;

revoke execute on function public.referral_link_new_user(uuid, uuid, int, int, int, text) from public, anon, authenticated;
revoke execute on function public.referral_process_payment(uuid, uuid, int, int, jsonb, int, int, int, int, int, int, int) from public, anon, authenticated;
revoke execute on function public.referral_reverse_payment(uuid, text) from public, anon, authenticated;
revoke execute on function public.referral_affiliate_apply(uuid, text, text, text, int, int, int, int) from public, anon, authenticated;
revoke execute on function public.referral_affiliate_review(uuid, uuid, text, text, int, int) from public, anon, authenticated;
revoke execute on function public.referral_commission_release(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.referral_payout_request(uuid, bigint, bigint, text, text, text) from public, anon, authenticated;
revoke execute on function public.referral_payout_settle(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.referral_cancel_checkout(uuid, text) from public, anon, authenticated;
revoke execute on function public.referral_cash_ledger_append_only() from public, anon, authenticated;

grant all on public.referral_affiliates       to service_role;
grant all on public.referral_affiliate_audit  to service_role;
grant all on public.referral_milestone_awards to service_role;
grant all on public.referral_commissions      to service_role;
grant all on public.referral_cash_wallets      to service_role;
grant all on public.referral_cash_ledger       to service_role;
grant all on public.referral_payouts           to service_role;

grant execute on function public.referral_link_new_user(uuid, uuid, int, int, int, text) to service_role;
grant execute on function public.referral_process_payment(uuid, uuid, int, int, jsonb, int, int, int, int, int, int, int) to service_role;
grant execute on function public.referral_reverse_payment(uuid, text) to service_role;
grant execute on function public.referral_affiliate_apply(uuid, text, text, text, int, int, int, int) to service_role;
grant execute on function public.referral_affiliate_review(uuid, uuid, text, text, int, int) to service_role;
grant execute on function public.referral_commission_release(uuid, uuid, text) to service_role;
grant execute on function public.referral_payout_request(uuid, bigint, bigint, text, text, text) to service_role;
grant execute on function public.referral_payout_settle(uuid, text, text, uuid) to service_role;
grant execute on function public.referral_cancel_checkout(uuid, text) to service_role;
