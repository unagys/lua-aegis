-- - 127 — loader daily-debug telemetry. one prod-user debug beacon per subject per WIB day, fed by the  - \\
-- - loader's post-handoff POST /api/v9/dbg. additive only. drives the 08:00 WIB daily loader report      - \\
-- - (auto-PDF → admin DM). dedup: one row per (day, subject_key) via upsert ON CONFLICT DO NOTHING, so   - \\
-- - a burst of first-of-day sessions collapses to a single row. run AFTER `npm run db:backup`.           - \\
create table if not exists public.loader_debug_daily (
  id          uuid         not null default gen_random_uuid() primary key,
  day         date         not null,
  subject_key text         not null,
  session_id  text         not null,
  project_id  uuid,
  script_id   uuid,
  user_id     uuid,
  executor    text         not null default 'Unknown',
  load_s      numeric(8,3) not null default 0,
  fps_min     numeric(6,2),
  fps_avg     numeric(6,2),
  script_name text,
  created_at  timestamptz  not null default now(),
  unique (day, subject_key)
);

create index if not exists loader_debug_daily_day_idx     on public.loader_debug_daily (day);
create index if not exists loader_debug_daily_project_idx on public.loader_debug_daily (project_id);

-- - service-role only (mirrors migration 124 hardening): app reads/writes via service key, which - \\
-- - bypasses RLS. deny anon / authenticated so a leaked public key can never read loader telemetry. - \\
alter table public.loader_debug_daily enable row level security;
revoke all on public.loader_debug_daily from anon, authenticated;
