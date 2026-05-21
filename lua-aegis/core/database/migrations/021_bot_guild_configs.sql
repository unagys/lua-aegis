-- - 021 — bot_guild_configs: per-Discord-guild config for the lua-aegis-user-bot - \\
-- - one row per Discord guild that runs /login. holds the api_key (hashed) tying the guild to a Lua Aegis account, - \\
-- - plus the panel settings (channel, roles, project, loader text) chosen via /set_panel.                          - \\
-- - additive only: standalone table; nothing else references it.                                                  - \\

create table if not exists public.bot_guild_configs (
  guild_id            text         primary key,
  account_id          uuid         not null references public.accounts(id) on delete cascade,
  api_key_hash        text         not null,
  project_uuid        uuid         null     references public.projects(id) on delete set null,
  manager_role_id     text         null,
  buyer_role_id       text         null,
  panel_channel_id    text         null,
  panel_message_id    text         null,
  panel_title         text         null,
  panel_description   text         null,
  loader_script_text  text         null,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now()
);

-- - account_id index for "is any guild logged in to this account" queries - \\
create index if not exists bot_guild_configs_account_id_idx
  on public.bot_guild_configs (account_id);

-- - keep updated_at fresh on every UPDATE - \\
create or replace function public.bot_guild_configs_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists bot_guild_configs_touch_updated_at_trg on public.bot_guild_configs;
create trigger bot_guild_configs_touch_updated_at_trg
  before update on public.bot_guild_configs
  for each row
  execute function public.bot_guild_configs_touch_updated_at();
