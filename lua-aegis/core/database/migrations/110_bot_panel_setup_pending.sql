-- - 110 - pending /set_panel sessions survive bot restarts and multi-instance interaction routing. - \\
-- - additive only: transient setup rows are deleted after expires_at by the bot manager sweep.       - \\

create table if not exists public.bot_panel_setup_pending (
  nonce               text         primary key,
  invoker_id          text         not null,
  guild_id            text         not null references public.bot_guild_configs(guild_id) on delete cascade,
  channel_id          text         not null,
  manager_role_id     text         not null,
  buyer_role_id       text         not null,
  loader_script_text  text         not null,
  project_uuid        uuid         null references public.projects(id) on delete set null,
  project_name        text         null,
  expires_at          timestamptz  not null,
  created_at          timestamptz  not null default now()
);

create index if not exists bot_panel_setup_pending_expires_idx
  on public.bot_panel_setup_pending (expires_at);

create index if not exists bot_panel_setup_pending_guild_idx
  on public.bot_panel_setup_pending (guild_id, expires_at);

alter table public.bot_panel_setup_pending enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'bot_panel_setup_pending' and policyname = 'deny_all_bot_panel_setup_pending'
  ) then
    create policy "deny_all_bot_panel_setup_pending" on public.bot_panel_setup_pending
      for all using (false) with check (false);
  end if;
end $$;
