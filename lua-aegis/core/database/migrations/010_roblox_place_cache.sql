-- - migration 010: roblox place name cache — avoids hitting roblox api on every analytics render - \\
-- - rows are upserted on cache miss; refreshed after 7 days - \\

create table if not exists public.roblox_place_cache (
  place_id    text          primary key,
  place_name  text          not null,
  fetched_at  timestamptz   not null default now()
);

-- !!! RLS — service_role bypass; deny anon/authenticated direct access !!! \\

alter table public.roblox_place_cache enable row level security;
drop  policy if exists "deny_all_roblox_place_cache" on public.roblox_place_cache;
create policy "deny_all_roblox_place_cache" on public.roblox_place_cache for all using (false);
