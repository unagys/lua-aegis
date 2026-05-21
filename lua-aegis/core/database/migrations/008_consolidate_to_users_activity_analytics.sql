-- - migration 008: consolidate exec_logs + whitelist_sessions into users + activity + analytics - \\
-- - clean break — drops old tables, no historical data preserved - \\
-- - run this in: supabase dashboard → sql editor → new query - \\

-- !!! drop old tables !!! \\

drop table if exists public.exec_logs           cascade;
drop table if exists public.whitelist_sessions  cascade;

-- !!! users — durable whitelisted users per project (not platform accounts) !!! \\
-- - one row per (project_id, hwid) — the same hwid never duplicates within a project - \\
-- - status drives auth gating; expires_at drives time-based access - \\

create table if not exists public.users (
  id            uuid          primary key default gen_random_uuid(),
  project_id    uuid          not null references public.projects(id)       on delete cascade,
  key_id        uuid                   references public.license_keys(id)   on delete set null,
  discord_id    text,
  hwid          text          not null,
  status        text          not null default 'active'
                              check (status in ('active', 'banned', 'expired')),
  total_execs   bigint        not null default 0,
  last_seen_at  timestamptz,
  expires_at    timestamptz,
  note          text,
  created_at    timestamptz   not null default now(),
  updated_at    timestamptz   not null default now(),
  unique (project_id, hwid)
);

create index if not exists idx_users_project on public.users (project_id);
create index if not exists idx_users_key     on public.users (key_id);
create index if not exists idx_users_discord on public.users (discord_id);
create index if not exists idx_users_status  on public.users (status);

-- !!! activity — append-only event stream + active session state in one table !!! \\
-- - kind discriminator: 'exec' | 'session' | 'heartbeat' | 'auth_init' | 'auth_fail' - \\
-- - session rows are mutated in place (started, expires_at, executions); event rows are immutable - \\
-- - cleanup job should DELETE WHERE created_at < now() - '30 days' for non-session rows - \\
-- - and DELETE WHERE kind='session' AND expires_at < extract(epoch from now())::bigint - \\

create table if not exists public.activity (
  id          bigserial     primary key,
  kind        text          not null,
  project_id  uuid                   references public.projects(id)       on delete cascade,
  script_id   uuid                   references public.scripts(id)        on delete cascade,
  user_id     uuid                   references public.users(id)          on delete set null,
  key_id      uuid                   references public.license_keys(id)   on delete set null,

  -- - session-only fields: populated when kind='session' for fast hot-path lookup - \\
  session_id  text,
  started     boolean       not null default false,
  executions  int           not null default 0,
  expires_at  bigint,                       -- - unix seconds; null for non-session rows - \\

  -- - per-event metadata (denormalized for analytics rollups without joins) - \\
  hwid_hash   text,
  ip_hash     text,
  place_id    text,
  executor    text,
  region      text,
  device      text,
  metadata    jsonb,

  created_at  timestamptz   not null default now()
);

-- - unique partial index → constant-time session lookup, ignores event rows - \\
create unique index if not exists idx_activity_session_unique
  on public.activity (session_id) where session_id is not null;

create index if not exists idx_activity_kind_created on public.activity (kind, created_at desc);
create index if not exists idx_activity_project_kind on public.activity (project_id, kind);
create index if not exists idx_activity_script       on public.activity (script_id);
create index if not exists idx_activity_user         on public.activity (user_id);
create index if not exists idx_activity_key          on public.activity (key_id);
create index if not exists idx_activity_created      on public.activity (created_at desc);

-- !!! analytics — pre-aggregated overview stats (one row per project per day) !!! \\
-- - rebuilt by a periodic job that scans activity; dashboard reads from here - \\
-- - bounded growth: rows = projects × retained_days (cap retention to keep small) - \\

create table if not exists public.analytics (
  project_id    uuid          not null references public.projects(id) on delete cascade,
  day           date          not null,
  exec_count    bigint        not null default 0,
  unique_users  bigint        not null default 0,
  ffa_count     bigint        not null default 0,
  by_script     jsonb         not null default '{}'::jsonb,    -- - {script_uuid: count} - \\
  by_executor   jsonb         not null default '{}'::jsonb,    -- - {executor_label: count} - \\
  by_region     jsonb         not null default '{}'::jsonb,    -- - {iso_country: count} - \\
  by_place      jsonb         not null default '{}'::jsonb,    -- - {place_id: count} - \\
  by_device     jsonb         not null default '{}'::jsonb,    -- - {device_name: count} - \\
  updated_at    timestamptz   not null default now(),
  primary key (project_id, day)
);

create index if not exists idx_analytics_day on public.analytics (day desc);

-- !!! triggers — auto-update updated_at on row mutation !!! \\

create or replace trigger users_updated_at
  before update on public.users
  for each row execute procedure public.set_updated_at();

create or replace trigger analytics_updated_at
  before update on public.analytics
  for each row execute procedure public.set_updated_at();

-- !!! RLS — service_role bypass; deny anon/authenticated direct access !!! \\

alter table public.users     enable row level security;
alter table public.activity  enable row level security;
alter table public.analytics enable row level security;

drop policy if exists "deny_all_users"     on public.users;
drop policy if exists "deny_all_activity"  on public.activity;
drop policy if exists "deny_all_analytics" on public.analytics;

create policy "deny_all_users"     on public.users     for all using (false);
create policy "deny_all_activity"  on public.activity  for all using (false);
create policy "deny_all_analytics" on public.analytics for all using (false);
