-- - Trusted desktop auth identities and purpose-bound session transitions. - \\
-- - Back up and verify the snapshot before applying with the guarded migration runner. - \\

do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise exception 'migration 148 requires the Supabase migration ledger';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where name = 'a7mc_external_auth_147') then
    raise exception 'migration 148 requires a7mc_external_auth_147';
  end if;
end;
$$;

create or replace function public.a7mc_v3_semver_valid(p_version text)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_parts text[];
begin
  if p_version is null or char_length(p_version) > 256 then return false; end if;
  v_parts := regexp_match(p_version, '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$');
  return v_parts is not null and v_parts[1]::numeric <= 18446744073709551615
    and v_parts[2]::numeric <= 18446744073709551615 and v_parts[3]::numeric <= 18446744073709551615;
end;
$$;

create or replace function public.a7mc_v3_semver_gte(p_version text, p_minimum text)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_left text[];
  v_right text[];
  v_left_pre text[];
  v_right_pre text[];
  v_i integer;
begin
  if not public.a7mc_v3_semver_valid(p_version) or not public.a7mc_v3_semver_valid(p_minimum) then return false; end if;
  v_left := regexp_match(p_version, '^([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([^+]+))?');
  v_right := regexp_match(p_minimum, '^([0-9]+)\.([0-9]+)\.([0-9]+)(?:-([^+]+))?');
  for v_i in 1..3 loop
    if v_left[v_i]::numeric <> v_right[v_i]::numeric then return v_left[v_i]::numeric > v_right[v_i]::numeric; end if;
  end loop;
  if v_left[4] is null then return true; end if;
  if v_right[4] is null then return false; end if;
  v_left_pre := string_to_array(v_left[4], '.');
  v_right_pre := string_to_array(v_right[4], '.');
  for v_i in 1..least(cardinality(v_left_pre), cardinality(v_right_pre)) loop
    if v_left_pre[v_i] = v_right_pre[v_i] then continue; end if;
    if v_left_pre[v_i] ~ '^[0-9]+$' and v_right_pre[v_i] ~ '^[0-9]+$' then
      return length(v_left_pre[v_i]) > length(v_right_pre[v_i])
        or (length(v_left_pre[v_i]) = length(v_right_pre[v_i]) and v_left_pre[v_i] collate "C" > v_right_pre[v_i] collate "C");
    end if;
    if v_left_pre[v_i] ~ '^[0-9]+$' then return false; end if;
    if v_right_pre[v_i] ~ '^[0-9]+$' then return true; end if;
    return v_left_pre[v_i] collate "C" > v_right_pre[v_i] collate "C";
  end loop;
  return cardinality(v_left_pre) >= cardinality(v_right_pre);
end;
$$;

create table public.a7mc_auth_releases (
  id uuid primary key,
  script_id uuid not null references public.scripts(id) on delete restrict,
  purpose text not null check (purpose in ('runtime', 'bootstrapper')),
  build_id text not null check (build_id ~ '^[A-Za-z0-9._-]{1,128}$'),
  binding_hash bytea not null check (octet_length(binding_hash) = 32),
  core_release_id uuid references public.a7mc_releases(id) on delete restrict,
  min_client_version text not null check (public.a7mc_v3_semver_valid(min_client_version)),
  status text not null default 'staged' check (status in ('staged', 'active', 'revoked')),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  check ((purpose = 'runtime' and core_release_id is not null and core_release_id = id)
    or (purpose = 'bootstrapper' and core_release_id is null)),
  unique (script_id, purpose, build_id),
  unique (id, script_id)
);

