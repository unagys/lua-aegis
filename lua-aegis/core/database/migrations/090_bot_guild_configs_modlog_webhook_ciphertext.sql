-- - encrypt modlog webhook URL at rest. mirrors api_key_ciphertext (added in the earlier              - \\
-- - bot_guild_configs migration) using the same AES-256-GCM scheme driven by BOT_API_KEY_SECRET.       - \\
-- - additive: keep modlog_webhook_url as a fallback during gradual migration. the user-bot manager     - \\
-- - writes ciphertext + nulls the plaintext on every set, and reads ciphertext-first with a one-shot   - \\
-- - auto-migration when only the plaintext is present.                                                  - \\
-- -                                                                                                      - \\
-- - BEFORE APPLYING: run `npm run db:backup` in lua-aegis/ and verify backups/snapshot_<ts>/ exists.   - \\

alter table public.bot_guild_configs
  add column if not exists modlog_webhook_url_ciphertext text;
