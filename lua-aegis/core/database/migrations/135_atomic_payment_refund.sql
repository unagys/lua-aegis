-- - atomically apply every account-side effect of a completed PayPal refund. referral reward         - \
-- - reversal runs before this RPC and is independently idempotent, so a webhook retry can safely      - \
-- - repair either side without double-revoking plan time or restoring store credit twice.             - \
create or replace function public.billing_finalize_refund(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment    public.payments%rowtype;
  v_new_expiry bigint;
begin
  select * into v_payment
    from public.payments
   where id = p_payment_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_payment.status = 'refunded' then
    return jsonb_build_object('ok', true, 'already', true, 'payment_id', v_payment.id);
  end if;
  if v_payment.status <> 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_status');
  end if;

  perform 1 from public.accounts where id = v_payment.account_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'account_missing');
  end if;

  update public.accounts
     set expiry_date_unix      = greatest(expiry_date_unix - greatest(v_payment.duration_days, 0)::bigint * 86400, 0),
         referral_credit_cents = referral_credit_cents + greatest(coalesce(v_payment.credit_applied_cents, 0), 0),
         updated_at            = now()
   where id = v_payment.account_id
  returning expiry_date_unix into v_new_expiry;

  update public.payments
     set status = 'refunded', updated_at = now()
   where id = v_payment.id;

  return jsonb_build_object(
    'ok', true,
    'already', false,
    'payment_id', v_payment.id,
    'account_id', v_payment.account_id,
    'duration_days', v_payment.duration_days,
    'credit_restored_cents', greatest(coalesce(v_payment.credit_applied_cents, 0), 0),
    'expiry_date_unix', v_new_expiry
  );
end;
$$;

revoke execute on function public.billing_finalize_refund(uuid) from public, anon, authenticated;
grant execute on function public.billing_finalize_refund(uuid) to service_role;
