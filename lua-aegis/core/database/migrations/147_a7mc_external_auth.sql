-- - A7MC external desktop device identity, release keys, signed leases, and atomic auth transitions. - \
-- - Additive only. Never apply before migrations 143-146 are recorded by the Supabase migration ledger. - \
-- - Run npm run db:backup and verify the snapshot manifest before applying outside an isolated DB. - \
-- - Required ledger names are locked below. - \

do $$
declare
  v_name  text;
  v_found boolean;
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise exception 'migration 147 requires the Supabase migration ledger';
  end if;

  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'supabase_migrations'
       and table_name = 'schema_migrations'
       and column_name = 'name'
  ) then
    raise exception 'migration 147 requires supabase_migrations.schema_migrations.name';
  end if;

  foreach v_name in array array[
    'auth_nonce_uses_143',
    'session_terminal_receipts_144',
    'v9_active_session_policy_v2_145',
    'session_terminal_receipts_purge_cron_146'
  ] loop
    select exists (
      select 1
        from supabase_migrations.schema_migrations m
       where m.name = v_name
    )
       into v_found
    ;
    if not v_found then
      raise exception 'migration 147 requires migration % in the Supabase ledger', v_name;
    end if;
  end loop;
end;
$$;

create table if not exists public.a7mc_signing_keys (
  kid         text primary key,
  spki_der    bytea not null,
  state       text not null,
  activated_at timestamptz,
  retired_at  timestamptz,
  created_at  timestamptz not null default now(),
  constraint a7mc_signing_keys_kid_check check (kid ~ '^[A-Za-z0-9_-]{43}$'),
  constraint a7mc_signing_keys_spki_check check (octet_length(spki_der) between 32 and 128),
  constraint a7mc_signing_keys_state_check check (state in ('staged', 'active', 'retired', 'revoked'))
);

create unique index if not exists idx_a7mc_signing_keys_active
  on public.a7mc_signing_keys (state)
  where state = 'active';

create unique index if not exists idx_a7mc_signing_keys_next
  on public.a7mc_signing_keys (state)
  where state = 'staged';

create table if not exists public.a7mc_releases (
  id                 uuid primary key default gen_random_uuid(),
  script_id          uuid not null references public.scripts(id) on delete restrict,
  build_id           text not null,
  cipher_hash        bytea not null,
  plain_hash         bytea not null,
  core_nonce         bytea not null,
  core_tag           bytea not null,
  ciphertext_size    bigint not null,
  kek_kid            text not null,
  import_request_id  uuid not null unique,
  dek_commitment     bytea not null,
  sealed_dek         bytea not null,
  sealed_dek_iv      bytea not null,
  sealed_dek_tag     bytea not null,
  client_version     text not null,
  min_client_version text not null default '1.0.0',
  status             text not null default 'staged',
  revoked_at         timestamptz,
  created_at         timestamptz not null default now(),
  constraint a7mc_releases_build_check check (build_id ~ '^[A-Za-z0-9._-]{1,128}$'),
  constraint a7mc_releases_hash_check check (octet_length(cipher_hash) = 32 and octet_length(plain_hash) = 32),
  constraint a7mc_releases_core_aead_check check (octet_length(core_nonce) = 12 and octet_length(core_tag) = 16),
  constraint a7mc_releases_size_check check (ciphertext_size between 1 and 1048576),
  constraint a7mc_releases_kek_kid_check check (kek_kid ~ '^[A-Za-z0-9_-]{43}$'),
  constraint a7mc_releases_dek_commitment_check check (octet_length(dek_commitment) = 32),
  constraint a7mc_releases_dek_aead_check check (octet_length(sealed_dek) = 32 and octet_length(sealed_dek_iv) = 12 and octet_length(sealed_dek_tag) = 16),
  constraint a7mc_releases_version_check check (
    client_version ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
    and min_client_version ~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
  ),
  constraint a7mc_releases_status_check check (status in ('staged', 'active', 'revoked')),
  unique (script_id, build_id)
);

create unique index if not exists idx_a7mc_releases_one_active
  on public.a7mc_releases (script_id)
  where status = 'active' and revoked_at is null;

