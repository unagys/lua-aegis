-- - 120 — referral program. additive only. double-sided: a referrer earns store credit (spendable  - \\
-- - at checkout, capped so every sale still nets cash) + bonus obfuscations; a referred new user     - \\
-- - gets bonus obfuscations + a one-time first-purchase discount. a referral only becomes 'qualified' - \\
-- - after the referred account does a real action (obfuscate / key-gen / purchase) — never on bare    - \\
-- - signup — so bot-farmed accounts never pay out.                                                     - \\
-- -                                                                                                     - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                        - \\

-- - accounts: referral identity + reward balances. all additive with safe defaults so pre-119 rows  - \\
-- - read as "no referral" (code null, no referrer, zero balances).                                    - \\
alter table public.accounts add column if not exists referral_code               text;
alter table public.accounts add column if not exists referred_by                 uuid references public.accounts(id) on delete set null;
alter table public.accounts add column if not exists referral_credit_cents       int  not null default 0;
alter table public.accounts add column if not exists obf_bonus                    int  not null default 0;
alter table public.accounts add column if not exists first_purchase_discount_pct  int  not null default 0;

create unique index if not exists accounts_referral_code_uidx
  on public.accounts (referral_code) where referral_code is not null;

-- - payments: record what was applied so capture/webhook re-verify against the discounted amount,   - \\
-- - and a refund can restore the exact credit that was spent.                                          - \\
alter table public.payments add column if not exists credit_applied_cents int not null default 0;
alter table public.payments add column if not exists discount_pct         int not null default 0;

-- - one attribution row per referred account (unique referred_id). credit/obf actually awarded are   - \\
-- - stamped here for auditability. status: pending → qualified (paid out) → reversed (refunded).       - \\
create table if not exists public.referral_events (
  id                   uuid        primary key default gen_random_uuid(),
  referrer_id          uuid        not null references public.accounts(id) on delete cascade,
  referred_id          uuid        not null references public.accounts(id) on delete cascade,
  status               text        not null default 'pending' check (status in ('pending', 'qualified', 'reversed')),
  credit_awarded_cents int         not null default 0,
  obf_awarded          int         not null default 0,
  created_at           timestamptz not null default now(),
  qualified_at         timestamptz null,
  constraint referral_events_referred_uniq unique (referred_id),
  constraint referral_events_no_self check (referrer_id <> referred_id)
);

create index if not exists referral_events_referrer_status_idx
  on public.referral_events (referrer_id, status);

