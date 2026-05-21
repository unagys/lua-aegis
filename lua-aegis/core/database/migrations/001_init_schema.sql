-- - lua-aegis initial schema migration - \\
-- - run this in: supabase dashboard → sql editor → new query - \\

-- !!! ENUMS !!! \\

do $$ begin
  create type account_plan as enum ('free', 'starter', 'pro', 'enterprise');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type key_status as enum ('active', 'inactive', 'expired', 'revoked');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type script_status as enum ('active', 'inactive', 'draft');
exception when duplicate_object then null;
end $$;

-- !!! ACCOUNTS !!! \\

create table if not exists public.accounts (
  id               uuid          primary key default gen_random_uuid(),
  discord_id       text          not null unique,
  username         text          not null,
  handle           text,
  email            text,
  avatar           text,
  plan             account_plan  not null default 'free',
  api_key          text          unique,
  server_region    text          not null default 'auto',
  reg_date_unix    bigint        not null default 0,
  expiry_date_unix bigint        not null default 0,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now()
);

-- !!! INVITE CODES !!! \\

create table if not exists public.invite_codes (
  id         uuid        primary key default gen_random_uuid(),
  code       text        not null unique,
  used       boolean     not null default false,
  used_by    uuid        references public.accounts(id),
  used_at    timestamptz,
  created_at timestamptz not null default now()
);

-- !!! PROJECTS !!! \\

create table if not exists public.projects (
  id          uuid        primary key default gen_random_uuid(),
  owner_id    uuid        not null references public.accounts(id) on delete cascade,
  name        text        not null,
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- !!! SCRIPTS !!! \\

create table if not exists public.scripts (
  id              uuid          primary key default gen_random_uuid(),
  project_id      uuid          not null references public.projects(id) on delete cascade,
  name            text          not null,
  version         text          not null default '1.0.0',
  status          script_status not null default 'draft',
  ffa_mode        boolean       not null default false,
  dev_consoles    boolean       not null default false,
  heartbeat       boolean       not null default false,
  fast_mode       boolean       not null default false,
  auto_sec_update boolean       not null default false,
  file_path       text,
  file_size_bytes bigint,
  checksum        text,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now()
);

-- !!! LICENSE KEYS !!! \\

create table if not exists public.license_keys (
  id         uuid        primary key default gen_random_uuid(),
  key_value  text        not null unique,
  label      text        not null default '',
  project_id uuid        not null references public.projects(id) on delete cascade,
  script_id  uuid        not null references public.scripts(id) on delete cascade,
  owner_id   uuid        references public.accounts(id),
  status     key_status  not null default 'active',
  hwid       text,
  hwid_limit int         not null default 1,
  executions int         not null default 0,
  note       text,
  expires_at timestamptz,
  created_by uuid        references public.accounts(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- !!! EXEC LOGS !!! \\

create table if not exists public.exec_logs (
  id        bigserial   primary key,
  event     text        not null,
  key_id    uuid        references public.license_keys(id),
  script_id uuid        references public.scripts(id),
  ip_hash   text,
  hwid_hash text,
  place_id  text,
  metadata  jsonb,
  created_at timestamptz not null default now()
);

-- !!! AUTO-UPDATE updated_at !!! \\

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace trigger accounts_updated_at
  before update on public.accounts
  for each row execute procedure public.set_updated_at();

create or replace trigger projects_updated_at
  before update on public.projects
  for each row execute procedure public.set_updated_at();

create or replace trigger scripts_updated_at
  before update on public.scripts
  for each row execute procedure public.set_updated_at();

create or replace trigger license_keys_updated_at
  before update on public.license_keys
  for each row execute procedure public.set_updated_at();

-- !!! INDEXES !!! \\

create index if not exists idx_accounts_discord_id  on public.accounts      (discord_id);
create index if not exists idx_accounts_api_key     on public.accounts      (api_key);
create index if not exists idx_projects_owner       on public.projects      (owner_id);
create index if not exists idx_scripts_project      on public.scripts       (project_id);
create index if not exists idx_license_keys_project on public.license_keys  (project_id);
create index if not exists idx_license_keys_script  on public.license_keys  (script_id);
create index if not exists idx_license_keys_owner   on public.license_keys  (owner_id);
create index if not exists idx_exec_logs_key        on public.exec_logs     (key_id);
create index if not exists idx_exec_logs_created    on public.exec_logs     (created_at desc);

-- !!! RLS — disable (service_role bypasses anyway, enable per-table later) !!! \\

alter table public.accounts      disable row level security;
alter table public.invite_codes  disable row level security;
alter table public.projects      disable row level security;
alter table public.scripts       disable row level security;
alter table public.license_keys  disable row level security;
alter table public.exec_logs     disable row level security;
