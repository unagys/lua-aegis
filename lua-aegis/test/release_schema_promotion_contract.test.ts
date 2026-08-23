import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { spawnSync }                  from 'node:child_process'
import { createHash }                 from 'node:crypto'
import { readFileSync }               from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir }                     from 'node:os'
import { dirname, resolve }           from 'node:path'
import { fileURLToPath }              from 'node:url'
import {
  __release_schema_ledger,
  apply_release_schema,
  connect_release_schema_database,
  release_schema_pooler_role,
  release_schema_tls_config,
  release_schema_ledger_versions,
  release_schema_state,
  verify_release_schema_backup,
  verify_backup_relation_file,
  verify_release_schema_ledger_rows,
  verify_release_schema_source,
  verify_release_schema_sources,
} from '../scripts/db_migrate_release_schema_20260813.mjs'
import { canonical_json } from '../scripts/db_backup_core.mjs'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')
const __repo     = resolve(__root, '..')
const __content_hash  = createHash('sha256').update('[]').digest('hex')
const __identity_hash = createHash('sha256').update('').digest('hex')
const __project_ref   = 'abcdefghijklmnopqrst'
const __source_hash   = createHash('sha256')
  .update(`https://${__project_ref}.supabase.co`)
  .digest('hex')

function direct_schema_hash(relations: Array<Record<string, unknown>>): string {

  const schema = relations.map(relation => ({
    name               : relation.name,
    columns            : relation.columns,
    column_types       : relation.column_types,
    primary_key        : relation.primary_key,
    order_by           : relation.order_by,
    bigint_columns     : relation.bigint_columns,
    cutoff_column      : relation.cutoff_column,
    has_unique_identity: relation.has_unique_identity,
  }))
  return createHash('sha256').update(canonical_json(schema)).digest('hex')

}

function database_fixture(session_user: string, current_user = 'postgres', fail_set_role = false) {

  const __events = [] as string[]
  const __client = {
    async connect() {

      __events.push('connect')

    },
    async query(sql: string) {

      __events.push(sql)
      if (sql === 'SET ROLE postgres') {
        if (fail_set_role) throw new Error('fixture SET ROLE failure')
        return { rows: [] }
      }
      if (sql === 'SELECT session_user::text AS session_user, current_user::text AS current_user') {
        return { rows: [{ session_user, current_user }] }
      }
      throw new Error(`query ran before database identity proof: ${sql}`)

    },
    async end() {

      __events.push('end')

    },
  }
  return { client: __client, events: __events }

}

test('migration connections decode only a canonical terminal pooler role suffix', () => {

  assert.equal(
    release_schema_pooler_role(
      `postgresql://postgres.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
      __project_ref,
    ),
    'postgres',
  )
  assert.equal(
    release_schema_pooler_role(
      `postgresql://a7mc_migration_once.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
      __project_ref,
    ),
    'a7mc_migration_once',
  )
  for (const __url of [
    `postgresql://postgres:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://Postgres.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://nested.role.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://postgres.${__project_ref}.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
    `postgresql://postgres.${__project_ref}:fixture@database.invalid:5432/postgres`,
  ]) {
    assert.throws(
      () => release_schema_pooler_role(__url, __project_ref),
      /EXPECTED_PROJECT_REF|noncanonical pooler role/,
    )
  }

})

test('migration connections pin the exact Supabase CA with hostname verification', async () => {

  const __host     = 'aws-0-ap-southeast-1.pooler.supabase.com'
  const __url      = `postgresql://postgres.${__project_ref}:fixture@${__host}:5432/postgres`
  const __ca_path  = resolve(__repo, 'deploy/certs/supabase_prod_ca_2021.crt')
  const __expected = '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7'
  const __config   = release_schema_tls_config(__url)
  assert.equal(createHash('sha256').update(readFileSync(__ca_path)).digest('hex'), __expected)
  assert.equal(createHash('sha256').update(__config.ca).digest('hex'), __expected)
  assert.equal(__config.rejectUnauthorized, true)
  assert.equal(__config.servername, __host)
  assert.equal(typeof __config.checkServerIdentity, 'function')
  const __certificate = { subjectaltname: 'DNS:*.pooler.supabase.com' }
  assert.equal(__config.checkServerIdentity(__host, __certificate as never), undefined)
  assert.match(
    String(__config.checkServerIdentity('database.invalid', __certificate as never)?.message),
    /Hostname\/IP does not match certificate/,
  )
  for (const __name of ['sslcert', 'sslkey', 'sslrootcert', 'sslmode']) {
    assert.throws(
      () => release_schema_tls_config(`${__url}?${__name}=require`),
      /forbidden TLS override/,
    )
  }

})

test('migration connections reject a missing or tampered pinned CA before connect', async () => {

  const __url       = `postgresql://postgres.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  const __directory = await mkdtemp(resolve(tmpdir(), 'release-schema-ca-'))
  const __ca_path   = resolve(__directory, 'supabase.crt')
  assert.throws(() => release_schema_tls_config(__url, __ca_path), /CA is missing/)
  await writeFile(__ca_path, '-----BEGIN CERTIFICATE-----\ntampered\n-----END CERTIFICATE-----\n', { mode: 0o600 })
  assert.throws(() => release_schema_tls_config(__url, __ca_path), /CA hash mismatch/)
  await rm(__directory, { force: true, recursive: true })

})

test('migration connections prove ordinary postgres before any catalog query', async () => {

  const __url     = `postgresql://postgres.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  const __fixture = database_fixture('postgres')
  const __client  = await connect_release_schema_database(__url, __project_ref, (url: string) => {

    assert.equal(url, __url)
    return __fixture.client

  })
  assert.equal(__client, __fixture.client)
  assert.deepEqual(__fixture.events, [
    'connect',
    'SET ROLE postgres',
    'SELECT session_user::text AS session_user, current_user::text AS current_user',
  ])

})

