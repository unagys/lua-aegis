-- - add optional Discord server membership gate to rewards - \\

alter table public.rewards
  add column if not exists require_discord_server boolean not null default false,
  add column if not exists discord_server_id text,
  add column if not exists discord_server_invite text;

create index if not exists idx_rewards_discord_server
  on public.rewards (discord_server_id)
  where require_discord_server = true and discord_server_id is not null;
