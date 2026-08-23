import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { createHash }                 from 'node:crypto'
import { readFileSync }               from 'node:fs'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir }                     from 'node:os'
import { resolve }                    from 'node:path'
import {
  a7mc_schema_ledger_version,
  apply_a7mc_schema,
  verify_a7mc_schema_backup,
  verify_a7mc_schema_ledger_rows,
  verify_a7mc_sequence_grants,
  verify_a7mc_schema_source,
}                                     from '../scripts/db_migrate_a7mc_20260823.mjs'

const __content_hash  = createHash('sha256').update('[]').digest('hex')
const __identity_hash = createHash('sha256').update('').digest('hex')
const __project_ref   = 'abcdefghijklmnopqrst'
const __source_hash   = createHash('sha256')
  .update(`https://${__project_ref}.supabase.co`)
  .digest('hex')

function backup_manifest(completed_at: string, include_receipts = true) {

  const __relations = [
    'auth_nonces',
    'audit_logs',
    'invite_reward_configs',
    'invite_wallets',
    'invite_wallet_ledger',
    'invite_payouts',
  ]
  if (include_receipts) __relations.push('session_terminal_receipts')
  return {
    format_version: 2,
    source        : 'supabase_service_role_rest',
    project_ref   : __project_ref,
    source_url_sha256: __source_hash,
    completed_at,
    relations     : __relations.map(name => ({
      name,
      exact_count     : 0,
      downloaded_count: 0,
      content_sha256  : __content_hash,
      identity_sha256 : __identity_hash,
    })),
  }

}

