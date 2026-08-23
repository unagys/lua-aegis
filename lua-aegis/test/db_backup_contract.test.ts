import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { spawn }                 from 'node:child_process'
import { once }                  from 'node:events'
import { createHash }            from 'node:crypto'
import { createServer }          from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir }                from 'node:os'
import { fileURLToPath }         from 'node:url'
import { dirname, join, resolve } from 'node:path'
import * as backup_core          from '../scripts/db_backup_core.mjs'
import {
  assert_postgres_backup_context,
  begin_postgres_snapshot,
  capture_postgres_relation,
  create_postgres_snapshot,
}                                from '../scripts/db_backup.mjs'
import { verify_release_schema_backup } from '../scripts/db_migrate_release_schema_20260813.mjs'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

const __required_relations = [
  'accounts',
  'invite_codes',
  'projects',
  'scripts',
  'unused_keys',
  'users',
  'sessions',
  'auth_nonces',
  'audit_logs',
  'session_terminal_receipts',
  'invite_reward_configs',
  'invite_wallets',
  'invite_wallet_ledger',
  'invite_payouts',
  'activity',
  'analytics',
  'roblox_place_cache',
  'payments',
  'referral_events',
  'referral_affiliates',
  'referral_affiliate_audit',
  'referral_milestone_awards',
  'referral_commissions',
  'referral_cash_wallets',
  'referral_cash_ledger',
  'referral_payouts',
]

type fixture_mode =
  | 'stable'
  | 'mismatch_once'
  | 'mismatch_always'
  | 'duplicate_always'
  | 'timeout_once'
  | 'timeout_twice'
  | 'timeout_always'
  | 'verification_5xx_once'
  | 'non_transient_page_failure'

type fixture_result = {
  backup_root             : string
  exit_code               : number | null
  fixture_root            : string
  requests                : string[]
  stderr                  : string
  stdout                  : string
}

const __spec = {
  name                : 'events',
  columns             : ['id', 'created_at'],
  primary_key         : ['id'],
  order_by             : ['id'],
  bigint_columns      : ['id'],
  cutoff_column       : 'created_at',
  has_unique_identity : true,
}
const __postgres_proof = {
  bytea_output      : 'hex',
  date_style        : 'ISO, YMD',
  extra_float_digits: '3',
  isolation         : 'repeatable read',
  read_only         : 'on',
  timezone          : 'UTC',
}

type postgres_row = {
  identity_json: string
  row_json?: string
}

function postgres_cursor_fixture(
  data_batches: postgres_row[][],
  identity_batches: postgres_row[][],
  fail_fetch = false,
) {

  const events = [] as string[]
  let batches  = [] as postgres_row[][]
  let index    = 0
  return {
    events,
    client: {
      async query(input: { text: string }) {

        const sql = input.text.trim().replace(/\s+/g, ' ')
        events.push(sql)
        if (sql.startsWith('declare backup_relation_cursor')) {
          batches = sql.includes('row_to_json(') ? data_batches : identity_batches
          index   = 0
          return { rows: [] }
        }
        if (sql.startsWith('fetch forward')) {
          if (fail_fetch) throw new Error('fixture cursor statement timeout 57014')
          return { rows: batches[index++] ?? [] }
        }
        return { rows: [] }

      },
    },
  }

}

function chunk_rows(rows: postgres_row[], size: number): postgres_row[][] {

  const batches = [] as postgres_row[][]
  for (let index = 0; index < rows.length; index += size) {
    batches.push(rows.slice(index, index + size))
  }
  return [...batches, []]

}

