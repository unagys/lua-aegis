-- - moderation log destination: channel OR webhook. modlog_webhook_url already added in an earlier migration. - \\
-- - this adds the channel alternative so user can pick a guild channel from a dropdown in the Manage page.   - \\
alter table public.bot_guild_configs
  add column if not exists mod_log_channel_id text;
