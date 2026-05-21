-- - 025 — bot_guild_configs: persistent /login by storing the api_key encrypted at rest -- \\
-- - additive: adds api_key_ciphertext alongside the existing api_key_hash.              -- \\
-- - the bot decrypts on demand using BOT_API_KEY_SECRET (AES-256-GCM), so guilds no     -- \\
-- - longer have to re-run /login after every bot restart.                                -- \\
-- - format of api_key_ciphertext: base64( iv[12] || gcm_tag[16] || ciphertext )          -- \\

alter table public.bot_guild_configs
  add column if not exists api_key_ciphertext text;

-- - existing rows keep working as logged-out until the next /login refreshes them. - \\