function migration_fixture(initial: 'applied' | 'drift' | 'missing', fail: 'apply' | 'base' | null = null) {

  let __state = initial
  const __events = [] as string[]
  const __snapshots = [] as Array<'applied' | 'drift' | 'missing'>
  const __client = {
    async query(sql: string) {

      const __normalized = sql.trim().replace(/\s+/g, ' ')
      __events.push(__normalized)
      if (__normalized.startsWith('select pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
      if (__normalized === 'begin') __snapshots.push(__state)
      if (__normalized === 'rollback') __state = __snapshots.pop() ?? __state
      if (__normalized === 'commit') __snapshots.pop()
      return { rows: [] }

    },
  }
  const __operations = {
    now        : () => Date.parse('2026-08-23T04:30:00.000Z'),
    verify_base: async () => {

      __events.push('verify-base')
      if (fail === 'base') throw new Error('fixture base failure')

    },
    get_state: async () => ({ state: __state, row: null }),
    apply_sql: async () => {

      __events.push('apply-sql')
      if (fail === 'apply') throw new Error('fixture apply failure')
      __state = 'drift'

    },
    verify: async (_client: object, verify_ledger: boolean) => {

      __events.push(`verify:${verify_ledger}`)
      if (verify_ledger && __state !== 'applied') throw new Error('fixture ledger missing')
      if (!verify_ledger && __state !== 'drift') throw new Error('fixture objects missing')

    },
    record: async () => {

      __events.push('record-ledger')
      __state = 'applied'

    },
    final_check: async () => {

      __events.push('final-check')
      assert.equal(__state, 'applied')

    },
  }
  return {
    client    : __client,
    events    : __events,
    operations: __operations,
    state     : () => __state,
  }

}

test('migration 147 source and ledger identity are pinned', () => {

  assert.doesNotThrow(() => verify_a7mc_schema_source())
  assert.throws(() => verify_a7mc_schema_source('-- drift'), /pinned SHA-256/)
  const __prior_sql = readFileSync(
    new URL('../core/database/migrations/146_session_terminal_receipts_purge_cron.sql', import.meta.url),
    'utf8',
  )
  const __missing = {
    version                : null,
    name                   : null,
    statements             : null,
    idempotency_key        : null,
    prior_version          : null,
    prior_name             : null,
    prior_statements       : null,
    ledger_tail_version    : '20260823043004',
    ledger_tail_name       : 'session_terminal_receipts_purge_cron_146',
    ledger_tail_statements : [__prior_sql],
  }
  assert.equal(verify_a7mc_schema_ledger_rows([__missing]), 'missing')
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([]),
    /missing A7MC schema ledger evidence/,
  )
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([__missing, __missing]),
    /invalid missing A7MC schema ledger evidence/,
  )
  for (const [__field, __value] of [
    ['version', '20260823043005'],
    ['statements', ['-- target']],
    ['idempotency_key', 'target'],
    ['prior_version', '20260823043004'],
    ['prior_name', 'session_terminal_receipts_purge_cron_146'],
    ['prior_statements', [__prior_sql]],
  ] as const) {
    assert.throws(
      () => verify_a7mc_schema_ledger_rows([{ ...__missing, [__field]: __value }]),
      /invalid missing A7MC schema ledger evidence/,
    )
  }
  for (const __drift of [
    { ledger_tail_name: 'unrelated_schema_148' },
    { ledger_tail_statements: ['-- drift'] },
    { ledger_tail_version: 'not-a-version' },
  ]) {
    assert.throws(
      () => verify_a7mc_schema_ledger_rows([{ ...__missing, ...__drift }]),
      /canonical predecessor is missing/,
    )
  }
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([{ name: 'unknown_schema_147', statements: [] }]),
    /unknown A7MC schema ledger row/,
  )
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([
      { name: 'a7mc_external_auth_147', statements: [] },
      { name: 'a7mc_external_auth_147', statements: [] },
    ]),
    /duplicate A7MC schema ledger row/,
  )
  const __sql = readFileSync(
    new URL('../core/database/migrations/147_a7mc_external_auth.sql', import.meta.url),
    'utf8',
  )
  const __row = {
    version         : '20260823043005',
    prior_version   : '20260823043004',
    prior_name      : 'session_terminal_receipts_purge_cron_146',
    prior_statements: [__prior_sql],
    name            : 'a7mc_external_auth_147',
    statements      : [__sql],
  }
  assert.equal(verify_a7mc_schema_ledger_rows([__row]), 'applied')
  for (const __version of ['not-a-version', '00000000000000', '20200101000000']) {
    assert.throws(
      () => verify_a7mc_schema_ledger_rows([{ ...__row, version: __version }]),
      /ledger version|version order drift/,
    )
  }
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([{ ...__row, prior_name: 'unrelated_schema_146' }]),
    /canonical predecessor drift/,
  )
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([{ ...__row, prior_statements: ['-- drift'] }]),
    /canonical predecessor drift/,
  )
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([{ ...__row, prior_name: null, prior_statements: [] }]),
    /canonical predecessor drift/,
  )
  assert.throws(
    () => verify_a7mc_schema_ledger_rows([{ ...__row, statements: [`${__sql}\n-- drift`] }]),
    /divergent A7MC schema ledger source/,
  )
  const __runner = readFileSync(
    new URL('../scripts/db_migrate_a7mc_20260823.mjs', import.meta.url),
    'utf8',
  )
  assert.match(__runner, /left join lateral/)
  assert.match(__runner, /ledger_tail\.version as ledger_tail_version/)
  assert.match(__runner, /candidate\.version < target\.version/)
  assert.match(__runner, /order by candidate\.version desc\s+limit 1/)
  assert.doesNotMatch(__runner, /max\(previous\.version\)/)
  assert.match(__runner, /connect_release_schema_database/)
  assert.match(
    __runner,
    /return connect_release_schema_database\(url, expected_ref\)/,
  )
  const __release_runner = readFileSync(
    new URL('../scripts/db_migrate_release_schema_20260813.mjs', import.meta.url),
    'utf8',
  )
  assert.match(__release_runner, /deploy\/certs\/supabase_prod_ca_2021\.crt/)
  assert.match(__release_runner, /release_schema_tls_config\(connection_string\)/)
  assert.match(__release_runner, /rejectUnauthorized\s*:\s*true/)
  assert.match(__release_runner, /checkServerIdentity/)
  assert.doesNotMatch(__release_runner, /rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/)
  assert.doesNotMatch(__runner, /new pg\.Client|process\.env\.DATABASE_URL/)

})

