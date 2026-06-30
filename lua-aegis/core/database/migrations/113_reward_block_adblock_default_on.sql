-- 113_reward_block_adblock_default_on.sql
-- - flips the adblock gate to ALWAYS-ACTIVE (default ON), with a per-reward override still   - \\
-- - intact (an owner can toggle it OFF in the dashboard). supersedes migration 101's opt-in   - \\
-- - default. two parts: (1) new rows default true, (2) backfill existing rows that still hold  - \\
-- - the old default(false) → true. the feature was dormant/opt-in, so a stored false is "never - \\
-- - chosen", not a deliberate off — backfilling is the intended always-active behavior.        - \\
-- -                                                                                              - \\
-- - ⚠️ BULK ROW MUTATION: run `npm run db:backup` FIRST. owners who deliberately turned the gate - \\
-- - OFF will be flipped ON and must re-toggle it; acceptable per the always-active decision.      - \\

alter table public.rewards
  alter column block_adblock set default true;

update public.rewards
  set block_adblock = true
  where block_adblock = false;
