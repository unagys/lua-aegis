-- - 026 — discord profile fields on whitelist rows: username + avatar URL.   -- \\
-- - additive: nullable text columns. lets the dashboard show who's bound to  -- \\
-- - each key without a Discord API round-trip per render.                    -- \\
-- - propagation: stored on unused_keys at /redeem (or admin /whitelist),     -- \\
-- - copied onto users when the row is promoted on first script execution.    -- \\

alter table public.unused_keys
  add column if not exists discord_username text,
  add column if not exists discord_avatar   text;

alter table public.users
  add column if not exists discord_username text,
  add column if not exists discord_avatar   text;
