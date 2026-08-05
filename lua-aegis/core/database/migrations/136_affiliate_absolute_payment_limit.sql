-- - enforce an absolute three-payment commission limit even when an earlier commission is reversed. - \
-- - a refund claws back its reward but never reopens a later payment slot.                           - \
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
   where referral_event_id = v_event.id;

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

revoke execute on function public.referral_process_payment(uuid, uuid, int, int, jsonb, int, int, int, int, int, int, int) from public, anon, authenticated;
grant execute on function public.referral_process_payment(uuid, uuid, int, int, jsonb, int, int, int, int, int, int, int) to service_role;

