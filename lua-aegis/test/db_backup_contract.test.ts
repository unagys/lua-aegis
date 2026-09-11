import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { spawn }                 from 'node:child_process'
import { createHash }            from 'node:crypto'
import { once }                  from 'node:events'
import { createServer }          from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir }                from 'node:os'
import { fileURLToPath }         from 'node:url'
import { dirname, join, resolve } from 'node:path'
import * as backup_core          from '../scripts/db_backup_core.mjs'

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
  'activity',
  'analytics',
  'execution_receipts',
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

const __composite_primary_keys: Record<string, string[]> = {
  analytics                    : ['project_id', 'day'],
  analytics_monthly            : ['project_id', 'year_month'],
  execution_generation_counters: ['reset_id', 'entity_type', 'entity_id'],
  execution_receipts           : ['script_id', 'execution_key'],
  invite_wallets               : ['project_id', 'owner_discord_id'],
  reward_analytics_daily       : ['reward_id', 'date'],
  store_gateways               : ['account_id', 'gateway'],
  workspace_invitation_projects: ['invitation_id', 'project_id'],
  workspace_membership_projects: ['membership_id', 'project_id'],
}

type fixture_mode = 'stable' | 'mismatch_once' | 'mismatch_always' | 'duplicate_always'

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
  column_contracts    : [
    { name: 'created_at', native_type: 'timestamp with time zone', not_null: false },
    { name: 'id', native_type: 'bigint', not_null: false },
  ],
  primary_key         : ['id'],
  order_by             : ['id'],
  bigint_columns      : ['id'],
  cutoff_column       : 'created_at',
  has_unique_identity : true,
}

