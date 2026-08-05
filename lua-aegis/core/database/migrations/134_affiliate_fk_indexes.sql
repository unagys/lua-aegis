create index if not exists referral_affiliate_audit_actor_idx
  on public.referral_affiliate_audit(actor_id);

create index if not exists referral_commissions_event_idx
  on public.referral_commissions(referral_event_id);

create index if not exists referral_commissions_referred_idx
  on public.referral_commissions(referred_id);

create index if not exists referral_events_qualifying_payment_idx
  on public.referral_events(qualifying_payment_id);

create index if not exists referral_milestone_awards_event_idx
  on public.referral_milestone_awards(referral_event_id);