-- - atomic qualify: flip a referred account's pending event to qualified EXACTLY once, then pay the   - \\
-- - referrer base credit + obf plus any milestone bonus for the exact qualified-count threshold hit.   - \\
-- - milestones come in as jsonb from lib/referral/config.ts so the numbers stay tunable in one place:  - \\
-- -   [{ "count": 3, "credit_cents": 200 }, { "count": 5, "credit_cents": 300 }, ...]                   - \\
-- - locks the referrer accounts row FOR UPDATE so concurrent qualifies of different referred users     - \\
-- - can't race the count. idempotent: a second call for an already-qualified event returns qualified=false. - \\
create or replace function public.referral_attribute(
  p_referred_id       uuid,
  p_base_credit_cents int,
  p_base_obf          int,
  p_milestones        jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_referrer_id  uuid;
  v_status       text;
  v_new_count    int;
  v_milestone    int := 0;
  v_total_credit int;
begin
  select referrer_id, status into v_referrer_id, v_status
    from public.referral_events
   where referred_id = p_referred_id
   for update;

  if not found or v_status <> 'pending' then
    return jsonb_build_object('qualified', false);
  end if;

  -- - serialize every qualify for this referrer so the count below is exact - \\
  perform 1 from public.accounts where id = v_referrer_id for update;

  update public.referral_events
     set status = 'qualified', qualified_at = now()
   where referred_id = p_referred_id;

  select count(*) into v_new_count
    from public.referral_events
   where referrer_id = v_referrer_id and status = 'qualified';

  select coalesce(sum((m->>'credit_cents')::int), 0) into v_milestone
    from jsonb_array_elements(coalesce(p_milestones, '[]'::jsonb)) as m
   where (m->>'count')::int = v_new_count;

  v_total_credit := coalesce(p_base_credit_cents, 0) + coalesce(v_milestone, 0);

  update public.referral_events
     set credit_awarded_cents = v_total_credit,
         obf_awarded          = coalesce(p_base_obf, 0)
   where referred_id = p_referred_id;

  update public.accounts
     set referral_credit_cents = referral_credit_cents + v_total_credit,
         obf_bonus             = obf_bonus + coalesce(p_base_obf, 0),
         updated_at            = now()
   where id = v_referrer_id;

  return jsonb_build_object(
    'qualified',   true,
    'referrer_id', v_referrer_id,
    'new_count',   v_new_count,
    'credit_cents', v_total_credit,
    'obf',         coalesce(p_base_obf, 0)
  );
end;
$$;

-- - debit store credit at a confirmed purchase (floored at 0). - \\
create or replace function public.referral_consume_credit(p_account_id uuid, p_cents int)
returns void
language sql
security definer
set search_path = public
as $$
  update public.accounts
     set referral_credit_cents = greatest(referral_credit_cents - greatest(p_cents, 0), 0),
         updated_at            = now()
   where id = p_account_id;
$$;

-- - ATOMIC checkout reservation (anti double-spend). locks the account row, then in ONE transaction:  - \\
-- - claims the one-time first-purchase discount (reads it, sets it to 0), and reserves (debits) up to  - \\
-- - p_credit_cents of store credit bounded by the live balance. returns what was ACTUALLY reserved so  - \\
-- - the caller charges exactly that — two concurrent checkouts can never apply the same credit/discount - \\
-- - twice. the reserved values are restored via referral_release_checkout (abandoned / provider fail)  - \\
-- - or referral_add_credit (refund; credit only — a refund never hands back the discount).             - \\
create or replace function public.referral_reserve_checkout(p_account_id uuid, p_credit_cents int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_disc int;
  v_bal  int;
  v_take int;
begin
  select first_purchase_discount_pct, referral_credit_cents
    into v_disc, v_bal
    from public.accounts
   where id = p_account_id
   for update;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  v_take := least(greatest(coalesce(p_credit_cents, 0), 0), greatest(v_bal, 0));

  update public.accounts
     set referral_credit_cents       = referral_credit_cents - v_take,
         first_purchase_discount_pct = 0,
         updated_at                  = now()
   where id = p_account_id;

  return jsonb_build_object('found', true, 'discount_pct', coalesce(v_disc, 0), 'credit_reserved', v_take);
end;
$$;

-- - release a reservation made by referral_reserve_checkout when the order never completes (PayPal      - \\
-- - create failed, pending insert failed, checkout abandoned): add the credit back and restore the      - \\
-- - discount to the greater of the current / reserved value so a newer grant is never clobbered.        - \\
create or replace function public.referral_release_checkout(p_account_id uuid, p_credit_cents int, p_discount_pct int)
returns void
language sql
security definer
set search_path = public
as $$
  update public.accounts
     set referral_credit_cents       = referral_credit_cents + greatest(coalesce(p_credit_cents, 0), 0),
         first_purchase_discount_pct = greatest(first_purchase_discount_pct, greatest(coalesce(p_discount_pct, 0), 0)),
         updated_at                  = now()
   where id = p_account_id;
$$;

-- - restore store credit that was spent on a purchase that then got refunded. - \\
create or replace function public.referral_add_credit(p_account_id uuid, p_cents int)
returns void
language sql
security definer
set search_path = public
as $$
  update public.accounts
     set referral_credit_cents = referral_credit_cents + greatest(p_cents, 0),
         updated_at            = now()
   where id = p_account_id;
$$;

-- - leaderboard: top referrers by qualified count. p_since null = all-time; else a window start (weekly). - \\
create or replace function public.referral_leaderboard(p_since timestamptz, p_limit int)
returns table(referrer_id uuid, qualified_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select e.referrer_id, count(*) as qualified_count
    from public.referral_events e
   where e.status = 'qualified'
     and (p_since is null or e.qualified_at >= p_since)
   group by e.referrer_id
   order by qualified_count desc, min(e.qualified_at) asc
   limit greatest(coalesce(p_limit, 10), 0)
$$;

alter table public.referral_events enable row level security;

revoke all on public.referral_events from public, anon, authenticated;
revoke execute on function public.referral_attribute(uuid, int, int, jsonb) from public, anon, authenticated;
revoke execute on function public.referral_consume_credit(uuid, int) from public, anon, authenticated;
revoke execute on function public.referral_add_credit(uuid, int) from public, anon, authenticated;
revoke execute on function public.referral_reserve_checkout(uuid, int) from public, anon, authenticated;
revoke execute on function public.referral_release_checkout(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.referral_leaderboard(timestamptz, int) from public, anon, authenticated;

grant all on public.referral_events to service_role;
grant execute on function public.referral_attribute(uuid, int, int, jsonb) to service_role;
grant execute on function public.referral_consume_credit(uuid, int) to service_role;
grant execute on function public.referral_add_credit(uuid, int) to service_role;
grant execute on function public.referral_reserve_checkout(uuid, int) to service_role;
grant execute on function public.referral_release_checkout(uuid, int, int) to service_role;
grant execute on function public.referral_leaderboard(timestamptz, int) to service_role;