create or replace function public.a7mc_register_staged_release(
  p_release_id         uuid,
  p_script_id          uuid,
  p_build_id           text,
  p_cipher_hash        bytea,
  p_plain_hash         bytea,
  p_core_nonce         bytea,
  p_core_tag           bytea,
  p_ciphertext_size    bigint,
  p_kek_kid            text,
  p_import_request_id  uuid,
  p_dek_commitment     bytea,
  p_sealed_dek         bytea,
  p_sealed_dek_iv      bytea,
  p_sealed_dek_tag     bytea,
  p_client_version     text,
  p_min_client_version text
)
returns table(decision text, release_id uuid, import_request_id uuid, kek_kid text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing             public.a7mc_releases%rowtype;
  v_project_id           uuid;
  v_project_script_count bigint;
  v_script_state         text;
begin
  if p_release_id is null or p_script_id is null
     or p_build_id !~ '^[A-Za-z0-9._-]{1,128}$'
     or octet_length(p_cipher_hash) <> 32 or octet_length(p_plain_hash) <> 32
     or octet_length(p_core_nonce) <> 12 or octet_length(p_core_tag) <> 16
     or p_ciphertext_size not between 1 and 1048576
     or p_kek_kid !~ '^[A-Za-z0-9_-]{43}$' or p_import_request_id is null
     or octet_length(p_dek_commitment) <> 32
     or octet_length(p_sealed_dek) <> 32 or octet_length(p_sealed_dek_iv) <> 12
     or octet_length(p_sealed_dek_tag) <> 16
     or p_client_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$'
     or p_min_client_version !~ '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' then
    raise exception 'invalid A7MC staged release input' using errcode = '22023';
  end if;
  if string_to_array(p_client_version, '.')::integer[]
     < string_to_array(p_min_client_version, '.')::integer[] then
    raise exception 'invalid A7MC staged release version range' using errcode = '22023';
  end if;

  select s.status::text, s.project_id into v_script_state, v_project_id
    from public.scripts s
   where s.id = p_script_id
   for update;
  if not found or v_script_state <> 'active' then
    return query select 'script_disabled', null::uuid, null::uuid, null::text; return;
  end if;

  perform 1 from public.projects p where p.id = v_project_id for update;
  perform 1 from public.scripts s where s.project_id = v_project_id for update;
  select count(*) into v_project_script_count
    from public.scripts s
   where s.project_id = v_project_id;
  if v_project_script_count <> 1 then
    return query select 'script_not_dedicated', null::uuid, null::uuid, null::text; return;
  end if;

  select * into v_existing
    from public.a7mc_releases r
   where r.script_id = p_script_id and r.build_id = p_build_id;
  if found then
    if v_existing.status = 'staged' and v_existing.revoked_at is null
       and v_existing.cipher_hash = p_cipher_hash and v_existing.plain_hash = p_plain_hash
       and v_existing.core_nonce = p_core_nonce and v_existing.core_tag = p_core_tag
       and v_existing.ciphertext_size = p_ciphertext_size
       and v_existing.kek_kid = p_kek_kid and v_existing.dek_commitment = p_dek_commitment
       and v_existing.client_version = p_client_version
       and v_existing.min_client_version = p_min_client_version then
      return query select 'already_staged', v_existing.id, v_existing.import_request_id, v_existing.kek_kid; return;
    end if;
    return query select 'release_conflict', v_existing.id, v_existing.import_request_id, v_existing.kek_kid; return;
  end if;

  insert into public.a7mc_releases(
    id, script_id, build_id, cipher_hash, plain_hash, core_nonce, core_tag,
    ciphertext_size, kek_kid, import_request_id, dek_commitment,
    sealed_dek, sealed_dek_iv, sealed_dek_tag,
    client_version, min_client_version, status
  ) values (
    p_release_id, p_script_id, p_build_id, p_cipher_hash, p_plain_hash,
    p_core_nonce, p_core_tag, p_ciphertext_size, p_kek_kid, p_import_request_id,
    p_dek_commitment, p_sealed_dek,
    p_sealed_dek_iv, p_sealed_dek_tag, p_client_version, p_min_client_version, 'staged'
  );

  return query select 'allow', p_release_id, p_import_request_id, p_kek_kid;
end;
$$;

create table if not exists public.a7mc_devices (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.users(id) on delete restrict,
  project_id        uuid not null references public.projects(id) on delete restrict,
  script_id         uuid not null references public.scripts(id) on delete restrict,
  sign_spki         bytea not null,
  wrap_spki         bytea not null,
  sign_thumbprint   bytea not null,
  wrap_thumbprint   bytea not null,
  attestation_state text not null default 'claimed',
  generation        bigint not null default 1,
  revoked_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint a7mc_devices_spki_check check (octet_length(sign_spki) between 64 and 512 and octet_length(wrap_spki) between 64 and 512),
  constraint a7mc_devices_thumbprint_check check (octet_length(sign_thumbprint) = 32 and octet_length(wrap_thumbprint) = 32),
  constraint a7mc_devices_attestation_check check (attestation_state in ('claimed', 'attested')),
  constraint a7mc_devices_generation_check check (generation > 0)
);

create unique index if not exists idx_a7mc_devices_one_live_user
  on public.a7mc_devices (user_id, script_id)
  where revoked_at is null;

create index if not exists idx_a7mc_devices_project_script
  on public.a7mc_devices (project_id, script_id, user_id);

create table if not exists public.a7mc_sessions (
  id                     uuid primary key,
  user_id                uuid references public.users(id) on delete restrict,
  project_id             uuid not null references public.projects(id) on delete restrict,
  script_id              uuid not null references public.scripts(id) on delete restrict,
  release_id             uuid not null references public.a7mc_releases(id) on delete restrict,
  entitlement_source     text not null,
  entitlement_key_hash   bytea not null,
  device_id              uuid references public.a7mc_devices(id) on delete restrict,
  challenge              bytea not null,
  sealed_pre_secret      bytea not null,
  sealed_pre_secret_iv   bytea not null,
  sealed_pre_secret_tag  bytea not null,
  sealed_license         bytea not null,
  sealed_license_iv      bytea not null,
  sealed_license_tag     bytea not null,
  sealed_session_secret  bytea,
  sealed_session_iv      bytea,
  sealed_session_tag     bytea,
  claimed_sign_spki      bytea not null,
  claimed_wrap_spki      bytea not null,
  client_version         text not null,
  build_id               text not null,
  cipher_hash            bytea not null,
  generation             bigint not null default 0,
  last_sequence          bigint not null default 0,
  last_lease_hash        bytea,
  receipt_op             text,
  receipt_request_hash   bytea,
  receipt_response_bytes bytea,
  receipt_http_status    smallint,
  receipt_expires_at     timestamptz,
  state                  text not null default 'initialized',
  lease_expires_at       timestamptz not null,
  created_at             timestamptz not null default now(),
  activated_at           timestamptz,
  revoked_at             timestamptz,
  constraint a7mc_sessions_challenge_check check (octet_length(challenge) = 32),
  constraint a7mc_sessions_pre_secret_check check (octet_length(sealed_pre_secret) = 32 and octet_length(sealed_pre_secret_iv) = 12 and octet_length(sealed_pre_secret_tag) = 16),
  constraint a7mc_sessions_license_check check (octet_length(entitlement_key_hash) = 32 and octet_length(sealed_license) = 32 and octet_length(sealed_license_iv) = 12 and octet_length(sealed_license_tag) = 16),
  constraint a7mc_sessions_entitlement_check check (entitlement_source in ('users', 'unused_keys')),
  constraint a7mc_sessions_session_secret_check check (
    (sealed_session_secret is null and sealed_session_iv is null and sealed_session_tag is null)
    or (octet_length(sealed_session_secret) = 32 and octet_length(sealed_session_iv) = 12 and octet_length(sealed_session_tag) = 16)
  ),
  constraint a7mc_sessions_spki_check check (octet_length(claimed_sign_spki) between 64 and 512 and octet_length(claimed_wrap_spki) between 64 and 512),
  constraint a7mc_sessions_version_check check (client_version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'),
  constraint a7mc_sessions_build_check check (build_id ~ '^[A-Za-z0-9._-]{1,128}$'),
  constraint a7mc_sessions_cipher_hash_check check (octet_length(cipher_hash) = 32),
  constraint a7mc_sessions_generation_check check (generation >= 0),
  constraint a7mc_sessions_sequence_check check (last_sequence >= 0),
  constraint a7mc_sessions_lease_hash_check check (last_lease_hash is null or octet_length(last_lease_hash) = 32),
  constraint a7mc_sessions_receipt_check check (
    (receipt_op is null and receipt_request_hash is null and receipt_response_bytes is null and receipt_http_status is null and receipt_expires_at is null)
    or (receipt_op in ('init', 'start', 'refresh') and octet_length(receipt_request_hash) = 32
        and octet_length(receipt_response_bytes) between 1 and 65536
        and receipt_http_status between 200 and 599 and receipt_expires_at is not null)
  ),
  constraint a7mc_sessions_state_check check (state in ('initialized', 'active', 'revoked', 'expired'))
);

create index if not exists idx_a7mc_sessions_user_state
  on public.a7mc_sessions (user_id, state, lease_expires_at);

create index if not exists idx_a7mc_sessions_device_state
  on public.a7mc_sessions (device_id, state, lease_expires_at)
  where device_id is not null;

create index if not exists idx_a7mc_sessions_receipt
  on public.a7mc_sessions (receipt_op, receipt_request_hash, receipt_expires_at)
  where receipt_request_hash is not null;

create table if not exists public.a7mc_device_audit (
  id               bigserial primary key,
  actor_account_id uuid not null references public.accounts(id) on delete restrict,
  project_id       uuid not null references public.projects(id) on delete restrict,
  script_id        uuid not null references public.scripts(id) on delete restrict,
  user_id          uuid not null references public.users(id) on delete restrict,
  device_id        uuid references public.a7mc_devices(id) on delete set null,
  action           text not null check (action = 'a7mc.device_reset'),
  reason           text not null check (char_length(reason) between 1 and 240),
  old_generation   bigint not null,
  new_generation   bigint not null,
  revoked_sessions bigint not null,
  created_at       timestamptz not null default now()
);

create or replace function public.a7mc_init_session(
  p_session_id            uuid,
  p_user_id               uuid,
  p_project_id            uuid,
  p_script_id             uuid,
  p_release_id            uuid,
  p_entitlement_source    text,
  p_license               text,
  p_challenge             bytea,
  p_sealed_pre_secret     bytea,
  p_sealed_pre_secret_iv  bytea,
  p_sealed_pre_secret_tag bytea,
  p_sealed_license        bytea,
  p_sealed_license_iv     bytea,
  p_sealed_license_tag    bytea,
  p_claimed_sign_spki     bytea,
  p_claimed_wrap_spki     bytea,
  p_client_version        text,
  p_build_id              text,
  p_cipher_hash           bytea,
  p_expires_at            timestamptz,
  p_receipt_request_hash  bytea,
  p_receipt_response      bytea,
  p_receipt_status        smallint,
  p_receipt_expires_at    timestamptz
)
returns table(decision text, device_id uuid, generation text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status       text;
  v_frozen_at    bigint;
  v_key_expire   bigint;
  v_script_state text;
  v_release_state text;
  v_device_id    uuid;
  v_generation   bigint;
  v_now          bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if p_session_id is null or p_project_id is null or p_script_id is null
     or p_release_id is null or p_expires_at is null or p_expires_at <= clock_timestamp()
     or p_entitlement_source not in ('users', 'unused_keys') or p_license !~ '^[A-Za-z0-9]{32}$'
     or octet_length(p_challenge) <> 32 or octet_length(p_sealed_pre_secret) <> 32
     or octet_length(p_sealed_pre_secret_iv) <> 12 or octet_length(p_sealed_pre_secret_tag) <> 16
     or octet_length(p_sealed_license) <> 32 or octet_length(p_sealed_license_iv) <> 12
     or octet_length(p_sealed_license_tag) <> 16 or octet_length(p_cipher_hash) <> 32
     or octet_length(p_receipt_request_hash) <> 32 or octet_length(p_receipt_response) not between 1 and 65536
     or p_receipt_status <> 200 or p_receipt_expires_at <= clock_timestamp() then
    raise exception 'invalid A7MC init input' using errcode = '22023';
  end if;

  if p_entitlement_source = 'users' then
    select u.status::text, u.frozen_at, u.key_expire
      into v_status, v_frozen_at, v_key_expire
      from public.users u
     where u.id = p_user_id and u.project_id = p_project_id and u.script_id = p_script_id and u.user_key = p_license
     for share;
    if not found then return query select 'auth_denied', null::uuid, null::text; return; end if;
    if v_status = 'banned' then return query select 'entitlement_banned', null::uuid, null::text; return; end if;
    if v_frozen_at is not null then return query select 'entitlement_frozen', null::uuid, null::text; return; end if;
    if v_key_expire is not null and v_key_expire <= v_now then return query select 'entitlement_expired', null::uuid, null::text; return; end if;
  else
    if p_user_id is not null then raise exception 'unused A7MC entitlement cannot have user' using errcode = '22023'; end if;
    select uk.key_expire into v_key_expire
      from public.unused_keys uk
     where uk.key = p_license and uk.project_id = p_project_id and uk.script_id = p_script_id
     for share;
    if not found then return query select 'auth_denied', null::uuid, null::text; return; end if;
    if v_key_expire is not null and v_key_expire <= v_now then return query select 'entitlement_expired', null::uuid, null::text; return; end if;
  end if;

  select s.status::text into v_script_state
    from public.scripts s
   where s.id = p_script_id and s.project_id = p_project_id
   for share;
  if not found or v_script_state <> 'active' then return query select 'script_disabled', null::uuid, null::text; return; end if;

  select r.status into v_release_state
    from public.a7mc_releases r
   where r.id = p_release_id and r.script_id = p_script_id and r.build_id = p_build_id
     and r.cipher_hash = p_cipher_hash and r.revoked_at is null
   for share;
  if not found or v_release_state <> 'active' then return query select 'release_revoked', null::uuid, null::text; return; end if;

  select d.id, d.generation into v_device_id, v_generation
    from public.a7mc_devices d
   where p_user_id is not null and d.user_id = p_user_id and d.script_id = p_script_id and d.revoked_at is null
   order by d.generation desc
   limit 1
   for share;

  insert into public.a7mc_sessions(
    id, user_id, project_id, script_id, release_id, entitlement_source, entitlement_key_hash, challenge,
    sealed_pre_secret, sealed_pre_secret_iv, sealed_pre_secret_tag,
    sealed_license, sealed_license_iv, sealed_license_tag,
    claimed_sign_spki, claimed_wrap_spki, client_version, build_id,
    cipher_hash, lease_expires_at, receipt_op, receipt_request_hash,
    receipt_response_bytes, receipt_http_status, receipt_expires_at
  ) values (
    p_session_id, p_user_id, p_project_id, p_script_id, p_release_id, p_entitlement_source, extensions.digest(p_license, 'sha256'), p_challenge,
    p_sealed_pre_secret, p_sealed_pre_secret_iv, p_sealed_pre_secret_tag,
    p_sealed_license, p_sealed_license_iv, p_sealed_license_tag,
    p_claimed_sign_spki, p_claimed_wrap_spki, p_client_version, p_build_id,
    p_cipher_hash, p_expires_at, 'init', p_receipt_request_hash,
    p_receipt_response, p_receipt_status, p_receipt_expires_at
  );

  return query select 'allow', v_device_id, v_generation::text;
end;
$$;

create or replace function public.a7mc_activate_session(
  p_session_id             uuid,
  p_device_id              uuid,
  p_license                text,
  p_generation             bigint,
  p_sign_spki              bytea,
  p_wrap_spki              bytea,
  p_sign_thumbprint        bytea,
  p_wrap_thumbprint        bytea,
  p_sealed_session_secret  bytea,
  p_sealed_session_iv      bytea,
  p_sealed_session_tag     bytea,
  p_lease_hash             bytea,
  p_lease_expires_at       timestamptz,
  p_request_hash           bytea,
  p_response_bytes         bytea,
  p_response_status        smallint,
  p_receipt_expires_at     timestamptz
)
returns table(decision text, device_id uuid, generation text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_session       public.a7mc_sessions%rowtype;
  v_device        public.a7mc_devices%rowtype;
  v_last_gen      bigint;
  v_status        text;
  v_frozen_at     bigint;
  v_key_expire    bigint;
  v_script_state  text;
  v_release_state text;
  v_device_count  bigint;
  v_unused_note   text;
  v_unused_expire bigint;
  v_now           bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if p_session_id is null or p_device_id is null or p_generation < 1 or p_license !~ '^[A-Za-z0-9]{32}$'
     or p_lease_expires_at is null or p_lease_expires_at <= clock_timestamp()
     or p_lease_expires_at > clock_timestamp() + interval '90 seconds'
     or p_receipt_expires_at is distinct from p_lease_expires_at
     or octet_length(p_sign_thumbprint) <> 32 or octet_length(p_wrap_thumbprint) <> 32
     or octet_length(p_sealed_session_secret) <> 32 or octet_length(p_sealed_session_iv) <> 12
     or octet_length(p_sealed_session_tag) <> 16 or octet_length(p_lease_hash) <> 32
     or octet_length(p_request_hash) <> 32 or octet_length(p_response_bytes) not between 1 and 65536
     or p_response_status <> 200 then
    raise exception 'invalid A7MC activation input' using errcode = '22023';
  end if;

  select * into v_session from public.a7mc_sessions s where s.id = p_session_id for update;
  if not found or v_session.state <> 'initialized' or v_session.lease_expires_at <= clock_timestamp() then
    return query select 'session_expired', null::uuid, null::text; return;
  end if;
  if v_session.entitlement_key_hash <> extensions.digest(p_license, 'sha256') then
    return query select 'auth_denied', null::uuid, null::text; return;
  end if;

  if v_session.entitlement_source = 'unused_keys' then
    select uk.key_note, uk.key_expire into v_unused_note, v_unused_expire
      from public.unused_keys uk
     where uk.key = p_license and uk.project_id = v_session.project_id and uk.script_id = v_session.script_id
     for update;
    if not found then return query select 'auth_denied', null::uuid, null::text; return; end if;
    if v_unused_expire is not null and v_unused_expire <= v_now then
      return query select 'entitlement_expired', null::uuid, null::text; return;
    end if;
    insert into public.users(
      project_id, script_id, user_key, fingerprint, status, total_executions,
      total_resets, key_note, key_expire, last_seen_at
    ) values (
      v_session.project_id, v_session.script_id, p_license, null, 'active', 0,
      0, v_unused_note, v_unused_expire, v_now
    ) returning id into v_session.user_id;
    delete from public.unused_keys uk
     where uk.key = p_license and uk.project_id = v_session.project_id and uk.script_id = v_session.script_id;
  end if;

  select u.status::text, u.frozen_at, u.key_expire
    into v_status, v_frozen_at, v_key_expire
    from public.users u
   where u.id = v_session.user_id and u.project_id = v_session.project_id
     and u.script_id = v_session.script_id and u.user_key = p_license
   for update;
  if not found then return query select 'auth_denied', null::uuid, null::text; return; end if;
  if v_status = 'banned' then return query select 'entitlement_banned', null::uuid, null::text; return; end if;
  if v_frozen_at is not null then return query select 'entitlement_frozen', null::uuid, null::text; return; end if;
  if v_key_expire is not null and v_key_expire <= v_now then return query select 'entitlement_expired', null::uuid, null::text; return; end if;

  if v_session.claimed_sign_spki <> p_sign_spki or v_session.claimed_wrap_spki <> p_wrap_spki then
    return query select 'device_mismatch', null::uuid, null::text; return;
  end if;

  select s.status::text into v_script_state
    from public.scripts s
   where s.id = v_session.script_id and s.project_id = v_session.project_id
   for share;
  if not found or v_script_state <> 'active' then return query select 'script_disabled', null::uuid, null::text; return; end if;

  select r.status into v_release_state
    from public.a7mc_releases r
   where r.id = v_session.release_id and r.script_id = v_session.script_id and r.revoked_at is null
   for share;
  if not found or v_release_state <> 'active' then return query select 'release_revoked', null::uuid, null::text; return; end if;

  select count(*) into v_device_count
    from public.a7mc_devices d
   where d.user_id = v_session.user_id and d.script_id = v_session.script_id and d.revoked_at is null;

  if v_device_count > 1 then return query select 'device_mismatch', null::uuid, null::text; return; end if;

  select * into v_device
    from public.a7mc_devices d
   where d.user_id = v_session.user_id and d.script_id = v_session.script_id and d.revoked_at is null
   for update;

  if found then
    if v_device.id <> p_device_id or v_device.generation <> p_generation
       or v_device.sign_spki <> p_sign_spki or v_device.wrap_spki <> p_wrap_spki
       or v_device.sign_thumbprint <> p_sign_thumbprint or v_device.wrap_thumbprint <> p_wrap_thumbprint then
      return query select 'device_mismatch', v_device.id, v_device.generation::text; return;
    end if;
  else
    select coalesce(max(d.generation), 1) into v_last_gen
      from public.a7mc_devices d where d.user_id = v_session.user_id and d.script_id = v_session.script_id;
    if p_generation <> v_last_gen then return query select 'sequence_conflict', null::uuid, v_last_gen::text; return; end if;
    insert into public.a7mc_devices(
      id, user_id, project_id, script_id, sign_spki, wrap_spki,
      sign_thumbprint, wrap_thumbprint, attestation_state, generation
    ) values (
      p_device_id, v_session.user_id, v_session.project_id, v_session.script_id,
      p_sign_spki, p_wrap_spki, p_sign_thumbprint, p_wrap_thumbprint,
      'claimed', v_last_gen
    ) returning * into v_device;
  end if;

  update public.a7mc_sessions s
     set state = 'revoked', revoked_at = clock_timestamp()
   where s.user_id = v_session.user_id and s.script_id = v_session.script_id
     and s.id <> p_session_id and s.state in ('initialized', 'active');

  update public.a7mc_sessions s
     set device_id = v_device.id,
         user_id = v_session.user_id,
         generation = v_device.generation,
         last_sequence = 1,
         state = 'active',
         sealed_session_secret = p_sealed_session_secret,
         sealed_session_iv = p_sealed_session_iv,
         sealed_session_tag = p_sealed_session_tag,
         last_lease_hash = p_lease_hash,
         lease_expires_at = p_lease_expires_at,
         receipt_op = 'start',
         receipt_request_hash = p_request_hash,
         receipt_response_bytes = p_response_bytes,
         receipt_http_status = p_response_status,
         receipt_expires_at = p_receipt_expires_at,
         activated_at = clock_timestamp()
   where s.id = p_session_id;

  return query select 'allow', v_device.id, v_device.generation::text;
end;
$$;

create or replace function public.a7mc_refresh_session(
  p_session_id       uuid,
  p_device_id        uuid,
  p_generation       bigint,
  p_sequence         bigint,
  p_prior_lease_hash bytea,
  p_lease_hash       bytea,
  p_lease_expires_at timestamptz,
  p_request_hash     bytea,
  p_response_bytes   bytea,
  p_response_status  smallint,
  p_receipt_expires_at timestamptz
)
returns table(decision text, generation text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_session       public.a7mc_sessions%rowtype;
  v_status        text;
  v_frozen_at     bigint;
  v_key_expire    bigint;
  v_device_revoked timestamptz;
  v_release_state text;
  v_release_revoked timestamptz;
  v_script_state  text;
  v_now           bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if p_session_id is null or p_device_id is null or p_generation < 1 or p_sequence < 2
     or p_lease_expires_at is null or p_lease_expires_at <= clock_timestamp()
     or p_lease_expires_at > clock_timestamp() + interval '90 seconds'
     or p_receipt_expires_at is distinct from p_lease_expires_at
     or octet_length(p_prior_lease_hash) <> 32 or octet_length(p_lease_hash) <> 32
     or octet_length(p_request_hash) <> 32 or octet_length(p_response_bytes) not between 1 and 65536
     or p_response_status <> 200 then
    raise exception 'invalid A7MC refresh input' using errcode = '22023';
  end if;

  select * into v_session from public.a7mc_sessions s where s.id = p_session_id for update;
  if not found or v_session.state <> 'active' or v_session.lease_expires_at <= clock_timestamp() then
    return query select 'session_expired', null::text; return;
  end if;
  if v_session.device_id is distinct from p_device_id or v_session.generation is distinct from p_generation then
    return query select 'device_mismatch', v_session.generation::text; return;
  end if;
  if p_sequence <> v_session.last_sequence + 1 then
    return query select 'sequence_conflict', v_session.generation::text; return;
  end if;
  if v_session.last_lease_hash is null or v_session.last_lease_hash <> p_prior_lease_hash then
    return query select 'sequence_conflict', v_session.generation::text; return;
  end if;

  select d.revoked_at into v_device_revoked from public.a7mc_devices d
   where d.id = p_device_id and d.user_id = v_session.user_id and d.generation = p_generation
   for share;
  if not found or v_device_revoked is not null then return query select 'device_revoked', v_session.generation::text; return; end if;

  select u.status::text, u.frozen_at, u.key_expire
    into v_status, v_frozen_at, v_key_expire
    from public.users u where u.id = v_session.user_id and u.project_id = v_session.project_id
    for share;
  if not found then return query select 'auth_denied', v_session.generation::text; return; end if;
  if v_status = 'banned' then return query select 'entitlement_banned', v_session.generation::text; return; end if;
  if v_frozen_at is not null then return query select 'entitlement_frozen', v_session.generation::text; return; end if;
  if v_key_expire is not null and v_key_expire <= v_now then return query select 'entitlement_expired', v_session.generation::text; return; end if;

  select s.status::text into v_script_state from public.scripts s
   where s.id = v_session.script_id and s.project_id = v_session.project_id for share;
  if not found or v_script_state <> 'active' then return query select 'script_disabled', v_session.generation::text; return; end if;

  select r.status, r.revoked_at into v_release_state, v_release_revoked
    from public.a7mc_releases r where r.id = v_session.release_id and r.script_id = v_session.script_id for share;
  if not found or v_release_state <> 'active' or v_release_revoked is not null then
    return query select 'release_revoked', v_session.generation::text; return;
  end if;

  update public.a7mc_sessions s
     set last_sequence = p_sequence,
         last_lease_hash = p_lease_hash,
         lease_expires_at = p_lease_expires_at,
         receipt_op = 'refresh',
         receipt_request_hash = p_request_hash,
         receipt_response_bytes = p_response_bytes,
         receipt_http_status = p_response_status,
         receipt_expires_at = p_receipt_expires_at
   where s.id = p_session_id;
  return query select 'allow', v_session.generation::text;
end;
$$;

create or replace function public.a7mc_reset_device(
  p_user_id    uuid,
  p_project_id uuid,
  p_script_id  uuid,
  p_actor_id   uuid,
  p_reason     text
)
returns table(reset boolean, revoked_sessions text, generation text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_device   public.a7mc_devices%rowtype;
  v_count    bigint := 0;
  v_next_gen bigint;
begin
  if p_user_id is null or p_project_id is null or p_script_id is null or p_actor_id is null
     or char_length(p_reason) not between 1 and 240 or p_reason <> btrim(p_reason) then
    raise exception 'invalid A7MC reset input' using errcode = '22023';
  end if;

  perform 1 from public.users u
   where u.id = p_user_id and u.project_id = p_project_id and u.script_id = p_script_id for update;
  if not found then return query select false, '0'::text, null::text; return; end if;

  select * into v_device from public.a7mc_devices d
   where d.user_id = p_user_id and d.project_id = p_project_id and d.script_id = p_script_id and d.revoked_at is null
   order by d.generation desc limit 1 for update;
  if not found then return query select false, '0'::text, null::text; return; end if;

  v_next_gen := v_device.generation + 1;
  update public.a7mc_devices d
     set revoked_at = clock_timestamp(), generation = v_next_gen, updated_at = clock_timestamp()
   where d.id = v_device.id;

  update public.a7mc_sessions s
     set state = 'revoked', revoked_at = clock_timestamp()
   where s.user_id = p_user_id and s.project_id = p_project_id and s.script_id = p_script_id
     and s.state in ('initialized', 'active');
  get diagnostics v_count = row_count;

  insert into public.a7mc_device_audit(
    actor_account_id, project_id, script_id, user_id, device_id, action,
    reason, old_generation, new_generation, revoked_sessions
  ) values (
    p_actor_id, p_project_id, p_script_id, p_user_id, v_device.id, 'a7mc.device_reset',
    p_reason, v_device.generation, v_next_gen, v_count
  );

  return query select true, v_count::text, v_next_gen::text;
end;
$$;

alter table public.a7mc_signing_keys enable row level security;
alter table public.a7mc_releases enable row level security;
alter table public.a7mc_devices enable row level security;
alter table public.a7mc_sessions enable row level security;
alter table public.a7mc_device_audit enable row level security;

revoke all on public.a7mc_signing_keys, public.a7mc_releases, public.a7mc_devices, public.a7mc_sessions, public.a7mc_device_audit from public, anon, authenticated, service_role;
grant select on public.a7mc_signing_keys to service_role;
grant select, insert, update on public.a7mc_releases to service_role;
grant select, insert, update on public.a7mc_devices, public.a7mc_sessions to service_role;
grant select, insert on public.a7mc_device_audit to service_role;
revoke all on sequence public.a7mc_device_audit_id_seq from public, anon, authenticated, service_role;
grant usage on sequence public.a7mc_device_audit_id_seq to service_role;

revoke all on function public.a7mc_init_session(uuid, uuid, uuid, uuid, uuid, text, text, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, text, text, bytea, timestamptz, bytea, bytea, smallint, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.a7mc_register_staged_release(uuid, uuid, text, bytea, bytea, bytea, bytea, bigint, text, uuid, bytea, bytea, bytea, bytea, text, text) from public, anon, authenticated, service_role;
revoke all on function public.a7mc_activate_session(uuid, uuid, text, bigint, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, timestamptz, bytea, bytea, smallint, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.a7mc_refresh_session(uuid, uuid, bigint, bigint, bytea, bytea, timestamptz, bytea, bytea, smallint, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.a7mc_reset_device(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.a7mc_init_session(uuid, uuid, uuid, uuid, uuid, text, text, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, text, text, bytea, timestamptz, bytea, bytea, smallint, timestamptz) to service_role;
grant execute on function public.a7mc_register_staged_release(uuid, uuid, text, bytea, bytea, bytea, bytea, bigint, text, uuid, bytea, bytea, bytea, bytea, text, text) to service_role;
grant execute on function public.a7mc_activate_session(uuid, uuid, text, bigint, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, timestamptz, bytea, bytea, smallint, timestamptz) to service_role;
grant execute on function public.a7mc_refresh_session(uuid, uuid, bigint, bigint, bytea, bytea, timestamptz, bytea, bytea, smallint, timestamptz) to service_role;
grant execute on function public.a7mc_reset_device(uuid, uuid, uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
