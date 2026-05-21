-- =========================================================
-- 066_signal_log_dedup.sql
-- =========================================================
-- - dedup reward_signal_log per (click_token, checkpoint_id). visitor refreshing the /callback URL  - \\
-- - or provider retrying a webhook produces multiple identical signal_log rows today (one per hit) - \\
-- - — the controller writes signal_log BEFORE the reward_completions idempotency check, so dup       - \\
-- - reads-and-runs slip through.                                                                     - \\
-- -                                                                                                    - \\
-- - Fix: tie signal_log to a (click_token, checkpoint_id) pair via NEW `checkpoint_id` column +        - \\
-- - UNIQUE partial index. DAL `signal_log_insert_one` swallows 23505 unique_violation = idempotent     - \\
-- - on retry.                                                                                            - \\
-- -                                                                                                       - \\
-- - checkpoint_id is nullable to keep the schema permissive for any future probes that fire BEFORE        - \\
-- - the visitor reaches a checkpoint (e.g. pre-flight gating). today every signal_log row has it.         - \\
-- -                                                                                                         - \\
-- - additive + idempotent. existing duplicate rows untouched (testing data; can be cleaned manually).       - \\

alter table public.reward_signal_log
  add column if not exists checkpoint_id uuid references public.reward_checkpoints(id) on delete cascade;

-- - UNIQUE only when BOTH click_token and checkpoint_id are non-null. legacy rows with null            - \\
-- - checkpoint_id (zero in current testing data, but possible from a future probe-fires-pre-checkpoint - \\
-- - path) bypass the constraint.                                                                        - \\
create unique index if not exists reward_signal_log_click_checkpoint_uniq
  on public.reward_signal_log (click_token, checkpoint_id)
  where click_token is not null and checkpoint_id is not null;
