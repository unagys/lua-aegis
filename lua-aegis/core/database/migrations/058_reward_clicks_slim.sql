-- =========================================================
-- 058_reward_clicks_slim.sql
-- =========================================================
-- - drop the reward_clicks_fingerprint_gin index created by migration 057. it is never queried — - \\
-- - all fingerprint reads happen by click_token (already unique-indexed). the GIN was carrying    - \\
-- - the per-INSERT cost of indexing every jsonb path on a write-heavy table.                       - \\
-- -                                                                                                  - \\
-- - controller-side change (same PR) slims the persisted payload from ~2 KB to ~400 bytes, so the  - \\
-- - index would have become even less useful anyway.                                                  - \\
-- -                                                                                                    - \\
-- - retention policy: a separate cron (/api/cron/reward-clicks-purge) deletes finished rows older    - \\
-- - than 90 days. no schema change here — the cron uses started_at + status filters.                  - \\
-- -                                                                                                    - \\
-- - idempotent.                                                                                          - \\

drop index if exists public.reward_clicks_fingerprint_gin;
