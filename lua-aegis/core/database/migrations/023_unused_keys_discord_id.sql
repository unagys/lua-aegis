-- - 023 — pre-bind a discord_id on unused_keys so the bot can /whitelist users by Discord before first execution. - \\
-- - on user_claim_key (first execution), the discord_id propagates from the unused row into the users row.       - \\
-- - additive only: nullable column with no default; existing rows stay null (legacy = unbound).                  - \\

alter table public.unused_keys
  add column if not exists discord_id text null;

-- - lookup index for /api/v3/projects/.../users/by-discord/.../* endpoints.                                       - \\
-- - composite (project_id, discord_id) so per-project lookups are fast even with many guilds sharing a discord_id - \\
create index if not exists unused_keys_project_discord_idx
  on public.unused_keys (project_id, discord_id)
  where discord_id is not null;