test('migration 147 audit sequence ACL is exact and service-role only', () => {

  const __valid = [
    { grantee: 'postgres', privilege_type: 'SELECT', is_grantable: false, is_owner: true },
    { grantee: 'postgres', privilege_type: 'UPDATE', is_grantable: false, is_owner: true },
    { grantee: 'postgres', privilege_type: 'USAGE', is_grantable: false, is_owner: true },
    { grantee: 'service_role', privilege_type: 'SELECT', is_grantable: false, is_owner: false },
    { grantee: 'service_role', privilege_type: 'USAGE', is_grantable: false, is_owner: false },
  ]
  const __access = {
    service_usage      : true,
    service_select     : true,
    service_update     : false,
    anon_usage         : false,
    anon_select        : false,
    anon_update        : false,
    authenticated_usage: false,
    authenticated_select: false,
    authenticated_update: false,
  }
  assert.doesNotThrow(() => verify_a7mc_sequence_grants(__valid, __access))
  assert.throws(
    () => verify_a7mc_sequence_grants(
      [...__valid, {
        grantee       : 'service_role',
        privilege_type: 'UPDATE',
        is_grantable  : false,
        is_owner      : false,
      }],
      __access,
    ),
    /sequence grant drift/,
  )
  assert.throws(
    () => verify_a7mc_sequence_grants(__valid.map(row => (
      row.is_owner && row.privilege_type === 'USAGE'
        ? { ...row, is_grantable: true }
        : row
    )), __access),
    /sequence grant drift/,
  )
  for (const __grantee of ['PUBLIC', 'anon', 'authenticated']) {
    for (const __privilege of ['USAGE', 'SELECT', 'UPDATE']) {
      assert.throws(
        () => verify_a7mc_sequence_grants([...__valid, {
          grantee       : __grantee,
          privilege_type: __privilege,
          is_grantable  : false,
          is_owner      : false,
        }], __access),
        /sequence grant drift/,
      )
    }
  }
  for (const __field of [
    'anon_usage',
    'anon_select',
    'anon_update',
    'authenticated_usage',
    'authenticated_select',
    'authenticated_update',
    'service_update',
  ]) {
    assert.throws(
      () => verify_a7mc_sequence_grants(__valid, { ...__access, [__field]: true }),
      /sequence grant drift/,
    )
  }
  for (const __field of ['service_usage', 'service_select']) {
    assert.throws(
      () => verify_a7mc_sequence_grants(__valid, { ...__access, [__field]: false }),
      /sequence grant drift/,
    )
  }
  assert.throws(
    () => verify_a7mc_sequence_grants([...__valid, {
      grantee       : 'unexpected_runtime_role',
      privilege_type: 'UPDATE',
      is_grantable  : false,
      is_owner      : false,
    }], __access),
    /sequence grant drift/,
  )
  assert.throws(
    () => verify_a7mc_sequence_grants(__valid.map(row => (
      row.grantee === 'service_role' && row.privilege_type === 'USAGE'
        ? { ...row, is_grantable: true }
        : row
    )), __access),
    /sequence grant drift/,
  )

})

test('migration 147 version uses database time after the live maximum', async () => {

  const __client = {
    async query() {

      return { rows: [{ db_version: '20260823043000', max_version: '20260823043004' }] }

    },
  }
  assert.equal(await a7mc_schema_ledger_version(__client), '20260823043005')

})

