-- - 024 — bot_guild_panels: per-panel rows so a single guild can run many concurrent panels       - \\
-- - one row per /set_panel invocation. each panel has its own channel, project, roles, loader, title. - \\
-- - bot_guild_configs (021) keeps just guild→account binding; its panel-* columns are now legacy.    - \\
-- - additive only: legacy columns on bot_guild_configs are NOT dropped here (separate deployment).  - \\

create table if not exists public.bot_guild_panels (
  id                  uuid         primary key default gen_random_uuid(),
  guild_id            text         not null references public.bot_guild_configs(guild_id) on delete cascade,
  channel_id          text         not null,
  message_id          text         null,
  project_uuid        uuid         null     references public.projects(id) on delete set null,
  manager_role_id     text         null,
  buyer_role_id       text         null,
  panel_title         text         null,
  panel_description   text         null,
  loader_script_text  text         null,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now()
);

-- - hot path: list a guild's panels (autocomplete, /list_panels) - \\
create index if not exists bot_guild_panels_guild_idx
  on public.bot_guild_panels (guild_id, created_at desc);

-- - keep updated_at fresh on UPDATE - \\
create or replace function public.bot_guild_panels_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists bot_guild_panels_touch_updated_at_trg on public.bot_guild_panels;
create trigger bot_guild_panels_touch_updated_at_trg
  before update on public.bot_guild_panels
  for each row
  execute function public.bot_guild_panels_touch_updated_at();
