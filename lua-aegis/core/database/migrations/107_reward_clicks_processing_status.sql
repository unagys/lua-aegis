-- 107_reward_clicks_processing_status.sql
-- - migration-drift fix: the LIVE reward_clicks.status CHECK was widened out-of-band to allow       - \\
-- - 'processing' — the CAS state /finish flips to before minting a key (click_cas_to_processing in  - \\
-- - core/database/dal/reward_clicks.ts) — but NO committed migration ever recorded it. 046 still     - \\
-- - constrains status to the 4 original states, so a fresh rebuild / DR restore / new-region setup   - \\
-- - would reject every 'processing' write and 100%-fail /finish (no visitor could ever claim a key). - \\
-- - this re-asserts the full set so any environment built from migrations matches prod.              - \\
-- -                                                                                                   - \\
-- - additive + non-destructive: production already carries 'processing', so applying here is a       - \\
-- - no-op there. the DROP + ADD is a SINGLE atomic ALTER statement, so there is never a window with  - \\
-- - the check absent. safe to run repeatedly (DROP CONSTRAINT IF EXISTS).                             - \\

alter table public.reward_clicks
  drop constraint if exists reward_clicks_status_check,
  add  constraint reward_clicks_status_check
       check (status in ('in_progress', 'processing', 'completed', 'abandoned', 'blocked'));