async function run_cli_fixture(mode: fixture_mode): Promise<fixture_result> {

  const script_id     = '10000000-0000-4000-8000-000000000001'
  const activity_rows = Array.from({ length: 1001 }, (_, index) => ({
    id        : index + 1,
    created_at: '2026-08-01T00:00:00.000Z',
  }))
  const rows_by_relation: Record<string, Array<Record<string, unknown>>> = Object.fromEntries(
    __required_relations.map(name => [name, []]),
  )
  rows_by_relation.activity     = activity_rows
  rows_by_relation.invite_codes = [{ id: 'invite-1', created_at: 1_700_000_000_000 }]
  rows_by_relation.scripts      = [{ id: script_id }]
  rows_by_relation.execution_receipts = Array.from({ length: 1001 }, (_, index) => ({
    script_id,
    execution_key: `receipt-${String(index + 1).padStart(4, '0')}`,
  }))

  const definitions: Record<string, object> = {}
  const paths: Record<string, object>        = {}
  for (const relation_name of __required_relations) {
    const composite_key = __composite_primary_keys[relation_name]
    const properties: Record<string, object> = composite_key
      ? Object.fromEntries(composite_key.map(column_name => [
        column_name,
        { description: 'Primary key.<pk/>', format: 'text', type: 'string' },
      ]))
      : { id: { description: 'Primary key.<pk/>', format: 'text', type: 'string' } }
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
      const keyset_filter = request_url.searchParams.get('id')
      const receipt_script = request_url.searchParams.get('script_id')
      const receipt_cursor = request_url.searchParams.get('execution_key')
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
      let selected_rows   = source_rows
      if (relation_name === 'activity' && select === 'id') {
        if (!keyset_filter) activity_identity_pass++
        const mismatch = mode === 'mismatch_always'
          || (mode === 'mismatch_once' && activity_identity_pass === 1)
        if (mode === 'duplicate_always') {
          selected_rows = source_rows.map((row, index) => (
            index === 500 ? { id: 1 } : { id: row.id }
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

      if (keyset_filter?.startsWith('gt.')) {
        const cursor = Number(keyset_filter.slice(3))
        selected_rows = selected_rows.filter(row => Number(row.id) > cursor)
      }
      if (receipt_script?.startsWith('eq.')) {
        const value = receipt_script.slice(3)
        selected_rows = selected_rows.filter(row => row.script_id === value)
      }
      if (receipt_cursor?.startsWith('gt.')) {
        const value = receipt_cursor.slice(3)
        selected_rows = selected_rows.filter(row => String(row.execution_key) > value)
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
      column_contracts    : [
        { name: 'created_at', native_type: 'bigint', not_null: false },
        { name: 'id', native_type: 'uuid', not_null: false },
      ],
      primary_key         : ['id'],
      order_by             : ['id'],
      bigint_columns      : ['created_at'],
      cutoff_column       : null,
      has_unique_identity : true,
    },
    {
      name                : 'legacy_rows',
      columns             : ['id', 'note'],
      column_contracts    : [
        { name: 'id', native_type: 'uuid', not_null: false },
        { name: 'note', native_type: 'text', not_null: false },
      ],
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

test('backup pins composite primary keys to their index order', () => {
  const document = {
    definitions: {
      receipts: {
        properties: {
          execution_key: { description: 'Primary key.<pk/>', type: 'string' },
          script_id    : { description: 'Primary key.<pk/>', type: 'string' },
        },
      },
    },
    paths: { '/receipts': { get: {} } },
  }

  const [spec] = backup_core.relation_specs_from_openapi(
    document,
    {},
    { receipts: ['script_id', 'execution_key'] },
  )
  assert.deepEqual(spec.primary_key, ['script_id', 'execution_key'])
  assert.throws(
    () => backup_core.relation_specs_from_openapi(document, {}, { receipts: ['script_id', 'missing'] }),
    /primary-key override does not match OpenAPI/,
  )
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

test('backup builds a composite keyset cursor without offset pagination', () => {
  const filter = backup_core.relation_keyset_filter(
    ['script_id', 'execution_key'],
    { script_id: 'script-1', execution_key: 'key,"two"' },
  )

  assert.equal(
    filter,
    'script_id.gt."script-1",and(script_id.eq."script-1",execution_key.gt."key,\\"two\\"")',
  )
  assert.throws(
    () => backup_core.relation_keyset_filter(['id'], { id: null }),
    /unsupported primary-key value/,
  )
})

test('backup canonicalization treats prototype-looking keys as ordinary data', () => {
  const value = JSON.parse('{"__proto__":{"polluted":true},"safe":1}')
  assert.equal(backup_core.canonical_json(value), '{"__proto__":{"polluted":true},"safe":1}')
  assert.equal(({} as { polluted?: boolean }).polluted, undefined)
})

test('backup manifest is explicit about its non-transactional consistency', () => {
  const manifest = backup_core.build_manifest({
    started_at    : '2026-08-02T00:00:00.000Z',
    completed_at  : '2026-08-02T00:00:01.000Z',
    page_size     : 500,
    schema_sha256 : 'schema',
    tables        : [{ name: 'events', downloaded_count: 2 }],
  })

  assert.equal(manifest.consistency, 'identity_stable_per_relation_at_cutoff')
  assert.equal(manifest.format_version, 3)
  assert.equal(manifest.transaction_snapshot, false)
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
    const schema        = JSON.parse(await readFile(resolve(snapshot_path, 'schema.json'), 'utf8'))
    const activity      = JSON.parse(await readFile(resolve(snapshot_path, 'activity.json'), 'utf8'))
    const receipts      = JSON.parse(await readFile(resolve(snapshot_path, 'execution_receipts.json'), 'utf8'))
    const activity_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'activity')
    const receipts_meta = manifest.relations.find((relation: { name: string }) => relation.name === 'execution_receipts')
    const receipts_hash = createHash('sha256')
      .update(await readFile(resolve(snapshot_path, 'execution_receipts.json')))
      .digest('hex')
    assert.equal(manifest.relation_count, __required_relations.length)
    assert.equal(activity.length, 1001)
    assert.equal(receipts.length, 1001)
    assert.equal(activity_meta.exact_count, 1001)
    assert.equal(activity_meta.page_count, 2)
    assert.equal(activity_meta.verification_pages, 2)
    assert.equal(receipts_meta.content_sha256, receipts_hash)
    assert.equal(schema.length, __required_relations.length)
    assert.equal((await stat(snapshot_path)).mode & 0o777, 0o700)
    assert.equal((await stat(resolve(snapshot_path, 'activity.json'))).mode & 0o777, 0o600)
    assert.equal((await stat(resolve(snapshot_path, 'schema.json'))).mode & 0o777, 0o600)
    assert.ok(result.requests.some(request => request.includes('/rest/v1/activity?') && request.includes('or=')))
    assert.ok(result.requests.some(request => request.includes('/rest/v1/activity?') && request.includes('id=gt.1000')))
    assert.ok(result.requests.some(request => request.includes('/rest/v1/execution_receipts?')
      && request.includes('execution_key=gt.receipt-1000')))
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
  assert.match(source, /mode: 0o700/)
  assert.match(source, /open\(path, 'wx', 0o600\)/)
  assert.match(source, /await handle\.writeFile\(chunk, 'utf8'\)/)
  assert.match(source, /verify_relation_identity\(/)
  assert.doesNotMatch(source, /new Set\(/)
  assert.doesNotMatch(source, /rows\.push\(/)
  assert.match(source, /await write_private_json\(resolve\(staging_dir, 'manifest\.json'\)/)
  assert.match(source, /await rename\(staging_dir, snapshot_dir\)/)
  assert.ok(source.indexOf("'referral_payouts'") > source.indexOf("'payments'"))
  assert.ok(source.indexOf("'manifest.json'") < source.indexOf('await rename(staging_dir, snapshot_dir)'))
})
