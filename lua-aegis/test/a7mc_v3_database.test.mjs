import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import pg from 'pg'
import { update_database_tests } from './support/a7mc_update_database.mjs'
import { a7mc_vps_catalog, a7mc_vps_sources } from '../scripts/db_migrate_a7mc_vps_20260922.mjs'

const __root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const __configured = process.env.A7MC_TEST_PG_BIN
const __pg_config = spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' })
const __bin = [__configured, __pg_config.status === 0 ? __pg_config.stdout.trim() : '', '/opt/homebrew/opt/postgresql@16/bin']
  .find(value => value && existsSync(join(value, 'initdb')) && existsSync(join(value, 'pg_ctl')))
const __required = process.env.A7MC_REQUIRE_PG_TESTS === '1'
const __base_schema = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema extensions; create extension pgcrypto schema extensions;
  create schema supabase_migrations;
  create table supabase_migrations.schema_migrations (version text, name text);
  insert into supabase_migrations.schema_migrations values
    ('143', 'auth_nonce_uses_143'), ('144', 'session_terminal_receipts_144'),
    ('145', 'v9_active_session_policy_v2_145'), ('146', 'session_terminal_receipts_purge_cron_146');
  create table public.accounts(id uuid primary key default gen_random_uuid());
  create table public.projects(id uuid primary key default gen_random_uuid());
  create table public.scripts(id uuid primary key default gen_random_uuid(), project_id uuid references public.projects(id), status text not null default 'active');
  create table public.users(id uuid primary key default gen_random_uuid(), project_id uuid references public.projects(id),
    script_id uuid references public.scripts(id), user_key text not null, status text not null default 'active',
    frozen_at bigint, key_expire bigint, fingerprint text, total_executions bigint default 0, total_resets bigint default 0,
    key_note text, last_seen_at bigint, unique(project_id, script_id, user_key));
  create table public.unused_keys(project_id uuid references public.projects(id), script_id uuid references public.scripts(id),
    key text not null, key_expire bigint, key_note text, primary key(project_id, script_id, key));
  grant usage on schema public, extensions to service_role;
  grant select, insert, update, delete on public.projects, public.scripts, public.users, public.unused_keys to service_role;
