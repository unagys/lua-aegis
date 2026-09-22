-- - Back up and verify the snapshot before applying this additive release registry. - \\
do $$ begin
  if not exists (select 1 from supabase_migrations.schema_migrations where name = 'a7mc_auth_v3_148') then
    raise exception 'migration 149 requires reviewed migration 148';
  end if;
end $$;

create table public.a7mc_update_reservations (
  release_id uuid primary key references public.a7mc_client_releases(id),
  auth_release_id uuid not null references public.a7mc_auth_releases(id),
  deployment_reservation_id uuid not null unique,
  project_id uuid not null references public.projects(id),
  script_id uuid not null references public.scripts(id),
  purpose text not null check (purpose in ('app','bootstrapper')),
  semver text not null check (public.a7mc_v3_semver_valid(semver)),
  version_label text not null,
  build_id text not null,
  auth_build_id text not null,
  binding_hash bytea not null check (octet_length(binding_hash)=32),
  core_release_id uuid references public.a7mc_releases(id),
  source_sha text not null check (source_sha ~ '^[0-9a-f]{40}$'),
  min_bootstrap_semver text not null check (public.a7mc_v3_semver_valid(min_bootstrap_semver)),
  principal jsonb not null,
  status text not null default 'reserved' check (status in ('reserved','preparing','owner','revoked')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp()+interval '24 hours',
  check (release_id<>auth_release_id and release_id<>deployment_reservation_id and auth_release_id<>deployment_reservation_id),
  unique(script_id,build_id)
);
create table public.a7mc_update_receipts (
  idempotency_key text primary key,
  principal jsonb not null,
  request_hash bytea not null check (octet_length(request_hash)=32),
  receipt jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create table public.a7mc_update_grants (
  id uuid primary key,
  release_id uuid not null references public.a7mc_update_reservations(release_id),
  artifact_id uuid not null,
  kind text not null check (kind in ('app_exe','app_core','bootstrapper_exe')),
  size bigint not null check (size between 1 and 536870912),
  sha256 bytea not null check (octet_length(sha256)=32),
  staging_key text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(release_id,kind), unique(release_id,artifact_id)
);
create table public.a7mc_update_counters (
  script_id uuid not null references public.scripts(id),
  purpose text not null check (purpose in ('app','bootstrapper')),
  sequence bigint not null default 0 check (sequence>=0),
  primary key(script_id,purpose)
);
create table public.a7mc_update_deployments (
  id uuid primary key,
  release_id uuid not null unique references public.a7mc_update_reservations(release_id),
  auth_release_id uuid not null references public.a7mc_auth_releases(id),
  script_id uuid not null references public.scripts(id),
  purpose text not null check (purpose in ('app','bootstrapper')),
  sequence bigint not null check (sequence>0),
  state text not null default 'preparing' check (state in ('preparing','owner','public','revoked')),
  finalize_key text not null,
  finalize_hash bytea not null check (octet_length(finalize_hash)=32),
  created_at_s bigint not null,
  manifest_raw bytea, manifest_hash bytea, manifest_kid text, manifest_sig bytea,
  delegation_raw bytea, delegation_root_kid text, delegation_root_sig bytea,
  revoked_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique(script_id,purpose,sequence),
  check (state in ('preparing','revoked') or (manifest_raw is not null and octet_length(manifest_raw) between 1 and 65536
    and octet_length(manifest_hash)=32 and manifest_kid ~ '^[A-Za-z0-9_-]{43}$' and octet_length(manifest_sig)=64
    and octet_length(delegation_raw) between 1 and 8192 and delegation_root_kid ~ '^[A-Za-z0-9_-]{43}$'
    and octet_length(delegation_root_sig)=64) is true)
);
create table public.a7mc_update_artifacts (
  id uuid primary key,
  release_id uuid not null references public.a7mc_update_reservations(release_id),
  grant_id uuid not null unique references public.a7mc_update_grants(id),
  kind text not null check (kind in ('app_exe','app_core','bootstrapper_exe')),
  size bigint not null check (size between 1 and 536870912),
  sha256 bytea not null check (octet_length(sha256)=32),
  final_key text not null unique,
  created_at timestamptz not null default clock_timestamp(),
  unique(release_id,kind)
);
create table public.a7mc_update_canary_users (
  script_id uuid not null references public.scripts(id),
  user_id uuid not null references public.users(id),
  created_at timestamptz not null default clock_timestamp(),
  primary key(script_id,user_id)
);

create or replace function public.a7mc_update_b64(p_value bytea)
returns text language sql immutable strict security invoker set search_path='' as $$
  select rtrim(translate(encode(p_value,'base64'),E'+/\n','-_'),'=');
$$;

create or replace function public.a7mc_update_principal_valid(p_principal jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_typeof(p_principal)='object'
    and (select count(*) from jsonb_object_keys(p_principal))=6
    and p_principal->>'repository_id'='1338450397' and p_principal->>'owner_id'='139134194'
    and p_principal->>'source_sha' ~ '^[0-9a-f]{40}$' and p_principal->>'workflow_sha' ~ '^[0-9a-f]{40}$'
    and p_principal->>'run_id' ~ '^[1-9][0-9]{0,18}$' and p_principal->>'run_attempt' ~ '^[1-9][0-9]{0,8}$',false);
$$;

create or replace function public.a7mc_update_previous(p_principal jsonb,p_key text,p_hash bytea,p_op text,p_target text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_row public.a7mc_update_receipts%rowtype;
begin
  if (public.a7mc_update_principal_valid(p_principal) and octet_length(p_hash)=32 and p_key=
    'bimoraa/a7omic-external:'||(p_principal->>'run_id')||':'||(p_principal->>'run_attempt')||':'||p_op||':'||p_target) is not true then
    raise exception 'invalid update principal' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key,149));
  select * into v_row from public.a7mc_update_receipts where idempotency_key=p_key;
  if not found then return null; end if;
  if v_row.principal<>p_principal or v_row.request_hash<>p_hash then return jsonb_build_object('decision','conflict'); end if;
  return jsonb_build_object('decision','receipt','receipt',v_row.receipt);
end;
$$;

create or replace function public.a7mc_update_reserve(p_principal jsonb,p_key text,p_hash bytea,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_prior jsonb; v_receipt jsonb; v_project uuid; v_script uuid; v_purpose text; v_build text;
  v_release uuid:=gen_random_uuid(); v_auth uuid; v_deployment uuid:=gen_random_uuid(); v_binding bytea; v_auth_build text;
  v_core public.a7mc_releases%rowtype; v_existing public.a7mc_auth_releases%rowtype; v_row public.a7mc_update_reservations%rowtype;
begin
  v_purpose:=p_request->>'purpose';
  v_prior:=public.a7mc_update_previous(p_principal,p_key,p_hash,'reserve',v_purpose);
  if v_prior is not null then return v_prior; end if;
  if (p_request->>'schema'='a7mc-update-reserve/1' and v_purpose in ('app','bootstrapper')
      and p_request->>'publisher_policy'='free' and p_request->>'runtime_auth_release_id_or_empty'=''
      and p_request->>'source_sha'=p_principal->>'source_sha'
      and public.a7mc_v3_semver_valid(p_request->>'semver') and public.a7mc_v3_semver_valid(p_request->>'min_bootstrap_semver')
      and p_request->>'version_label'='version-'||left(p_principal->>'source_sha',16)
      and p_request->>'build_id'='a7mc-'||v_purpose||'-'||(p_principal->>'source_sha')||'-'||(p_principal->>'run_id')) is not true then
    raise exception 'invalid update reservation' using errcode='22023';
  end if;
  v_script:=(p_request->>'script_id')::uuid; v_build:=p_request->>'build_id';
  select project_id into v_project from public.scripts where id=v_script and status::text='active' for share;
  if not found then return jsonb_build_object('decision','denied'); end if;
  perform 1 from public.projects where id=v_project for share;
  if (select count(*) from public.scripts where project_id=v_project)<>1 then return jsonb_build_object('decision','denied'); end if;
  if exists(select 1 from public.a7mc_update_reservations where script_id=v_script and build_id=v_build) then
    return jsonb_build_object('decision','conflict');
  end if;
  if v_purpose='app' then
    select * into v_core from public.a7mc_releases where script_id=v_script
      and build_id=p_request->>'core_build_id_or_empty' and status='active' and revoked_at is null for share;
    if not found or p_request->>'runtime_auth_build_id_or_empty' is distinct from v_core.build_id
      or not public.a7mc_v3_semver_gte(p_request->>'semver',v_core.min_client_version) then
      return jsonb_build_object('decision','release_revoked');
    end if;
    v_auth:=v_core.id; v_auth_build:=v_core.build_id; v_binding:=v_core.cipher_hash;
    insert into public.a7mc_auth_releases(id,script_id,purpose,build_id,binding_hash,core_release_id,min_client_version,status)
      values(v_auth,v_script,'runtime',v_auth_build,v_binding,v_core.id,v_core.min_client_version,'active') on conflict(id) do nothing;
    select * into v_existing from public.a7mc_auth_releases where id=v_auth for share;
    if v_existing.status<>'active' or v_existing.revoked_at is not null or v_existing.script_id<>v_script
      or v_existing.purpose<>'runtime' or v_existing.core_release_id<>v_auth or v_existing.binding_hash<>v_binding
      or v_existing.build_id<>v_auth_build then return jsonb_build_object('decision','release_revoked'); end if;
  else
    if p_request->>'core_build_id_or_empty'<>'' or p_request->>'runtime_auth_build_id_or_empty'<>'' then
      raise exception 'bootstrapper has core material' using errcode='22023';
    end if;
    v_auth:=gen_random_uuid(); v_auth_build:=v_build;
    v_binding:=extensions.digest(convert_to('A7MC-BOOTSTRAPPER-AUTH-BINDING-V1','UTF8')||decode('00','hex')||uuid_send(v_auth)
      ||int4send(octet_length(convert_to(v_auth_build,'UTF8')))||convert_to(v_auth_build,'UTF8')||decode(p_principal->>'source_sha','hex'),'sha256');
    insert into public.a7mc_auth_releases(id,script_id,purpose,build_id,binding_hash,min_client_version,status)
      values(v_auth,v_script,'bootstrapper',v_auth_build,v_binding,p_request->>'semver','staged');
  end if;
  insert into public.a7mc_client_releases(id,script_id,auth_release_id,build_id,client_version,source_commit)
    values(v_release,v_script,v_auth,v_build,p_request->>'semver',p_principal->>'source_sha');
  insert into public.a7mc_update_reservations(release_id,auth_release_id,deployment_reservation_id,project_id,script_id,purpose,
      semver,version_label,build_id,auth_build_id,binding_hash,core_release_id,source_sha,min_bootstrap_semver,principal)
    values(v_release,v_auth,v_deployment,v_project,v_script,v_purpose,p_request->>'semver',p_request->>'version_label',v_build,
      v_auth_build,v_binding,v_core.id,p_principal->>'source_sha',p_request->>'min_bootstrap_semver',p_principal) returning * into v_row;
  v_receipt:=jsonb_build_object('schema','a7mc-update-reserve/1','status','reserved','release_id',v_release,
    'auth_release_id_or_empty',v_auth,'deployment_reservation_id',v_deployment,'build_id',v_build);
  insert into public.a7mc_update_receipts(idempotency_key,principal,request_hash,receipt) values(p_key,p_principal,p_hash,v_receipt);
  return jsonb_build_object('decision','allow','reservation',to_jsonb(v_row),'receipt',v_receipt);
end;
$$;

create or replace function public.a7mc_update_grant(
  p_principal jsonb,p_key text,p_hash bytea,p_release_id uuid,p_grant_id uuid,p_artifact_id uuid,p_kind text,
  p_size bigint,p_sha256 bytea,p_expires_at timestamptz,p_receipt jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_prior jsonb; v_row public.a7mc_update_reservations%rowtype; v_core public.a7mc_releases%rowtype; v_digest bytea; v_id uuid;
begin
  v_prior:=public.a7mc_update_previous(p_principal,p_key,p_hash,'grant',p_kind);
  if v_prior is not null then return v_prior; end if;
  select * into v_row from public.a7mc_update_reservations where release_id=p_release_id for update;
  if not found or v_row.principal<>p_principal or v_row.status<>'reserved' then return jsonb_build_object('decision','denied'); end if;
  if v_row.expires_at<=clock_timestamp() then return jsonb_build_object('decision','expired'); end if;
  if ((v_row.purpose='app' and p_kind in ('app_exe','app_core') or v_row.purpose='bootstrapper' and p_kind='bootstrapper_exe')
    and p_size between 1 and case p_kind when 'app_exe' then 536870912 when 'app_core' then 16777216 else 10485760 end
    and octet_length(p_sha256)=32 and p_grant_id is not null and p_grant_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    and (p_kind<>'bootstrapper_exe' or p_size>=1048576)
    and p_expires_at>clock_timestamp() and p_expires_at<=clock_timestamp()+interval '300 seconds') is not true then
    raise exception 'invalid update grant' using errcode='22023';
  end if;
  v_digest:=substring(extensions.digest(uuid_send(p_release_id)||convert_to(p_kind,'UTF8'),'sha1') from 1 for 16);
  v_digest:=set_byte(set_byte(v_digest,6,(get_byte(v_digest,6)&15)|80),8,(get_byte(v_digest,8)&63)|128);
  v_id:=encode(v_digest,'hex')::uuid;
  if p_artifact_id is distinct from v_id then raise exception 'invalid artifact identity' using errcode='22023'; end if;
  if p_kind='app_core' then
    select * into v_core from public.a7mc_releases where id=v_row.core_release_id for share;
    if not found or v_core.status<>'active' or v_core.revoked_at is not null or v_core.cipher_hash<>p_sha256
      or v_core.ciphertext_size<>p_size then return jsonb_build_object('decision','release_revoked'); end if;
  end if;
  if (p_receipt->>'schema'='a7mc-update-upload/1' and p_receipt->>'status'='granted'
    and p_receipt->>'grant_id'=p_grant_id::text and p_receipt->>'method'='PUT'
    and p_receipt->>'expires_at_dec'=floor(extract(epoch from p_expires_at))::bigint::text) is not true then
    raise exception 'invalid grant receipt' using errcode='22023';
  end if;
  insert into public.a7mc_update_grants(id,release_id,artifact_id,kind,size,sha256,staging_key,expires_at)
    values(p_grant_id,p_release_id,p_artifact_id,p_kind,p_size,p_sha256,
      'a7mc/staging/'||p_release_id||'/'||p_grant_id||'/'||p_artifact_id,p_expires_at);
  insert into public.a7mc_update_receipts values(p_key,p_principal,p_hash,p_receipt,clock_timestamp());
  return jsonb_build_object('decision','allow','receipt',p_receipt);
end;
$$;

create or replace function public.a7mc_update_finalize_prepare(
  p_principal jsonb,p_key text,p_hash bytea,p_release_id uuid,p_reservation_id uuid,p_grant_ids uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_prior jsonb; v_row public.a7mc_update_reservations%rowtype; v_deploy public.a7mc_update_deployments%rowtype;
  v_sequence bigint; v_grants jsonb; v_count integer; v_core public.a7mc_releases%rowtype;
begin
  select * into v_row from public.a7mc_update_reservations where release_id=p_release_id;
  if not found or v_row.principal<>p_principal or v_row.deployment_reservation_id<>p_reservation_id then return jsonb_build_object('decision','denied'); end if;
  v_prior:=public.a7mc_update_previous(p_principal,p_key,p_hash,'finalize',v_row.purpose);
  if v_prior is not null then return v_prior; end if;
  select * into v_row from public.a7mc_update_reservations where release_id=p_release_id for update;
  if v_row.status not in ('reserved','preparing') then return jsonb_build_object('decision','denied'); end if;
  if v_row.expires_at<=clock_timestamp() then return jsonb_build_object('decision','expired'); end if;
  perform 1 from public.scripts where id=v_row.script_id and project_id=v_row.project_id and status::text='active' for share;
  if not found then return jsonb_build_object('decision','denied'); end if;
  perform 1 from public.a7mc_auth_releases where id=v_row.auth_release_id and script_id=v_row.script_id
    and status=case when v_row.purpose='app' then 'active' else 'staged' end and revoked_at is null for update;
  if not found then return jsonb_build_object('decision','release_revoked'); end if;
  perform 1 from public.a7mc_client_releases where id=p_release_id and auth_release_id=v_row.auth_release_id
    and status='staged' and revoked_at is null for update;
  if not found then return jsonb_build_object('decision','release_revoked'); end if;
  if v_row.purpose='app' then
    select * into v_core from public.a7mc_releases where id=v_row.core_release_id for share;
    if not found or v_core.status<>'active' or v_core.revoked_at is not null or v_core.cipher_hash<>v_row.binding_hash then
      return jsonb_build_object('decision','release_revoked'); end if;
  end if;
  v_count:=case when v_row.purpose='app' then 2 else 1 end;
  if p_grant_ids is null or cardinality(p_grant_ids)<>v_count or (select count(distinct id) from unnest(p_grant_ids) id)<>v_count then
    return jsonb_build_object('decision','denied');
  end if;
  select jsonb_agg(to_jsonb(g)||jsonb_build_object('size',g.size::text) order by g.kind) into v_grants from public.a7mc_update_grants g
    where g.release_id=p_release_id and g.id=any(p_grant_ids);
  if jsonb_array_length(v_grants) is distinct from v_count then return jsonb_build_object('decision','denied'); end if;
  select * into v_deploy from public.a7mc_update_deployments where release_id=p_release_id;
  if found then
    if v_deploy.finalize_key<>p_key or v_deploy.finalize_hash<>p_hash then return jsonb_build_object('decision','conflict'); end if;
  else
    insert into public.a7mc_update_counters(script_id,purpose) values(v_row.script_id,v_row.purpose) on conflict do nothing;
    update public.a7mc_update_counters set sequence=sequence+1 where script_id=v_row.script_id and purpose=v_row.purpose returning sequence into v_sequence;
    insert into public.a7mc_update_deployments(id,release_id,auth_release_id,script_id,purpose,sequence,finalize_key,finalize_hash,created_at_s)
      values(p_reservation_id,p_release_id,v_row.auth_release_id,v_row.script_id,v_row.purpose,v_sequence,p_key,p_hash,
        floor(extract(epoch from clock_timestamp()))::bigint) returning * into v_deploy;
    update public.a7mc_update_reservations set status='preparing' where release_id=p_release_id;
  end if;
  return jsonb_build_object('decision','allow','reservation',to_jsonb(v_row),'deployment',to_jsonb(v_deploy)||jsonb_build_object('sequence',v_deploy.sequence::text,'created_at_s',v_deploy.created_at_s::text),'grants',v_grants);
end;
$$;

create or replace function public.a7mc_update_finalize_commit(
  p_principal jsonb,p_key text,p_hash bytea,p_release_id uuid,p_reservation_id uuid,p_grant_ids uuid[],p_artifacts jsonb,
  p_manifest_raw bytea,p_manifest_hash bytea,p_manifest_kid text,p_manifest_sig bytea,
  p_delegation_raw bytea,p_root_kid text,p_root_sig bytea,p_receipt jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_prepared jsonb; v_row public.a7mc_update_reservations%rowtype; v_deploy public.a7mc_update_deployments%rowtype;
  v_artifact jsonb; v_grant public.a7mc_update_grants%rowtype; v_manifest jsonb; v_expected jsonb; v_tuples jsonb; v_ids uuid[]:='{}';
begin
  v_prepared:=public.a7mc_update_finalize_prepare(p_principal,p_key,p_hash,p_release_id,p_reservation_id,p_grant_ids);
  if v_prepared->>'decision'<>'allow' then return v_prepared; end if;
  select * into v_row from public.a7mc_update_reservations where release_id=p_release_id;
  select * into v_deploy from public.a7mc_update_deployments where id=p_reservation_id for update;
  if (jsonb_typeof(p_artifacts)='array' and jsonb_array_length(p_artifacts)=cardinality(p_grant_ids)
    and octet_length(p_manifest_raw) between 1 and 65536 and extensions.digest(p_manifest_raw,'sha256')=p_manifest_hash
    and p_manifest_kid ~ '^[A-Za-z0-9_-]{43}$' and octet_length(p_manifest_sig)=64
    and octet_length(p_delegation_raw) between 1 and 8192 and p_root_kid ~ '^[A-Za-z0-9_-]{43}$' and octet_length(p_root_sig)=64) is not true then
    raise exception 'invalid signed update evidence' using errcode='22023';
  end if;
  v_manifest:=convert_from(p_manifest_raw,'UTF8')::jsonb;
  if (v_manifest->>0='1' and v_manifest->>1=case when v_row.purpose='app' then 'a7mc-update-manifest/2' else 'a7mc-bootstrapper-manifest/1' end
    and v_manifest->>2=p_release_id::text and v_manifest->>3='stable' and v_manifest->>4='windows' and v_manifest->>5='x86_64'
    and v_manifest->>6=v_row.semver and v_manifest->>7=v_row.version_label and v_manifest->>8=v_row.build_id) is not true then
    raise exception 'manifest identity mismatch' using errcode='22023';
  end if;
  select jsonb_agg(jsonb_build_array(g.artifact_id,g.kind,g.size::text,public.a7mc_update_b64(g.sha256),'')
    order by case g.kind when 'app_exe' then 1 when 'app_core' then 2 else 1 end) into v_tuples
    from public.a7mc_update_grants g where g.release_id=p_release_id and g.id=any(p_grant_ids);
  v_expected:=jsonb_build_array(1,case when v_row.purpose='app' then 'a7mc-update-manifest/2' else 'a7mc-bootstrapper-manifest/1' end,
    p_release_id,'stable','windows','x86_64',v_row.semver,v_row.version_label,v_row.build_id);
  if v_row.purpose='app' then
    v_expected:=v_expected||jsonb_build_array(v_row.auth_build_id,v_row.source_sha,v_row.auth_release_id,v_row.auth_build_id,
      v_row.min_bootstrap_semver,'free',v_deploy.created_at_s::text,v_tuples);
  else
    v_expected:=v_expected||jsonb_build_array(v_row.source_sha,v_row.min_bootstrap_semver,'free',v_deploy.created_at_s::text,v_tuples->0);
  end if;
  if v_manifest is distinct from v_expected then raise exception 'manifest content mismatch' using errcode='22023'; end if;
  for v_artifact in select value from jsonb_array_elements(p_artifacts) loop
    select * into v_grant from public.a7mc_update_grants where id=(v_artifact->>'grant_id')::uuid and release_id=p_release_id;
    if not found or not(v_grant.id=any(p_grant_ids)) or v_grant.id=any(v_ids)
      or (v_artifact->>'sha256')::bytea is distinct from v_grant.sha256 or (v_artifact->>'size')::bigint is distinct from v_grant.size
      or v_artifact->>'final_key' is distinct from 'a7mc/final/'||p_release_id||'/'||v_grant.artifact_id||'/'||encode(v_grant.sha256,'hex') then
      raise exception 'artifact verification mismatch' using errcode='22023';
    end if;
    v_ids:=array_append(v_ids,v_grant.id);
    insert into public.a7mc_update_artifacts(id,release_id,grant_id,kind,size,sha256,final_key)
      values(v_grant.artifact_id,p_release_id,v_grant.id,v_grant.kind,v_grant.size,v_grant.sha256,v_artifact->>'final_key');
  end loop;
  v_expected:=jsonb_build_object('schema','a7mc-update-finalize/1','status','owner','purpose',v_row.purpose,
    'release_id',p_release_id,'deployment_id',p_reservation_id,'auth_release_id_or_empty',v_row.auth_release_id,
    'deployment_seq_dec',v_deploy.sequence::text,'manifest_raw_b64',public.a7mc_update_b64(p_manifest_raw),
    'manifest_sha256_b64',public.a7mc_update_b64(p_manifest_hash),'manifest_kid',p_manifest_kid,
    'manifest_sig_b64',public.a7mc_update_b64(p_manifest_sig),'delegation_raw_b64',public.a7mc_update_b64(p_delegation_raw),
    'delegation_root_kid',p_root_kid,'delegation_root_sig_b64',public.a7mc_update_b64(p_root_sig));
  if p_receipt is distinct from v_expected then raise exception 'invalid finalization receipt' using errcode='22023'; end if;
  update public.a7mc_auth_releases set status='active' where id=v_row.auth_release_id and status in ('staged','active') and revoked_at is null;
  update public.a7mc_client_releases set status='active' where id=p_release_id and status='staged' and revoked_at is null;
  update public.a7mc_update_deployments set state='owner',manifest_raw=p_manifest_raw,manifest_hash=p_manifest_hash,
    manifest_kid=p_manifest_kid,manifest_sig=p_manifest_sig,delegation_raw=p_delegation_raw,
    delegation_root_kid=p_root_kid,delegation_root_sig=p_root_sig where id=p_reservation_id;
  update public.a7mc_update_reservations set status='owner' where release_id=p_release_id;
  insert into public.a7mc_update_receipts values(p_key,p_principal,p_hash,p_receipt,clock_timestamp());
  return jsonb_build_object('decision','allow','receipt',p_receipt);
end;
$$;

-- - Deny public access before any deployment; all mutations require a verified server principal. - \\
do $$ declare v_table text; v_function record; begin
  foreach v_table in array array['a7mc_update_reservations','a7mc_update_receipts','a7mc_update_grants',
    'a7mc_update_counters','a7mc_update_deployments','a7mc_update_artifacts','a7mc_update_canary_users'] loop
    execute format('alter table public.%I enable row level security',v_table);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',v_table);
    execute format('grant select,insert,update on public.%I to service_role',v_table);
  end loop;
  for v_function in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('a7mc_update_b64','a7mc_update_principal_valid','a7mc_update_previous','a7mc_update_reserve',
      'a7mc_update_grant','a7mc_update_finalize_prepare','a7mc_update_finalize_commit') loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',v_function.signature);
    execute format('grant execute on function %s to service_role',v_function.signature);
  end loop;
end $$;
