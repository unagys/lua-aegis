-- - let Discord panels opt into true-deleting expired whitelist rows automatically. - \\
alter table public.bot_guild_panels
  add column if not exists auto_unwhitelist_expired_keys boolean not null default false;

create index if not exists bot_guild_panels_auto_unwhitelist_expired_idx
  on public.bot_guild_panels (guild_id, project_uuid)
  where auto_unwhitelist_expired_keys = true;
