-- =========================================================
-- 050_reward_checkpoint_flags.sql
-- =========================================================
-- - per-provider sub-flags on checkpoints. anti_bypass is the canonical boolean for       - \\
-- - "do we verify at all" (callback-hash adapters use it as the on/off switch). some       - \\
-- - providers expose multiple anti-bypass mechanisms — Lootlabs has both the Redirect       - \\
-- - API (basic, `&data=` encrypted blob) AND the Postback API (advanced, S2S callback) —    - \\
-- - and the owner may enable either or both independently.                                    - \\
-- -                                                                                            - \\
-- - provider_flags is the jsonb bucket for those per-provider knobs. keys we use today:       - \\
-- -   lootlabs_advanced: boolean — toggles the Postback API path                               - \\
-- - future providers slot in new keys without further migrations.                              - \\

alter table public.reward_checkpoints
  add column if not exists provider_flags jsonb not null default '{}'::jsonb;
