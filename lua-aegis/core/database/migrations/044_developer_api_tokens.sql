-- =========================================================
-- 044_developer_api_tokens.sql
-- =========================================================
-- additive migration: persist developer API tokens (Bearer creds for the dashboard's
-- /api/v3/developers/apitoken endpoint) to Postgres instead of an in-memory Map.
--
-- previously every server restart silently wiped every user's tokens — bots/scripts that held
-- "valid" looking strings would 401 forever after a deploy. also nothing rate-limited POST so a
-- single user could mint unlimited tokens.
--
-- table layout:
--   id         : token UUID (also serves as the dashboard-facing token id)
--   user_id    : owning account UUID; FK to accounts(id) ON DELETE CASCADE so deleting an account
--                cleans up its tokens automatically.
--   name       : human-readable label
--   prefix     : truncated display (e.g. lae_abc123…) shown in the UI; never the full secret
--   hash       : sha-256 hex of the full Bearer string. validation compares the incoming bearer's
--                sha-256 against this; the raw value is never stored.
--   access     : subset of {'admin','update_script','read_only','delete'}; checked at API call time
--   allowlist  : optional list of allowed IPs/IDs; empty = no restriction
--   created_at : timestamptz default now()
--   revoked    : soft-delete flag so audit history survives token revocation
--
-- RLS: deny_all by default (service_role only). dashboard reads/writes via the controller.
--
-- safety: CREATE TABLE IF NOT EXISTS + idempotent policy creation. no DROP, no DELETE.

create table if not exists public.developer_api_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.accounts(id) on delete cascade,
  name       text not null,
  prefix     text not null,
  hash       text not null,
  access     text[] not null default '{}',
  allowlist  text[] not null default '{}',
  created_at timestamptz not null default now(),
  revoked    boolean not null default false
);

create index if not exists idx_developer_api_tokens_user
  on public.developer_api_tokens (user_id)
  where revoked = false;

create index if not exists idx_developer_api_tokens_hash
  on public.developer_api_tokens (hash)
  where revoked = false;

alter table public.developer_api_tokens enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'developer_api_tokens' and policyname = 'deny_all_developer_api_tokens'
  ) then
    create policy "deny_all_developer_api_tokens" on public.developer_api_tokens
      for all using (false) with check (false);
  end if;
end $$;
