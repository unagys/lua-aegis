-- !!! migration 070 — reward_clicks.hw_hash + variance index !!! \\
-- - Adds a hardware-stable hash column for incognito-cycling detection. Computed client-side from   - \\
-- - signals that DON'T change between incognito and normal mode on the same physical device:        - \\
-- -   platform · hwConcurrency · deviceMemory · screen · colorDepth · touchSupport · fonts ·         - \\
-- -   audio · timezone · langs                                                                       - \\
-- -                                                                                                    - \\
-- - Canvas + WebGL deliberately EXCLUDED — Chromium 147+ adds per-session salt to those so they're   - \\
-- - unreliable for cross-session correlation. Audio is included because Chrome doesn't noise            - \\
-- - OfflineAudioContext output (verified against thumbmarkjs.com 2026 analysis).                       - \\
-- -                                                                                                    - \\
-- - Server detection: at /start, count distinct visitor_id for (reward_id, hw_hash) in last hour.     - \\
-- - Result ≥ 2 means the SAME physical device produced multiple visitor_ids in a short window,         - \\
-- - which is the canonical incognito-cycling signature (canvas noise → different visitor_id per        - \\
-- - session, but hw_hash stays the same).                                                              - \\
-- -                                                                                                    - \\
-- - Index choice: composite btree on (reward_id, hw_hash, started_at desc) — supports the variance    - \\
-- - query "WHERE reward_id=? AND hw_hash=? AND started_at > now()-interval" with one index seek.        - \\

alter table public.reward_clicks
  add column if not exists hw_hash text;

create index if not exists idx_reward_clicks_hw_hash_variance
  on public.reward_clicks (reward_id, hw_hash, started_at desc)
  where hw_hash is not null;