test('migration 147 requires a private recent post-146 backup', async () => {

  const __root     = await mkdtemp(resolve(tmpdir(), 'a7mc-schema-backup-'))
  const __snapshot = resolve(__root, 'snapshot_fixture')
  const __manifest = resolve(__snapshot, 'manifest.json')
  const __now      = Date.now()
  await mkdir(__snapshot, { mode: 0o700 })
  try {
    for (const __name of [
      'auth_nonces',
      'audit_logs',
      'invite_reward_configs',
      'invite_wallets',
      'invite_wallet_ledger',
      'invite_payouts',
      'session_terminal_receipts',
    ]) {
      await writeFile(resolve(__snapshot, `${__name}.json`), '[]', { mode: 0o600 })
      await chmod(resolve(__snapshot, `${__name}.json`), 0o600)
    }
    await writeFile(__manifest, JSON.stringify(backup_manifest(new Date(__now).toISOString())), { mode: 0o600 })
    await chmod(__manifest, 0o600)
    assert.doesNotThrow(() => verify_a7mc_schema_backup(__snapshot, __now, __project_ref))
    await writeFile(__manifest, JSON.stringify(backup_manifest(new Date(__now).toISOString(), false)))
    assert.throws(() => verify_a7mc_schema_backup(__snapshot, __now, __project_ref), /session_terminal_receipts/)
  } finally {
    await rm(__root, { force: true, recursive: true })
  }

})

test('migration 147 records the ledger only after SQL and catalog verification', async () => {

  const __fixture = migration_fixture('missing')
  await apply_a7mc_schema(__fixture.client, __fixture.operations)
  assert.ok(__fixture.events.indexOf('lock table supabase_migrations.schema_migrations in share row exclusive mode') < __fixture.events.indexOf('verify-base'))
  assert.ok(__fixture.events.indexOf('verify-base') < __fixture.events.indexOf('apply-sql'))
  assert.ok(__fixture.events.indexOf('apply-sql') < __fixture.events.indexOf('verify:false'))
  assert.ok(__fixture.events.indexOf('verify:false') < __fixture.events.indexOf('record-ledger'))
  assert.ok(__fixture.events.indexOf('record-ledger') < __fixture.events.indexOf('verify:true'))
  assert.ok(__fixture.events.indexOf('verify:true') < __fixture.events.indexOf('commit'))
  assert.ok(__fixture.events.indexOf('commit') < __fixture.events.indexOf('final-check'))
  assert.equal(__fixture.events.includes('rollback'), false)

})

test('migration 147 is idempotent after exact ledger and catalog verification', async () => {

  const __fixture = migration_fixture('applied')
  await apply_a7mc_schema(__fixture.client, __fixture.operations)
  assert.equal(__fixture.events.includes('apply-sql'), false)
  assert.equal(__fixture.events.includes('record-ledger'), false)
  assert.equal(__fixture.events.includes('verify:true'), true)

})

test('migration 147 rolls back before ledger publication on base or SQL failure', async () => {

  for (const __failure of ['base', 'apply'] as const) {
    const __fixture = migration_fixture('missing', __failure)
    await assert.rejects(
      apply_a7mc_schema(__fixture.client, __fixture.operations),
      new RegExp(`fixture ${__failure} failure`),
    )
    assert.equal(__fixture.events.includes('commit'), false)
    assert.equal(__fixture.events.includes('rollback'), true)
    assert.equal(__fixture.events.includes('record-ledger'), false)
    assert.equal(__fixture.state(), 'missing')
  }

})

test('migration 147 rejects an unrelated live ledger tail before running SQL', async () => {

  const __fixture = migration_fixture('missing')
  __fixture.operations.get_state = async () => {

    verify_a7mc_schema_ledger_rows([{
      version                : null,
      name                   : null,
      statements             : null,
      idempotency_key        : null,
      prior_version          : null,
      prior_name             : null,
      prior_statements       : null,
      ledger_tail_version    : '20260823043005',
      ledger_tail_name       : 'unrelated_schema_148',
      ledger_tail_statements : ['-- unrelated'],
    }])
    return { state: 'missing', row: null }

  }
  await assert.rejects(
    apply_a7mc_schema(__fixture.client, __fixture.operations),
    /canonical predecessor is missing/,
  )
  assert.equal(__fixture.events.includes('apply-sql'), false)
  assert.equal(__fixture.events.includes('record-ledger'), false)
  assert.equal(__fixture.events.includes('commit'), false)
  assert.equal(__fixture.events.includes('rollback'), true)

})
