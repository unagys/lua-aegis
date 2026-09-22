#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const __root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const __target='srv1690506/lua_aegis'
const __backup_root='/var/backups/lua-aegis/a7mc'
const __ledger=[
  {version:'147_a7mc_external_auth',name:'a7mc_external_auth_147',file:'147_a7mc_external_auth.sql',sha256:'c2daade25a69b92710e4bee83edc64bfa096bd028f0200bac370d25b06ec7a38'},
  {version:'148_a7mc_auth_v3',name:'a7mc_auth_v3_148',file:'148_a7mc_auth_v3.sql',sha256:'151b87a81b73c459866c6d61d75ab769a6c9cdf06619a9ed9a521ac45074438f'},
  {version:'149_a7mc_update_release',name:'a7mc_update_release_149',file:'149_a7mc_update_release.sql',sha256:'8bab07d554e2c067b95ebbcd837e87b5f97dd9da1b4f357eb0e3762fc15b04fa'},
  {version:'150_a7mc_update_delivery',name:'a7mc_update_delivery_150',file:'150_a7mc_update_delivery.sql',sha256:'aa5c5f23f84ffec97054f99d16f477f59962f2016c6c54ee784ef3bcd43f9ee4'},
]

function digest(value) {

  return createHash('sha256').update(value).digest('hex')

}

/**
 * @description Verify the exact reviewed migration sources without connecting to a database.
 * @param root Package source directory.
 * @returns Pinned source records.
 */
export function a7mc_vps_sources(root=__root) {

  return __ledger.map(row=>{
    const sql=fs.readFileSync(path.join(root,'core/database/migrations',row.file),'utf8')
    assert.equal(digest(sql),row.sha256,`Source hash mismatch: ${row.file}`)
    assert.doesNotMatch(sql,/\bsecurity\s+definer\b/i)
    return {...row,sql}
  })

}

/**
 * @description Refuse remote, wrong-host, wrong-role, replica and wrong-database migration targets.
 * @param identity Observed local operating system and database identities.
 * @returns No value; throws before writes when target differs.
 */
export function a7mc_vps_identity(identity) {

  assert.equal(identity.hostname,'srv1690506','Wrong VPS hostname')
  assert.equal(identity.os_user,'postgres','Use the local postgres account')
  assert.equal(identity.database,'lua_aegis','Wrong database')
  assert.equal(identity.role,'postgres','Wrong migration role')
  assert.equal(identity.address,null,'Migration must use the local Unix socket')
  assert.equal(identity.recovery,false,'Cannot migrate a replica')
  assert.ok(Number(identity.server_version)>=160000,'PostgreSQL16 or later is required')

}

async function state(client,sources) {

  const rows=(await client.query("select version,name,statements from supabase_migrations.schema_migrations where name=any($1::text[]) or version ~ '^14[7-9]_|^150_'",[sources.map(x=>x.name)])).rows
  let missing=false,applied=0
  for(const source of sources) {
    const matches=rows.filter(row=>row.name===source.name||row.version===source.version)
    assert.ok(matches.length<=1,'Duplicate migration ledger')
    if(matches.length===0){missing=true;continue}
    assert.equal(missing,false,'Migration ledger has a gap')
    assert.equal(matches[0].name,source.name);assert.equal(matches[0].version,source.version)
    assert.equal(digest((matches[0].statements??[]).join('')),source.sha256,'Deployed migration source differs')
    applied++
  }
  assert.equal(rows.length,applied,'Unknown migration ledger entry')
  assert.ok(applied>=1,'Reviewed migration147 must already exist')
  return applied

}

/**
 * @description Verify deployed function bodies, privileges and row security against reviewed sources.
 * @param client Connected PostgreSQL client.
 * @param sources Applied migration sources.
 * @returns Completion after the live catalog matches.
 */
export async function a7mc_vps_catalog(client,sources) {

  const functions=new Map(),tables=new Set()
  for(const source of sources) {
    for(const match of source.sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.([a-z0-9_]+)\([\s\S]*?\)\s*returns[\s\S]*?\bas\s*\$\$([\s\S]*?)\$\$;/gi))functions.set(match[1],match[2].trim())
    for(const match of source.sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi))tables.add(match[1])
  }
  assert.ok(functions.size>=5&&tables.size>=5,'Invalid schema source catalog')
  const rows=(await client.query(`select p.proname,p.prosrc,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('authenticated',p.oid,'execute') as authenticated,
    has_function_privilege('service_role',p.oid,'execute') as service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any($1::text[])`,[[...functions.keys()]])).rows
  assert.equal(rows.length,functions.size,'Missing or overloaded auth function')
  for(const row of rows) {
    assert.equal(row.prosrc.trim(),functions.get(row.proname),`Function source differs: ${row.proname}`)
    assert.equal(row.prosecdef,false);assert.ok(row.proconfig?.includes('search_path=""'))
    assert.equal(row.anon,false);assert.equal(row.authenticated,false);assert.equal(row.service,true)
  }
  const relations=(await client.query(`select c.relname,c.relrowsecurity,
    has_table_privilege('anon',c.oid,'select,insert,update,delete') as anon,
    has_table_privilege('authenticated',c.oid,'select,insert,update,delete') as authenticated
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname=any($1::text[])`,[[...tables]])).rows
  assert.equal(relations.length,tables.size)
  for(const row of relations){assert.equal(row.relrowsecurity,true);assert.equal(row.anon,false);assert.equal(row.authenticated,false)}

}

