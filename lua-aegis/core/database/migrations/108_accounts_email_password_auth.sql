-- 108_accounts_email_password_auth.sql
-- - email + password + license-key auth. additive + non-destructive: every new column is nullable    - \\
-- - or carries a DEFAULT so existing Discord-based rows keep working untouched. discord_id loses its  - \\
-- - NOT NULL so an account can exist with email/password and NO Discord linked (Discord now optional). - \\
-- -                                                                                                     - \\
-- - run AFTER `npm run db:backup` per CLAUDE.md. safe to re-run (IF NOT EXISTS / IF EXISTS guards).     - \\

-- !!! accounts: new credential columns !!! \\
alter table public.accounts
  add column if not exists password_hash       text,
  add column if not exists email_verified      boolean not null default false,
  add column if not exists cred_epoch          integer not null default 0,
  -- - license key entered at sign-up but NOT consumed until the email is verified. keeps a never-     - \\
  -- - verified signup from burning a paid key, and means an unverified squat grants no plan.           - \\
  add column if not exists pending_invite_code text;

-- - Discord is now optional — an email/password account may have no linked Discord identity. - \\
alter table public.accounts
  alter column discord_id drop not null;

-- - login-identity uniqueness is enforced ONLY on VERIFIED emails: at most one verified account per   - \\
-- - email. scoping the partial index to email_verified=true means (a) it can be created even if legacy - \\
-- - rows share an unverified Discord email, and (b) two unverified signups racing the same email are   - \\
-- - resolved at verify time (the second verify hits a 23505 and is rejected cleanly). lower() makes    - \\
-- - the match case-insensitive.                                                                         - \\
create unique index if not exists accounts_email_verified_unique
  on public.accounts (lower(email))
  where email is not null and email_verified = true;

-- !!! auth_email_tokens: one-time verify / reset tickets !!! \\
-- - only the sha256 of the raw token is stored — a DB leak never yields a usable verify/reset link.    - \\
-- - single-use is enforced in the DAL via an atomic `update ... where used_at is null returning`.      - \\
-- - expires_at bounds the window (verify 24h, reset 1h). on-delete-cascade ties tokens to the account.  - \\
create table if not exists public.auth_email_tokens (
  id         uuid        primary key default gen_random_uuid(),
  token_hash text        not null unique,
  account_id uuid        not null references public.accounts(id) on delete cascade,
  purpose    text        not null check (purpose in ('verify', 'reset')),
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists auth_email_tokens_account_idx on public.auth_email_tokens (account_id);
create index if not exists auth_email_tokens_expires_idx on public.auth_email_tokens (expires_at);

-- - service_role only (the DAL uses the service-role client). PostgREST anon/authenticated must never   - \\
-- - read token hashes or mint tokens. mirrors the lockdown pattern from migration 102.                  - \\
alter table public.auth_email_tokens enable row level security;
revoke all on table public.auth_email_tokens from anon;
revoke all on table public.auth_email_tokens from authenticated;
