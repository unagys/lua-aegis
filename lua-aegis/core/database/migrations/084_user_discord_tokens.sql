-- - per-account Discord OAuth tokens for guild enumeration (scope=guilds). - \\
-- - access_token + refresh_token are AES-256-GCM encrypted at rest using       - \\
-- - BOT_API_KEY_SECRET (same master key as bot_guild_configs.api_key_ciphertext). - \\
-- - one row per account. dropped on account delete via cascade.                  - \\
create table if not exists public.user_discord_tokens (
  account_id        uuid        primary key references public.accounts(id) on delete cascade,
  access_token_enc  text        not null,
  refresh_token_enc text        not null,
  expires_at        timestamptz not null,
  scope             text        not null,
  updated_at        timestamptz not null default now()
);

-- - RLS: service_role bypasses by default; no policies for end users (DAL goes via service role only) - \\
alter table public.user_discord_tokens enable row level security;
