-- - 121 — self-serve storefront (ACCOUNT-LEVEL / Model B1) with NATIVE payment gateways. one store per   - \\
-- - account: owner connects their OWN gateway creds (PayPal / Stripe / Midtrans / Xendit), we create the   - \\
-- - checkout with those creds + verify each gateway's webhook. money never touches luaegis. a verified      - \\
-- - "paid" webhook mints one key.                                                                            - \\
-- -                                                                                                            - \\
-- - buyers pick a gateway at checkout. discounts: percent/flat now REDUCE the charged amount (we build the    - \\
-- - charge); 'free' codes mint a key without payment; bonus_days adds days.                                   - \\
-- -                                                                                                            - \\
-- - idempotency: (account_id, order_ref) UNIQUE. additive only.                                               - \\

-- - store config per account (enabled + require_discord). gateway creds live in store_gateways. - \\
create table if not exists public.store_config (
  account_id      uuid          primary key references public.accounts(id) on delete cascade,
  enabled         boolean       not null default false,
  require_discord boolean       not null default false,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now()
);

-- - per-account per-gateway connection. credentials = AES-GCM encrypted JSON blob (secret_cipher). - \\
create table if not exists public.store_gateways (
  account_id  uuid          not null references public.accounts(id) on delete cascade,
  gateway     text          not null,                          -- paypal | stripe | midtrans | xendit
  credentials text          null,                              -- encrypted JSON of the gateway's creds
  mode        text          not null default 'sandbox',        -- sandbox | live
  enabled     boolean       not null default false,
  created_at  timestamptz   not null default now(),
  updated_at  timestamptz   not null default now(),
  primary key (account_id, gateway)
);

-- - tiers the owner sells. amount_cents is the REAL charge; script_id may point at any of the account's - \\
-- - scripts (cross-project). - \\
create table if not exists public.store_products (
  id            uuid          primary key default gen_random_uuid(),
  account_id    uuid          not null references public.accounts(id) on delete cascade,
  script_id     uuid          not null references public.scripts(id)  on delete cascade,
  label         text          not null,
  duration_days integer       null,                            -- null = permanent key
  amount_cents  integer       not null default 0,              -- real price the gateway charges
  currency      text          not null default 'USD',
  active        boolean       not null default true,
  sort_order    integer       not null default 0,
  created_at    timestamptz   not null default now(),
  updated_at    timestamptz   not null default now()
);

create index if not exists store_products_account_idx
  on public.store_products (account_id, sort_order);

-- - promo codes. kind: 'free' (mint w/o payment) | 'percent' | 'flat' (reduce the charged amount). - \\
create table if not exists public.store_discounts (
  id              uuid          primary key default gen_random_uuid(),
  account_id      uuid          not null references public.accounts(id) on delete cascade,
  code            text          not null,                      -- stored uppercased
  kind            text          not null default 'free',       -- free | percent | flat
  amount          integer       not null default 0,            -- percent 0-100, or flat cents
  bonus_days      integer       not null default 0,
  max_redemptions integer       null,
  redeemed_count  integer       not null default 0,
  expires_at      bigint        null,
  active          boolean       not null default true,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now()
);

create unique index if not exists store_discounts_account_code_uidx
  on public.store_discounts (account_id, upper(code));

-- - one row per purchase intent. snapshots the mint essentials + the gateway + charged amount. - \\
create table if not exists public.store_orders (
  id                uuid          primary key default gen_random_uuid(),
  account_id        uuid          not null references public.accounts(id)        on delete cascade,
  product_id        uuid          null     references public.store_products(id)  on delete set null,
  discount_id       uuid          null     references public.store_discounts(id) on delete set null,
  gateway           text          null,                        -- which gateway processed it
  script_id         uuid          null,                        -- snapshot (mint target)
  project_id        uuid          null,                        -- snapshot
  duration_days     integer       null,                        -- snapshot
  label             text          null,                        -- snapshot (→ key_note)
  order_ref         text          not null,                    -- our token, echoed by the webhook
  external_ref      text          null,                        -- gateway's own id (session/order/invoice)
  buyer_discord_id  text          null,
  minted_key        text          null,
  claim_token       text          null,
  amount_cents      integer       null,                        -- charged amount (post-discount)
  currency          text          null,
  status            text          not null default 'pending',  -- pending|completed|pending_capacity|refunded
  source            text          not null default 'checkout', -- checkout | promo
  created_at        timestamptz   not null default now(),
  updated_at        timestamptz   not null default now()
);

create unique index if not exists store_orders_account_ref_uidx
  on public.store_orders (account_id, order_ref);

create unique index if not exists store_orders_claim_token_uidx
  on public.store_orders (claim_token) where claim_token is not null;

create index if not exists store_orders_account_status_idx
  on public.store_orders (account_id, status, created_at desc);

-- - RLS on with no policies: only the service role (DAL) touches these tables. - \\
alter table public.store_config    enable row level security;
alter table public.store_gateways  enable row level security;
alter table public.store_products  enable row level security;
alter table public.store_discounts enable row level security;
alter table public.store_orders    enable row level security;
