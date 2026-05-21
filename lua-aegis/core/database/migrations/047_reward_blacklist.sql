-- =========================================================
-- 047_reward_blacklist.sql
-- =========================================================
-- - per-reward blacklist of visitor_ids, ip_hashes, and discord_user_ids. adds onto   - \\
-- - the existing project_banned_hwids (migration 037) — that's the HWID-level ban     - \\
-- - which applies to script execution, while this table is the claim-time ban applied - \\
-- - at /api/v3/r/* before a key is issued.                                              - \\

create table if not exists public.reward_blacklist (

  id          uuid         primary key default gen_random_uuid(),
  reward_id   uuid         not null references public.rewards(id) on delete cascade,
  kind        text         not null check (kind in ('visitor', 'ip', 'discord', 'asn')),
  value       text         not null,                                   -- - the visitor_id / ip_hash / discord_user_id / asn-number - \\
  reason      text,
  expires_at  timestamptz,                                             -- - null = permanent - \\
  created_at  timestamptz  not null default now()

);

create unique index if not exists idx_reward_blacklist_unique on public.reward_blacklist (reward_id, kind, value);
create index        if not exists idx_reward_blacklist_reward on public.reward_blacklist (reward_id);
