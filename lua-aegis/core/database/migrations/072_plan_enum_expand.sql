-- - migration 072 — expand account_plan enum to match marketing tiers (Starter / Pro / Pro+ / Max). - \\
-- - additive only: postgres can't drop enum values without a full type rewrite, so 'enterprise'      - \\
-- - stays in the type but is aliased to 'max' at the DAL row-hydration layer. existing 'enterprise'   - \\
-- - rows are backfilled to 'max' here.                                                                  - \\
-- -                                                                                                      - \\
-- - run AFTER snapshotting via `npm run db:backup` per CLAUDE.md.                                         - \\

-- - ADD VALUE IF NOT EXISTS must run outside an explicit transaction block. supabase-js executes each   - \\
-- - statement on its own connection so this is fine as-is.                                                - \\

alter type account_plan add value if not exists 'pro_plus' before 'enterprise';
alter type account_plan add value if not exists 'max'      after  'enterprise';

-- - backfill any pre-existing 'enterprise' rows to the new canonical 'max' value. - \\
update accounts set plan = 'max' where plan = 'enterprise';
