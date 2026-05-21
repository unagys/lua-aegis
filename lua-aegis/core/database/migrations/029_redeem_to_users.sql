-- migration 029: redeem directly to users
-- unused_keys now stores only truly unbound keys (no discord fields).
-- redeemed keys live in users from the moment of redemption (status='no_hwid').
-- run `npm run db:backup` before applying.

-- step 1: migrate pre-bound unused_keys rows (discord_id set) into users
-- skip when:
--   (a) a users row already exists for the same (project_id, user_key), or
--   (b) a users row already exists for the same (project_id, discord_id) — 1 discord per project rule
-- rows that are skipped will be deleted in step 2 (they are stale duplicates).
insert into public.users (
  project_id, script_id, user_key,
  discord_id, discord_username, discord_avatar,
  fingerprint, status, total_executions, total_resets,
  key_note, key_expire, created_at, updated_at
)
select
  uk.project_id, uk.script_id, uk.key,
  uk.discord_id, uk.discord_username, uk.discord_avatar,
  null, 'no_hwid', 0, 0,
  uk.key_note, uk.key_expire, uk.created_at, now()
from public.unused_keys uk
where uk.discord_id is not null
  and not exists (
    select 1 from public.users u
    where u.project_id = uk.project_id and u.user_key = uk.key
  )
  and not exists (
    select 1 from public.users u
    where u.project_id = uk.project_id and u.discord_id = uk.discord_id
  );

-- step 2: delete all unused_keys rows that had discord_id (migrated + skipped duplicates)
delete from public.unused_keys where discord_id is not null;

-- step 3: drop discord columns from unused_keys
alter table public.unused_keys drop column if exists discord_id;
alter table public.unused_keys drop column if exists discord_username;
alter table public.unused_keys drop column if exists discord_avatar;

-- step 4: drop now-unused index
drop index if exists public.unused_keys_project_discord_idx;

-- step 5: create unique constraint last — 1 discord per project in users.
-- if this fails, the users table already contains duplicate (project_id, discord_id) pairs
-- from before this migration. resolve them manually (keep the most recently active row,
-- delete the rest) before re-running this step.
create unique index if not exists users_project_discord_uniq
  on public.users (project_id, discord_id)
  where discord_id is not null;