test('migration connections prove a temporary NOINHERIT login after SET ROLE', async () => {

  const __role    = 'a7mc_migration_once'
  const __url     = `postgresql://${__role}.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  const __fixture = database_fixture(__role)
  await connect_release_schema_database(__url, __project_ref, () => __fixture.client)
  assert.deepEqual(__fixture.events, [
    'connect',
    'SET ROLE postgres',
    'SELECT session_user::text AS session_user, current_user::text AS current_user',
  ])

})

test('migration connections stop and close when SET ROLE fails', async () => {

  const __url     = `postgresql://postgres.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  const __fixture = database_fixture('postgres', 'postgres', true)
  await assert.rejects(
    connect_release_schema_database(__url, __project_ref, () => __fixture.client),
    /fixture SET ROLE failure/,
  )
  assert.deepEqual(__fixture.events, ['connect', 'SET ROLE postgres', 'end'])

})

test('migration connections reject identity mismatch before any migration query', async () => {

  const __url = `postgresql://a7mc_migration_once.${__project_ref}:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
  for (const [__session_user, __current_user] of [
    ['wrong_login', 'postgres'],
    ['a7mc_migration_once', 'wrong_role'],
  ]) {
    const __fixture = database_fixture(__session_user, __current_user)
    await assert.rejects(
      connect_release_schema_database(__url, __project_ref, () => __fixture.client),
      /database role identity proof failed/,
    )
    assert.deepEqual(__fixture.events, [
      'connect',
      'SET ROLE postgres',
      'SELECT session_user::text AS session_user, current_user::text AS current_user',
      'end',
    ])
  }

})

async function source(path: string): Promise<string> {

  return readFile(resolve(__repo, path), 'utf8')

}

const __backup_relations = [
  'auth_nonces',
  'audit_logs',
  'invite_reward_configs',
  'invite_wallets',
  'invite_wallet_ledger',
  'invite_payouts',
]

function backup_manifest(
  completed_at: string,
  relation_names = __backup_relations,
  direct = false,
) {

  const names     = direct ? [...relation_names].sort((left, right) => left.localeCompare(right)) : relation_names
  const relations = names.map(name => ({
    name,
    exact_count     : 0,
    downloaded_count: 0,
    content_sha256  : __content_hash,
    identity_sha256 : __identity_hash,
    ...(direct ? {
      pagination   : 'postgres_cursor',
      columns      : ['id'],
      column_types : ['uuid'],
      primary_key  : ['id'],
      order_by     : ['id'],
      bigint_columns: [],
      has_unique_identity: true,
      cutoff_column: null,
      cutoff_at    : null,
      page_count   : 0,
      page_size    : 1000,
      verification_pages: 0,
      stabilization_attempt: 1,
      completed_at,
    } : {}),
  }))
  return {
    format_version: direct ? 3 : 2,
    source        : direct ? 'supabase_postgres_repeatable_read' : 'supabase_service_role_rest',
    consistency   : direct ? 'database_repeatable_read' : 'identity_stable_per_relation_at_cutoff',
    transaction_snapshot: direct,
    project_ref   : __project_ref,
    source_url_sha256: __source_hash,
    ...(direct ? {
      started_at  : new Date(Date.parse(completed_at) - 1000).toISOString(),
      page_size   : 1000,
      schema_sha256: direct_schema_hash(relations),
    } : {}),
    completed_at,
    ...(direct ? { relation_count: relations.length, row_count: 0 } : {}),
    relations,
  }

}

async function write_backup_files(snapshot: string): Promise<void> {

  for (const __name of __backup_relations) {
    await writeFile(resolve(snapshot, `${__name}.json`), '[]', { mode: 0o600 })
    await chmod(resolve(snapshot, `${__name}.json`), 0o600)
  }

}

type migration_state = 'applied' | 'drift' | 'missing'

function migration_fixture(initial: Record<number, migration_state>, fail_version?: number) {

  const state     = new Map(Object.entries(initial).map(([version, value]) => [Number(version), value]))
  const events    = [] as string[]
  const snapshots = [] as Array<Map<number, migration_state>>
  const client    = {
    async query(sql: string) {

      const normalized = sql.trim().replace(/\s+/g, ' ')
      events.push(normalized)
      if (normalized.startsWith('select pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
      if (normalized === 'begin') snapshots.push(new Map(state))
      if (normalized === 'rollback') {
        const snapshot = snapshots.pop()
        if (snapshot) {
          state.clear()
          for (const [version, value] of snapshot) state.set(version, value)
        }
      }
      if (normalized === 'commit') snapshots.pop()
      return { rows: [] }

    },
  }
  const operations = {
    migrations: __release_schema_ledger,
    log       : () => {},
    verify_guard: async () => { events.push('verify-guard') },
    get_versions: async (_client: object, count: number) => (
      Array.from({ length: count }, (_, index) => `2026082304000${index}`)
    ),
    get_state : async (_client: object, migration: { version: number }) => ({
      state : state.get(migration.version) ?? 'missing',
      ledger: null,
    }),
    apply_sql: async (_client: object, migration: { version: number }) => {

      events.push(`sql:${migration.version}`)
      if (migration.version === fail_version) throw new Error(`fixture sql failure ${migration.version}`)
      state.set(migration.version, 'drift')

    },
    verify: async (_client: object, migration: { version: number }, verify_ledger: boolean) => {

      events.push(`verify:${migration.version}:${verify_ledger}`)
      const value = state.get(migration.version)
      if (verify_ledger && value !== 'applied') throw new Error(`fixture ledger missing ${migration.version}`)
      if (!verify_ledger && value !== 'drift') throw new Error(`fixture object missing ${migration.version}`)

    },
    record: async (_client: object, migration: { version: number }, version: string) => {

      events.push(`record:${migration.version}:${version}`)
      state.set(migration.version, 'applied')

    },
    final_check: async () => {

      events.push('final-check')
      assert.deepEqual(
        __release_schema_ledger.map(migration => state.get(migration.version)),
        ['applied', 'applied', 'applied', 'applied', 'applied'],
      )

    },
  }
  return { client, events, operations, state }

}

test('release schema ledger is contiguous and pins migrations 142-146', () => {

  assert.deepEqual(
    __release_schema_ledger.map(migration => migration.file),
    [
      '142_invite_cash_currency.sql',
      '143_auth_nonce_uses.sql',
      '144_session_terminal_receipts.sql',
      '145_v9_active_session_policy_v2.sql',
      '146_session_terminal_receipts_purge_cron.sql',
    ],
  )
  assert.doesNotThrow(() => verify_release_schema_sources())

  const migration = __release_schema_ledger[1]
  const sql       = require_source(migration.file)
  assert.throws(
    () => verify_release_schema_source(migration, `${sql}\n-- drift`),
    /does not match its release ledger SHA-256/,
  )

})

function require_source(file: string): string {

  return readFileSync(resolve(__root, 'core/database/migrations', file), 'utf8')

}

function ledger_fixture_rows(count = __release_schema_ledger.length) {

  const versions = __release_schema_ledger.map((migration, index) => (
    migration.applied_version ?? `2026082304000${index * 2}`
  ))
  const rows = __release_schema_ledger.slice(0, count).map((migration, index) => ({
    version         : versions[index],
    name            : migration.name,
    statements      : [require_source(migration.file)],
    prior_version   : index === 0 ? null : versions[index - 1],
    prior_name      : index === 0 ? null : __release_schema_ledger[index - 1].name,
    prior_statements: index === 0 ? null : [require_source(__release_schema_ledger[index - 1].file)],
  }))
  const tail = rows.at(-1)
  return rows.map(row => ({
    ...row,
    ledger_tail_version   : tail?.version ?? null,
    ledger_tail_name      : tail?.name ?? null,
    ledger_tail_statements: tail?.statements ?? null,
  }))

}

test('release schema state rejects missing or one-sided ledger history', () => {

  assert.deepEqual(release_schema_state({ state: 'missing', row: null }, 'missing'), {
    state : 'missing',
    ledger: null,
  })
  assert.equal(release_schema_state({ state: 'missing', row: null }, 'applied').state, 'drift')
  assert.equal(release_schema_state({ state: 'applied', row: {} }, 'missing').state, 'drift')
  assert.equal(release_schema_state({ state: 'drift', row: {} }, 'applied').state, 'drift')

})

test('release schema ledger rejects unknown, duplicate, and source-divergent rows', () => {

  const row = ledger_fixture_rows(1)[0]
  assert.doesNotThrow(() => verify_release_schema_ledger_rows([row]))
  assert.throws(
    () => verify_release_schema_ledger_rows([{ ...row, name: 'unexpected_release_143' }]),
    /unknown release schema ledger row/,
  )
  assert.throws(
    () => verify_release_schema_ledger_rows([row, row]),
    /duplicate release schema ledger row/,
  )
  assert.throws(
    () => verify_release_schema_ledger_rows([{ ...row, statements: [`${row.statements[0]}\n-- drift`] }]),
    /divergent release schema ledger row/,
  )

  const __ordered_rows = ledger_fixture_rows(3)
  __ordered_rows[2].version = '20260823040000'
  assert.throws(
    () => verify_release_schema_ledger_rows(__ordered_rows),
    /version order drift/,
  )
  const __malformed = ledger_fixture_rows(2)
  __malformed[1].version = 'not-a-version'
  assert.throws(
    () => verify_release_schema_ledger_rows(__malformed),
    /invalid release schema ledger version/,
  )

})

test('release schema ledger rejects hidden intervening rows and permits later migrations', () => {

  const __runner = readFileSync(
    resolve(__root, 'scripts/db_migrate_release_schema_20260813.mjs'),
    'utf8',
  )
  assert.match(__runner, /left join lateral[\s\S]*candidate\.version < target\.version[\s\S]*order by candidate\.version desc[\s\S]*limit 1/)
  assert.match(__runner, /cross join lateral[\s\S]*ledger_tail/)
  const __canonical = ledger_fixture_rows()
  assert.doesNotThrow(() => verify_release_schema_ledger_rows(__canonical))

  const __intervening = structuredClone(__canonical)
  __intervening[2].prior_version    = '20260823040003'
  __intervening[2].prior_name       = 'unrelated_intervening_migration'
  __intervening[2].prior_statements = ['select 1;']
  assert.throws(
    () => verify_release_schema_ledger_rows(__intervening),
    /immediate predecessor drift/,
  )

  const __partial = ledger_fixture_rows(2).map(row => ({
    ...row,
    ledger_tail_version   : '20260823040003',
    ledger_tail_name      : 'unrelated_intervening_migration',
    ledger_tail_statements: ['select 1;'],
  }))
  assert.throws(
    () => verify_release_schema_ledger_rows(__partial),
    /ledger tail diverges from the canonical applied prefix/,
  )

  const __later = __canonical.map(row => ({
    ...row,
    ledger_tail_version   : '20260823049999',
    ledger_tail_name      : 'later_unrelated_migration_148',
    ledger_tail_statements: ['select 1;'],
  }))
  assert.doesNotThrow(() => verify_release_schema_ledger_rows(__later))

})

test('release schema versions use database time and advance beyond the live maximum', async () => {

  const __client = {
    async query() {

      return { rows: [{ db_version: '20260823040000', max_version: '20260823040002' }] }

    },
  }
  assert.deepEqual(await release_schema_ledger_versions(__client, 3), [
    '20260823040003',
    '20260823040004',
    '20260823040005',
  ])

})

test('release schema promotes a clean 142 baseline through 146 in one transaction', async () => {

  const fixture = migration_fixture({ 142: 'applied' })
  await apply_release_schema(fixture.client, fixture.operations)
  assert.ok(fixture.events.indexOf('begin') < fixture.events.indexOf('sql:143'))
  assert.ok(fixture.events.indexOf('lock table supabase_migrations.schema_migrations in share row exclusive mode') < fixture.events.indexOf('sql:143'))
  assert.ok(fixture.events.indexOf('sql:143') < fixture.events.findIndex(event => event.startsWith('record:143:')))
  assert.ok(fixture.events.findIndex(event => event.startsWith('record:146:')) < fixture.events.indexOf('commit'))
  assert.equal(fixture.events.filter(event => event === 'verify-guard').length, 2)
  assert.ok(fixture.events.indexOf('commit') < fixture.events.indexOf('final-check'))
  assert.equal(fixture.events.includes('rollback'), false)

})

test('release schema resumes only the missing suffix after migrations 143-145', async () => {

  const fixture = migration_fixture({
    142: 'applied',
    143: 'applied',
    144: 'applied',
    145: 'applied',
  })
  await apply_release_schema(fixture.client, fixture.operations)
  assert.deepEqual(fixture.events.filter(event => event.startsWith('sql:')), ['sql:146'])
  assert.deepEqual(
    fixture.events.filter(event => event.startsWith('record:')).map(event => event.split(':')[1]),
    ['146'],
  )

})

test('release schema rolls back SQL and ledger state on a migration failure', async () => {

  const fixture = migration_fixture({ 142: 'applied' }, 145)
  await assert.rejects(
    apply_release_schema(fixture.client, fixture.operations),
    /fixture sql failure 145/,
  )
  assert.equal(fixture.events.includes('commit'), false)
  assert.equal(fixture.events.includes('rollback'), true)
  assert.equal(fixture.events.at(-1)?.startsWith('select pg_advisory_unlock'), true)
  assert.deepEqual(
    __release_schema_ledger.map(migration => fixture.state.get(migration.version) ?? 'missing'),
    ['applied', 'missing', 'missing', 'missing', 'missing'],
  )

})

test('release schema rolls back when the final locked ledger readback drifts', async () => {

  const fixture = migration_fixture({ 142: 'applied' })
  let guards = 0
  fixture.operations.verify_guard = async () => {

    guards++
    fixture.events.push('verify-guard')
    if (guards === 2) throw new Error('fixture final ledger drift')

  }
  await assert.rejects(
    apply_release_schema(fixture.client, fixture.operations),
    /fixture final ledger drift/,
  )
  assert.equal(fixture.events.includes('commit'), false)
  assert.equal(fixture.events.includes('rollback'), true)
  assert.deepEqual(
    __release_schema_ledger.map(migration => fixture.state.get(migration.version) ?? 'missing'),
    ['applied', 'missing', 'missing', 'missing', 'missing'],
  )

})

test('release schema apply accepts only a recent verified baseline backup', async () => {

  const root     = await mkdtemp(resolve(tmpdir(), 'release-schema-backup-'))
  const snapshot = resolve(root, 'snapshot_fixture')
  await mkdir(snapshot, { mode: 0o700 })
  const now = Date.now()
  try {
    await write_backup_files(snapshot)
    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now).toISOString())),
      { mode: 0o600 },
    )
    await chmod(resolve(snapshot, 'manifest.json'), 0o600)
    assert.doesNotThrow(() => verify_release_schema_backup(snapshot, now, __project_ref))
    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now).toISOString(), __backup_relations, true)),
    )
    assert.doesNotThrow(() => verify_release_schema_backup(snapshot, now, __project_ref))
    const drifted_direct = backup_manifest(new Date(now).toISOString(), __backup_relations, true)
    drifted_direct.relations[0].pagination = 'offset'
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(drifted_direct))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /metadata drift/)
    const complete_direct = backup_manifest(
      new Date(now).toISOString(),
      [...__backup_relations, 'session_terminal_receipts'],
      true,
    )
    await writeFile(resolve(snapshot, 'session_terminal_receipts.json'), '[]', { mode: 0o600 })
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(complete_direct))
    assert.doesNotThrow(() => verify_release_schema_backup(snapshot, now, __project_ref))
    const omitted_direct = backup_manifest(new Date(now).toISOString(), __backup_relations, true)
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(omitted_direct))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /file set drift/)
    const malformed_extra = structuredClone(complete_direct)
    malformed_extra.relations.at(-1)!.column_types = []
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(malformed_extra))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /metadata drift/)
    const reordered_direct = structuredClone(complete_direct)
    reordered_direct.relations.reverse()
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(reordered_direct))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /metadata drift/)
    const schema_drift = structuredClone(complete_direct)
    schema_drift.relations.at(-1)!.column_types = ['text']
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(schema_drift))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /schema hash drift/)
    const two_column_direct = structuredClone(complete_direct)
    const two_column_relation = two_column_direct.relations.at(-1)!
    two_column_relation.columns      = ['id', 'created_at']
    two_column_relation.column_types = ['uuid', 'timestamp with time zone']
    two_column_direct.schema_sha256   = direct_schema_hash(two_column_direct.relations)
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(two_column_direct))
    assert.doesNotThrow(() => verify_release_schema_backup(snapshot, now, __project_ref))
    const column_order_drift    = structuredClone(two_column_direct)
    const column_order_relation = column_order_drift.relations.at(-1)
    assert.ok(column_order_relation?.columns)
    column_order_relation.columns.reverse()
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(column_order_drift))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /schema hash drift/)
    const manifest_drift = structuredClone(complete_direct)
    manifest_drift.schema_sha256 = 'f'.repeat(64)
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(manifest_drift))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /schema hash drift/)
    const unexpected_metadata = structuredClone(complete_direct)
    Object.assign(unexpected_metadata.relations.at(-1)!, { nullable_columns: [] })
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(unexpected_metadata))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /metadata drift/)
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(complete_direct))
    await writeFile(resolve(snapshot, 'session_terminal_receipts.json'), '[{}]')
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /content hash drift/)
    await writeFile(resolve(snapshot, 'session_terminal_receipts.json'), '[]')
    const duplicate_direct = structuredClone(complete_direct)
    duplicate_direct.relations.at(-1)!.name = __backup_relations[0]
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(duplicate_direct))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /metadata drift/)
    const relation_count_drift = structuredClone(complete_direct)
    relation_count_drift.relation_count = (relation_count_drift.relation_count ?? 0) - 1
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(relation_count_drift))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /relation count drift/)
    const row_count_drift = structuredClone(complete_direct)
    row_count_drift.row_count = (row_count_drift.row_count ?? 0) + 1
    await writeFile(resolve(snapshot, 'manifest.json'), JSON.stringify(row_count_drift))
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /relation count drift/)
    await rm(resolve(snapshot, 'session_terminal_receipts.json'))
    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now).toISOString())),
    )
    assert.throws(
      () => verify_release_schema_backup(snapshot, now, 'zyxwvutsrqponmlkjihg'),
      /project identity mismatch/,
    )

    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now).toISOString(), ['auth_nonces'])),
    )
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /missing audit_logs/)

    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now - 7 * 60 * 60 * 1000).toISOString())),
    )
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /stale/)

    await chmod(resolve(snapshot, 'manifest.json'), 0o644)
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /permissions or file types are unsafe/)
    await chmod(resolve(snapshot, 'manifest.json'), 0o600)
    await writeFile(
      resolve(snapshot, 'manifest.json'),
      JSON.stringify(backup_manifest(new Date(now).toISOString())),
    )
    await writeFile(resolve(snapshot, 'auth_nonces.json'), '[{}]')
    assert.throws(() => verify_release_schema_backup(snapshot, now, __project_ref), /content hash drift/)
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('release schema streams relation verification and rejects malformed row framing', async () => {

  const root = await mkdtemp(resolve(tmpdir(), 'release-schema-stream-'))
  try {
    const valid_path = resolve(root, 'valid.json')
    const valid      = `[${Array.from({ length: 20000 }, (_, index) => `{"id":${index},"text":"[,{}]"}`).join(',')}]`
    await writeFile(valid_path, valid, { mode: 0o600 })
    await chmod(valid_path, 0o600)
    assert.doesNotThrow(() => verify_backup_relation_file(valid_path, {
      name            : 'audit_logs',
      downloaded_count: 20000,
      content_sha256  : createHash('sha256').update(valid).digest('hex'),
    }))

    for (const [name, value] of [
      ['trailing', '[{"id":1},]'],
      ['scalar', '[1]'],
      ['truncated', '[{"id":1}'],
    ] as const) {
      const file = resolve(root, `${name}.json`)
      await writeFile(file, value, { mode: 0o600 })
      await chmod(file, 0o600)
      assert.throws(() => verify_backup_relation_file(file, {
        name            : 'audit_logs',
        downloaded_count: 1,
        content_sha256  : createHash('sha256').update(value).digest('hex'),
      }), /JSON drift/)
    }
  } finally {
    await rm(root, { force: true, recursive: true })
  }

})

test('deploy blocks promotion on release schema drift and detects every covered migration', async () => {

  const deploy = await source('deploy/deploy.sh')
  for (const name of [
    '130_store_banner',
    '131_invite_reversal',
    '132_loader_debug_perf_split',
    '133_affiliate_program',
    '134_affiliate_fk_indexes',
    '135_atomic_payment_refund',
    '136_affiliate_absolute_payment_limit',
    '142_invite_cash_currency',
    '143_auth_nonce_uses',
    '144_session_terminal_receipts',
    '145_v9_active_session_policy_v2',
    '146_session_terminal_receipts_purge_cron',
  ]) assert.match(deploy, new RegExp(name))

  const schema_gate = deploy.indexOf('db_migrate_release_schema_20260813.mjs --check')
  const web_build   = deploy.indexOf('NEXT_DIST_DIR=.next.new NODE_ENV=production npm run build')
  assert.ok(schema_gate >= 0)
  assert.ok(web_build > schema_gate)
  assert.doesNotMatch(deploy, /db_migrate_release_schema_20260813\.mjs --apply/)

  const runner = await source('lua-aegis/scripts/db_migrate_release_schema_20260813.mjs')
  assert.match(runner, /supabase_migrations\.schema_migrations/)
  assert.match(runner, /insert into supabase_migrations\.schema_migrations/)
  assert.match(runner, /await client\.query\('rollback'\)/)
  assert.match(runner, /SUPABASE_DB_URL/)
  assert.doesNotMatch(runner, /process\.env\.DATABASE_URL/)
  assert.match(runner, /rejectUnauthorized\s*:\s*true/)
  assert.doesNotMatch(runner, /rejectUnauthorized\s*:\s*false/)

})

test('production deployment invokes the read-only release schema gate on the VPS', async () => {

  const workflow = await source('.github/workflows/deploy.yml')
  assert.match(workflow, /bash \/srv\/lua-aegis\/deploy\/deploy\.sh/)
  assert.doesNotMatch(workflow, /db_migrate_release_schema_20260813\.mjs --apply/)

})

test('registered backend workflow promotes 143-146 before 147 with independent backups', async () => {

  const workflow = await source('.github/workflows/a7mc_backend_ci.yml')
  const backup   = await source('lua-aegis/scripts/db_backup.mjs')
  assert.doesNotMatch(workflow, /workflow_dispatch:/)
  assert.match(workflow, /environment: production/)
  assert.match(workflow, /SUPABASE_DB_URL/)
  assert.match(workflow, /RELEASE_SCHEMA_EXPECTED_PROJECT_REF/)
  assert.match(workflow, /RELEASE_SCHEMA_PRE_MIGRATION_BACKUP: '1'/)
  assert.equal(workflow.match(/A7MC_SCHEMA_PROMOTION_DIRECT_BACKUP: '1'/g)?.length, 3)
  assert.match(workflow, /RELEASE_SCHEMA_MIGRATION_APPROVED: '1'/)
  assert.match(workflow, /RELEASE_SCHEMA_BACKUP_CONFIRMED: '1'/)
  assert.match(workflow, /db_migrate_release_schema_20260813\.mjs --apply/)
  assert.match(workflow, /A7MC_SCHEMA_MIGRATION_APPROVED: '1'/)
  assert.match(workflow, /A7MC_SCHEMA_BACKUP_CONFIRMED: '1'/)
  assert.match(workflow, /db_migrate_a7mc_20260823\.mjs --apply/)
  assert.match(workflow, /Create verified post-migration backup/)
  const release_preflight = workflow.indexOf('Run release schema preflight for 143-146')
  const pre_143_backup    = workflow.indexOf('Create verified pre-143 backup')
  const release_apply     = workflow.indexOf('Apply release schema migrations 143-146')
  const a7mc_preflight    = workflow.indexOf('Run A7MC schema preflight for 147')
  const pre_147_backup    = workflow.indexOf('Create verified pre-147 backup')
  const a7mc_apply        = workflow.indexOf('Apply A7MC schema migration 147')
  const post_backup       = workflow.indexOf('Create verified post-migration backup')
  assert.ok(release_preflight >= 0)
  assert.ok(pre_143_backup > release_preflight)
  assert.ok(release_apply > pre_143_backup)
  assert.ok(a7mc_preflight > release_apply)
  assert.ok(pre_147_backup > a7mc_preflight)
  assert.ok(a7mc_apply > pre_147_backup)
  assert.ok(post_backup > a7mc_apply)
  assert.match(
    workflow.slice(release_preflight, pre_143_backup),
    /db_migrate_release_schema_20260813\.mjs --preflight/,
  )
  assert.match(
    workflow.slice(release_apply, a7mc_preflight),
    /db_migrate_release_schema_20260813\.mjs --apply[\s\S]*db_migrate_release_schema_20260813\.mjs --check/,
  )
  assert.match(
    workflow.slice(a7mc_preflight, pre_147_backup),
    /db_migrate_release_schema_20260813\.mjs --check[\s\S]*db_migrate_a7mc_20260823\.mjs --preflight/,
  )
  assert.match(
    workflow.slice(a7mc_apply, post_backup),
    /db_migrate_a7mc_20260823\.mjs --apply[\s\S]*db_migrate_a7mc_20260823\.mjs --check/,
  )
  assert.match(workflow.slice(post_backup), /A7MC_SCHEMA_POST_MIGRATION_BACKUP: '1'/)
  assert.doesNotMatch(workflow.slice(pre_147_backup, a7mc_apply), /A7MC_SCHEMA_POST_MIGRATION_BACKUP/)
  assert.match(backup, /'auth_nonces',[\s\S]*'audit_logs',[\s\S]*'session_terminal_receipts'/)
  assert.match(backup, /RELEASE_SCHEMA_PRE_MIGRATION_BACKUP === '1'/)
  assert.match(backup, /A7MC_SCHEMA_POST_MIGRATION_BACKUP === '1'/)
  assert.match(backup, /begin transaction isolation level repeatable read read only/)
  assert.match(backup, /supabase_postgres_repeatable_read/)

})

test('schema promotion requires one exact approved push SHA and keeps ordinary CI isolated', async () => {

  const workflow        = await source('.github/workflows/a7mc_backend_ci.yml')
  const verify_start    = workflow.indexOf('  verify:')
  const guard_start     = workflow.indexOf('  promotion_guard:')
  const promotion_start = workflow.indexOf('  promote_schema:')
  assert.ok(verify_start >= 0)
  assert.ok(guard_start > verify_start)
  assert.ok(promotion_start > guard_start)

  const verify    = workflow.slice(verify_start, guard_start)
  const guard     = workflow.slice(guard_start, promotion_start)
  const promotion = workflow.slice(promotion_start)
  assert.match(workflow.slice(0, verify_start), /permissions:\s+contents: read/)
  assert.doesNotMatch(workflow.slice(0, verify_start), /actions: read/)
  assert.match(verify, /persist-credentials: false/)
  assert.doesNotMatch(verify, /actions: read/)
  assert.match(guard, /github\.event_name == 'push'/)
  assert.match(guard, /github\.ref == 'refs\/heads\/codex\/a7mc-external-auth-backend'/)
  assert.match(guard, /github\.event\.head_commit\.message == 'ops: jalankan promosi schema a7mc 143-147 \[a7mc-schema-promotion\]'/)
  assert.match(guard, /environment: production[\s\S]*runs-on: ubuntu-latest/)
  assert.match(guard, /permissions:\s+actions: read/)
  assert.match(guard, /EXPECTED_HEAD_SHA: \$\{\{ vars\.A7MC_SCHEMA_PROMOTION_EXPECTED_SHA \}\}/)
  assert.match(guard, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/)
  assert.match(guard, /\[ "\$PROMOTION_ACTOR" = 'bimoraa' \]/)
  assert.match(guard, /\[ "\$PROMOTION_REF" = 'refs\/heads\/codex\/a7mc-external-auth-backend' \]/)
  assert.match(guard, /\[ "\$PROMOTION_RUN_ATTEMPT" = '1' \]/)
  assert.match(guard, /\^\[0-9a-f\]\{40\}\$/)
  assert.match(guard, /\[ "\$PROMOTION_HEAD_SHA" = "\$EXPECTED_HEAD_SHA" \]/)
  assert.match(guard, /group: a7mc-schema-promotion-guard-\$\{\{ github\.sha \}\}/)
  assert.match(guard, /actions\/workflows\/a7mc_backend_ci\.yml\/runs\?event=push&head_sha=\$EXPECTED_HEAD_SHA/)
  assert.match(guard, /select\(\.head_sha == \$expected_head_sha and \(\.id \| tostring\) != \$current_run_id\)/)
  assert.match(guard, /\[ "\$replay_count" = '0' \]/)
  assert.match(guard, /authorized=true/)
  assert.doesNotMatch(guard, /secrets\.|self-hosted|--apply|SUPABASE_DB_URL/)
  assert.match(promotion, /needs: \[verify, promotion_guard\]/)
  assert.match(promotion, /needs\.promotion_guard\.outputs\.authorized == 'true'/)
  assert.match(promotion, /EXPECTED_HEAD_SHA: \$\{\{ needs\.promotion_guard\.outputs\.bound_sha \}\}/)
  assert.match(promotion, /group: production-schema-promotion/)
  assert.match(promotion, /cancel-in-progress: false/)
  assert.match(promotion, /reviewed_sha.*EXPECTED_HEAD_SHA/)
  assert.match(promotion, /checked_out_sha.*EXPECTED_HEAD_SHA/)
  const env_load  = promotion.indexOf('Load only the required migration environment')
  const preflight = promotion.indexOf('Run release schema preflight for 143-146')
  assert.ok(env_load >= 0)
  assert.ok(preflight > env_load)
  assert.doesNotMatch(promotion.slice(0, env_load), /secrets\.|SUPABASE_DB_URL|SUPABASE_SERVICE_ROLE_KEY/)
  assert.doesNotMatch(promotion.slice(0, env_load), /node scripts\/|node --import|npm run|npm audit/)
  assert.match(verify, /db_migrate_release_schema_20260813\.mjs --source-check/)
  assert.match(verify, /db_migrate_a7mc_20260823\.mjs --source-check/)
  assert.match(promotion.slice(env_load, preflight), /NEXT_PUBLIC_SUPABASE_URL/)
  assert.match(promotion.slice(env_load, preflight), /SUPABASE_SERVICE_ROLE_KEY/)
  assert.match(promotion.slice(env_load, preflight), /SUPABASE_DB_URL/)
  assert.match(promotion.slice(env_load, preflight), /RELEASE_SCHEMA_EXPECTED_PROJECT_REF/)
  assert.doesNotMatch(promotion, /cp "\$env_source"|env_target=|--env-file/)
  assert.doesNotMatch(verify, /secrets\.|self-hosted|--apply|SUPABASE_DB_URL/)
  assert.doesNotMatch(verify, /A7MC_SCHEMA_PROMOTION_DIRECT_BACKUP/)
  assert.equal(
    workflow.match(/ops: jalankan promosi schema a7mc 143-147 \[a7mc-schema-promotion\]/g)?.length,
    3,
  )

})

test('schema promotion accepts only supported Supabase server key forms', async () => {

  const workflow        = await source('.github/workflows/a7mc_backend_ci.yml')
  const validator_start = workflow.indexOf('          decode_base64url() {')
  const validator_end   = workflow.indexOf('\n\n          public_url=', validator_start)
  assert.ok(validator_start >= 0)
  assert.ok(validator_end > validator_start)
  const validator = workflow
    .slice(validator_start, validator_end)
    .replace(/^          /gm, '')
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const jwt = (role: string, alg = 'HS256') => [
    encode({ alg, typ: 'JWT' }),
    encode({ role, iss: 'supabase' }),
    's'.repeat(43),
  ].join('.')
  const validate = (value: string) => spawnSync(
    '/bin/bash',
    ['-c', `${validator}\nvalidate_service_role "$SERVICE_ROLE_VALUE"`],
    {
      encoding: 'utf8',
      env     : { ...process.env, SERVICE_ROLE_VALUE: value },
    },
  )

  for (const value of [
    jwt('service_role'),
    `sb_secret_${'a'.repeat(24)}`,
    `sb_secret_${'A0_-'.repeat(32)}`,
  ]) {
    assert.equal(validate(value).status, 0)
  }
  for (const value of [
    '',
    jwt('anon'),
    jwt('service_role', 'none'),
    `sb_publishable_${'a'.repeat(32)}`,
    `sb_secret_${'a'.repeat(23)}`,
    `sb_secret_${'a'.repeat(129)}`,
    `sb_secret_${'a'.repeat(24)}!`,
    ` sb_secret_${'a'.repeat(32)}`,
    `sb_secret_${'a'.repeat(32)} `,
    `sb_secret_${'a'.repeat(16)}\t${'a'.repeat(16)}`,
    `sb_secret_${'a'.repeat(16)}\n${'a'.repeat(16)}`,
  ]) {
    const result = validate(value)
    assert.notEqual(result.status, 0)
    if (value) assert.equal(`${result.stdout}${result.stderr}`.includes(value), false)
  }

})

test('schema promotion rejects missing, empty, and duplicate runtime keys', async () => {

  const workflow   = await source('.github/workflows/a7mc_backend_ci.yml')
  const read_start = workflow.indexOf('          read_env_value() {')
  const read_end   = workflow.indexOf('\n\n          decode_base64url()', read_start)
  assert.ok(read_start >= 0)
  assert.ok(read_end > read_start)
  const reader = workflow
    .slice(read_start, read_end)
    .replace(/^          /gm, '')
  const read_value = async (contents: string) => {

    const directory = await mkdtemp(resolve(tmpdir(), 'a7mc-env-validator-'))
    const path      = resolve(directory, '.env')
    await writeFile(path, contents, { mode: 0o600 })
    const result = spawnSync(
      '/bin/bash',
      ['-c', `${reader}\nenv_source="$ENV_SOURCE"\nread_env_value SUPABASE_SERVICE_ROLE_KEY >/dev/null`],
      {
        encoding: 'utf8',
        env     : { ...process.env, ENV_SOURCE: path },
      },
    )
    await rm(directory, { force: true, recursive: true })
    return result

  }

  assert.notEqual((await read_value('NEXT_PUBLIC_SUPABASE_URL=https://example.invalid\n')).status, 0)
  assert.notEqual((await read_value('SUPABASE_SERVICE_ROLE_KEY=\n')).status, 0)
  assert.notEqual((await read_value([
    `SUPABASE_SERVICE_ROLE_KEY=sb_secret_${'a'.repeat(32)}`,
    `SUPABASE_SERVICE_ROLE_KEY=sb_secret_${'b'.repeat(32)}`,
    '',
  ].join('\n'))).status, 0)

})

test('A7MC backend CI builds only with explicit non-production fixture inputs', async () => {

  const workflow = await source('.github/workflows/a7mc_backend_ci.yml')
  const verify   = workflow.slice(workflow.indexOf('  verify:'), workflow.indexOf('  promotion_guard:'))
  assert.match(verify, /CI_FIXTURE_ONLY: '1'/)
  assert.match(verify, /NEXT_PUBLIC_SUPABASE_URL: https:\/\/abcdefghijklmnopqrst\.supabase\.co/)
  assert.match(verify, /BOT_API_SHARED_SECRET: ci-fixture-/)
  assert.doesNotMatch(verify, /\$\{\{\s*secrets\./)

})

test('release schema runbook keeps rollback destructive-free and requires restore evidence', async () => {

  const runbook = await source('deploy/RELEASE_SCHEMA_142_146.md')
  const env_example = await source('lua-aegis/.env.example')
  assert.match(runbook, /isolated restore drill/)
  assert.match(runbook, /npm run db:backup.*RELEASE_SCHEMA_EXPECTED_PROJECT_REF/s)
  assert.match(env_example, /RELEASE_SCHEMA_EXPECTED_PROJECT_REF=<project-ref>/)
  assert.match(runbook, /Do not run a destructive down migration/)
  assert.match(runbook, /roll back the application release while leaving the additive schema in place/)

})
