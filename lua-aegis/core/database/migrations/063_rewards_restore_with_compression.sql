-- =========================================================
-- 063_rewards_restore_with_compression.sql
-- =========================================================
-- - Round 5 restore: bring back forensic/defense/dispute columns dropped di migration 062 — but   - \\
-- - dengan smart compression where raw text isn't queried. Specifically `user_agent` (~200 B/row)  - \\
-- - di-replace dengan `ua_hash text(16)` (16-char prefix of sha256(UA|platform)) — probe sv-       - \\
-- - header-consistency tetap work via hash compare, 92% smaller per row.                            - \\
-- -                                                                                                  - \\
-- - Other columns restore as-is karena value-nya numeric/compact (vpn_score int 4B, is_incognito    - \\
-- - bool 1B, provider_hash short text, duration_s int). jsonb columns (fingerprint, raw_response)   - \\
-- - restore as slim payload — TOAST-compressed by Postgres automatic kalau >2KB anyway.              - \\
-- -                                                                                                    - \\
-- - Three pillars achievement:                                                                          - \\
-- -   AMAN     : 8/8 anti-bypass probes back online (sv-header-consistency via ua_hash)                 - \\
-- -   LENGKAP  : forensic/dispute evidence captured (fingerprint, vpn_score, raw_response, etc.)        - \\
-- -   HEMAT    : ua_hash (16B vs 200B), schema unchanged for retention crons in migration 058-062        - \\
-- -                                                                                                       - \\
-- - Idempotent: ALL `add column if not exists`. safe to re-run.                                           - \\

-- !!! reward_clicks — restore forensic + defense columns !!! \\
-- - ua_hash: NEW column, 16-char prefix of sha256(`${user_agent}|${sec-ch-ua-platform}`). enables    - \\
-- -          sv-header-consistency probe without storing raw UA. nullable for backfill compat.        - \\
-- - vpn_score: IPQS fraud_score 0-100. dashboard "fraud distribution" widget.                          - \\
-- - is_incognito: per-row historical record (client-computed via storage quota heuristic at /init).    - \\
-- - fingerprint: slim payload (slim_fingerprint output) — canvas/audio/headless signals for clustering. - \\
alter table public.reward_clicks
  add column if not exists ua_hash       text,
  add column if not exists vpn_score     integer,
  add column if not exists is_incognito  boolean,
  add column if not exists fingerprint   jsonb;

-- !!! reward_completions — restore dispute evidence + analytics columns !!! \\
-- - provider_hash: provider's signed proof of completion (Linkvertise hash, Lootlabs token, etc).   - \\
-- - duration_s   : elapsed seconds between /start and /callback per checkpoint. analytics gold.      - \\
-- - raw_response : provider callback body. dispute evidence — "Linkvertise claimed at 12:34:56 with  - \\
-- -                payload X". usually null until verbose mode wires it.                              - \\
alter table public.reward_completions
  add column if not exists provider_hash text,
  add column if not exists duration_s    integer,
  add column if not exists raw_response  jsonb;

-- !!! reward_signal_log — restore rich metadata columns (aggregate schema unchanged) !!! \\
-- - aggregate (1 row per /callback only when triggered) tetap — itu efficiency win yang VALID. tapi  - \\
-- - kolom metadata di-restore untuk dispute + tuning queries:                                         - \\
-- -   shadow_mode  : apakah click di-evaluate shadow vs enforce mode.                                  - \\
-- -   total_score  : aggregated soft score (0..1+). >= 0.85 → soft-block.                              - \\
-- -   block_reason : probe_id yang nge-block. forensic critical for dispute.                            - \\
alter table public.reward_signal_log
  add column if not exists shadow_mode  boolean not null default false,
  add column if not exists total_score  real    not null default 0,
  add column if not exists block_reason text;
