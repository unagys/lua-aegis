-- =========================================================
-- 048_reward_checkpoint_provider_token.sql
-- =========================================================
-- - per-checkpoint provider token (Linkvertise anti_bypass_token, Work.ink api_key,    - \\
-- - Lootlabs api_token, ...). owners typically paste a single token directly into the   - \\
-- - checkpoint modal — matches the UX in the Linkvertise screenshot from the dashboard   - \\
-- - reference. when set, this column wins over the credential row's config.              - \\
-- -                                                                                       - \\
-- - kept separate from the reward_provider_credentials.config jsonb so the simple        - \\
-- - "one token per checkpoint" path doesn't force the owner through the credentials       - \\
-- - abstraction. credentials remain for power users who want to rotate one token across   - \\
-- - many checkpoints.                                                                      - \\

alter table public.reward_checkpoints
  add column if not exists provider_token text;