async function run_cli_fixture(mode: fixture_mode): Promise<fixture_result> {

  const activity_rows = Array.from({ length: 1001 }, (_, index) => ({
    id        : index + 1,
    created_at: '2026-08-01T00:00:00.000Z',
  }))
  const rows_by_relation: Record<string, Array<Record<string, unknown>>> = Object.fromEntries(
    __required_relations.map(name => [name, []]),
  )
  rows_by_relation.activity     = activity_rows
  rows_by_relation.invite_codes = [{ id: 'invite-1', created_at: 1_700_000_000_000 }]

  const definitions: Record<string, object> = {}
  const paths: Record<string, object>        = {}
  for (const relation_name of __required_relations) {
    const properties: Record<string, object> = {
      id: { description: 'Primary key.<pk/>', format: 'text', type: 'string' },
    }
    if (relation_name === 'activity') {
      properties.id         = { description: 'Primary key.<pk/>', format: 'bigint', type: 'integer' }
      properties.created_at = { format: 'timestamp with time zone', type: 'string' }
    }
    if (relation_name === 'invite_codes') {
      properties.created_at = { format: 'bigint', type: 'integer' }
    }
    definitions[relation_name] = { properties }
    paths[`/${relation_name}`] = { get: {} }
  }

  const requests = [] as string[]
  let activity_identity_pass = 0
  const server = createServer((request, response) => {

    try {
      const request_url = new URL(request.url ?? '/', `http://${request.headers.host}`)
      requests.push(
        `${request.method} ${request_url.pathname}${request_url.search} range=${request.headers.range ?? 'none'}`,
      )
      if (request_url.pathname === '/rest/v1/') {
        response.statusCode = 200
        response.setHeader('content-type', 'application/openapi+json')
        response.end(JSON.stringify({ definitions, paths }))
        return
      }

      const relation_name = request_url.pathname.replace(/^\/rest\/v1\//, '')
      const source_rows   = rows_by_relation[relation_name]
      if (!source_rows) {
        response.statusCode = 404
        response.end('{}')
        return
      }

      const select        = request_url.searchParams.get('select') ?? '*'
      const range_header  = request.headers.range ?? '0-999'
      const [range_start, range_end_value] = range_header
        .split('-')
        .map(value => Number.parseInt(value, 10))
      const start = Number.parseInt(
        request_url.searchParams.get('offset') ?? String(range_start),
        10,
      )
      const limit = Number.parseInt(
        request_url.searchParams.get('limit') ?? String(range_end_value - range_start + 1),
        10,
      )
      const end = start + limit - 1
      const transient_limit = mode === 'timeout_once'
        ? 500
        : mode === 'timeout_twice'
          ? 250
          : mode === 'timeout_always'
            ? 0
            : null
      if (relation_name === 'activity' && select === '*' && request.method === 'GET'
          && transient_limit !== null && limit > transient_limit) {
        response.statusCode = 500
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({
          code   : '57014',
          details: null,
          hint   : null,
          message: 'canceling statement due to statement timeout',
        }))
        return
      }
      if (relation_name === 'activity' && select === '*' && request.method === 'GET'
          && mode === 'non_transient_page_failure') {
        response.statusCode = 400
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({
          code   : '42501',
          details: null,
          hint   : null,
          message: 'permission denied for relation activity',
        }))
        return
      }
      if (relation_name === 'activity' && select === 'id' && request.method === 'GET'
          && mode === 'verification_5xx_once' && limit > 500) {
        response.statusCode = 503
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({
          code   : 'PGRST001',
          details: null,
          hint   : null,
          message: 'temporary upstream database failure',
        }))
        return
      }
      let selected_rows   = source_rows
      if (relation_name === 'activity' && select === 'id') {
        if (start === 0) activity_identity_pass++
        const mismatch = mode === 'mismatch_always'
          || (mode === 'mismatch_once' && activity_identity_pass === 1)
        if (mode === 'duplicate_always') {
          selected_rows = source_rows.map((row, index) => (
            index === source_rows.length - 1 ? { id: 1 } : { id: row.id }
          ))
        } else if (mismatch) {
          selected_rows = source_rows.map((row, index) => (
            index === source_rows.length - 1 ? { id: 2_000 } : { id: row.id }
          ))
        } else {
          selected_rows = source_rows.map(row => ({ id: row.id }))
        }
      } else if (select !== '*') {
        const selected_columns = select.split(',')
        selected_rows = source_rows.map(row => Object.fromEntries(
          selected_columns.map(column_name => [column_name, row[column_name]]),
        ))
      }

      const total      = selected_rows.length
      const range_end  = total === 0 ? 0 : Math.min(end, total - 1)
      const page       = total === 0 ? [] : selected_rows.slice(start, range_end + 1)
      const range_text = total === 0 ? '*/0' : `${start}-${range_end}/${total}`
      response.statusCode = 206
      response.setHeader('content-range', range_text)
      response.setHeader('content-type', 'application/json')
      response.end(request.method === 'HEAD' ? undefined : JSON.stringify(page))
    } catch {
      response.statusCode = 500
      response.end('{}')
    }

  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture server did not bind')

  const fixture_root = await mkdtemp(join(tmpdir(), 'lua-aegis-backup-test-'))
  const app_root     = resolve(fixture_root, 'lua-aegis')
  const backup_root  = resolve(fixture_root, 'backups')
  await mkdir(app_root, { mode: 0o700 })

  const child = spawn(process.execPath, [resolve(__root, 'scripts/db_backup.mjs')], {
    cwd: app_root,
    env: {
      HOME                     : process.env.HOME,
      NODE_ENV                 : 'test',
      PATH                     : process.env.PATH,
      SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role',
      NEXT_PUBLIC_SUPABASE_URL : `http://127.0.0.1:${address.port}`,
      RELEASE_SCHEMA_EXPECTED_PROJECT_REF: 'abcdefghijklmnopqrst',
      DB_BACKUP_FIXTURE_ALLOW_LOCAL: '1',
    },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += String(chunk) })
  child.stderr.on('data', chunk => { stderr += String(chunk) })
  const [exit_code] = await once(child, 'close') as [number | null]
  server.close()
  await once(server, 'close')

  return { backup_root, exit_code, fixture_root, requests, stderr, stdout }

}

async function cleanup_fixture(result: fixture_result): Promise<void> {

  await rm(result.fixture_root, { force: true, recursive: true })

}

