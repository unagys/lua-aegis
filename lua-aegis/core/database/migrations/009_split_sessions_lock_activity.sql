-- - migration 009: split sessions out of activity; lock activity.kind to 'exec' only - \\
-- - clean break — drops any non-exec activity rows; truncates session rows that lived in activity - \\
-- - run after 008. order: sessions table → activity DDL → cleanup → RLS - \\

-- !!! sessions — ephemeral pre-auth + active session rows (TTL bounded) !!! \\
-- - session_id is opaque/encrypted to client; cleanup job deletes rows where expires_at < now() - \\

create table if not exists public.sessions (
  session_id   text          primary key,
  project_id   uuid                   references public.projects(id)     on delete cascade,
  script_id    uuid                   references public.scripts(id)      on delete cascade,
  user_id      uuid                   references public.users(id)        on delete set null,
  key_id       uuid                   references public.license_keys(id) on delete set null,

  hwid_hash    text,
  ip_hash      text,
  place_id     text,
  metadata     jsonb,                                          -- - { key, key_label, ... } - \\

  started      boolean       not null default false,
  executions   int           not null default 0,
  expires_at   bigint        not null,                         -- - unix seconds - \\
  created_at   timestamptz   not null default now()
);

create index if not exists idx_sessions_expires on public.sessions (expires_at);
create index if not exists idx_sessions_user    on public.sessions (user_id);
create index if not exists idx_sessions_script  on public.sessions (script_id);
create index if not exists idx_sessions_key     on public.sessions (key_id);

-- !!! strip session-specific columns from activity (they live in sessions now) !!! \\

drop index if exists public.idx_activity_session_unique;

alter table public.activity drop column if exists session_id;
alter table public.activity drop column if exists started;
alter table public.activity drop column if exists executions;
alter table public.activity drop column if exists expires_at;

-- !!! delete any pre-existing non-exec rows; activity is exec-only going forward !!! \\

delete from public.activity where kind <> 'exec';

-- !!! enforce exec-only at the schema level !!! \\

alter table public.activity drop constraint if exists activity_kind_check;
alter table public.activity add  constraint        activity_kind_check check (kind = 'exec');

-- !!! RLS — service_role bypass; deny anon/authenticated direct access !!! \\

alter table public.sessions enable row level security;
drop  policy if exists "deny_all_sessions" on public.sessions;
create policy "deny_all_sessions" on public.sessions for all using (false);
