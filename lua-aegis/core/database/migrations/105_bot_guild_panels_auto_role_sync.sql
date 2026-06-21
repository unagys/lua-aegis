-- - 105 — per-panel toggle: whitelist → grant buyer_role_id, unwhitelist → remove it. default off so   - \\
-- - existing panels keep the manual "Get Role" button behavior. additive, no backfill.                 - \\
alter table public.bot_guild_panels
  add column if not exists auto_role_sync boolean not null default false;