test('backup schema discovery uses primary keys and requires an explicit legacy fallback', () => {
  const document = {
    definitions: {
      events: {
        properties: {
          id        : { description: 'Primary key.<pk/>', format: 'bigint', type: 'integer' },
          created_at: { format: 'timestamp with time zone', type: 'string' },
        },
      },
      integer_times: {
        properties: {
          id        : { description: 'Primary key.<pk/>', format: 'uuid', type: 'string' },
          created_at: { format: 'bigint', type: 'integer' },
        },
      },
      legacy_rows: {
        properties: {
          id  : { format: 'uuid', type: 'string' },
          note: { format: 'text', type: 'string' },
        },
      },
    },
    paths: {
      '/events'       : { get: {} },
      '/integer_times': { get: {} },
      '/legacy_rows'  : { get: {} },
    },
  }

  assert.throws(
    () => backup_core.relation_specs_from_openapi(document),
    /legacy_rows has no primary key or explicit fallback order/,
  )

  const specs = backup_core.relation_specs_from_openapi(document, {
    legacy_rows: ['id', 'note'],
  })
  assert.deepEqual(specs, [
    __spec,
    {
      name                : 'integer_times',
      columns             : ['id', 'created_at'],
      primary_key         : ['id'],
      order_by             : ['id'],
      bigint_columns      : ['created_at'],
      cutoff_column       : null,
      has_unique_identity : true,
    },
    {
      name                : 'legacy_rows',
      columns             : ['id', 'note'],
      primary_key         : [],
      order_by             : ['id', 'note'],
      bigint_columns      : [],
      cutoff_column       : null,
      has_unique_identity : false,
    },
  ])
})

test('backup schema discovery fails when a required relation disappears', () => {
  assert.throws(
    () => backup_core.assert_required_relations([{ name: 'sessions' }], ['sessions', 'users']),
    /required backup relations are missing: users/,
  )
})

test('PostgreSQL catalog discovery rejects unsafe, duplicated, and unordered relations', () => {

  const valid = {
    name          : 'audit_logs',
    columns       : ['id', 'created_at'],
    column_types  : ['bigint', 'timestamp with time zone'],
    primary_key   : ['id'],
    bigint_columns: ['id'],
  }
  assert.deepEqual(backup_core.relation_specs_from_catalog([valid]), [{
    ...valid,
    order_by             : ['id'],
    cutoff_column        : null,
    has_unique_identity  : true,
  }])
  assert.throws(
    () => backup_core.relation_specs_from_catalog([{ ...valid, name: 'audit_logs;drop' }]),
    /safe PostgreSQL identifier/,
  )
  assert.throws(
    () => backup_core.relation_specs_from_catalog([{
      ...valid,
      columns    : ['id', 'created_at;drop'],
      primary_key: ['id'],
    }]),
    /safe PostgreSQL identifier/,
  )
  assert.throws(
    () => backup_core.relation_specs_from_catalog([valid, valid]),
    /duplicated relation audit_logs/,
  )
  assert.throws(
    () => backup_core.relation_specs_from_catalog([{ ...valid, primary_key: [] }]),
    /no primary key or explicit fallback order/,
  )

})

