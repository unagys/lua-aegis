-- =========================================================
-- 057_reward_clicks_fingerprint.sql
-- =========================================================
-- - extend reward_clicks with the full fingerprint payload (jsonb) populated at /init time. - \\
-- - replaces the limited `visitor_id` (32-char sha) + `is_incognito` (bool) duo with a rich   - \\
-- - structured record containing canvas/audio/font/hardware/headless/lies signals so future    - \\
-- - probes / dashboards have something to query.                                                - \\
-- -                                                                                              - \\
-- - the legacy columns stay — visitor_id is still the canonical short identity for cooldown +   - \\
-- - blacklist + cap lookups. fingerprint is additive metadata.                                    - \\
-- -                                                                                                - \\
-- - additive + idempotent.                                                                          - \\

alter table public.reward_clicks
  add column if not exists fingerprint jsonb;

-- - GIN index for occasional dashboard queries on signals (e.g. "show me all rows where       - \\
-- - fingerprint->'headless'->>'score' > 3"). small, optional, can be dropped if write volume    - \\
-- - inflates writes too much.                                                                   - \\
create index if not exists reward_clicks_fingerprint_gin
  on public.reward_clicks using gin (fingerprint jsonb_path_ops);
