-- =========================================================
-- 053_users_reward_scope.sql
-- =========================================================
-- - relax users_project_discord_uniq so a single Discord user can hold MULTIPLE keys per   - \\
-- - project — one per reward — while still enforcing "one bot/legacy key per project per   - \\
-- - Discord" for the non-reward flow.                                                       - \\
-- -                                                                                          - \\
-- - the old index (migration 029) was `unique(project_id, discord_id) where discord_id is   - \\
-- - not null`. that worked when /redeem and friends were the only writers, but the reward   - \\
-- - subsystem now wants different rewards in the same project to yield different keys for   - \\
-- - the same Discord user. extending in-place ("stack") only makes sense for the same       - \\
-- - reward — different rewards = different key.                                              - \\
-- -                                                                                           - \\
-- - additive + idempotent. partial indexes so the two scopes don't collide.                   - \\

-- step 1: drop the broad-scope unique. safe because the partial indexes below cover both     -- \\
-- previously-blocked write paths.                                                              -- \\
drop index if exists public.users_project_discord_uniq;

-- step 2: legacy/bot scope — one row per (project, discord) when the user has no reward      -- \\
-- attached. covers /redeem, bot-issued keys, manual inserts.                                   -- \\
create unique index if not exists users_project_discord_legacy_uniq
  on public.users (project_id, discord_id)
  where discord_id is not null and reward_id is null;

-- step 3: reward scope — one row per (project, discord, reward). lets the same Discord user   -- \\
-- hold separate keys from separate rewards, while still preventing duplicate inserts on the    -- \\
-- same reward (the controller calls user_extend_expire there instead).                          -- \\
create unique index if not exists users_project_discord_reward_uniq
  on public.users (project_id, discord_id, reward_id)
  where discord_id is not null and reward_id is not null;
