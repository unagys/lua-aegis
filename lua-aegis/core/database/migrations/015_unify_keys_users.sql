-- !!! migration 015: production-ready key + user architecture !!! \\
-- - PRE-RELEASE clean break: drops legacy license_keys + rebuilds users with the final schema - \\
-- - introduces unused_keys for unclaimed keys (lifecycle: insert → first execute → MOVE to users) - \\
-- - all counters that drift in practice are derived from append-only logs (activity / sessions) - \\
-- - the only denormalized counter kept is users.total_executions (atomic increment via RPC) - \\

-- !!! 1. drop legacy tables (CASCADE removes dangling FK rows in activity/sessions) !!! \\
-- - safe pre-release; if applying after data exists, run npm run db:backup first - \\

drop table if exists public.license_keys cascade;
drop table if exists public.users         cascade;
drop table if exists public.unused_keys   cascade;

drop function if exists public.user_increment_exec(uuid);
drop function if exists public.user_increment_total_executions(uuid);

-- !!! 2. unused_keys — keys that are generated but not yet claimed !!! \\

create table public.unused_keys (
  key         text          primary key,
  project_id  uuid          not null references public.projects(id) on delete cascade,
  script_id   uuid          not null references public.scripts(id)  on delete cascade,
  key_note    text          not null default '',
  key_expire  bigint,                                     -- - unix seconds; null = permanent - \\
  owner_id    uuid                   references public.accounts(id) on delete set null,
  created_at  timestamptz   not null default now()
);

create index idx_unused_keys_project on public.unused_keys (project_id);
create index idx_unused_keys_script  on public.unused_keys (script_id);

-- !!! 3. users — claimed keys (one row per claimed key, HWID-anchored) !!! \\

create table public.users (

  -- - identity - \\
  id                  uuid          primary key default gen_random_uuid(),
  project_id          uuid          not null references public.projects(id) on delete cascade,
  script_id           uuid          not null references public.scripts(id)  on delete cascade,
  user_key            text          not null,
  discord_id          text,

  -- - hwid + status - \\
  fingerprint         text,                                 -- - null in 'no_hwid' / 'reset' state - \\
  status              text          not null default 'no_hwid'
                                    check (status in ('no_hwid', 'active', 'reset', 'banned')),

  -- - counters (atomic RPC increment; total_executions is the single denormalized counter) - \\
  total_executions    bigint        not null default 0,
  total_resets        int           not null default 0,

  -- - ban (durable state, not derived) - \\
  ban_reason          text,
  ban_until           bigint,                               -- - unix seconds; null when not banned - \\
  unban_token         text,                                 -- - 32-char self-unban token; null when not banned - \\
  banned_ip_hash      text,

  -- - hwid reset tracking - \\
  last_reset          bigint,                               -- - unix seconds - \\

  -- - key meta - \\
  key_expire          bigint,                               -- - unix seconds; null = permanent - \\
  key_note            text,                                 -- - locked at generate time - \\
  note                text,                                 -- - admin-editable - \\

  -- - last-seen context (current value only, no history) - \\
  last_seen_at        bigint,                               -- - unix seconds - \\
  last_executor       text,
  last_place_id       text,
  last_login_ip_hash  text,

  -- - audit - \\
  created_at          timestamptz   not null default now(),
  updated_at          timestamptz   not null default now()

);

-- - one row per (project, key) - \\
create unique index users_project_key_uniq
  on public.users (project_id, user_key);

-- - one HWID per project (only when bound) - \\
create unique index users_project_fingerprint_uniq
  on public.users (project_id, fingerprint)
  where fingerprint is not null;

create index idx_users_project    on public.users (project_id);
create index idx_users_script     on public.users (script_id);
create index idx_users_user_key   on public.users (user_key);
create index idx_users_fingerprint on public.users (fingerprint);
create index idx_users_discord    on public.users (discord_id);
create index idx_users_status     on public.users (status);

-- !!! 4. atomic increment for total_executions (RPC) !!! \\
-- - mirrors the analytics_increment pattern; no read-modify-write race under concurrency - \\

create or replace function public.user_increment_total_executions(p_user_id uuid)
returns void
language plpgsql
security definer
as $$
begin
  update public.users
     set total_executions = total_executions + 1,
         last_seen_at     = extract(epoch from now())::bigint,
         updated_at       = now()
   where id = p_user_id;
end;
$$;

grant execute on function public.user_increment_total_executions(uuid) to anon, authenticated, service_role;

-- !!! 5. updated_at trigger (keeps row.updated_at fresh on any UPDATE) !!! \\

create or replace function public.users_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_users_touch_updated_at on public.users;
create trigger trg_users_touch_updated_at
  before update on public.users
  for each row execute function public.users_touch_updated_at();
