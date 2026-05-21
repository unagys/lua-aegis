-- =========================================================
-- 056_users_drop_reward_uniq.sql
-- =========================================================
-- - drop the per-(project, discord, reward) unique index added in migration 053. that index    - \\
-- - limited a Discord user to exactly ONE key per reward, which forced the rewards "Get New      - \\
-- - Key" path to RENEW the existing row in-place (replace user_key + reset key_expire). UX-wise - \\
-- - that produced confusing "Max keys reached" errors at low caps because each renew burned a    - \\
-- - completed-click event while still showing only 1 key in the visitor's UI.                    - \\
-- -                                                                                                - \\
-- - new model: every "Get New Key" INSERTs a fresh users row. visitor sees N keys in their list.  - \\
-- - the cap is now enforced by counting rows, which matches the UI ("Max keys per visitor").       - \\
-- -                                                                                                  - \\
-- - the legacy index users_project_discord_legacy_uniq (where reward_id IS NULL) stays — bot /     - \\
-- - /redeem keys still enforce one-per-discord-per-project. only reward-issued rows can multiply. - \\
-- -                                                                                                   - \\
-- - additive + idempotent (DROP IF EXISTS).                                                            - \\

drop index if exists public.users_project_discord_reward_uniq;
