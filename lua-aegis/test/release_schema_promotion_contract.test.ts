import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { createHash }                 from 'node:crypto'
import { readFileSync }               from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir }                     from 'node:os'
import { dirname, resolve }           from 'node:path'
import { fileURLToPath }              from 'node:url'
import {
  __release_schema_ledger,
  apply_release_schema,
  release_schema_ledger_versions,
  release_schema_state,
  verify_release_schema_backup,
  verify_backup_relation_file,
  verify_release_schema_ledger_rows,
  verify_release_schema_source,
  verify_release_schema_sources,
} from '../scripts/db_migrate_release_schema_20260813.mjs'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')
const __repo     = resolve(__root, '..')
const __content_hash  = createHash('sha256').update('[]').digest('hex')
const __identity_hash = createHash('sha256').update('').digest('hex')
const __project_ref   = 'abcdefghijklmnopqrst'
const __source_hash   = createHash('sha256')
  .update(`https://${__project_ref}.supabase.co`)
  .digest('hex')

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

function backup_manifest(completed_at: string, relation_names = __backup_relations) {

  return {
    format_version: 2,
    source        : 'supabase_service_role_rest',
    project_ref   : __project_ref,
    source_url_sha256: __source_hash,
    completed_at,
    relations     : relation_names.map(name => ({
      name,
      exact_count     : 0,
      downloaded_count: 0,
      content_sha256  : __content_hash,
      identity_sha256 : __identity_hash,
    })),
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

  const migration = __release_schema_ledger[0]
  const row       = {
    version   : migration.applied_version,
    name      : migration.name,
    statements: [require_source(migration.file)],
  }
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

  const __ordered_rows = __release_schema_ledger.slice(0, 3).map((item, index) => ({
    version   : index === 0 ? item.applied_version : `20260823040${index === 1 ? '200' : '100'}`,
    name      : item.name,
    statements: [require_source(item.file)],
  }))
  assert.throws(
    () => verify_release_schema_ledger_rows(__ordered_rows),
    /version order drift/,
  )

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
  assert.ok(fixture.events.indexOf('sql:143') < fixture.events.findIndex(event => event.startsWith('record:143:')))
  assert.ok(fixture.events.findIndex(event => event.startsWith('record:146:')) < fixture.events.indexOf('commit'))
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
  assert.match(runner, /rejectUnauthorized: true/)
  assert.doesNotMatch(runner, /rejectUnauthorized: false/)

})

test('production deployment invokes the read-only release schema gate on the VPS', async () => {

  const workflow = await source('.github/workflows/deploy.yml')
  assert.match(workflow, /bash \/srv\/lua-aegis\/deploy\/deploy\.sh/)
  assert.doesNotMatch(workflow, /db_migrate_release_schema_20260813\.mjs --apply/)

})

test('manual protected schema workflow separates 143-146 and 147 behind backups', async () => {

  const workflow = await source('.github/workflows/a7mc_schema_promotion.yml')
  const backup   = await source('lua-aegis/scripts/db_backup.mjs')
  assert.match(workflow, /environment: production/)
  assert.match(workflow, /github\.actor == 'bimoraa'/)
  assert.match(workflow, /github\.ref_name == 'codex\/a7mc-external-auth-backend'/)
  assert.match(workflow, /SUPABASE_DB_URL/)
  assert.match(workflow, /RELEASE_SCHEMA_EXPECTED_PROJECT_REF/)
  assert.match(workflow, /release-schema-143-146/)
  assert.match(workflow, /a7mc-schema-147/)
  assert.match(workflow, /RELEASE_SCHEMA_PRE_MIGRATION_BACKUP:/)
  assert.match(workflow, /RELEASE_SCHEMA_MIGRATION_APPROVED: '1'/)
  assert.match(workflow, /RELEASE_SCHEMA_BACKUP_CONFIRMED: '1'/)
  assert.match(workflow, /db_migrate_release_schema_20260813\.mjs --apply/)
  assert.match(workflow, /A7MC_SCHEMA_MIGRATION_APPROVED: '1'/)
  assert.match(workflow, /A7MC_SCHEMA_BACKUP_CONFIRMED: '1'/)
  assert.match(workflow, /db_migrate_a7mc_20260823\.mjs --apply/)
  assert.match(workflow, /Create verified post-migration backup/)
  assert.match(backup, /'auth_nonces',[\s\S]*'audit_logs',[\s\S]*'session_terminal_receipts'/)
  assert.match(backup, /RELEASE_SCHEMA_PRE_MIGRATION_BACKUP === '1'/)

})

test('A7MC backend CI builds only with explicit non-production fixture inputs', async () => {

  const workflow = await source('.github/workflows/a7mc_backend_ci.yml')
  assert.match(workflow, /CI_FIXTURE_ONLY: '1'/)
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_URL: https:\/\/abcdefghijklmnopqrst\.supabase\.co/)
  assert.match(workflow, /BOT_API_SHARED_SECRET: ci-fixture-/)
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./)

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