create table public.a7mc_client_releases (
  id uuid primary key,
  script_id uuid not null references public.scripts(id) on delete restrict,
  auth_release_id uuid not null,
  build_id text not null check (build_id ~ '^[A-Za-z0-9._-]{1,128}$'),
  client_version text not null check (public.a7mc_v3_semver_valid(client_version)),
  source_commit text not null check (source_commit ~ '^[0-9a-f]{40}$'),
  status text not null default 'staged' check (status in ('staged', 'active', 'revoked')),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  check (id <> auth_release_id),
  foreign key (auth_release_id, script_id) references public.a7mc_auth_releases(id, script_id) on delete restrict,
  unique (script_id, build_id),
  unique (id, auth_release_id, script_id, build_id)
);

alter table public.a7mc_devices add column hwid_hash bytea check (hwid_hash is null or octet_length(hwid_hash) = 32);
alter table public.a7mc_sessions
  add column auth_body_version smallint not null default 1,
  add column purpose text not null default 'runtime',
  add column auth_release_id uuid,
  add column client_release_id uuid,
  add column client_build_id text,
  add column hwid_hash bytea,
  alter column release_id drop not null;
alter table public.a7mc_sessions add constraint a7mc_sessions_v3_identity_check check (
  (auth_body_version = 1 and purpose = 'runtime' and release_id is not null
    and auth_release_id is null and client_release_id is null and client_build_id is null and hwid_hash is null)
  or (auth_body_version = 3 and purpose in ('runtime', 'bootstrapper') and auth_release_id is not null
    and client_release_id is not null and client_build_id is not null and hwid_hash is not null and octet_length(hwid_hash) = 32
    and octet_length(claimed_sign_spki) = 91 and octet_length(claimed_wrap_spki) = 91
    and ((purpose = 'runtime' and release_id is not null and release_id = auth_release_id)
      or (purpose = 'bootstrapper' and release_id is null)))
);
alter table public.a7mc_sessions add constraint a7mc_sessions_v3_registry_fk
  foreign key (client_release_id, auth_release_id, script_id, client_build_id)
  references public.a7mc_client_releases(id, auth_release_id, script_id, build_id) on delete restrict;