async function backup() {

  const parent=fs.lstatSync(__backup_root)
  assert.ok(parent.isDirectory()&&!parent.isSymbolicLink()&&(parent.mode&0o077)===0&&parent.uid===process.getuid(),'Prepare a postgres-owned0700 backup directory')
  const directory=fs.mkdtempSync(path.join(__backup_root,'schema-'))
  fs.chmodSync(directory,0o700)
  const filename=path.join(directory,'lua_aegis.dump')
  const env={PATH:'/usr/bin:/bin',PGHOST:'/var/run/postgresql',PGDATABASE:'lua_aegis',PGUSER:'postgres',PGCONNECT_TIMEOUT:'10'}
  const dump=spawnSync('/usr/bin/pg_dump',['--format=custom','--no-password','--file',filename],{env,encoding:'utf8',timeout:300000})
  assert.equal(dump.status,0,'Database backup failed; schema was not changed')
  fs.chmodSync(filename,0o600)
  const checked=spawnSync('/usr/bin/pg_restore',['--list',filename],{env,encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024})
  assert.equal(checked.status,0,'Backup archive cannot be read')
  for(const table of ['a7mc_sessions','a7mc_releases','a7mc_devices','users','scripts'])assert.ok(checked.stdout.includes(`TABLE DATA public ${table} `),`Missing backup table: ${table}`)
  const hash=createHash('sha256')
  for await(const chunk of fs.createReadStream(filename))hash.update(chunk)
  const manifest={target:__target,created_at:new Date().toISOString(),size:fs.statSync(filename).size,sha256:hash.digest('hex')}
  assert.ok(manifest.size>0)
  fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'})
  return directory

}

/**
 * @description Check or atomically apply the reviewed additive VPS schema after a verified fresh local backup.
 * @param args CLI arguments; apply requires the exact target confirmation.
 * @returns Completion after source, catalog and ledger verification.
 */
export async function a7mc_vps_main(args) {

  const sources=a7mc_vps_sources()
  if(args.length===1&&args[0]==='--source-check'){console.log('[ - A7MC - ] migration sources verified');return}
  const apply=args.length===3&&args[0]==='--apply'&&args[1]==='--confirm-target'&&args[2]===__target
  assert.ok(apply||(args.length===1&&args[0]==='--check'),'Use --source-check, --check or --apply --confirm-target srv1690506/lua_aegis')
  assert.equal(os.hostname(),'srv1690506');assert.equal(os.userInfo().username,'postgres')
  const client=new pg.Client({host:'/var/run/postgresql',database:'lua_aegis',user:'postgres',application_name:'a7mc-schema-150',connectionTimeoutMillis:10000})
  await client.connect()
  try {
    const identity=(await client.query("select current_database() database,current_user role,inet_server_addr() address,pg_is_in_recovery() recovery,current_setting('server_version_num') server_version")).rows[0]
    a7mc_vps_identity({...identity,hostname:os.hostname(),os_user:os.userInfo().username})
    await client.query("set lock_timeout='10s'; set statement_timeout='60s'")
    const locked=(await client.query('select pg_try_advisory_lock(1500922) as locked')).rows[0].locked
    assert.equal(locked,true,'Another schema operation is running')
    const applied=await state(client,sources)
    await a7mc_vps_catalog(client,sources.slice(0,applied))
    if(!apply||applied===sources.length){console.log(`[ - A7MC - ] ${applied===sources.length?'schema verified':'pending additive migrations: '+(sources.length-applied)}`);return}
    const snapshot=await backup()
    console.log(`[ - A7MC - ] verified backup: ${snapshot}`)
    await client.query('begin')
    try {
      await client.query('lock table supabase_migrations.schema_migrations in share row exclusive mode')
      assert.equal(await state(client,sources),applied,'Schema changed during backup')
      for(const source of sources.slice(applied)) {
        await client.query(source.sql)
        await client.query('insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)',[source.version,source.name,[source.sql]])
      }
      assert.equal(await state(client,sources),sources.length)
      await a7mc_vps_catalog(client,sources)
      await client.query('commit')
    } catch(error){await client.query('rollback');throw error}
    console.log('[ - A7MC - ] additive schema applied and verified')
  } finally {await client.end()}

}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  a7mc_vps_main(process.argv.slice(2)).catch(()=>{console.error('[ - A7MC - ] schema guard failed; inspect the target and backup without disabling guards');process.exitCode=1})
}
