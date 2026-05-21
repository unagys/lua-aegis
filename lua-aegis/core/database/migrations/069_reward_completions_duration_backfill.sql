-- !!! migration 069 — reward_completions.duration_s schema-cache reload + backfill !!! \\
-- - Root cause: migration 062 dropped duration_s, migration 063 restored it. PostgREST keeps an     - \\
-- - in-memory schema cache, and without an explicit reload it kept treating the column as absent.    - \\
-- - supabase-js inserts (via PostgREST) then SILENTLY DROPPED the field — every reward_completions    - \\
-- - row written between 063 and this migration ended up with duration_s = NULL despite the controller  - \\
-- - setting it (controller/v3/rewards/v3.rewards_public.controller.ts:774).                              - \\
-- -                                                                                                      - \\
-- - Fix:                                                                                                  - \\
-- -   1. NOTIFY pgrst to reload its schema cache. (idempotent)                                            - \\
-- -   2. Backfill NULL duration_s rows from (verified_at - reward_clicks.started_at). same formula        - \\
-- -      the controller uses for new inserts. WHERE duration_s IS NULL keeps it idempotent.               - \\
-- -                                                                                                      - \\
-- - Lesson for future: any migration that ADD/DROP/ALTER columns must end with NOTIFY pgrst.              - \\

-- !!! 1. reload PostgREST schema cache !!! \\
notify pgrst, 'reload schema';

-- !!! 2. backfill duration_s on existing rows (idempotent — only touches NULLs) !!! \\
update public.reward_completions rcom
set duration_s = greatest(0, extract(epoch from (rcom.verified_at - cl.started_at))::integer)
from public.reward_clicks cl
where rcom.click_id = cl.id
  and rcom.duration_s is null;