`

function hash(value) {

  return createHash('sha256').update(value).digest()

}

function command(name, args) {

  const result = spawnSync(join(__bin, name), args, { encoding: 'utf8', timeout: 30000 })
  assert.equal(result.status, 0, `${name} failed: ${result.stderr || result.stdout}`)

}

test('auth v3 PostgreSQL transitions', { skip: !__bin && !__required, timeout: 120000 }, async t => {

  assert.ok(__bin, 'A7MC_REQUIRE_PG_TESTS needs PostgreSQL binaries')
  const directory = mkdtempSync(join(tmpdir(), 'a7mc-v3-pg-'))
  const data_dir = join(directory, 'data')
  const clients = new Set()
  command('initdb', ['-D', data_dir, '--no-locale', '--encoding=UTF8', '--auth=trust', '--username=a7mc_test'])
  command('pg_ctl', ['-D', data_dir, '-l', join(directory, 'postgres.log'), '-o', `-h '' -k ${directory} -p 5432 -F`, '-w', 'start'])
  async function connect(role = false) {

    const client = new pg.Client({ host: directory, port: 5432, user: 'a7mc_test', database: 'postgres' })
    await client.connect()
    clients.add(client)
    if (role) await client.query('set role service_role')
    return client

  }
  const admin = await connect()
  try {
    await admin.query(__base_schema)
    await admin.query(readFileSync(join(__root, 'core/database/migrations/147_a7mc_external_auth.sql'), 'utf8'))
    await admin.query("insert into supabase_migrations.schema_migrations values ('147','a7mc_external_auth_147')")
    await admin.query(readFileSync(join(__root, 'core/database/migrations/148_a7mc_auth_v3.sql'), 'utf8'))
    await admin.query("insert into supabase_migrations.schema_migrations values ('148','a7mc_auth_v3_148')")
    await admin.query(readFileSync(join(__root, 'core/database/migrations/149_a7mc_update_release.sql'), 'utf8'))
    await admin.query("insert into supabase_migrations.schema_migrations values ('149','a7mc_update_release_149')")
    await admin.query(readFileSync(join(__root, 'core/database/migrations/150_a7mc_update_delivery.sql'), 'utf8'))
    await t.test('VPS migration catalog verifies exact sources and rejects changed privileges', async () => {
      const sources = a7mc_vps_sources()
      await a7mc_vps_catalog(admin, sources)
      await admin.query('begin')
      try {
        await admin.query('grant select on public.a7mc_sessions to anon')
        await assert.rejects(a7mc_vps_catalog(admin, sources))
      } finally { await admin.query('rollback') }
      await a7mc_vps_catalog(admin, sources)
    })
    const client = await connect(true)
    async function rpc(name, input, connection = client) {

      assert.match(name, /^a7mc_[a-z0-9_]+$/)
      const keys = Object.keys(input)
      keys.forEach(key => assert.match(key, /^[a-z0-9_]+$/))
      const query = `select * from public.${name}(${keys.map((key, i) => `p_${key} => $${i + 1}`).join(',')})`
      return (await connection.query(query, Object.values(input))).rows

    }
    async function fixture({ unused = false, legacy_device = false } = {}) {

      const ids = { project: randomUUID(), script: randomUUID(), user: randomUUID(), core: randomUUID(), boot: randomUUID(), app: randomUUID(), installer: randomUUID(), device: randomUUID(), actor: randomUUID() }
      const license = randomBytes(16).toString('hex')
      const sign = randomBytes(91), wrap = randomBytes(91), hardware = randomBytes(32), binding = randomBytes(32), boot_binding = randomBytes(32)
      await admin.query('insert into public.accounts(id) values($1)', [ids.actor])
      await admin.query('insert into public.projects(id) values($1)', [ids.project])
      await admin.query('insert into public.scripts(id,project_id) values($1,$2)', [ids.script, ids.project])
      if (unused) await admin.query('insert into public.unused_keys(project_id,script_id,key) values($1,$2,$3)', [ids.project, ids.script, license])
      else await admin.query('insert into public.users(id,project_id,script_id,user_key) values($1,$2,$3,$4)', [ids.user, ids.project, ids.script, license])
      await admin.query(`insert into public.a7mc_releases(id,script_id,build_id,cipher_hash,plain_hash,core_nonce,core_tag,ciphertext_size,kek_kid,
        import_request_id,dek_commitment,sealed_dek,sealed_dek_iv,sealed_dek_tag,client_version,min_client_version,status)
        values($1,$2,'core-test',$3,$4,$5,$6,16,$7,$8,$9,$10,$11,$12,'1.0.0','1.0.0','active')`,
      [ids.core, ids.script, binding, randomBytes(32), randomBytes(12), randomBytes(16), randomBytes(32).toString('base64url'), randomUUID(), randomBytes(32), randomBytes(32), randomBytes(12), randomBytes(16)])
      await admin.query(`insert into public.a7mc_auth_releases(id,script_id,purpose,build_id,binding_hash,core_release_id,min_client_version,status)
        values($1,$2,'runtime','core-test',$3,$1,'1.0.0','active'),($4,$2,'bootstrapper','boot-test',$5,null,'1.0.0','active')`,
      [ids.core, ids.script, binding, ids.boot, boot_binding])
      await admin.query(`insert into public.a7mc_client_releases(id,script_id,auth_release_id,build_id,client_version,source_commit,status)
        values($1,$2,$3,'app-test','1.1.0-beta.2',$4,'active'),($5,$2,$6,'installer-test','1.1.0-beta.2',$4,'active')`,
      [ids.app, ids.script, ids.core, '1'.repeat(40), ids.installer, ids.boot])
      if (legacy_device) await admin.query(`insert into public.a7mc_devices(id,user_id,project_id,script_id,sign_spki,wrap_spki,sign_thumbprint,wrap_thumbprint)
        values($1,$2,$3,$4,$5,$6,$7,$8)`, [ids.device, ids.user, ids.project, ids.script, sign, wrap, hash(sign), hash(wrap)])
      function init(purpose = 'runtime', overrides = {}) {

        const expiry = new Date(Date.now() + 80000).toISOString()
        return { session_id: randomUUID(), user_id: unused ? null : ids.user, project_id: ids.project, script_id: ids.script,
          auth_release_id: purpose === 'runtime' ? ids.core : ids.boot, entitlement_source: unused ? 'unused_keys' : 'users', license,
          challenge: randomBytes(32), sealed_pre_secret: randomBytes(32), sealed_pre_secret_iv: randomBytes(12), sealed_pre_secret_tag: randomBytes(16),
          sealed_license: randomBytes(32), sealed_license_iv: randomBytes(12), sealed_license_tag: randomBytes(16),
          claimed_sign_spki: sign, claimed_wrap_spki: wrap, client_version: '1.1.0-beta.2', auth_build_id: purpose === 'runtime' ? 'core-test' : 'boot-test',
          binding_hash: purpose === 'runtime' ? binding : boot_binding, expires_at: expiry, receipt_request_hash: randomBytes(32), receipt_response: randomBytes(64),
          receipt_status: 200, receipt_expires_at: expiry, purpose, client_release_id: purpose === 'runtime' ? ids.app : ids.installer,
          client_build_id: purpose === 'runtime' ? 'app-test' : 'installer-test', hwid_hash: hardware, ...overrides }

      }
      function start(session_id, overrides = {}) {

        const expiry = new Date(Date.now() + 79000).toISOString()
        return { session_id, device_id: ids.device, license, generation: '1', sign_spki: sign, wrap_spki: wrap, sign_thumbprint: hash(sign), wrap_thumbprint: hash(wrap),
          sealed_session_secret: randomBytes(32), sealed_session_iv: randomBytes(12), sealed_session_tag: randomBytes(16), lease_hash: randomBytes(32),
          lease_expires_at: expiry, request_hash: randomBytes(32), response_bytes: randomBytes(64), response_status: 200, receipt_expires_at: expiry, hwid_hash: hardware, ...overrides }

      }
      function refresh(started, overrides = {}) {

        const expiry = new Date(Date.now() + 79000).toISOString()
        return { session_id: started.session_id, device_id: ids.device, generation: '1', sequence: '2', prior_lease_hash: started.lease_hash,
          lease_hash: randomBytes(32), lease_expires_at: expiry, request_hash: randomBytes(32), response_bytes: randomBytes(64), response_status: 200, receipt_expires_at: expiry, ...overrides }

      }
      async function active(purpose = 'runtime') {

        const initialized = init(purpose)
        assert.equal((await rpc('a7mc_v3_init_session', initialized))[0].decision, 'allow')
        const started = start(initialized.session_id)
        assert.equal((await rpc('a7mc_v3_activate_session', started))[0].decision, 'allow')
        return { initialized, started }

      }
      return { ids, license, sign, wrap, hardware, binding, init, start, refresh, active }

    }
    await t.test('strict Rust SemVer', async () => {
      for (const [value, ok] of [['1.0.0',true],['1.2.3-alpha.1+build.004',true],['18446744073709551615.0.0',true],['01.0.0',false],['1.0.0-01',false],['1.0.0+',false],['18446744073709551616.0.0',false],[null,false]]) {
        assert.equal((await client.query('select public.a7mc_v3_semver_valid($1) as ok',[value])).rows[0].ok,ok)
      }
      for (const [left,right,ok] of [['1.0.0','1.0.0-rc.1',true],['1.0.0-beta.2','1.0.0-beta.11',false],['1.0.0+a','1.0.0+b',true],['1.0.0-a','1.0.0-99',true],['1.0.0-alpha','1.0.0-alpha.1',false]]) {
        assert.equal((await client.query('select public.a7mc_v3_semver_gte($1,$2) as ok',[left,right])).rows[0].ok,ok)
      }
    })
    await t.test('service-role grants and invoker-only RPCs', async () => {
      for (const role of ['anon','authenticated']) {
        assert.equal((await admin.query("select has_table_privilege($1,'public.a7mc_auth_releases','SELECT') as ok",[role])).rows[0].ok,false)
        assert.equal((await admin.query("select has_function_privilege($1,'public.a7mc_v3_receipt(text,bytea)','EXECUTE') as ok",[role])).rows[0].ok,false)
      }
      assert.equal((await admin.query("select bool_and(not prosecdef and proconfig @> array['search_path=\"\"']) as ok from pg_proc where proname like 'a7mc_v3_%'")).rows[0].ok,true)
    })
    await t.test('unregistered and mismatched identities fail closed', async () => {
      const f=await fixture()
      for(const overrides of [{client_release_id:randomUUID()},{auth_release_id:randomUUID()},{client_build_id:'unknown'},{auth_build_id:'unknown'},{binding_hash:randomBytes(32)},{client_version:'1.1.0'},{purpose:'bootstrapper'}]) {
        assert.equal((await rpc('a7mc_v3_init_session',f.init('runtime',overrides)))[0].decision,'release_revoked')
      }
      await admin.query("update public.a7mc_auth_releases set min_client_version='1.1.0' where id=$1",[f.ids.core])
      assert.equal((await rpc('a7mc_v3_init_session',f.init()))[0].decision,'client_outdated')
      assert.equal((await admin.query('select count(*)::int as count from public.a7mc_sessions where script_id=$1',[f.ids.script])).rows[0].count,0)
    })
    await t.test('runtime and bootstrapper coexist without a bootstrapper core', async () => {
      const f=await fixture(),runtime=await f.active(),boot=await f.active('bootstrapper')
      const rows=(await admin.query('select purpose,release_id,state from public.a7mc_sessions where id=any($1::uuid[]) order by purpose',[[runtime.started.session_id,boot.started.session_id]])).rows
      assert.deepEqual(rows,[{purpose:'bootstrapper',release_id:null,state:'active'},{purpose:'runtime',release_id:f.ids.core,state:'active'}])
      const refresh=f.refresh(runtime.started)
      assert.equal((await rpc('a7mc_v3_refresh_session',refresh))[0].decision,'allow')
      assert.equal((await rpc('a7mc_v3_refresh_session',f.refresh(runtime.started,{sequence:'3',prior_lease_hash:refresh.lease_hash})))[0].decision,'allow')
      assert.equal((await admin.query('select attestation_state from public.a7mc_devices where id=$1',[f.ids.device])).rows[0].attestation_state,'claimed')
    })
    await t.test('exact retries retain bytes and expiry',async()=>{
      const f=await fixture(),init=f.init()
      assert.equal((await rpc('a7mc_v3_init_session',init))[0].decision,'allow')
      const duplicate=(await rpc('a7mc_v3_init_session',{...init,session_id:randomUUID(),receipt_response:randomBytes(64)}))[0]
      assert.equal(duplicate.decision,'receipt');assert.deepEqual(duplicate.receipt_response_bytes,init.receipt_response)
      const started=f.start(init.session_id)
      assert.equal((await rpc('a7mc_v3_activate_session',started))[0].decision,'allow')
      const again=(await rpc('a7mc_v3_activate_session',{...started,response_bytes:randomBytes(64)}))[0]
      assert.equal(again.decision,'receipt');assert.deepEqual(again.receipt_response_bytes,started.response_bytes)
      const refresh=f.refresh(started)
      assert.equal((await rpc('a7mc_v3_refresh_session',refresh))[0].decision,'allow')
      const retried=(await rpc('a7mc_v3_refresh_session',{...refresh,response_bytes:randomBytes(64)}))[0]
      assert.equal(retried.decision,'receipt');assert.deepEqual(retried.receipt_response_bytes,refresh.response_bytes)
      assert.equal((await admin.query('select lease_expires_at from public.a7mc_sessions where id=$1',[init.session_id])).rows[0].lease_expires_at.toISOString(),refresh.lease_expires_at)
      assert.equal((await rpc('a7mc_v3_refresh_session',{...refresh,request_hash:randomBytes(32)}))[0].decision,'sequence_conflict')
    })
    await t.test('legacy hardware hash binds after proof and cannot change',async()=>{
      const f=await fixture({legacy_device:true}),init=f.init()
      assert.equal((await rpc('a7mc_v3_init_session',init))[0].decision,'allow')
      assert.equal((await admin.query('select hwid_hash from public.a7mc_devices where id=$1',[f.ids.device])).rows[0].hwid_hash,null)
      assert.equal((await rpc('a7mc_v3_activate_session',f.start(init.session_id,{hwid_hash:randomBytes(32)})))[0].decision,'device_mismatch')
      assert.equal((await rpc('a7mc_v3_activate_session',f.start(init.session_id)))[0].decision,'allow')
      assert.deepEqual((await admin.query('select hwid_hash from public.a7mc_devices where id=$1',[f.ids.device])).rows[0].hwid_hash,f.hardware)
      assert.equal((await rpc('a7mc_v3_init_session',f.init('runtime',{hwid_hash:randomBytes(32)})))[0].decision,'device_mismatch')
    })
    await t.test('unused claim resolves new user for receipts and refresh',async()=>{
      const f=await fixture({unused:true}),active=await f.active()
      assert.equal((await admin.query('select count(*)::int as count from public.unused_keys where key=$1',[f.license])).rows[0].count,0)
      assert.equal((await rpc('a7mc_v3_receipt',{op:'start',request_hash:active.started.request_hash})).length,1)
      assert.equal((await rpc('a7mc_v3_refresh_session',f.refresh(active.started)))[0].decision,'allow')
    })
    await t.test('lease cannot outlive shortened license expiry',async()=>{
      const f=await fixture(),active=await f.active()
      await admin.query('update public.users set key_expire=floor(extract(epoch from clock_timestamp()))::bigint+20 where id=$1',[f.ids.user])
      assert.equal((await rpc('a7mc_v3_refresh_session',f.refresh(active.started)))[0].decision,'entitlement_expired')
      const expiry=new Date(Math.floor(Date.now()/1000)*1000+10000).toISOString()
      assert.equal((await rpc('a7mc_v3_refresh_session',f.refresh(active.started,{lease_expires_at:expiry,receipt_expires_at:expiry})))[0].decision,'allow')
    })
    for(const kind of ['ban','freeze','key','script','auth','client','core','device','hash','lease']) {
      await t.test(`${kind} blocks refresh and receipt`,async()=>{
        const f=await fixture(),active=await f.active(),refresh=f.refresh(active.started)
        assert.equal((await rpc('a7mc_v3_refresh_session',refresh))[0].decision,'allow')
        const changes={
          ban:["update public.users set status='banned' where id=$1",f.ids.user],freeze:['update public.users set frozen_at=1 where id=$1',f.ids.user],
          key:['update public.users set key_expire=1 where id=$1',f.ids.user],script:["update public.scripts set status='inactive' where id=$1",f.ids.script],
          auth:["update public.a7mc_auth_releases set status='revoked' where id=$1",f.ids.core],client:["update public.a7mc_client_releases set status='revoked' where id=$1",f.ids.app],
          core:["update public.a7mc_releases set status='revoked' where id=$1",f.ids.core],device:['update public.a7mc_devices set revoked_at=clock_timestamp() where id=$1',f.ids.device],
          hash:["update public.a7mc_devices set hwid_hash=decode(repeat('00',32),'hex') where id=$1",f.ids.device],lease:["update public.a7mc_sessions set lease_expires_at=clock_timestamp()-interval '1 second' where id=$1",active.started.session_id],
        }
        await admin.query(changes[kind][0],[changes[kind][1]])
        assert.equal((await rpc('a7mc_v3_receipt',{op:'refresh',request_hash:refresh.request_hash})).length,0)
        assert.notEqual((await rpc('a7mc_v3_refresh_session',f.refresh(active.started,{sequence:'3',prior_lease_hash:refresh.lease_hash})))[0].decision,'allow')
      })
    }
    await t.test('init checks license expiry after waiting for the entitlement lock', async () => {
      const f = await fixture(), blocker = await connect(), waiting = await connect(true)
      await blocker.query('begin')
      await blocker.query('update public.users set key_expire=floor(extract(epoch from clock_timestamp()))::bigint+1 where id=$1', [f.ids.user])
      const pending = rpc('a7mc_v3_init_session', f.init(), waiting)
      await blocker.query('select pg_sleep(1.1)')
      await blocker.query('commit')
      assert.equal((await pending)[0].decision, 'entitlement_expired')
    })
    await t.test('reset revokes both purposes',async()=>{
      const f=await fixture(),runtime=await f.active(),boot=await f.active('bootstrapper')
      const reset=(await rpc('a7mc_reset_device',{user_id:f.ids.user,project_id:f.ids.project,script_id:f.ids.script,actor_id:f.ids.actor,reason:'integration test'}))[0]
      assert.equal(reset.reset,true);assert.equal(reset.revoked_sessions,'2');assert.equal(reset.generation,'2')
      for(const active of [runtime,boot]) assert.equal((await rpc('a7mc_v3_receipt',{op:'start',request_hash:active.started.request_hash})).length,0)
    })
    await t.test('parallel activation keeps only one session per purpose',async()=>{
      const f=await fixture(),other=await connect(true),a=f.init(),b=f.init()
      await rpc('a7mc_v3_init_session',a);await rpc('a7mc_v3_init_session',b)
      const results=await Promise.all([rpc('a7mc_v3_activate_session',f.start(a.session_id)),rpc('a7mc_v3_activate_session',f.start(b.session_id),other)])
      assert.deepEqual(results.map(r=>r[0].decision).sort(),['allow','session_expired'])
      assert.equal((await admin.query("select count(*)::int as count from public.a7mc_sessions where script_id=$1 and state='active'",[f.ids.script])).rows[0].count,1)
    })
    await t.test('parallel lost-response retry retains committed start after unused claim',async()=>{
      const f=await fixture({unused:true}),other=await connect(true),init=f.init()
      await rpc('a7mc_v3_init_session',init)
      const started=f.start(init.session_id)
      const results=await Promise.all([rpc('a7mc_v3_activate_session',started),rpc('a7mc_v3_activate_session',started,other)])
      assert.deepEqual(results.map(r=>r[0].decision).sort(),['allow','receipt'])
      assert.deepEqual(results.find(r=>r[0].decision==='receipt')[0].receipt_response_bytes,started.response_bytes)
    })
    await t.test('legacy RPCs reject v3 sessions',async()=>{
      const f=await fixture(),init=f.init();await rpc('a7mc_v3_init_session',init)
      const started=f.start(init.session_id),{hwid_hash,...legacy}=started;assert.ok(hwid_hash)
      assert.equal((await rpc('a7mc_activate_session',legacy))[0].decision,'session_expired')
      assert.equal((await rpc('a7mc_v3_activate_session',started))[0].decision,'allow')
      assert.equal((await rpc('a7mc_refresh_session',f.refresh(started)))[0].decision,'session_expired')
    })
    await t.test('legacy flow still works and preserves bootstrapper',async()=>{
      const f=await fixture(),boot=await f.active('bootstrapper'),init=f.init()
      const {auth_release_id,auth_build_id,binding_hash,purpose,client_release_id,client_build_id,hwid_hash,...base}=init
      assert.ok(purpose&&client_release_id&&client_build_id&&hwid_hash)
      assert.equal((await rpc('a7mc_init_session',{...base,release_id:auth_release_id,build_id:auth_build_id,cipher_hash:binding_hash,client_version:'1.0.0'}))[0].decision,'allow')
      const {hwid_hash:unused_hash,...started}=f.start(init.session_id);assert.ok(unused_hash)
      assert.equal((await rpc('a7mc_activate_session',started))[0].decision,'allow')
      assert.equal((await rpc('a7mc_refresh_session',f.refresh(started)))[0].decision,'allow')
      assert.equal((await rpc('a7mc_v3_session_check',{session_id:boot.started.session_id}))[0].a7mc_v3_session_check,'allow')
    })
    await t.test('concurrent registry revocation wins before a waiting refresh',async()=>{
      const f=await fixture(),active=await f.active(),locker=await connect(),refresher=await connect(true)
      await locker.query('begin')
      await locker.query("update public.a7mc_auth_releases set status='revoked' where id=$1",[f.ids.core])
      const pending=rpc('a7mc_v3_refresh_session',f.refresh(active.started),refresher)
      let waiting=false
      for(let attempt=0;attempt<100;attempt++) {
        const state=await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[refresher.processID])
        if(state.rows[0]?.wait_event_type==='Lock') {waiting=true;break}
        await new Promise(resolve=>setTimeout(resolve,5))
      }
      await locker.query('commit')
      const result=await pending
      assert.equal(waiting,true)
      assert.equal(result[0].decision,'release_revoked')
      assert.equal((await rpc('a7mc_v3_receipt',{op:'start',request_hash:active.started.request_hash})).length,0)
    })
    await update_database_tests(t, { admin, client, connect, rpc, fixture })
  } finally {
    await Promise.allSettled([...clients].map(client=>client.end()))
    command('pg_ctl',['-D',data_dir,'-m','immediate','-w','stop'])
    rmSync(directory,{recursive:true,force:true})
  }
})
