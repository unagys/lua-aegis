-- =========================================================
-- 067_users_active_for_reward_indexes.sql
-- =========================================================
-- - composite indexes that directly serve `users_active_for_reward` queries (the cap-counter +    - \\
-- - extend-lookup hot path at /api/v3/r/<slug>/start).                                              - \\
-- -                                                                                                  - \\
-- - Discord-gated query: `WHERE reward_id = X AND discord_id = Y AND (key_expire IS NULL OR > now)` - \\
-- - Without composite (reward_id, discord_id): planner picks one single-column index + filters. with - \\
-- - composite: direct B-tree seek. ~10× faster at scale.                                              - \\
-- -                                                                                                    - \\
-- - Anonymous (visitor_id) query: 2-step. Step 1 hits reward_clicks (reward_id, visitor_id) — new      - \\
-- - composite below speeds the click-id collection. Step 2 hits users (reward_id, reward_click_id      - \\
-- - IN ...) — covered by existing idx_users_reward_click_id (partial).                                  - \\
-- -                                                                                                     - \\
-- - PARTIAL: WHERE reward_id IS NOT NULL keeps the index small (excludes whitelist rows where           - \\
-- - reward_id = null). matches the existing idx_users_reward_id partial.                                - \\
-- -                                                                                                      - \\
-- - additive + idempotent. NOT using CONCURRENTLY because migration runner wraps in a transaction;       - \\
-- - at our row count (~14K users, ~30 reward_clicks) the lock window is sub-second.                       - \\

-- !!! users — (reward_id, discord_id) composite for the cap-counter Discord-gated path !!! \\
create index if not exists idx_users_reward_discord
  on public.users (reward_id, discord_id)
  where reward_id is not null and discord_id is not null;

-- !!! reward_clicks — (reward_id, visitor_id) composite for the anonymous flow's click-id lookup !!! \\
create index if not exists idx_reward_clicks_reward_visitor
  on public.reward_clicks (reward_id, visitor_id)
  where visitor_id is not null;
