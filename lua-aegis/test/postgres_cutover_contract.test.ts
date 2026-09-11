import assert                    from 'node:assert/strict'
import { spawn }                 from 'node:child_process'
import { once }                  from 'node:events'
import { readFile, stat }        from 'node:fs/promises'
import test                      from 'node:test'
import { dirname, resolve }      from 'node:path'
import { fileURLToPath }         from 'node:url'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')
const __deploy   = resolve(__root, '..', 'deploy', 'postgres')

async function __run_guarded_script(name: string): Promise<{ code: number | null, stderr: string }> {

  const child = spawn(process.execPath, [resolve(__root, 'scripts', name)], {
    cwd: __root,
    env: {
      HOME              : process.env.HOME ?? '',
      LOCAL_DATABASE_URL: 'postgresql://postgres@127.0.0.1/lua_aegis?host=remote.example',
      NODE_ENV          : 'test',
      PATH              : process.env.PATH ?? '',
    },
  })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => { stderr += String(chunk) })
  const [code] = await once(child, 'close') as [number | null]
  return { code, stderr }

}

test('bootstrap and restore reject PostgreSQL connection-string host overrides', async () => {
  for (const script of ['db_bootstrap_postgres.mjs', 'db_restore_snapshot.mjs']) {
    const result = await __run_guarded_script(script)
    assert.notEqual(result.code, 0)
    assert.match(result.stderr, /must not contain query or fragment overrides/)
  }
})

test('restore keeps the complete import and validation in one transaction', async () => {
  const source = await readFile(resolve(__root, 'scripts', 'db_restore_snapshot.mjs'), 'utf8')
  const relation_start = source.indexOf('async function __restore_relation')
  const relation_end   = source.indexOf('async function __reset_sequences')
  const relation_body  = source.slice(relation_start, relation_end)
  assert.doesNotMatch(relation_body, /client\.query\('begin'\)|client\.query\('commit'\)/)
  assert.equal(source.match(/client\.query\('begin'\)/g)?.length, 1)
  assert.equal(source.match(/client\.query\('commit'\)/g)?.length, 1)
  assert.match(source, /client\.query\('rollback'\)/)
  assert.ok(source.indexOf('await __validate_foreign_keys(client)') < source.indexOf("await client.query('commit')"))
})

test('production database clients fail closed without the private loopback pair', async () => {
  const sources = await Promise.all([
    readFile(resolve(__root, 'core', 'database', 'supabase.ts'), 'utf8'),
    readFile(resolve(__root, '..', 'lua-aegis-user-bot', 'src', 'integrations', 'db', 'supabase.ts'), 'utf8'),
  ])
  for (const source of sources) {
    assert.match(source, /is_production && \(!private_url \|\| !private_key\)/)
    assert.match(source, /production requires the private PostgREST endpoint/)
    assert.match(source, /production PostgREST endpoint must stay on loopback/)
  }
})

test('cutover rewrites legacy migration URLs only after writer-stop acknowledgement', async () => {
  const source = await readFile(resolve(__deploy, 'cutover_env.mjs'), 'utf8')
  assert.match(source, /LUA_AEGIS_CUTOVER_WRITERS_STOPPED/)
  assert.match(source, /'SUPABASE_DB_URL'/)
  assert.match(source, /SUPABASE_DB_URL\s+: app_url/)
  assert.match(source, /parsed_app\.search/)
  assert.match(source, /parsed_app\.hash/)
})

test('PostgREST setup preserves a complete credential set and backup entrypoint is executable', async () => {
  const source = await readFile(resolve(__deploy, 'configure_postgrest.mjs'), 'utf8')
  assert.match(source, /existing private runtime credentials preserved/)
  assert.match(source, /partial PostgREST credential set found; refusing unsafe regeneration/)
  assert.notEqual((await stat(resolve(__deploy, 'backup.sh'))).mode & 0o111, 0)
})

test('billing migration skips DDL when the restored payments table is already present', async () => {
  const source         = await readFile(resolve(__root, 'scripts', 'db_migrate_billing.js'), 'utf8')
  const existing_check = source.indexOf('if (await __payments_schema_ready(client))')
  const ddl_execution  = source.indexOf('await client.query(sql)')
  assert.ok(existing_check > 0)
  assert.ok(existing_check < ddl_execution)
  assert.match(source.slice(existing_check, ddl_execution), /return/)
  for (const index of [
    'payments_order_id_uidx',
    'payments_provider_txn_id_uidx',
    'payments_account_created_idx',
    'payments_subscription_idx',
  ]) assert.match(source, new RegExp(index))
  assert.match(source, /c\.confrelid = 'public\.accounts'::regclass/)
  assert.equal(source.match(/select a\.attname::text/g)?.length, 2)
  assert.match(source, /row\.confdeltype === 'c'/)
  assert.match(source, /same_columns\(row\.local_columns, \['account_id'\]\)/)
  assert.match(source, /same_columns\(row\.referenced_columns, \['id'\]\)/)
})
