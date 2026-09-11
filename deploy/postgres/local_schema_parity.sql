-- - Tables created historically outside the numbered migration directory. - \\

create table public.audit_logs (
  id         bigint generated always as identity primary key,
  event      text not null,
  user_id    text,
  key_id     text,
  script_id  text,
  ip_hash    text,
  hwid       text,
  metadata   jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_created_idx
  on public.audit_logs (created_at desc);

create index audit_logs_event_created_idx
  on public.audit_logs (event, created_at desc);

alter table public.audit_logs enable row level security;

create table public.users_bak_thanhub_premium_2026_06_22 (
  id                     uuid,
  project_id             uuid,
  key_id                 uuid,
  discord_id             text,
  hwid                   text,
  status                 text,
  total_execs            bigint,
  last_seen_at           bigint,
  expires_at             timestamptz,
  note                   text,
  created_at             timestamptz,
  updated_at             timestamptz,
  user_key               text,
  script_id              uuid,
  fingerprint            text,
  total_executions       bigint,
  total_resets           integer,
  last_reset             bigint,
  key_expire             bigint,
  key_note               text,
  ban_reason             text,
  ban_until              bigint,
  unban_token            text,
  banned_ip_hash         text,
  last_executor          text,
  last_place_id          text,
  last_login_ip_hash     text,
  discord_username       text,
  discord_avatar         text,
  roblox_uids            text[],
  reward_click_id        uuid,
  reward_id              uuid,
  pending_reset_old_hwid text,
  total_sessions         bigint
);

alter table public.users_bak_thanhub_premium_2026_06_22 enable row level security;

alter table public.accounts
  add column exec_count integer not null default 0,
  add column exec_period text;

alter table public.bot_guild_configs
  add column modlog_webhook_url text;

alter table public.invite_codes
  drop column used_at;

alter table public.scripts
  add column preinit_code text not null default '';

alter table public.users
  add column key_id uuid,
  add column hwid text,
  add column total_execs bigint not null default 0,
  add column expires_at timestamptz,
  add constraint users_project_id_hwid_key unique (project_id, hwid);

alter table public.users
  alter column script_id drop not null,
  alter column user_key drop not null;

alter table public.activity
  add constraint activity_user_id_fkey
  foreign key (user_id) references public.users(id) on delete set null;

alter table public.sessions
  add constraint sessions_user_id_fkey
  foreign key (user_id) references public.users(id) on delete set null;

drop trigger trg_users_touch_updated_at on public.users;
drop function public.users_touch_updated_at();

create trigger users_updated_at
  before update on public.users
  for each row execute function public.set_updated_at();

create or replace function public.__reward_clicks_null_ip_hash()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.ip_hash := null;
  return new;
end;
$$;

create trigger __reward_clicks_null_ip_hash_trg
  before insert on public.reward_clicks
  for each row execute function public.__reward_clicks_null_ip_hash();

create or replace function public.account_refund_execution(p_account_id uuid)
returns void
language sql
security definer
as $$
  update accounts
     set exec_count = greatest(exec_count - 1, 0),
         updated_at = now()
   where id = p_account_id;
$$;

create or replace function public.account_try_consume_execution(p_account_id uuid, p_cap integer)
returns boolean
language plpgsql
security definer
as $$
declare
  v_period text := to_char(now() at time zone 'utc', 'YYYY-MM');
  v_count  integer;
  v_stored text;
begin
  select exec_count, exec_period
    into v_count, v_stored
    from accounts
   where id = p_account_id
   for update;

  if not found then
    return false;
  end if;

  if v_stored is distinct from v_period then
    v_count := 0;
  end if;

  if v_count >= p_cap then
    update accounts
       set exec_count = v_count,
           exec_period = v_period,
           updated_at = now()
     where id = p_account_id;
    return false;
  end if;

  update accounts
     set exec_count = v_count + 1,
         exec_period = v_period,
         updated_at = now()
   where id = p_account_id;
  return true;
end;
$$;

create or replace function public.sessions_active_counts_by_project_ids(_project_ids uuid[])
returns table(project_id uuid, active_count bigint)
language sql
security definer
set search_path = public
as $$
  select p.pid as project_id,
         (
           select count(*)
             from public.sessions s
            where s.project_id = p.pid
              and s.started = true
              and s.expires_at > extract(epoch from now())::bigint
         ) as active_count
    from unnest(_project_ids) as p(pid);
$$;

create or replace function public.update_updated_at_column()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
