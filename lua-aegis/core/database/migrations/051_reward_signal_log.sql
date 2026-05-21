-- =========================================================
-- 051_reward_signal_log.sql
-- =========================================================
-- - userscript-bypass defense signal log (per /learned/planned/06-anti-bypass.md).            - \\
-- - one row per probe evaluation. used in shadow mode (the default for 2 weeks after a new     - \\
-- - reward goes live) to tune false-positive rates before enforcement kicks in.                  - \\
-- -                                                                                              - \\
-- - reward_signal_log captures EVERY probe run (triggered OR not). dashboard queries it for      - \\
-- - per-probe trigger rates and score-contrib histograms. when shadow_mode=true the row is        - \\
-- - logged but the click is NOT blocked.                                                          - \\
-- -                                                                                                - \\
-- - this ships the SERVER-SIDE half of doc 06 (8 probes). the 10 CLIENT-side probes need a         - \\
-- - bundled client SDK and are tracked separately as v1.2 work.                                      - \\

create table if not exists public.reward_signal_log (

  id            bigserial    primary key,
  reward_id     uuid                  references public.rewards(id) on delete cascade,
  click_token   text,                                              -- - matches reward_clicks.click_token; nullable when probe fires before /start - \\
  probe_id      text         not null,                             -- - 'sv-hmac', 'sv-ip-binding', etc. - \\
  mode          text         not null check (mode in ('hard', 'soft')),
  triggered     boolean      not null,
  score_contrib real         not null default 0,                   -- - 0 for hard probes; weighted contribution for soft probes - \\
  shadow_mode   boolean      not null default true,                -- - true = logged but not enforced - \\
  raw           jsonb,                                              -- - probe-specific diagnostic payload - \\
  created_at    timestamptz  not null default now()

);

create index if not exists idx_reward_signal_log_reward_created on public.reward_signal_log (reward_id, created_at desc);
create index if not exists idx_reward_signal_log_probe_fired    on public.reward_signal_log (probe_id, triggered) where triggered = true;
create index if not exists idx_reward_signal_log_click          on public.reward_signal_log (click_token) where click_token is not null;
