-- - 106 — dashboard-side cache of the bot's per-guild member bio. Discord's GET member object doesn't  - \\
-- - reliably echo back the per-guild `bio`, so we persist what was saved here as the display source of  - \\
-- - truth (the value is still pushed to Discord via PATCH /guilds/{id}/members/@me). additive, nullable. - \\
alter table public.bot_guild_configs
  add column if not exists bot_bio text;