test('PostgreSQL cursor preserves database JSON text without JavaScript type drift', async () => {

  const root    = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-row-'))
  const raw_row = '{"id":9007199254740993,"nothing":null,"bytes":"\\\\x00ff","at":"2026-08-23T04:05:06.123456+00:00","json":{"z":1,"a":2},"jsonb":{"a":2,"z":1},"items":[1,null,"x"],"tags":["a","b"]}'
  const identity = '[9007199254740993,"\\\\x00ff","2026-08-23T04:05:06.123456+00:00"]'
  const fixture = postgres_cursor_fixture(
    [[{ row_json: raw_row, identity_json: identity }], []],
    [[{ identity_json: identity }], []],
  )
  const spec = {
    name                : 'typed_rows',
    columns             : ['id', 'nothing', 'bytes', 'at', 'json', 'jsonb', 'items', 'tags'],
    primary_key         : ['id', 'bytes', 'at'],
    order_by             : ['id', 'bytes', 'at'],
    bigint_columns      : ['id'],
    cutoff_column       : null,
    has_unique_identity : true,
  }
  try {
    const captured = await capture_postgres_relation(fixture.client, spec, root)
    assert.equal(await readFile(resolve(root, 'typed_rows.json'), 'utf8'), `[${raw_row}]`)
    assert.equal(captured.downloaded_count, 1)
    assert.equal(captured.identity_sha256, createHash('sha256').update(`${identity}\n`).digest('hex'))
    const declaration = fixture.events.find(event => event.startsWith('declare backup_relation_cursor')) ?? ''
    assert.match(declaration, /row_to_json\("__backup_row"\)::text/)
    assert.match(declaration, /json_build_array\("__backup_row"\."id", "__backup_row"\."bytes", "__backup_row"\."at"\)::text/)
    assert.ok(declaration.indexOf('"id"') < declaration.indexOf('"bytes"'))
    assert.ok(declaration.indexOf('"bytes"') < declaration.indexOf('"at"'))
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL cursor alias cannot collide with relation columns', async () => {

  const root     = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-alias-'))
  const raw_row  = '{"source":"alpha","__backup_row":"beta","__backup_row_1":null,"id":9007199254740993}'
  const identity = '[9007199254740993]'
  const fixture  = postgres_cursor_fixture(
    [[{ row_json: raw_row, identity_json: identity }], []],
    [[{ identity_json: identity }], []],
  )
  const spec = {
    name                : 'project_banned_hwids',
    columns             : ['source', '__backup_row', '__backup_row_1', 'id'],
    primary_key         : ['id'],
    order_by             : ['id'],
    bigint_columns      : ['id'],
    cutoff_column       : null,
    has_unique_identity : true,
  }
  try {
    await capture_postgres_relation(fixture.client, spec, root)
    assert.equal(await readFile(resolve(root, 'project_banned_hwids.json'), 'utf8'), `[${raw_row}]`)
    const declaration = fixture.events.find(event => event.startsWith('declare backup_relation_cursor')) ?? ''
    assert.match(declaration, /row_to_json\("__backup_row_2"\)::text/)
    assert.match(declaration, /from public\."project_banned_hwids" as "__backup_row_2"/)
    assert.match(declaration, /json_build_array\("__backup_row_2"\."id"\)::text/)
    assert.match(declaration, /order by "__backup_row_2"\."id" asc nulls first/)
    assert.doesNotMatch(declaration, /row_to_json\(source\)/)
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL cursor rejects unsafe columns before issuing SQL', async () => {

  const root    = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-alias-unsafe-'))
  const fixture = postgres_cursor_fixture([], [])
  try {
    await assert.rejects(
      capture_postgres_relation(fixture.client, {
        ...__spec,
        columns: [...__spec.columns, 'source";drop table users;--'],
      }, root),
      /identifier is unsafe/,
    )
    assert.deepEqual(fixture.events, [])
    assert.deepEqual(await readdir(root), [])
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL cursor streams large relations without OFFSET, gaps, or duplicates', async () => {

  const root = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-large-'))
  const rows = Array.from({ length: 2501 }, (_, index) => ({
    row_json     : `{"id":${index + 1}}`,
    identity_json: `[${index + 1}]`,
  }))
  const fixture = postgres_cursor_fixture(
    chunk_rows(rows, 1000),
    chunk_rows(rows.map(({ identity_json }) => ({ identity_json })), 1000),
  )
  try {
    const captured = await capture_postgres_relation(fixture.client, {
      ...__spec,
      cutoff_column: null,
    }, root)
    const output = JSON.parse(await readFile(resolve(root, 'events.json'), 'utf8'))
    assert.equal(output.length, 2501)
    assert.equal(output[0].id, 1)
    assert.equal(output.at(-1).id, 2501)
    assert.equal(new Set(output.map((row: { id: number }) => row.id)).size, 2501)
    assert.equal(captured.page_count, 3)
    assert.equal(captured.verification_pages, 3)
    assert.equal(fixture.events.some(event => /\boffset\b/i.test(event)), false)
    assert.equal(fixture.events.some(event => /count\s*\(/i.test(event)), false)
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL cursor rejects dual-pass drift and removes every staged file', async () => {

  const root = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-drift-'))
  const fixture = postgres_cursor_fixture(
    [[{ row_json: '{"id":1}', identity_json: '[1]' }], []],
    [[{ identity_json: '[2]' }], []],
  )
  try {
    await assert.rejects(
      capture_postgres_relation(fixture.client, { ...__spec, cutoff_column: null }, root),
      /changed inside the PostgreSQL snapshot/,
    )
    assert.deepEqual(await readdir(root), [])
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL cursor rejects duplicate typed identities before publication', async () => {

  const root = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-duplicate-'))
  const fixture = postgres_cursor_fixture(
    [[
      { row_json: '{"id":1}', identity_json: '[1]' },
      { row_json: '{"id":1}', identity_json: '[1]' },
    ], []],
    [[{ identity_json: '[1]' }, { identity_json: '[1]' }], []],
  )
  try {
    await assert.rejects(
      capture_postgres_relation(fixture.client, { ...__spec, cutoff_column: null }, root),
      /duplicate primary key/,
    )
    assert.deepEqual(await readdir(root), [])
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL transaction proof rolls back before catalog access on mismatch', async () => {

  const events = [] as string[]
  const client = {
    async query(input: { text: string }) {

      const sql = input.text.trim().replace(/\s+/g, ' ')
      events.push(sql)
      if (sql.includes("current_setting('transaction_isolation')")) {
        return { rows: [{ ...__postgres_proof, isolation: 'read committed', read_only: 'off' }] }
      }
      return { rows: [] }

    },
  }
  await assert.rejects(begin_postgres_snapshot(client), /transaction proof failed/)
  assert.equal(events[0], 'begin transaction isolation level repeatable read read only')
  assert.match(events[1] ?? '', /set_config\('TimeZone', 'UTC', true\)/)
  assert.match(events[1] ?? '', /set_config\('bytea_output', 'hex', true\)/)
  assert.match(events[2] ?? '', /current_setting\('transaction_isolation'\)/)
  assert.equal(events[3], 'rollback')

})

test('direct PostgreSQL backup accepts only the protected promotion context', () => {

  const database_url = 'postgresql://postgres.abcdefghijklmnopqrst:fixture@aws-0-test.pooler.supabase.com:5432/postgres'
  const context = {
    A7MC_SCHEMA_PROMOTION_DIRECT_BACKUP: '1',
    GITHUB_ACTIONS    : 'true',
    GITHUB_EVENT_NAME : 'push',
    GITHUB_JOB        : 'promote_schema',
    GITHUB_REF        : 'refs/heads/codex/a7mc-external-auth-backend',
    GITHUB_REPOSITORY : 'bimoraa/lua-aegis',
    GITHUB_RUN_ATTEMPT: '1',
    SCHEMA_WORKTREE   : '/srv/lua-aegis/worktrees/schema-123-1',
  }
  assert.doesNotThrow(() => assert_postgres_backup_context(database_url, context))
  for (const [name, value] of [
    ['A7MC_SCHEMA_PROMOTION_DIRECT_BACKUP', '0'],
    ['GITHUB_ACTIONS', 'false'],
    ['GITHUB_EVENT_NAME', 'workflow_dispatch'],
    ['GITHUB_JOB', 'verify'],
    ['GITHUB_REF', 'refs/heads/main'],
    ['GITHUB_REPOSITORY', 'fork/lua-aegis'],
    ['GITHUB_RUN_ATTEMPT', '2'],
    ['SCHEMA_WORKTREE', '/tmp/schema-123-1'],
  ]) {
    assert.throws(
      () => assert_postgres_backup_context(database_url, { ...context, [name]: value }),
      /restricted to the protected schema promotion job/,
    )
  }
  for (const invalid_url of [
    'not-a-url',
    'postgresql://postgres.abcdefghijklmnopqrst:fixture@aws-0-test.pooler.supabase.com:6543/postgres',
    'postgresql://postgres.abcdefghijklmnopqrst:fixture@aws-0-test.pooler.supabase.com:5432/other',
    'postgresql://postgres.abcdefghijklmnopqrst:fixture@aws-0-test.pooler.supabase.com:5432/postgres?sslmode=require',
  ]) {
    assert.throws(() => assert_postgres_backup_context(invalid_url, context), /invalid|canonical/)
  }

})

test('PostgreSQL snapshot fsyncs its manifest before commit and publishes atomically', async () => {

  const root       = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-snapshot-'))
  const backup_root = resolve(root, 'backups')
  const started_at  = '2026-08-23T05:00:00.000Z'
  const staging_dir = resolve(backup_root, `.snapshot_2026-08-23T05-00-00-000_${process.pid}.tmp`)
  const events      = [] as string[]
  let manifest_ready = false
  const catalog_rows = __required_relations.map(name => ({
    name,
    columns       : ['id'],
    column_types  : ['uuid'],
    primary_key   : ['id'],
    bigint_columns: [],
  }))
  const client = {
    async query(input: { text: string }) {

      const sql = input.text.trim().replace(/\s+/g, ' ')
      events.push(sql)
      if (sql.includes("current_setting('transaction_isolation')")) {
        return { rows: [__postgres_proof] }
      }
      if (sql.includes('from pg_catalog.pg_class c')) return { rows: catalog_rows }
      if (sql.startsWith('fetch forward')) return { rows: [] }
      if (sql === 'commit') {
        const manifest = JSON.parse(await readFile(resolve(staging_dir, 'manifest.json'), 'utf8'))
        manifest_ready = manifest.format_version === 3 && manifest.transaction_snapshot === true
      }
      return { rows: [] }

    },
  }
  try {
    const result = await create_postgres_snapshot({
      client,
      expected_project_ref: 'abcdefghijklmnopqrst',
      source_url : 'https://abcdefghijklmnopqrst.supabase.co',
      backup_root,
      started_at,
    })
    const manifest = result.manifest as {
      consistency: string
      relations: Array<{ bigint_columns: string[], has_unique_identity: boolean, pagination: string }>
      source: string
    }
    assert.equal(manifest_ready, true)
    assert.equal(manifest.source, 'supabase_postgres_repeatable_read')
    assert.equal(manifest.consistency, 'database_repeatable_read')
    assert.equal(manifest.relations.every(relation => relation.pagination === 'postgres_cursor'), true)
    assert.equal(manifest.relations.every(relation => relation.has_unique_identity), true)
    assert.equal(manifest.relations.every(relation => relation.bigint_columns.length === 0), true)
    assert.doesNotThrow(() => verify_release_schema_backup(
      result.snapshot_dir,
      Date.now(),
      'abcdefghijklmnopqrst',
    ))
    assert.equal((await stat(result.snapshot_dir)).mode & 0o777, 0o700)
    assert.equal(events.filter(event => event === 'begin transaction isolation level repeatable read read only').length, 1)
    assert.equal(events.filter(event => event === 'commit').length, 1)
    assert.equal(events.filter(event => event === 'rollback').length, 0)
    assert.equal(events.filter(event => event.startsWith('declare backup_relation_cursor')).length, __required_relations.length * 2)
    assert.equal(events.filter(event => event.startsWith('close backup_relation_cursor')).length, __required_relations.length * 2)
    assert.equal(events.at(-1), 'commit')
    assert.ok(events.indexOf('begin transaction isolation level repeatable read read only') < events.findIndex(event => event.includes('from pg_catalog.pg_class c')))
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('PostgreSQL statement failure rolls back and publishes no partial snapshot', async () => {

  const root        = await mkdtemp(resolve(tmpdir(), 'lua-aegis-postgres-failure-'))
  const backup_root = resolve(root, 'backups')
  const events      = [] as string[]
  const catalog_rows = __required_relations.map(name => ({
    name,
    columns       : ['id'],
    column_types  : ['uuid'],
    primary_key   : ['id'],
    bigint_columns: [],
  }))
  const client = {
    async query(input: { text: string }) {

      const sql = input.text.trim().replace(/\s+/g, ' ')
      events.push(sql)
      if (sql.includes("current_setting('transaction_isolation')")) {
        return { rows: [__postgres_proof] }
      }
      if (sql.includes('from pg_catalog.pg_class c')) return { rows: catalog_rows }
      if (sql.startsWith('declare backup_relation_cursor') && sql.includes('public."audit_logs"')) {
        throw new Error('canceling statement due to statement timeout 57014')
      }
      if (sql.startsWith('fetch forward')) return { rows: [] }
      return { rows: [] }

    },
  }
  try {
    await assert.rejects(
      create_postgres_snapshot({
        client,
        expected_project_ref: 'abcdefghijklmnopqrst',
        source_url : 'https://abcdefghijklmnopqrst.supabase.co',
        backup_root,
        started_at : '2026-08-23T05:30:00.000Z',
      }),
      /statement timeout 57014/,
    )
    assert.equal(events.filter(event => event === 'begin transaction isolation level repeatable read read only').length, 1)
    assert.equal(events.filter(event => event === 'rollback').length, 1)
    assert.equal(events.filter(event => event === 'commit').length, 0)
    assert.deepEqual(await readdir(backup_root), [])
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('backup pagination crosses the PostgREST row boundary without truncation', () => {
  for (const row_count of [999, 1000, 1001]) {
    const pages = backup_core.relation_page_plan(row_count, 1000)
    assert.equal(pages.length, Math.ceil(row_count / 1000))
    assert.equal(pages.reduce((total, page) => total + page.limit, 0), row_count)
    assert.equal(pages[0]?.offset ?? 0, 0)
    assert.equal(pages.at(-1)?.offset ?? 0, Math.floor((row_count - 1) / 1000) * 1000)
  }
})

test('backup validation rejects duplicate identities and unsafe bigint values', () => {
  assert.throws(
    () => backup_core.validate_relation_rows(__spec, [{ id: 1 }, { id: 1 }], 2),
    /duplicate primary key/,
  )
  assert.throws(
    () => backup_core.validate_relation_rows(__spec, [{ id: 1 }, { id: 2 }, { id: 1 }], 3),
    /duplicate primary key/,
  )
  assert.throws(
    () => backup_core.validate_relation_rows(__spec, [{ id: Number.MAX_SAFE_INTEGER + 1 }], 1),
    /exceeds JavaScript integer safety/,
  )
})

test('backup identity hashing follows primary-key order without embedding row contents', () => {
  const first  = backup_core.relation_identity_key(__spec, { id: 7, created_at: 'first' })
  const second = backup_core.relation_identity_key(__spec, { id: 7, created_at: 'second' })
  assert.equal(first, second)
  assert.equal(first, '[7]')
})

test('backup canonicalization treats prototype-looking keys as ordinary data', () => {
  const value = JSON.parse('{"__proto__":{"polluted":true},"safe":1}')
  assert.equal(backup_core.canonical_json(value), '{"__proto__":{"polluted":true},"safe":1}')
  assert.equal(({} as { polluted?: boolean }).polluted, undefined)
})

test('backup manifest is explicit about its non-transactional consistency', () => {
  const manifest = backup_core.build_manifest({
    project_ref   : 'abcdefghijklmnopqrst',
    source_url_sha256: 'a'.repeat(64),
    started_at    : '2026-08-02T00:00:00.000Z',
    completed_at  : '2026-08-02T00:00:01.000Z',
    page_size     : 500,
    schema_sha256 : 'schema',
    tables        : [{ name: 'events', downloaded_count: 2 }],
  })

  assert.equal(manifest.consistency, 'identity_stable_per_relation_at_cutoff')
  assert.equal(manifest.transaction_snapshot, false)
  assert.equal(manifest.project_ref, 'abcdefghijklmnopqrst')
  assert.equal(manifest.source_url_sha256, 'a'.repeat(64))
  assert.equal(manifest.relation_count, 1)
  assert.equal(manifest.row_count, 2)
  assert.doesNotMatch(JSON.stringify(manifest), /SUPABASE|DATABASE_URL|https?:\/\//)
})

test('backup CLI streams a paginated fixture and publishes private verified files', async () => {
  const result = await run_cli_fixture('stable')
  try {
    assert.equal(result.exit_code, 0, `${result.stderr}\n${result.requests.join('\n')}`)
    const entries   = await readdir(result.backup_root, { withFileTypes: true })
    const snapshots = entries.filter(entry => entry.isDirectory() && entry.name.startsWith('snapshot_'))
    assert.equal(snapshots.length, 1)
    assert.equal(entries.some(entry => entry.name.startsWith('.snapshot_')), false)

    const snapshot_path = resolve(result.backup_root, snapshots[0].name)
    const manifest      = JSON.parse(await readFile(resolve(snapshot_path, 'manifest.json'), 'utf8'))
    const activity      = JSON.parse(await readFile(resolve(snapshot_path, 'activity.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    assert.equal(manifest.relation_count, __required_relations.length)
    assert.equal(activity.length, 1001)
    assert.equal(activity_meta.exact_count, 1001)
    assert.equal(activity_meta.page_count, 2)
    assert.equal(activity_meta.verification_pages, 2)
    assert.equal((await stat(snapshot_path)).mode & 0o777, 0o700)
    assert.equal((await stat(resolve(snapshot_path, 'activity.json'))).mode & 0o777, 0o600)
    assert.ok(result.requests.some(request => request.includes('/rest/v1/activity?') && request.includes('or=')))
    assert.ok(result.requests
      .filter(request => request.includes('/rest/v1/invite_codes?'))
      .every(request => !request.includes('or=')))
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI retries one identity mismatch before publishing', async () => {
  const result = await run_cli_fixture('mismatch_once')
  try {
    assert.equal(result.exit_code, 0, `${result.stderr}\n${result.requests.join('\n')}`)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const snapshot      = entries.find(entry => entry.isDirectory() && entry.name.startsWith('snapshot_'))
    assert.ok(snapshot)
    const manifest      = JSON.parse(await readFile(resolve(result.backup_root, snapshot.name, 'manifest.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    assert.equal(activity_meta.stabilization_attempt, 2)
    assert.equal(entries.some(entry => entry.name.startsWith('.snapshot_')), false)
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI halves page size and restarts a relation after one statement timeout', async () => {
  const result = await run_cli_fixture('timeout_once')
  try {
    assert.equal(result.exit_code, 0, `${result.stderr}\n${result.requests.join('\n')}`)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const snapshot      = entries.find(entry => entry.isDirectory() && entry.name.startsWith('snapshot_'))
    assert.ok(snapshot)
    const manifest      = JSON.parse(await readFile(resolve(result.backup_root, snapshot.name, 'manifest.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    const data_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=*') && request.startsWith('GET ')
    ))
    assert.equal(activity_meta.stabilization_attempt, 2)
    assert.equal(activity_meta.page_size, 500)
    assert.equal(activity_meta.page_count, 3)
    assert.equal(activity_meta.verification_pages, 3)
    assert.match(data_requests[0], /offset=0&limit=1000/)
    assert.match(data_requests[1], /offset=0&limit=500/)
    assert.match(data_requests[2], /offset=500&limit=500/)
    assert.match(data_requests[3], /offset=1000&limit=1/)
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI recovers from multiple statement timeouts at adaptive page boundaries', async () => {
  const result = await run_cli_fixture('timeout_twice')
  try {
    assert.equal(result.exit_code, 0, `${result.stderr}\n${result.requests.join('\n')}`)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const snapshot      = entries.find(entry => entry.isDirectory() && entry.name.startsWith('snapshot_'))
    assert.ok(snapshot)
    const manifest      = JSON.parse(await readFile(resolve(result.backup_root, snapshot.name, 'manifest.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    const data_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=*') && request.startsWith('GET ')
    ))
    assert.equal(activity_meta.stabilization_attempt, 3)
    assert.equal(activity_meta.page_size, 250)
    assert.equal(activity_meta.page_count, 5)
    assert.equal(activity_meta.verification_pages, 5)
    assert.match(data_requests[0], /offset=0&limit=1000/)
    assert.match(data_requests[1], /offset=0&limit=500/)
    assert.match(data_requests[2], /offset=0&limit=250/)
    assert.match(data_requests.at(-1) ?? '', /offset=1000&limit=1/)
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI restarts data capture after a transient verification 5xx', async () => {
  const result = await run_cli_fixture('verification_5xx_once')
  try {
    assert.equal(result.exit_code, 0, `${result.stderr}\n${result.requests.join('\n')}`)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const snapshot      = entries.find(entry => entry.isDirectory() && entry.name.startsWith('snapshot_'))
    assert.ok(snapshot)
    const manifest      = JSON.parse(await readFile(resolve(result.backup_root, snapshot.name, 'manifest.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    const data_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=*') && request.startsWith('GET ')
    ))
    const verify_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=id') && request.startsWith('GET ')
    ))
    assert.equal(activity_meta.stabilization_attempt, 2)
    assert.equal(activity_meta.page_size, 500)
    assert.match(data_requests[0], /offset=0&limit=1000/)
    assert.match(data_requests[1], /offset=1000&limit=1/)
    assert.match(data_requests[2], /offset=0&limit=500/)
    assert.match(verify_requests[0], /offset=0&limit=1000/)
    assert.ok(verify_requests.some(request => /offset=0&limit=500/.test(request)))
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI exhausts transient retries without publishing partial data', async () => {
  const result = await run_cli_fixture('timeout_always')
  try {
    assert.equal(result.exit_code, 1)
    assert.match(result.stderr, /activity did not stabilize:[\s\S]*status 500 code 57014/)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const data_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=*') && request.startsWith('GET ')
    ))
    assert.deepEqual(entries.map(entry => entry.name), [])
    assert.equal(data_requests.length, 4)
    assert.match(data_requests[0], /offset=0&limit=1000/)
    assert.match(data_requests[1], /offset=0&limit=500/)
    assert.match(data_requests[2], /offset=0&limit=250/)
    assert.match(data_requests[3], /offset=0&limit=125/)
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI fails a non-transient page error without retrying', async () => {
  const result = await run_cli_fixture('non_transient_page_failure')
  try {
    assert.equal(result.exit_code, 1)
    assert.match(result.stderr, /activity page read failed: status 400 code 42501/)
    const entries       = await readdir(result.backup_root, { withFileTypes: true })
    const data_requests = result.requests.filter(request => (
      request.includes('/rest/v1/activity?select=*') && request.startsWith('GET ')
    ))
    assert.deepEqual(entries.map(entry => entry.name), [])
    assert.equal(data_requests.length, 1)
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI removes staging and publishes nothing after repeated identity drift', async () => {
  const result = await run_cli_fixture('mismatch_always')
  try {
    assert.equal(result.exit_code, 1)
    assert.match(result.stderr, /activity did not stabilize/)
    const entries = await readdir(result.backup_root, { withFileTypes: true })
    assert.deepEqual(entries.map(entry => entry.name), [])
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI rejects non-adjacent duplicate primary keys with bounded memory', async () => {
  const result = await run_cli_fixture('duplicate_always')
  try {
    assert.equal(result.exit_code, 1)
    assert.match(result.stderr, /duplicate primary key/)
    const entries = await readdir(result.backup_root, { withFileTypes: true })
    assert.deepEqual(entries.map(entry => entry.name), [])
  } finally {
    await cleanup_fixture(result)
  }
})

test('backup CLI uses Next env loading, private modes, and atomic directory publication', async () => {
  const source = await readFile(resolve(__root, 'scripts/db_backup.mjs'), 'utf8')
  assert.match(source, /next_env\.loadEnvConfig\(/)
  assert.match(source, /AbortSignal\.timeout\(__request_timeout_ms\)/)
  assert.match(source, /mode: 0o700/)
  assert.match(source, /open\(path, 'wx', 0o600\)/)
  assert.match(source, /await handle\.writeFile\(chunk, 'utf8'\)/)
  assert.match(source, /assert_unique_identity_file\(/)
  assert.match(source, /verify_relation_identity\(/)
  assert.match(source, /await rename\(attempt_path, final_path\)/)
  assert.match(
    source,
    /'auth_nonces',[\s\S]*'audit_logs',[\s\S]*'session_terminal_receipts'/,
  )
  assert.match(
    source,
    /'invite_reward_configs',[\s\S]*'invite_wallets',[\s\S]*'invite_wallet_ledger',[\s\S]*'invite_payouts'/,
  )
  assert.match(source, /RELEASE_SCHEMA_PRE_MIGRATION_BACKUP === '1'/)
  assert.match(source, /A7MC_SCHEMA_POST_MIGRATION_BACKUP === '1'/)
  assert.match(
    source,
    /'a7mc_signing_keys',[\s\S]*'a7mc_releases',[\s\S]*'a7mc_devices',[\s\S]*'a7mc_sessions',[\s\S]*'a7mc_device_audit'/,
  )
  assert.doesNotMatch(source, /new Set\(/)
  assert.doesNotMatch(source, /rows\.push\(/)
  assert.match(source, /await write_private_json\(resolve\(staging_dir, 'manifest\.json'\)/)
  assert.match(source, /await rename\(staging_dir, snapshot_dir\)/)
  assert.ok(source.indexOf("'referral_payouts'") > source.indexOf("'payments'"))
  assert.ok(source.indexOf("'manifest.json'") < source.indexOf('await rename(staging_dir, snapshot_dir)'))
})