-- - Replace only the version check; existing rows and columns remain intact. - \\
alter table public.a7mc_sessions drop constraint a7mc_sessions_version_check;
alter table public.a7mc_sessions add constraint a7mc_sessions_version_check check (
  (auth_body_version = 1 and client_version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')
  or (auth_body_version = 3 and public.a7mc_v3_semver_valid(client_version))
);
create index idx_a7mc_sessions_v3_purpose on public.a7mc_sessions (user_id, script_id, purpose, state);

create or replace function public.a7mc_v3_registry_check(
  p_project_id uuid, p_script_id uuid, p_auth_release_id uuid, p_auth_build_id text,
  p_binding_hash bytea, p_purpose text, p_client_release_id uuid, p_client_build_id text, p_client_version text
)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_auth public.a7mc_auth_releases%rowtype;
  v_client public.a7mc_client_releases%rowtype;
  v_core public.a7mc_releases%rowtype;
begin
  perform 1 from public.projects p where p.id = p_project_id for share;
  if not found then return 'auth_denied'; end if;
  perform 1 from public.scripts s where s.id = p_script_id and s.project_id = p_project_id and s.status::text = 'active' for share;
  if not found then return 'script_disabled'; end if;
  select * into v_auth from public.a7mc_auth_releases r where r.id = p_auth_release_id for share;
  if not found or v_auth.script_id is distinct from p_script_id or v_auth.build_id is distinct from p_auth_build_id
     or v_auth.binding_hash is distinct from p_binding_hash or v_auth.purpose is distinct from p_purpose
     or v_auth.status <> 'active' or v_auth.revoked_at is not null then return 'release_revoked'; end if;
  select * into v_client from public.a7mc_client_releases c where c.id = p_client_release_id for share;
  if not found or v_client.script_id is distinct from p_script_id or v_client.auth_release_id is distinct from p_auth_release_id
     or v_client.build_id is distinct from p_client_build_id or v_client.client_version is distinct from p_client_version
     or v_client.status <> 'active' or v_client.revoked_at is not null then return 'release_revoked'; end if;
  if not public.a7mc_v3_semver_gte(p_client_version, v_auth.min_client_version) then return 'client_outdated'; end if;
  if p_purpose = 'runtime' then
    select * into v_core from public.a7mc_releases r where r.id = v_auth.core_release_id for share;
    if not found or v_core.id is distinct from p_auth_release_id or v_core.script_id is distinct from p_script_id
       or v_core.build_id is distinct from p_auth_build_id or v_core.cipher_hash is distinct from p_binding_hash
       or v_core.status <> 'active' or v_core.revoked_at is not null then return 'release_revoked'; end if;
    if not public.a7mc_v3_semver_gte(p_client_version, v_core.min_client_version) then return 'client_outdated'; end if;
  elsif p_purpose <> 'bootstrapper' or v_auth.core_release_id is not null then return 'release_revoked'; end if;
  return 'allow';
end;
$$;

create or replace function public.a7mc_v3_session_check(p_session_id uuid, p_lease_expires_at timestamptz default null)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_session public.a7mc_sessions%rowtype;
  v_user public.users%rowtype;
  v_unused public.unused_keys%rowtype;
  v_device public.a7mc_devices%rowtype;
  v_key_expire bigint;
  v_decision text;
  v_now bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  select * into v_session from public.a7mc_sessions s where s.id = p_session_id and s.auth_body_version = 3;
  if not found then return 'session_expired'; end if;
  -- - Use the reset lock order: entitlement before session and device. - \\
  if v_session.user_id is not null then
    select * into v_user from public.users u where u.id = v_session.user_id for update;
    if not found or v_user.project_id is distinct from v_session.project_id or v_user.script_id is distinct from v_session.script_id
       or extensions.digest(v_user.user_key, 'sha256') is distinct from v_session.entitlement_key_hash then return 'auth_denied'; end if;
    if v_user.status::text = 'banned' then return 'entitlement_banned'; end if;
    if v_user.frozen_at is not null then return 'entitlement_frozen'; end if;
    v_key_expire := v_user.key_expire;
  else
    select * into v_unused from public.unused_keys uk where uk.project_id = v_session.project_id
      and uk.script_id = v_session.script_id and extensions.digest(uk.key, 'sha256') = v_session.entitlement_key_hash for update;
    if not found then
      select * into v_session from public.a7mc_sessions s where s.id = p_session_id and s.auth_body_version = 3;
      if found and v_session.user_id is not null then return public.a7mc_v3_session_check(p_session_id, p_lease_expires_at); end if;
      return 'auth_denied';
    end if;
    v_key_expire := v_unused.key_expire;
  end if;
  select * into v_session from public.a7mc_sessions s where s.id = p_session_id and s.auth_body_version = 3 for update;
  if not found or v_session.state not in ('initialized', 'active') or v_session.revoked_at is not null
     or v_session.lease_expires_at <= clock_timestamp() then return 'session_expired'; end if;
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
  if v_key_expire is not null and (v_key_expire <= v_now
      or (p_lease_expires_at is not null and p_lease_expires_at > to_timestamp(v_key_expire))) then return 'entitlement_expired'; end if;
  v_decision := public.a7mc_v3_registry_check(v_session.project_id, v_session.script_id, v_session.auth_release_id,
    v_session.build_id, v_session.cipher_hash, v_session.purpose, v_session.client_release_id, v_session.client_build_id, v_session.client_version);
  if v_decision <> 'allow' then return v_decision; end if;
  if v_session.state = 'active' then
    select * into v_device from public.a7mc_devices d where d.id = v_session.device_id for share;
    if not found or v_device.user_id is distinct from v_session.user_id or v_device.script_id is distinct from v_session.script_id
       or v_device.project_id is distinct from v_session.project_id or v_device.generation is distinct from v_session.generation
       or v_device.revoked_at is not null then return 'device_revoked'; end if;
    if v_device.hwid_hash is distinct from v_session.hwid_hash or v_device.sign_spki is distinct from v_session.claimed_sign_spki
       or v_device.wrap_spki is distinct from v_session.claimed_wrap_spki then return 'device_mismatch'; end if;
  end if;
  return 'allow';
end;
$$;

create or replace function public.a7mc_v3_receipt(p_op text, p_request_hash bytea)
returns setof public.a7mc_sessions language plpgsql security invoker set search_path = '' as $$
declare
  v_session public.a7mc_sessions%rowtype;
  v_decision text;
begin
  if (p_op in ('init', 'start', 'refresh') and octet_length(p_request_hash) = 32) is not true then return; end if;
  select * into v_session from public.a7mc_sessions s where s.auth_body_version = 3 and s.receipt_op = p_op
    and s.receipt_request_hash = p_request_hash and s.receipt_expires_at > clock_timestamp() limit 1;
  if not found then return; end if;
  v_decision := public.a7mc_v3_session_check(v_session.id);
  if v_decision <> 'allow' then return; end if;
  return query select s.* from public.a7mc_sessions s where s.id = v_session.id and s.receipt_op = p_op
    and s.receipt_request_hash = p_request_hash and s.receipt_expires_at > clock_timestamp();
end;
$$;

create or replace function public.a7mc_v3_init_session(
  p_session_id uuid, p_user_id uuid, p_project_id uuid, p_script_id uuid, p_auth_release_id uuid,
  p_entitlement_source text, p_license text, p_challenge bytea, p_sealed_pre_secret bytea,
  p_sealed_pre_secret_iv bytea, p_sealed_pre_secret_tag bytea, p_sealed_license bytea,
  p_sealed_license_iv bytea, p_sealed_license_tag bytea, p_claimed_sign_spki bytea, p_claimed_wrap_spki bytea,
  p_client_version text, p_auth_build_id text, p_binding_hash bytea, p_expires_at timestamptz,
  p_receipt_request_hash bytea, p_receipt_response bytea, p_receipt_status smallint, p_receipt_expires_at timestamptz,
  p_purpose text, p_client_release_id uuid, p_client_build_id text, p_hwid_hash bytea
)
returns table(decision text, device_id uuid, generation text, receipt_response_bytes bytea, receipt_http_status smallint)
language plpgsql security invoker set search_path = '' as $$
declare
  v_user public.users%rowtype;
  v_key_expire bigint;
  v_device public.a7mc_devices%rowtype;
  v_receipt public.a7mc_sessions%rowtype;
  v_decision text;
  v_now bigint := floor(extract(epoch from clock_timestamp()))::bigint;
begin
  if (p_session_id is not null and p_project_id is not null and p_script_id is not null and p_auth_release_id is not null
      and p_entitlement_source in ('users', 'unused_keys') and p_license ~ '^[A-Za-z0-9]{32}$'
      and octet_length(p_challenge) = 32 and octet_length(p_sealed_pre_secret) = 32
      and octet_length(p_sealed_pre_secret_iv) = 12 and octet_length(p_sealed_pre_secret_tag) = 16
      and octet_length(p_sealed_license) = 32 and octet_length(p_sealed_license_iv) = 12 and octet_length(p_sealed_license_tag) = 16
      and octet_length(p_claimed_sign_spki) = 91 and octet_length(p_claimed_wrap_spki) = 91
      and octet_length(p_binding_hash) = 32 and octet_length(p_hwid_hash) = 32
      and p_expires_at > clock_timestamp() and p_expires_at <= clock_timestamp() + interval '90 seconds'
      and p_receipt_expires_at = p_expires_at and p_receipt_status = 200
      and octet_length(p_receipt_request_hash) = 32 and octet_length(p_receipt_response) between 1 and 65536) is not true then
    raise exception 'invalid A7MC v3 init input' using errcode = '22023';
  end if;
  -- - Serialize duplicate init receipts without accepting any client-created registry row. - \\
  perform pg_advisory_xact_lock(hashtextextended(encode(p_receipt_request_hash, 'hex'), 148));
  select * into v_receipt from public.a7mc_v3_receipt('init', p_receipt_request_hash);
  if found then
    return query select 'receipt', v_receipt.device_id, v_receipt.generation::text, v_receipt.receipt_response_bytes, v_receipt.receipt_http_status; return;
  end if;
  if p_entitlement_source = 'users' then
    select * into v_user from public.users u where u.id = p_user_id and u.project_id = p_project_id
      and u.script_id = p_script_id and u.user_key = p_license for update;
    if not found then return query select 'auth_denied', null::uuid, null::text, null::bytea, null::smallint; return; end if;
    if v_user.status::text = 'banned' then return query select 'entitlement_banned', null::uuid, null::text, null::bytea, null::smallint; return; end if;
    if v_user.frozen_at is not null then return query select 'entitlement_frozen', null::uuid, null::text, null::bytea, null::smallint; return; end if;
    v_key_expire := v_user.key_expire;
  else
    if p_user_id is not null then raise exception 'unused A7MC entitlement cannot have user' using errcode = '22023'; end if;
    select uk.key_expire into v_key_expire from public.unused_keys uk
      where uk.project_id = p_project_id and uk.script_id = p_script_id and uk.key = p_license for update;
    if not found then return query select 'auth_denied', null::uuid, null::text, null::bytea, null::smallint; return; end if;
  end if;
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
  if v_key_expire is not null and v_key_expire <= v_now then
    return query select 'entitlement_expired', null::uuid, null::text, null::bytea, null::smallint; return;
  end if;
  v_decision := public.a7mc_v3_registry_check(p_project_id, p_script_id, p_auth_release_id, p_auth_build_id,
    p_binding_hash, p_purpose, p_client_release_id, p_client_build_id, p_client_version);
  if v_decision <> 'allow' then return query select v_decision, null::uuid, null::text, null::bytea, null::smallint; return; end if;
  select * into v_device from public.a7mc_devices d where d.user_id = p_user_id
    and d.project_id = p_project_id and d.script_id = p_script_id and d.revoked_at is null for share;
  if found and (v_device.sign_spki <> p_claimed_sign_spki or v_device.wrap_spki <> p_claimed_wrap_spki
      or (v_device.hwid_hash is not null and v_device.hwid_hash <> p_hwid_hash)) then
    return query select 'device_mismatch', v_device.id, v_device.generation::text, null::bytea, null::smallint; return;
  end if;
  insert into public.a7mc_sessions(
    id, user_id, project_id, script_id, release_id, entitlement_source, entitlement_key_hash, challenge,
    sealed_pre_secret, sealed_pre_secret_iv, sealed_pre_secret_tag, sealed_license, sealed_license_iv, sealed_license_tag,
    claimed_sign_spki, claimed_wrap_spki, client_version, build_id, cipher_hash, lease_expires_at,
    receipt_op, receipt_request_hash, receipt_response_bytes, receipt_http_status, receipt_expires_at,
    auth_body_version, purpose, auth_release_id, client_release_id, client_build_id, hwid_hash
  ) values (
    p_session_id, p_user_id, p_project_id, p_script_id, case when p_purpose = 'runtime' then p_auth_release_id else null end,
    p_entitlement_source, extensions.digest(p_license, 'sha256'), p_challenge,
    p_sealed_pre_secret, p_sealed_pre_secret_iv, p_sealed_pre_secret_tag, p_sealed_license, p_sealed_license_iv, p_sealed_license_tag,
    p_claimed_sign_spki, p_claimed_wrap_spki, p_client_version, p_auth_build_id, p_binding_hash, p_expires_at,
    'init', p_receipt_request_hash, p_receipt_response, p_receipt_status, p_receipt_expires_at,
    3, p_purpose, p_auth_release_id, p_client_release_id, p_client_build_id, p_hwid_hash
  );
  return query select 'allow', v_device.id, v_device.generation::text, null::bytea, null::smallint;
end;
$$;

create or replace function public.a7mc_v3_activate_session(
  p_session_id uuid, p_device_id uuid, p_license text, p_generation bigint,
  p_sign_spki bytea, p_wrap_spki bytea, p_sign_thumbprint bytea, p_wrap_thumbprint bytea,
  p_sealed_session_secret bytea, p_sealed_session_iv bytea, p_sealed_session_tag bytea,
  p_lease_hash bytea, p_lease_expires_at timestamptz, p_request_hash bytea,
  p_response_bytes bytea, p_response_status smallint, p_receipt_expires_at timestamptz, p_hwid_hash bytea
)
returns table(decision text, device_id uuid, generation text, receipt_response_bytes bytea, receipt_http_status smallint)
language plpgsql security invoker set search_path = '' as $$
declare
  v_session public.a7mc_sessions%rowtype;
  v_device public.a7mc_devices%rowtype;
  v_unused public.unused_keys%rowtype;
  v_last_gen bigint;
  v_decision text;
begin
  if (p_session_id is not null and p_device_id is not null and p_generation >= 1 and p_license ~ '^[A-Za-z0-9]{32}$'
      and octet_length(p_sign_spki) = 91 and octet_length(p_wrap_spki) = 91 and octet_length(p_hwid_hash) = 32
      and octet_length(p_sign_thumbprint) = 32 and octet_length(p_wrap_thumbprint) = 32
      and p_sign_thumbprint = extensions.digest(p_sign_spki, 'sha256') and p_wrap_thumbprint = extensions.digest(p_wrap_spki, 'sha256')
      and octet_length(p_sealed_session_secret) = 32 and octet_length(p_sealed_session_iv) = 12 and octet_length(p_sealed_session_tag) = 16
      and octet_length(p_lease_hash) = 32 and octet_length(p_request_hash) = 32 and octet_length(p_response_bytes) between 1 and 65536
      and p_response_status = 200 and p_lease_expires_at > clock_timestamp()
      and p_lease_expires_at <= clock_timestamp() + interval '90 seconds' and p_receipt_expires_at = p_lease_expires_at) is not true then
    raise exception 'invalid A7MC v3 activation input' using errcode = '22023';
  end if;
  v_decision := public.a7mc_v3_session_check(p_session_id, p_lease_expires_at);
  if v_decision <> 'allow' then return query select v_decision, null::uuid, null::text, null::bytea, null::smallint; return; end if;
  select * into v_session from public.a7mc_sessions s where s.id = p_session_id;
  if v_session.entitlement_key_hash <> extensions.digest(p_license, 'sha256') then
    return query select 'auth_denied', null::uuid, null::text, null::bytea, null::smallint; return;
  end if;
  if v_session.claimed_sign_spki <> p_sign_spki or v_session.claimed_wrap_spki <> p_wrap_spki or v_session.hwid_hash <> p_hwid_hash then
    return query select 'device_mismatch', null::uuid, null::text, null::bytea, null::smallint; return;
  end if;
  if v_session.state = 'active' and v_session.receipt_op = 'start' and v_session.receipt_request_hash = p_request_hash
     and v_session.receipt_expires_at > clock_timestamp() and v_session.device_id = p_device_id and v_session.generation = p_generation then
    return query select 'receipt', v_session.device_id, v_session.generation::text, v_session.receipt_response_bytes, v_session.receipt_http_status; return;
  end if;
  if v_session.state <> 'initialized' then return query select 'session_expired', null::uuid, null::text, null::bytea, null::smallint; return; end if;

  if v_session.user_id is null then
    if p_generation <> 1 then return query select 'sequence_conflict', null::uuid, '1', null::bytea, null::smallint; return; end if;
    select * into v_unused from public.unused_keys uk where uk.key = p_license and uk.project_id = v_session.project_id
      and uk.script_id = v_session.script_id for update;
    if not found then return query select 'auth_denied', null::uuid, null::text, null::bytea, null::smallint; return; end if;
    -- - The proved start claims exactly this scoped unused entitlement. - \\
    insert into public.users(project_id, script_id, user_key, fingerprint, status, total_executions, total_resets, key_note, key_expire, last_seen_at)
      values (v_session.project_id, v_session.script_id, p_license, null, 'active', 0, 0, v_unused.key_note, v_unused.key_expire,
        floor(extract(epoch from clock_timestamp()))::bigint) returning id into v_session.user_id;
    delete from public.unused_keys uk where uk.key = p_license and uk.project_id = v_session.project_id and uk.script_id = v_session.script_id;
  end if;
  select * into v_device from public.a7mc_devices d where d.user_id = v_session.user_id
    and d.project_id = v_session.project_id and d.script_id = v_session.script_id and d.revoked_at is null for update;
  if found then
    if v_device.id <> p_device_id or v_device.generation <> p_generation or v_device.sign_spki <> p_sign_spki or v_device.wrap_spki <> p_wrap_spki
       or v_device.sign_thumbprint <> p_sign_thumbprint or v_device.wrap_thumbprint <> p_wrap_thumbprint
       or (v_device.hwid_hash is not null and v_device.hwid_hash <> p_hwid_hash) then
      return query select 'device_mismatch', v_device.id, v_device.generation::text, null::bytea, null::smallint; return;
    end if;
    if v_device.hwid_hash is null then update public.a7mc_devices d set hwid_hash = p_hwid_hash, updated_at = clock_timestamp() where d.id = v_device.id; end if;
  else
    select coalesce(max(d.generation), 1) into v_last_gen from public.a7mc_devices d
      where d.user_id = v_session.user_id and d.script_id = v_session.script_id;
    if p_generation <> v_last_gen then return query select 'sequence_conflict', null::uuid, v_last_gen::text, null::bytea, null::smallint; return; end if;
    insert into public.a7mc_devices(id, user_id, project_id, script_id, sign_spki, wrap_spki, sign_thumbprint, wrap_thumbprint, attestation_state, generation, hwid_hash)
      values (p_device_id, v_session.user_id, v_session.project_id, v_session.script_id, p_sign_spki, p_wrap_spki,
        p_sign_thumbprint, p_wrap_thumbprint, 'claimed', v_last_gen, p_hwid_hash) returning * into v_device;
  end if;
  update public.a7mc_sessions s set state = 'revoked', revoked_at = clock_timestamp()
    where s.user_id = v_session.user_id and s.script_id = v_session.script_id and s.purpose = v_session.purpose
      and s.id <> p_session_id and s.state in ('initialized', 'active');
  update public.a7mc_sessions s set user_id = v_session.user_id, device_id = v_device.id, generation = v_device.generation,
    last_sequence = 1, state = 'active', sealed_session_secret = p_sealed_session_secret, sealed_session_iv = p_sealed_session_iv,
    sealed_session_tag = p_sealed_session_tag, last_lease_hash = p_lease_hash, lease_expires_at = p_lease_expires_at,
    receipt_op = 'start', receipt_request_hash = p_request_hash, receipt_response_bytes = p_response_bytes,
    receipt_http_status = p_response_status, receipt_expires_at = p_receipt_expires_at, activated_at = clock_timestamp() where s.id = p_session_id;
  return query select 'allow', v_device.id, v_device.generation::text, null::bytea, null::smallint;
end;
$$;

create or replace function public.a7mc_v3_refresh_session(
  p_session_id uuid, p_device_id uuid, p_generation bigint, p_sequence bigint, p_prior_lease_hash bytea,
  p_lease_hash bytea, p_lease_expires_at timestamptz, p_request_hash bytea, p_response_bytes bytea,
  p_response_status smallint, p_receipt_expires_at timestamptz
)
returns table(decision text, device_id uuid, generation text, receipt_response_bytes bytea, receipt_http_status smallint)
language plpgsql security invoker set search_path = '' as $$
declare
  v_session public.a7mc_sessions%rowtype;
  v_decision text;
begin
  if (p_session_id is not null and p_device_id is not null and p_generation >= 1 and p_sequence >= 2
      and octet_length(p_prior_lease_hash) = 32 and octet_length(p_lease_hash) = 32 and octet_length(p_request_hash) = 32
      and octet_length(p_response_bytes) between 1 and 65536 and p_response_status = 200
      and p_lease_expires_at > clock_timestamp() and p_lease_expires_at <= clock_timestamp() + interval '90 seconds'
      and p_receipt_expires_at = p_lease_expires_at) is not true then
    raise exception 'invalid A7MC v3 refresh input' using errcode = '22023';
  end if;
  v_decision := public.a7mc_v3_session_check(p_session_id, p_lease_expires_at);
  if v_decision <> 'allow' then return query select v_decision, null::uuid, null::text, null::bytea, null::smallint; return; end if;
  select * into v_session from public.a7mc_sessions s where s.id = p_session_id;
  if v_session.state <> 'active' then return query select 'session_expired', null::uuid, null::text, null::bytea, null::smallint; return; end if;
  if v_session.device_id is distinct from p_device_id or v_session.generation is distinct from p_generation then
    return query select 'device_mismatch', v_session.device_id, v_session.generation::text, null::bytea, null::smallint; return;
  end if;
  if v_session.receipt_op = 'refresh' and v_session.receipt_request_hash = p_request_hash and v_session.last_sequence = p_sequence
      and v_session.receipt_expires_at > clock_timestamp() then
    return query select 'receipt', v_session.device_id, v_session.generation::text, v_session.receipt_response_bytes, v_session.receipt_http_status; return;
  end if;
  if p_sequence <> v_session.last_sequence + 1 or v_session.last_lease_hash is distinct from p_prior_lease_hash then
    return query select 'sequence_conflict', v_session.device_id, v_session.generation::text, null::bytea, null::smallint; return;
  end if;
  update public.a7mc_sessions s set last_sequence = p_sequence, last_lease_hash = p_lease_hash, lease_expires_at = p_lease_expires_at,
    receipt_op = 'refresh', receipt_request_hash = p_request_hash, receipt_response_bytes = p_response_bytes,
    receipt_http_status = p_response_status, receipt_expires_at = p_receipt_expires_at where s.id = p_session_id;
  return query select 'allow', v_session.device_id, v_session.generation::text, null::bytea, null::smallint;
end;
$$;

-- - Legacy transitions reject v3 sessions and only replace runtime sessions. - \\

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
  if not found or v_session.auth_body_version <> 1 or v_session.state <> 'initialized' or v_session.lease_expires_at <= clock_timestamp() then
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
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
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
     and s.purpose = 'runtime' and s.id <> p_session_id and s.state in ('initialized', 'active');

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
  if not found or v_session.auth_body_version <> 1 or v_session.state <> 'active' or v_session.lease_expires_at <= clock_timestamp() then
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
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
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

alter table public.a7mc_auth_releases enable row level security;
alter table public.a7mc_client_releases enable row level security;
revoke all on public.a7mc_auth_releases, public.a7mc_client_releases from public, anon, authenticated, service_role;
grant select, insert, update on public.a7mc_auth_releases, public.a7mc_client_releases to service_role;

do $$
declare
  v_function regprocedure;
begin
  for v_function in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'a7mc_v3_semver_valid', 'a7mc_v3_semver_gte', 'a7mc_v3_registry_check', 'a7mc_v3_session_check',
      'a7mc_v3_receipt', 'a7mc_v3_init_session', 'a7mc_v3_activate_session', 'a7mc_v3_refresh_session'
    ) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', v_function);
    execute format('grant execute on function %s to service_role', v_function);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
