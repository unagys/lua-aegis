-- - 114 — payments: one row per PayPal purchase intent / money event, backing the self-serve       - \\
-- - checkout on /settings/billing. covers both one-time term purchases and subscription cycles.      - \\
-- - the plan grant machinery (accounts.plan + expiry_date_unix) is unchanged — a completed payment    - \\
-- - just drives the SAME registry_update_plan path the invite-code redeem flow already uses.          - \\
-- -                                                                                                     - \\
-- - idempotency: provider_txn_id (PayPal capture id / sale id) is UNIQUE, so replaying a webhook or    - \\
-- - racing the capture endpoint can never grant plan time twice. order_id is UNIQUE too so a single    - \\
-- - order maps to one payment row.                                                                     - \\
-- - additive only. amount stored in integer cents (USD) to avoid float / numeric-string drift.         - \\

create table if not exists public.payments (
  id              uuid          primary key default gen_random_uuid(),
  provider        text          not null default 'paypal',
  type            text          not null,                       -- one_time | subscription
  order_id        text          null,                           -- PayPal order id (one-time)
  subscription_id text          null,                           -- PayPal subscription id (recurring)
  provider_txn_id text          null,                           -- capture id / sale id — idempotency key
  account_id      uuid          not null references public.accounts(id) on delete cascade,
  plan            text          not null,                       -- pro | pro_plus | max
  months          integer       null,                           -- term length for one-time
  duration_days   integer       not null,                       -- days of plan time granted
  amount_cents    integer       not null,                       -- charged amount, integer cents
  currency        text          not null default 'USD',
  status          text          not null default 'created',     -- created|completed|failed|refunded|cancelled
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now()
);

-- - idempotency guards. partial-unique because both columns are null until the relevant PayPal id   - \\
-- - is known (order created / money captured).                                                        - \\
create unique index if not exists payments_order_id_uidx
  on public.payments (order_id) where order_id is not null;

create unique index if not exists payments_provider_txn_id_uidx
  on public.payments (provider_txn_id) where provider_txn_id is not null;

-- - dashboard "billing history" lookups: newest-first per account. - \\
create index if not exists payments_account_created_idx
  on public.payments (account_id, created_at desc);

-- - subscription cycle correlation. - \\
create index if not exists payments_subscription_idx
  on public.payments (subscription_id) where subscription_id is not null;
