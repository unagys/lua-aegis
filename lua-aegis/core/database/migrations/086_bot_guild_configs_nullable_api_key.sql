-- - 084 — drop NOT NULL on bot_guild_configs.api_key_hash so the dashboard's "logout" can clear   - \\
-- - just the api key fields while keeping the row, account binding, panels (via FK), and mod log    - \\
-- - settings intact. additive: constraint loosened only, no data touched.                            - \\

alter table public.bot_guild_configs
  alter column api_key_hash drop not null;
