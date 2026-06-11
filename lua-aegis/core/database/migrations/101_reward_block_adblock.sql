-- 101_reward_block_adblock.sql
-- - per-reward opt-in: block visitors with an ad blocker detected at /start. additive + non- - \\
-- - destructive: DEFAULT false so EVERY existing reward keeps its current behavior (no false  - \\
-- - positives — adblock detection via bait div false-positives on Brave / Firefox ETP / DNS   - \\
-- - blockers, so it is enforced ONLY when the owner explicitly turns this on). the signal      - \\
-- - itself already rides in reward_clicks.fingerprint.private_sigs; this flag gates on it.      - \\

alter table public.rewards
  add column if not exists block_adblock boolean not null default false;
