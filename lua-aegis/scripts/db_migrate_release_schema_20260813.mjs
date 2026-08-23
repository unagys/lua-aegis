#!/usr/bin/env node
// - Guards, applies, and verifies the ordered 142-146 release schema. - \\

import { createHash }         from 'node:crypto'
import fs                     from 'node:fs'
import path                   from 'node:path'
import * as tls               from 'node:tls'
import { fileURLToPath }      from 'node:url'
import next_env               from '@next/env'
import pg                     from 'pg'
import { canonical_json }     from './db_backup_core.mjs'

const __filename          = fileURLToPath(import.meta.url)
const __dirname           = path.dirname(__filename)
const __root              = path.resolve(__dirname, '..')
const __migration_root    = path.join(__root, 'core/database/migrations')
const __database_ca_path  = path.resolve(__root, '..', 'deploy/certs/supabase_prod_ca_2021.crt')
const __database_ca_hash  = '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7'
const __database_host     = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pooler\.supabase\.com$/
const __backup_max_age_ms = 6 * 60 * 60 * 1000
const __set_role_sql      = 'SET ROLE postgres'
const __identity_sql      = 'SELECT session_user::text AS session_user, current_user::text AS current_user'
const __postgres_manifest_keys = [
  'completed_at',
  'consistency',
  'format_version',
  'page_size',
  'project_ref',
  'relation_count',
  'relations',
  'row_count',
  'schema_sha256',
  'source',
  'source_url_sha256',
  'started_at',
  'transaction_snapshot',
]
const __postgres_relation_keys = [
  'bigint_columns',
  'column_types',
  'columns',
  'completed_at',
  'content_sha256',
  'cutoff_at',
  'cutoff_column',
  'downloaded_count',
  'exact_count',
  'has_unique_identity',
  'identity_sha256',
  'name',
  'order_by',
  'page_count',
  'page_size',
  'pagination',
  'primary_key',
  'stabilization_attempt',
  'verification_pages',
]

export const __release_schema_ledger = [
  {
    version        : 142,
    applied_version: '20260807141026',
    name           : 'invite_cash_currency_142',
    file           : '142_invite_cash_currency.sql',
    sha256         : 'c2b3b01c37082c0621147e1ae983546c9a49ed85f151aec2857a74385d3078f3',
    functions      : [
      ['invite_try_qualify', 'uuid, text, text, text', 'jsonb', false, 'plpgsql', 'v', 'public', '10d1af18e295f427a64bf80641b382fab0dc75016c6adb137068f19764df327b'],
      ['invite_reverse_attribution', 'uuid, text, text', 'jsonb', false, 'plpgsql', 'v', 'public', '24ad9ca1054b8817b4c646fb9be416514c22f9f5a7315950058c6d218d18a510'],
      ['invite_payout_request', 'uuid, text, bigint', 'jsonb', false, 'plpgsql', 'v', 'public', 'fac4f755ef11549a58e5906ba5c9f9f136a1509ef36e2e0c9cc2392ccb249b33'],
      ['invite_payout_settle', 'uuid, text, text', 'jsonb', false, 'plpgsql', 'v', 'public', '4c08d40ce05bfff7814794aa45874d138ea4afec62001461eb67dcfcfbc83aee'],
    ],
  },
  {
    version  : 143,
    name     : 'auth_nonce_uses_143',
    file     : '143_auth_nonce_uses.sql',
    sha256   : 'cd38c24505e020454d07f0ab9f4974613872173e18082820dc5ce6c7ba11b5f2',
    functions: [
      ['auth_nonce_consume', 'text, text, integer, integer', 'text', false, 'plpgsql', 'v', 'pg_catalog, public', '161b3f3fb97c9d75621a62711c1583e0794ea6ff327fedff83359ce6679be1f5'],
    ],
  },
  {
    version  : 144,
    name     : 'session_terminal_receipts_144',
    file     : '144_session_terminal_receipts.sql',
    sha256   : 'c0dc3bb55bd4a7436684aa64bafe869d74c3d87baa301152f39ace6031e911f2',
    functions: [
      ['session_terminal_targets_for_script', 'uuid, uuid', 'record', true, 'sql', 's', 'pg_catalog, public', '44a6f8633ba8eed1fa22a7dab77eaa52c3ce38680730e4829570465cdf3d4abb'],
      ['session_terminal_targets_for_user', 'uuid, uuid', 'record', true, 'sql', 's', 'pg_catalog, public', 'e5bb43dca62f9f3d28a0ad688fca1dea73d9a3ed61806c69f17a44f9b528e95d'],
      ['session_terminal_receipt_request', 'text, uuid, text, bigint, text, text, jsonb', 'session_terminal_receipts', true, 'plpgsql', 'v', 'pg_catalog, public', '0fc5fa9317862734fdb9f334544ac4f2637ff3b6bcdab5e1af5b1621ad3046f7'],
      ['session_terminal_receipts_request', 'jsonb, uuid, bigint, text, text, jsonb', 'session_terminal_receipts', true, 'plpgsql', 'v', 'pg_catalog, public', 'a14da44a70248a9b68a82ac75c94fd2c84677c7750a4501abb45f49cf891e085'],
      ['session_terminal_receipts_request_script_restart', 'jsonb, uuid, uuid, bigint, text, jsonb', 'session_terminal_receipts', true, 'plpgsql', 'v', 'pg_catalog, public', 'e0aacf88ef5d7c0a89ab50ed949946b327a364f03484bd5991f3820c0fb638d2'],
      ['session_terminal_receipt_confirm', 'uuid, text, text', 'session_terminal_receipts', true, 'plpgsql', 'v', 'pg_catalog, public', 'f0ab2e12228bac1100f5d72156d729b9040b7fd75238a7b67843a38bfa6e554f'],
    ],
  },
  {
    version  : 145,
    name     : 'v9_active_session_policy_v2_145',
    file     : '145_v9_active_session_policy_v2.sql',
    sha256   : '6cac93063a9927511e166905e9e29a3343e51a627fb7bf3c32c89ae3fdf6b893',
    functions: [
      ['v9_refresh_active_session_policy_v2', 'text, uuid, integer', 'record', true, 'plpgsql', 'v', 'pg_catalog, public', '09761155d9f2e945e400db1c156d4acd60b42e7843d2be2db41c6bf56debfa3d'],
    ],
  },
  {
    version  : 146,
    name     : 'session_terminal_receipts_purge_cron_146',
    file     : '146_session_terminal_receipts_purge_cron.sql',
    sha256   : '220cbc994cbc1a7d025c7c4c7a13a3576608b19151de3e56bdd0a046818a51aa',
    functions: [],
  },
]

const __backup_relations = [
  'auth_nonces',
  'audit_logs',
  'invite_reward_configs',
  'invite_wallets',
  'invite_wallet_ledger',
  'invite_payouts',
]

function migration_sql(migration) {

  return fs.readFileSync(path.join(__migration_root, migration.file), 'utf8')

}

async function count(client, query, values = []) {

  const result = await client.query(query, values)
  return Number(result.rows[0]?.n ?? 0)

}

async function assert_count(client, query, expected, label, values = []) {

  const actual = await count(client, query, values)
  if (actual !== expected) throw new Error(`${label}: expected ${expected}, found ${actual}`)

}

function sha256(value) {

  return createHash('sha256').update(value).digest('hex')

}

function has_exact_keys(value, expected) {

  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value).sort()
  return keys.length === expected.length && keys.every((key, index) => key === expected[index])

}

function is_identifier_array(value, columns = null, allow_empty = true) {

  return Array.isArray(value)
    && (allow_empty || value.length > 0)
    && new Set(value).size === value.length
    && value.every(item => /^[a-z_][a-z0-9_]*$/.test(String(item))
      && (!columns || columns.includes(item)))

}

function postgres_relation_schema(relation) {

  return {
    name               : relation.name,
    columns            : relation.columns,
    column_types       : relation.column_types,
    primary_key        : relation.primary_key,
    order_by           : relation.order_by,
    bigint_columns     : relation.bigint_columns,
    cutoff_column      : relation.cutoff_column,
    has_unique_identity: relation.has_unique_identity,
  }

}

/**
 * @description Loads the exact pinned Supabase database CA and preserves hostname verification.
 * @param {string} url Guarded Supabase session-pooler connection URL.
 * @param {string} [ca_path] Pinned CA path, injectable only for contract tests.
 * @returns {{ca: string, checkServerIdentity: typeof tls.checkServerIdentity, rejectUnauthorized: boolean, servername: string}} Node TLS configuration for pg.
 */
export function release_schema_tls_config(url, ca_path = __database_ca_path) {

  let parsed
  let hostname
  let ca
  try {
    parsed   = new URL(url)
    hostname = parsed.hostname
  } catch {
    throw new Error('SUPABASE_DB_URL has an invalid TLS hostname')
  }
  if (!__database_host.test(hostname)) {
    throw new Error('SUPABASE_DB_URL has an untrusted TLS hostname')
  }
  for (const name of ['sslcert', 'sslkey', 'sslrootcert', 'sslmode']) {
    if (parsed.searchParams.has(name)) {
      throw new Error('SUPABASE_DB_URL contains a forbidden TLS override')
    }
  }
  try {
    ca = fs.readFileSync(ca_path)
  } catch {
    throw new Error('pinned Supabase database CA is missing')
  }
  if (sha256(ca) !== __database_ca_hash) {
    throw new Error('pinned Supabase database CA hash mismatch')
  }
  return {
    ca                 : ca.toString('ascii'),
    checkServerIdentity: tls.checkServerIdentity,
    rejectUnauthorized : true,
    servername         : hostname,
  }

}

function source_function_body(sql, name) {

  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match   = sql.match(new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+public\\.${escaped}\\s*\\([\\s\\S]*?\\)\\s*returns[\\s\\S]*?\\bas\\s+\\$\\$([\\s\\S]*?)\\$\\$;`,
    'i',
  ))
  if (!match) throw new Error(`source body for ${name} is missing`)
  return match[1]

}

/**
 * @description Verifies one migration source against its pinned file and function hashes.
 * @param {object} migration Release schema migration specification.
 * @param {string} sql Exact migration source.
 * @returns {void}
 */
export function verify_release_schema_source(migration, sql) {

  if (sha256(sql) !== migration.sha256) {
    throw new Error(`${migration.file} does not match its release ledger SHA-256`)
  }
  for (const spec of migration.functions) {
    const [name, , , , , , , body_sha256] = spec
    if (sha256(source_function_body(sql, name)) !== body_sha256) {
      throw new Error(`${migration.file} function ${name} does not match its body SHA-256`)
    }
  }

}

async function function_catalog(client, migration) {

  if (migration.functions.length === 0) return []
  const names = migration.functions.map(spec => spec[0])
  const result = await client.query(`
    select p.proname as name,
           pg_catalog.oidvectortypes(p.proargtypes) as args,
           p.prorettype::pg_catalog.regtype::text as return_type,
           p.proretset as returns_set,
           l.lanname as language,
           p.provolatile as volatility,
           p.prosecdef as security_definer,
           p.proconfig as config,
           p.proacl::text as acl,
           exists (
             select 1
               from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE'
           ) as public_execute,
           exists (
             select 1
               from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
               join pg_catalog.pg_roles r on r.oid = a.grantee
              where r.rolname in ('anon', 'authenticated') and a.privilege_type = 'EXECUTE'
           ) as exposed_role_execute,
           exists (
             select 1
               from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
               join pg_catalog.pg_roles r on r.oid = a.grantee
              where r.rolname = 'service_role' and a.privilege_type = 'EXECUTE'
           ) as service_role_execute,
           encode(extensions.digest(convert_to(p.prosrc, 'UTF8'), 'sha256'), 'hex') as body_sha256
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      join pg_catalog.pg_language l on l.oid = p.prolang
     where n.nspname = 'public'
       and p.proname = any($1::text[])
     order by p.proname, args
  `, [names])
  return result.rows

}

async function verify_functions(client, migration) {

  const rows = await function_catalog(client, migration)
  for (const spec of migration.functions) {
    const [name, args, return_type, returns_set, language, volatility, search_path, body_sha256] = spec
    const matches = rows.filter(row => row.name === name && row.args === args)
    if (matches.length !== 1) throw new Error(`migration ${migration.version} function ${name} signature drift`)
    const row = matches[0]
    if (row.return_type !== return_type
        || row.returns_set !== returns_set
        || row.language !== language
        || row.volatility !== volatility
        || row.security_definer !== true
        || !Array.isArray(row.config)
        || row.config.length !== 1
        || row.config[0] !== `search_path=${search_path}`
        || row.public_execute !== false
        || row.exposed_role_execute !== false
        || row.service_role_execute !== true
        || row.body_sha256 !== body_sha256) {
      throw new Error(`migration ${migration.version} function ${name} catalog drift`)
    }
  }

}

async function migration_catalog(client, migration) {

  const columns = {
    142: [
      ['invite_reward_configs', 'cash_currency_code'],
      ['invite_wallets', 'currency_code'],
      ['invite_wallet_ledger', 'currency_code'],
      ['invite_payouts', 'currency_code'],
    ],
    143: [['auth_nonces', 'uses']],
    144: [],
    145: [],
    146: [],
  }[migration.version]
  const relations = migration.version === 144 ? ['session_terminal_receipts'] : []
  const constraints = {
    142: [
      'invite_reward_configs_cash_currency_code_check',
      'invite_wallets_currency_code_check',
      'invite_wallet_ledger_currency_code_check',
      'invite_payouts_currency_code_check',
    ],
    143: ['auth_nonces_uses_check'],
    144: [
      'session_terminal_receipts_pkey',
      'session_terminal_receipts_session_id_key',
      'session_terminal_receipts_project_id_fkey',
      'session_terminal_receipts_ack_token_key',
      'session_terminal_receipts_ack_token_check',
      'session_terminal_receipts_status_check',
      'session_terminal_receipts_transport_check',
      'session_terminal_receipts_title_check',
      'session_terminal_receipts_description_check',
      'session_terminal_receipts_payload_check',
      'session_terminal_receipts_confirmation_check',
      'session_terminal_receipts_expiry_check',
    ],
    145: [],
    146: [],
  }[migration.version]
  const indexes = migration.version === 144
    ? ['idx_session_terminal_receipts_project_status', 'idx_session_terminal_receipts_expiry']
    : []
  const snapshot = { columns: [], constraints: [], functions: [], indexes: [], relations: [], cron: [] }

  if (columns.length > 0) {
    const result = await client.query(`
      select table_name, column_name, data_type, udt_name, is_nullable, column_default
        from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (
           select item->>0, item->>1 from jsonb_array_elements($1::jsonb) item
         )
       order by table_name, column_name
    `, [JSON.stringify(columns)])
    snapshot.columns = result.rows
  }

  if (relations.length > 0) {
    const column_result = await client.query(`
      select table_name, column_name, data_type, udt_name, is_nullable, column_default
        from information_schema.columns
       where table_schema = 'public' and table_name = any($1::text[])
       order by table_name, ordinal_position
    `, [relations])
    snapshot.columns = column_result.rows
    const relation_result = await client.query(`
      select c.relname as name, c.relrowsecurity, c.relforcerowsecurity, c.relacl::text as acl
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = any($1::text[])
       order by c.relname
    `, [relations])
    snapshot.relations = relation_result.rows
  }

  if (constraints.length > 0) {
    const result = await client.query(`
      select c.conname as name,
             c.contype as type,
             c.convalidated as validated,
             pg_catalog.pg_get_constraintdef(c.oid, true) as definition
        from pg_catalog.pg_constraint c
       where c.conname = any($1::text[])
       order by c.conname
    `, [constraints])
    snapshot.constraints = result.rows
  }

  if (indexes.length > 0) {
    const result = await client.query(`
      select c.relname as name,
             i.indisvalid,
             i.indisready,
             pg_catalog.pg_get_indexdef(i.indexrelid) as definition
        from pg_catalog.pg_index i
        join pg_catalog.pg_class c on c.oid = i.indexrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = any($1::text[])
       order by c.relname
    `, [indexes])
    snapshot.indexes = result.rows
  }

  snapshot.functions = await function_catalog(client, migration)
  if (migration.version === 146) {
    const result = await client.query(`
      select jobname, schedule, command, database, username, active
        from cron.job
       where jobname = 'purge-session-terminal-receipts'
       order by jobid
    `)
    snapshot.cron = result.rows
  }
  return snapshot

}

async function migration_catalog_hash(client, migration) {

  return sha256(JSON.stringify(await migration_catalog(client, migration)))

}

async function migration_ledger_state(client, migration) {

  const result = await client.query(`
    select version, name, statements, created_by, idempotency_key
      from supabase_migrations.schema_migrations
     where name = $1
     order by version
  `, [migration.name])
  if (result.rows.length === 0) return { state: 'missing', row: null }
  if (result.rows.length !== 1) return { state: 'drift', row: null }
  const row = result.rows[0]
  const sql = Array.isArray(row.statements) ? row.statements.join('') : ''
  if (sha256(sql) !== migration.sha256
      || (migration.applied_version && row.version !== migration.applied_version)) {
    return { state: 'drift', row }
  }
  return { state: 'applied', row }

}

async function assert_release_schema_ledger(client) {

  const expected_names = __release_schema_ledger.map(migration => migration.name)
  const result = await client.query(`
    select target.version, target.name, target.statements,
           predecessor.version as prior_version,
           predecessor.name as prior_name,
           predecessor.statements as prior_statements,
           ledger_tail.version as ledger_tail_version,
           ledger_tail.name as ledger_tail_name,
           ledger_tail.statements as ledger_tail_statements
      from supabase_migrations.schema_migrations target
      left join lateral (
        select candidate.version, candidate.name, candidate.statements
          from supabase_migrations.schema_migrations candidate
         where candidate.version < target.version
         order by candidate.version desc
         limit 1
      ) predecessor on true
      cross join lateral (
        select candidate.version, candidate.name, candidate.statements
          from supabase_migrations.schema_migrations candidate
         order by candidate.version desc
         limit 1
      ) ledger_tail
     where target.name = any($1::text[])
        or target.name ~ '_(143|144|145|146)$'
     order by target.version
  `, [expected_names])
  verify_release_schema_ledger_rows(result.rows)

}

/**
 * @description Rejects unknown, duplicate, or source-divergent release ledger rows.
 * @param {Array<object>} rows Supabase migration ledger rows in version order.
 * @returns {void}
 */
export function verify_release_schema_ledger_rows(rows) {

  const expected_names = __release_schema_ledger.map(migration => migration.name)
  const rows_by_name = new Map()
  for (const row of rows) {
    if (!expected_names.includes(row.name)) {
      throw new Error(`unknown release schema ledger row ${row.name}`)
    }
    const rows = rows_by_name.get(row.name) ?? []
    rows.push(row)
    rows_by_name.set(row.name, rows)
  }
  if ((rows_by_name.get(__release_schema_ledger[0].name) ?? []).length === 0) {
    throw new Error('migration 142 is missing from the release schema ledger')
  }
  let previous_version = 0n
  let previous_row     = null
  let previous_source  = null
  let missing_seen     = false
  for (const migration of __release_schema_ledger) {
    const rows = rows_by_name.get(migration.name) ?? []
    if (rows.length > 1) throw new Error(`duplicate release schema ledger row ${migration.name}`)
    if (rows.length === 0) {
      missing_seen = true
      continue
    }
    if (missing_seen) throw new Error(`release schema ledger row ${migration.name} follows a missing predecessor`)
    const row = rows[0]
    if (!/^[0-9]{14}$/.test(String(row.version ?? ''))) {
      throw new Error(`invalid release schema ledger version for ${migration.name}`)
    }
    const version = BigInt(row.version)
    if (version <= previous_version) throw new Error(`release schema ledger version order drift for ${migration.name}`)
    previous_version = version
    if (previous_row && previous_source) {
      const prior_sql = Array.isArray(row.prior_statements) ? row.prior_statements.join('') : ''
      if (row.prior_version !== previous_row.version
          || row.prior_name !== previous_source.name
          || sha256(prior_sql) !== previous_source.sha256) {
        throw new Error(`release schema immediate predecessor drift for ${migration.name}`)
      }
    }
    const sql = Array.isArray(row.statements) ? row.statements.join('') : ''
    if (sha256(sql) !== migration.sha256
        || (migration.applied_version && row.version !== migration.applied_version)) {
      throw new Error(`divergent release schema ledger row ${migration.name}`)
    }
    previous_row    = row
    previous_source = migration
  }
  if (missing_seen && previous_row && previous_source) {
    const first    = rows[0] ?? {}
    const tail_sql = Array.isArray(first.ledger_tail_statements) ? first.ledger_tail_statements.join('') : ''
    if (first.ledger_tail_version !== previous_row.version
        || first.ledger_tail_name !== previous_source.name
        || sha256(tail_sql) !== previous_source.sha256) {
      throw new Error('release schema ledger tail diverges from the canonical applied prefix')
    }
  }

}

async function migration_object_state(client, version) {

  if (version === 142) {
    const columns = await count(client, `
      select count(*)::int as n
        from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (
           ('invite_reward_configs', 'cash_currency_code'),
           ('invite_wallets', 'currency_code'),
           ('invite_wallet_ledger', 'currency_code'),
           ('invite_payouts', 'currency_code')
         )
    `)
    const constraints = await count(client, `
      select count(*)::int as n
        from pg_catalog.pg_constraint
       where conname in (
         'invite_reward_configs_cash_currency_code_check',
         'invite_wallets_currency_code_check',
         'invite_wallet_ledger_currency_code_check',
         'invite_payouts_currency_code_check'
       )
    `)
    if (columns === 0 && constraints === 0) return 'missing'
    if (columns === 4 && constraints === 4) return 'applied'
    return 'drift'
  }

  if (version === 143) {
    const column = await count(client, `
      select count(*)::int as n
        from information_schema.columns
       where table_schema = 'public' and table_name = 'auth_nonces' and column_name = 'uses'
    `)
    const constraint = await count(client, `
      select count(*)::int as n
        from pg_catalog.pg_constraint
       where conrelid = 'public.auth_nonces'::regclass and conname = 'auth_nonces_uses_check'
    `)
    if (column === 0 && constraint === 0) return 'missing'
    if (column === 1 && constraint === 1) return 'applied'
    return 'drift'
  }

  if (version === 144) {
    const table = await count(client, `
      select count(*)::int as n
        from information_schema.tables
       where table_schema = 'public' and table_name = 'session_terminal_receipts'
    `)
    const functions = await count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in (
           'session_terminal_targets_for_script',
           'session_terminal_targets_for_user',
           'session_terminal_receipt_request',
           'session_terminal_receipts_request',
           'session_terminal_receipts_request_script_restart',
           'session_terminal_receipt_confirm'
         )
    `)
    if (table === 0 && functions === 0) return 'missing'
    if (table === 1 && functions === 6) return 'applied'
    return 'drift'
  }

  if (version === 145) {
    const functions = await count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname = 'v9_refresh_active_session_policy_v2'
         and p.pronargs = 3
    `)
    return functions === 0 ? 'missing' : functions === 1 ? 'applied' : 'drift'
  }

  if (version === 146) {
    const jobs = await count(client, `
      select count(*)::int as n
        from cron.job
       where jobname = 'purge-session-terminal-receipts'
    `)
    return jobs === 0 ? 'missing' : jobs === 1 ? 'applied' : 'drift'
  }

  throw new Error(`unsupported release schema version ${version}`)

}

async function migration_state(client, migration) {

  const ledger = await migration_ledger_state(client, migration)
  const object = await migration_object_state(client, migration.version)
  return release_schema_state(ledger, object)

}

/**
 * @description Combines ledger and object state without accepting one-sided migration history.
 * @param {{state: string, row: object | null}} ledger Ledger lookup result.
 * @param {string} object Object probe result.
 * @returns {{state: string, ledger: object | null}} Combined migration state.
 */
export function release_schema_state(ledger, object) {

  if (ledger.state === 'missing' && object === 'missing') return { state: 'missing', ledger: null }
  if (ledger.state === 'applied' && object === 'applied') return { state: 'applied', ledger: ledger.row }
  return { state: 'drift', ledger: ledger.row }

}

async function verify_migration(client, migration, verify_catalog_ledger = true) {

  const { version } = migration

  if (version === 142) {
    await assert_count(client, `
      select count(*)::int as n
        from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'invite_reward_configs'
               and column_name = 'cash_currency_code'
               and data_type = 'text'
               and is_nullable = 'NO'
               and column_default = '''IDR''::text')
           or (table_name = 'invite_wallets'
               and column_name = 'currency_code'
               and data_type = 'text'
               and is_nullable = 'YES'
               and column_default is null)
           or (table_name = 'invite_wallet_ledger'
               and column_name = 'currency_code'
               and data_type = 'text'
               and is_nullable = 'YES'
               and column_default is null)
           or (table_name = 'invite_payouts'
               and column_name = 'currency_code'
               and data_type = 'text'
               and is_nullable = 'YES'
               and column_default is null))
    `, 4, 'migration 142 columns')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_constraint
       where convalidated = true
         and ((conname = 'invite_reward_configs_cash_currency_code_check'
               and pg_catalog.pg_get_constraintdef(oid, true) =
                   'CHECK (cash_currency_code ~ ''^[A-Z]{3}$''::text)')
           or (conname = 'invite_wallets_currency_code_check'
               and pg_catalog.pg_get_constraintdef(oid, true) =
                   'CHECK (currency = ''cash''::text AND currency_code IS NOT NULL AND currency_code ~ ''^[A-Z]{3}$''::text OR currency = ''points''::text AND currency_code IS NULL)')
           or (conname = 'invite_wallet_ledger_currency_code_check'
               and pg_catalog.pg_get_constraintdef(oid, true) =
                   'CHECK (currency = ''cash''::text AND currency_code IS NOT NULL AND currency_code ~ ''^[A-Z]{3}$''::text OR currency = ''points''::text AND currency_code IS NULL)')
           or (conname = 'invite_payouts_currency_code_check'
               and pg_catalog.pg_get_constraintdef(oid, true) =
                   'CHECK (currency <> ''cash''::text OR currency_code IS NOT NULL AND currency_code ~ ''^[A-Z]{3}$''::text)'))
    `, 4, 'migration 142 constraints')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and ((p.proname = 'invite_try_qualify' and p.pronargs = 4)
           or (p.proname = 'invite_reverse_attribution' and p.pronargs = 3)
           or (p.proname = 'invite_payout_request' and p.pronargs = 3)
           or (p.proname = 'invite_payout_settle' and p.pronargs = 3))
    `, 4, 'migration 142 functions')
    await assert_count(client, `
      select (
        (select count(*) from public.invite_wallets where currency = 'cash' and currency_code is null)
        + (select count(*) from public.invite_wallet_ledger where currency = 'cash' and currency_code is null)
        + (select count(*) from public.invite_payouts where currency = 'cash' and currency_code is null)
      )::int as n
    `, 0, 'migration 142 cash currency backfill')
  } else if (version === 143) {
    await assert_count(client, `
      select count(*)::int as n
        from information_schema.columns
       where table_schema = 'public' and table_name = 'auth_nonces' and column_name = 'uses'
         and is_nullable = 'NO'
    `, 1, 'migration 143 nonce uses column')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_constraint
       where conrelid = 'public.auth_nonces'::regclass
         and conname = 'auth_nonces_uses_check'
         and convalidated = true
    `, 1, 'migration 143 nonce uses constraint')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'auth_nonce_consume' and p.pronargs = 4
    `, 1, 'migration 143 nonce consume function')
  } else if (version === 144) {
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'session_terminal_receipts'
         and c.relkind = 'r' and c.relrowsecurity = true
    `, 1, 'migration 144 receipt table RLS')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_constraint
       where conrelid = 'public.session_terminal_receipts'::regclass
         and conname in (
           'session_terminal_receipts_ack_token_check',
           'session_terminal_receipts_status_check',
           'session_terminal_receipts_transport_check',
           'session_terminal_receipts_title_check',
           'session_terminal_receipts_description_check',
           'session_terminal_receipts_payload_check',
           'session_terminal_receipts_confirmation_check',
           'session_terminal_receipts_expiry_check'
         ) and convalidated = true
    `, 8, 'migration 144 receipt constraints')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        join pg_catalog.pg_index i on i.indexrelid = c.oid
       where n.nspname = 'public'
         and c.relname in (
           'idx_session_terminal_receipts_project_status',
           'idx_session_terminal_receipts_expiry'
         ) and i.indisvalid = true and i.indisready = true
    `, 2, 'migration 144 receipt indexes')
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and ((p.proname = 'session_terminal_targets_for_script' and p.pronargs = 2)
           or (p.proname = 'session_terminal_targets_for_user' and p.pronargs = 2)
           or (p.proname = 'session_terminal_receipt_request' and p.pronargs = 7)
           or (p.proname = 'session_terminal_receipts_request' and p.pronargs = 6)
           or (p.proname = 'session_terminal_receipts_request_script_restart' and p.pronargs = 6)
           or (p.proname = 'session_terminal_receipt_confirm' and p.pronargs = 3))
    `, 6, 'migration 144 receipt functions')
    await assert_count(client, `
      select count(*)::int as n
        from information_schema.table_privileges
       where table_schema = 'public' and table_name = 'session_terminal_receipts'
         and grantee in ('PUBLIC', 'anon', 'authenticated')
    `, 0, 'migration 144 forbidden table grants')
    await assert_count(client, `
      select count(*)::int as n
        from information_schema.table_privileges
       where table_schema = 'public' and table_name = 'session_terminal_receipts'
         and grantee = 'service_role' and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
    `, 4, 'migration 144 service-role table grants')
  } else if (version === 145) {
    await assert_count(client, `
      select count(*)::int as n
        from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname = 'v9_refresh_active_session_policy_v2'
         and p.pronargs = 3
    `, 1, 'migration 145 active-session function')
  } else if (version === 146) {
    await assert_count(client, `
      select count(*)::int as n
        from cron.job
       where jobname = 'purge-session-terminal-receipts'
         and schedule = '* * * * *'
         and command like '%delete from public.session_terminal_receipts%'
         and active = true
    `, 1, 'migration 146 receipt purge cron')
  }

  await verify_functions(client, migration)
  if (verify_catalog_ledger && version >= 143) {
    const ledger = await migration_ledger_state(client, migration)
    if (ledger.state !== 'applied' || !ledger.row) {
      throw new Error(`migration ${version} ledger is missing after catalog verification`)
    }
    const expected = `lua-aegis-catalog-sha256:${await migration_catalog_hash(client, migration)}`
    if (ledger.row.idempotency_key !== expected) {
      throw new Error(`migration ${version} catalog signature drift`)
    }
  }

}

/**
 * @description Verifies the ordered migration source ledger and SHA-256 pins.
 * @returns {void}
 */
export function verify_release_schema_sources() {

  const versions = __release_schema_ledger.map(migration => migration.version)
  if (versions.join(',') !== '142,143,144,145,146') throw new Error('release schema ledger is not contiguous')
  const names = __release_schema_ledger.map(migration => migration.name)
  if (new Set(names).size !== names.length) throw new Error('release schema ledger names are not unique')
  for (const migration of __release_schema_ledger) {
    verify_release_schema_source(migration, migration_sql(migration))
  }

}

/**
 * @description Streams one private backup relation to verify its hash and top-level object count.
 * @param {string} relation_path Private JSON relation path.
 * @param {{name: string, downloaded_count: number, content_sha256: string}} relation Manifest relation entry.
 * @returns {void}
 */
export function verify_backup_relation_file(relation_path, relation) {

  const relation_stat = fs.lstatSync(relation_path)
  if (!relation_stat.isFile()
      || relation_stat.isSymbolicLink()
      || (relation_stat.mode & 0o077) !== 0) {
    throw new Error(`release schema backup file is unsafe for ${relation.name}`)
  }
  if (!Number.isSafeInteger(relation.downloaded_count) || relation.downloaded_count < 0) {
    throw new Error(`release schema backup row count drift for ${relation.name}`)
  }

  const hash   = createHash('sha256')
  const buffer = Buffer.allocUnsafe(64 * 1024)
  const stack  = []
  let escaped      = false
  let in_string    = false
  let ended        = false
  let expect_value = true
  let row_count    = 0
  const fd = fs.openSync(relation_path, 'r')
  try {
    for (;;) {
      const length = fs.readSync(fd, buffer, 0, buffer.length, null)
      if (length === 0) break
      hash.update(buffer.subarray(0, length))
      for (let index = 0; index < length; index++) {
        const byte = buffer[index]
        const whitespace = byte === 9 || byte === 10 || byte === 13 || byte === 32
        if (ended) {
          if (!whitespace) throw new Error(`release schema backup JSON drift for ${relation.name}`)
          continue
        }
        if (in_string) {
          if (escaped) escaped = false
          else if (byte === 92) escaped = true
          else if (byte === 34) in_string = false
          continue
        }
        if (byte === 34) {
          if (stack.length < 2) throw new Error(`release schema backup JSON drift for ${relation.name}`)
          in_string = true
          continue
        }
        if (stack.length === 0) {
          if (whitespace) continue
          if (byte !== 91) throw new Error(`release schema backup JSON drift for ${relation.name}`)
          stack.push(byte)
          continue
        }
        if (stack.length === 1) {
          if (whitespace) continue
          if (expect_value) {
            if (byte === 93 && row_count === 0) {
              stack.pop()
              ended = true
              continue
            }
            if (byte !== 123) throw new Error(`release schema backup JSON drift for ${relation.name}`)
            row_count++
            expect_value = false
            stack.push(byte)
            continue
          }
          if (byte === 44) {
            expect_value = true
            continue
          }
          if (byte === 93) {
            stack.pop()
            ended = true
            continue
          }
          throw new Error(`release schema backup JSON drift for ${relation.name}`)
        }
        if (byte === 123 || byte === 91) stack.push(byte)
        else if (byte === 125) {
          if (stack.at(-1) !== 123) throw new Error(`release schema backup JSON drift for ${relation.name}`)
          stack.pop()
        } else if (byte === 93) {
          if (stack.at(-1) !== 91) throw new Error(`release schema backup JSON drift for ${relation.name}`)
          stack.pop()
        }
      }
    }
  } finally {
    buffer.fill(0)
    fs.closeSync(fd)
  }
  if (!ended || in_string || escaped || stack.length !== 0 || expect_value && row_count > 0) {
    throw new Error(`release schema backup JSON drift for ${relation.name}`)
  }
  if (hash.digest('hex') !== relation.content_sha256) {
    throw new Error(`release schema backup content hash drift for ${relation.name}`)
  }
  if (row_count !== relation.downloaded_count) {
    throw new Error(`release schema backup row count drift for ${relation.name}`)
  }

}

/**
 * @description Verifies a recent migration-grade backup manifest before schema mutation.
 * @param {string} backup_path Snapshot directory containing manifest.json.
 * @param {number} now_ms Current clock in milliseconds.
 * @returns {object} Parsed backup manifest.
 */
export function verify_release_schema_backup(
  backup_path,
  now_ms = Date.now(),
  expected_project_ref = process.env.RELEASE_SCHEMA_EXPECTED_PROJECT_REF ?? '',
) {

  const resolved      = path.resolve(backup_path || '')
  const manifest_path = path.resolve(resolved, 'manifest.json')
  if (!backup_path || !path.basename(resolved).startsWith('snapshot_')) {
    throw new Error('release schema backup path must name a published snapshot directory')
  }
  const directory_stat = fs.lstatSync(resolved)
  const manifest_stat  = fs.lstatSync(manifest_path)
  if (!directory_stat.isDirectory()
      || directory_stat.isSymbolicLink()
      || (directory_stat.mode & 0o077) !== 0
      || !manifest_stat.isFile()
      || manifest_stat.isSymbolicLink()
      || (manifest_stat.mode & 0o077) !== 0) {
    throw new Error('release schema backup permissions or file types are unsafe')
  }
  const manifest = JSON.parse(fs.readFileSync(manifest_path, 'utf8'))
  const rest_manifest = manifest.format_version === 2
    && manifest.source === 'supabase_service_role_rest'
    && manifest.consistency === 'identity_stable_per_relation_at_cutoff'
    && manifest.transaction_snapshot === false
  const postgres_manifest = manifest.format_version === 3
    && manifest.source === 'supabase_postgres_repeatable_read'
    && manifest.consistency === 'database_repeatable_read'
    && manifest.transaction_snapshot === true
  if ((!rest_manifest && !postgres_manifest) || !Array.isArray(manifest.relations)) {
    throw new Error('release schema backup manifest is not migration-grade')
  }
  if (postgres_manifest) {
    const started_at   = Date.parse(manifest.started_at)
    const completed_at = Date.parse(manifest.completed_at)
    if (!has_exact_keys(manifest, __postgres_manifest_keys)
        || !Number.isSafeInteger(manifest.page_size)
        || manifest.page_size < 1
        || manifest.page_size > 1000
        || !Number.isSafeInteger(manifest.relation_count)
        || manifest.relation_count < 1
        || !Number.isSafeInteger(manifest.row_count)
        || manifest.row_count < 0
        || !/^[0-9a-f]{64}$/.test(String(manifest.schema_sha256 ?? ''))
        || !Number.isFinite(started_at)
        || !Number.isFinite(completed_at)
        || new Date(started_at).toISOString() !== manifest.started_at
        || new Date(completed_at).toISOString() !== manifest.completed_at
        || started_at > completed_at) {
      throw new Error('release schema PostgreSQL backup manifest metadata drift')
    }
    const names = new Set()
    let row_count = 0
    for (const [index, relation] of manifest.relations.entries()) {
      const previous_name = manifest.relations[index - 1]?.name
      if (!has_exact_keys(relation, __postgres_relation_keys)
          || !/^[a-z_][a-z0-9_]*$/.test(String(relation.name ?? ''))
          || names.has(relation.name)
          || (index > 0 && String(previous_name).localeCompare(relation.name) >= 0)
          || !Number.isSafeInteger(relation.exact_count)
          || relation.exact_count < 0
          || relation.exact_count !== relation.downloaded_count
          || !/^[0-9a-f]{64}$/.test(String(relation.content_sha256 ?? ''))
          || !/^[0-9a-f]{64}$/.test(String(relation.identity_sha256 ?? ''))
          || relation.pagination !== 'postgres_cursor'
          || !Array.isArray(relation.columns)
          || relation.columns.length === 0
          || new Set(relation.columns).size !== relation.columns.length
          || relation.columns.some(column => !/^[a-z_][a-z0-9_]*$/.test(String(column)))
          || !Array.isArray(relation.column_types)
          || relation.column_types.length !== relation.columns.length
          || relation.column_types.some(type => typeof type !== 'string' || !type || type.length > 256)
          || !is_identifier_array(relation.primary_key, relation.columns)
          || !is_identifier_array(relation.order_by, relation.columns, false)
          || !is_identifier_array(relation.bigint_columns, relation.columns)
          || relation.has_unique_identity !== (relation.primary_key.length > 0)
          || (relation.primary_key.length > 0
            && canonical_json(relation.order_by) !== canonical_json(relation.primary_key))
          || relation.cutoff_column !== null
          || relation.cutoff_at !== null
          || !Number.isSafeInteger(relation.page_size)
          || relation.page_size !== manifest.page_size
          || !Number.isSafeInteger(relation.page_count)
          || relation.page_count !== Math.ceil(relation.downloaded_count / relation.page_size)
          || relation.verification_pages !== relation.page_count
          || relation.stabilization_attempt !== 1
          || !Number.isFinite(Date.parse(relation.completed_at))
          || new Date(Date.parse(relation.completed_at)).toISOString() !== relation.completed_at
          || Date.parse(relation.completed_at) < started_at
          || Date.parse(relation.completed_at) > completed_at) {
        throw new Error('release schema PostgreSQL backup metadata drift')
      }
      names.add(relation.name)
      row_count += relation.downloaded_count
      if (!Number.isSafeInteger(row_count)) {
        throw new Error('release schema PostgreSQL backup row count drift')
      }
    }
    if (manifest.relation_count !== manifest.relations.length || manifest.row_count !== row_count) {
      throw new Error('release schema PostgreSQL backup relation count drift')
    }
    const schema_sha256 = sha256(canonical_json(manifest.relations.map(postgres_relation_schema)))
    if (manifest.schema_sha256 !== schema_sha256) {
      throw new Error('release schema PostgreSQL backup schema hash drift')
    }
  }
  if (!/^[a-z0-9]{20}$/.test(expected_project_ref)
      || manifest.project_ref !== expected_project_ref
      || manifest.source_url_sha256 !== sha256(`https://${expected_project_ref}.supabase.co`)) {
    throw new Error('release schema backup project identity mismatch')
  }
  const completed_at = Date.parse(manifest.completed_at)
  if (!Number.isFinite(completed_at)
      || completed_at > now_ms + 5 * 60 * 1000
      || now_ms - completed_at > __backup_max_age_ms) {
    throw new Error('release schema backup is missing, stale, or from the future')
  }
  const relations = new Map(manifest.relations.map(relation => [relation.name, relation]))
  for (const name of __backup_relations) {
    const relation = relations.get(name)
    if (!relation) throw new Error(`release schema backup is missing ${name}`)
    if (relation.exact_count !== relation.downloaded_count
        || !/^[0-9a-f]{64}$/.test(String(relation.content_sha256 ?? ''))
        || !/^[0-9a-f]{64}$/.test(String(relation.identity_sha256 ?? ''))
        || (postgres_manifest && relation.pagination !== 'postgres_cursor')) {
      throw new Error(`release schema backup did not verify ${name}`)
    }
    if (!postgres_manifest) verify_backup_relation_file(path.resolve(resolved, `${name}.json`), relation)
  }
  if (postgres_manifest) {
    const expected_files = ['manifest.json', ...manifest.relations.map(relation => `${relation.name}.json`)].sort()
    const actual_files   = fs.readdirSync(resolved, { withFileTypes: true })
    if (actual_files.some(entry => !entry.isFile() || entry.isSymbolicLink())
        || canonical_json(actual_files.map(entry => entry.name).sort()) !== canonical_json(expected_files)) {
      throw new Error('release schema PostgreSQL backup relation file set drift')
    }
    for (const relation of manifest.relations) {
      verify_backup_relation_file(path.resolve(resolved, `${relation.name}.json`), relation)
    }
  }
  return manifest

}

/**
 * @description Decodes the canonical session-pooler role from a guarded database URL.
 * @param {string} url Supabase session-pooler connection URL.
 * @param {string} expected_ref Expected 20-character Supabase project reference.
 * @returns {string} Exact PostgreSQL session role expected after authentication.
 */
export function release_schema_pooler_role(url, expected_ref) {

  if (!url || !/^[a-z0-9]{20}$/.test(expected_ref)) {
    throw new Error('SUPABASE_DB_URL and RELEASE_SCHEMA_EXPECTED_PROJECT_REF are required')
  }
  let parsed
  let username
  try {
    parsed   = new URL(url)
    username = decodeURIComponent(parsed.username)
  } catch {
    throw new Error('SUPABASE_DB_URL has an invalid pooler identity')
  }
  const suffix = `.${expected_ref}`
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
      || !__database_host.test(parsed.hostname)
      || !username.endsWith(suffix)) {
    throw new Error('SUPABASE_DB_URL does not match RELEASE_SCHEMA_EXPECTED_PROJECT_REF')
  }
  const role = username.slice(0, -suffix.length)
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    throw new Error('SUPABASE_DB_URL has a noncanonical pooler role')
  }
  return role

}

/**
 * @description Connects and proves the elevated database identity before returning the client.
 * @param {string} url Supabase session-pooler connection URL.
 * @param {string} expected_ref Expected 20-character Supabase project reference.
 * @param {Function} [create_client] Injectable PostgreSQL client factory.
 * @returns {Promise<object>} Connected PostgreSQL client with current_user proven as postgres.
 */
export async function connect_release_schema_database(
  url,
  expected_ref,
  create_client = connection_string => new pg.Client({
    connectionString: connection_string,
    ssl             : release_schema_tls_config(connection_string),
  }),
) {

  const expected_session_user = release_schema_pooler_role(url, expected_ref)
  const client                = create_client(url)
  await client.connect()
  try {
    await client.query(__set_role_sql)
    const identity = await client.query(__identity_sql)
    if (!Array.isArray(identity.rows)
        || identity.rows.length !== 1
        || identity.rows[0]?.current_user !== 'postgres'
        || identity.rows[0]?.session_user !== expected_session_user) {
      throw new Error('database role identity proof failed')
    }
    return client
  } catch (error) {
    await client.end().catch(() => {})
    throw error
  }

}

async function connect_database() {

  next_env.loadEnvConfig(__root, false)
  const url          = process.env.SUPABASE_DB_URL
  const expected_ref = process.env.RELEASE_SCHEMA_EXPECTED_PROJECT_REF
  return connect_release_schema_database(url, expected_ref)

}

async function assert_lua_aegis_schema(client) {

  await assert_count(client, `
    select count(*)::int as n
      from information_schema.tables
     where table_schema = 'public'
       and table_name in ('projects', 'sessions', 'auth_nonces', 'invite_reward_configs', 'audit_logs')
  `, 5, 'Lua Aegis schema guard')
  await assert_count(client, `
    select count(*)::int as n
      from information_schema.columns
     where table_schema = 'supabase_migrations'
       and table_name = 'schema_migrations'
       and column_name in (
         'version', 'statements', 'name', 'created_by', 'idempotency_key', 'rollback'
       )
  `, 6, 'Supabase migration ledger guard')

}

async function check_release_schema(client) {

  const missing = []
  for (const migration of __release_schema_ledger) {
    const state = await migration_state(client, migration)
    if (state.state === 'drift') throw new Error(`migration ${migration.version} is partially applied or drifted`)
    if (state.state === 'missing') {
      missing.push(migration.version)
      continue
    }
    await verify_migration(client, migration)
  }
  if (missing.length > 0) throw new Error(`release schema is behind source; missing migrations ${missing.join(', ')}`)

}

/**
 * @description Verifies the Lua Aegis database identity and complete 142-146 ledger/catalog chain.
 * @param {object} client Connected PostgreSQL client.
 * @returns {Promise<void>}
 */
export async function verify_release_schema_database(client) {

  await assert_lua_aegis_schema(client)
  await assert_release_schema_ledger(client)
  await check_release_schema(client)

}

async function preflight_release_schema(client) {

  await assert_lua_aegis_schema(client)
  await assert_release_schema_ledger(client)
  let missing_seen = false
  const missing    = []
  for (const migration of __release_schema_ledger) {
    const state = await migration_state(client, migration)
    if (state.state === 'drift') throw new Error(`migration ${migration.version} is partially applied or drifted`)
    if (state.state === 'missing') {
      if (migration.version === 142) throw new Error('migration 142 must exist before release schema promotion')
      missing_seen = true
      missing.push(migration.version)
      continue
    }
    if (missing_seen) throw new Error(`migration ${migration.version} is applied after a missing predecessor`)
    await verify_migration(client, migration)
  }
  return missing

}

/**
 * @description Reserves ordered migration versions from database time and the live ledger maximum.
 * @param {object} client Connected PostgreSQL client.
 * @param {number} count Number of sequential versions required.
 * @returns {Promise<string[]>} Strictly increasing 14-digit versions.
 */
export async function release_schema_ledger_versions(client, count) {

  if (!Number.isSafeInteger(count) || count < 1 || count > 4) throw new Error('invalid release schema version count')
  const result = await client.query(`
    select to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDDHH24MISS') as db_version,
           coalesce(max(version), '0') as max_version
      from supabase_migrations.schema_migrations
  `)
  const db_version  = String(result.rows[0]?.db_version ?? '')
  const max_version = String(result.rows[0]?.max_version ?? '')
  if (!/^[0-9]{14}$/.test(db_version) || !/^(0|[0-9]{14})$/.test(max_version)) {
    throw new Error('invalid Supabase migration ledger clock state')
  }
  const first = BigInt(db_version) > BigInt(max_version) ? BigInt(db_version) : BigInt(max_version) + 1n
  return Array.from({ length: count }, (_, index) => String(first + BigInt(index)).padStart(14, '0'))

}

async function record_migration(client, migration, version) {

  const catalog_hash = await migration_catalog_hash(client, migration)
  await client.query(`
    insert into supabase_migrations.schema_migrations (
      version,
      statements,
      name,
      created_by,
      idempotency_key,
      rollback
    ) values (
      $1,
      array[$2]::text[],
      $3,
      current_user,
      $4,
      null
    )
  `, [
    version,
    migration_sql(migration),
    migration.name,
    `lua-aegis-catalog-sha256:${catalog_hash}`,
  ])

}

/**
 * @description Applies the missing suffix of migrations 143-146 in one transaction.
 * @param {object} client Connected PostgreSQL client.
 * @param {object} operations Injectable migration operations used by contract tests.
 * @returns {Promise<void>}
 */
export async function apply_release_schema(client, operations = {}) {

  const migrations = operations.migrations ?? __release_schema_ledger
  const get_state  = operations.get_state ?? migration_state
  const verify     = operations.verify ?? verify_migration
  const apply_sql  = operations.apply_sql ?? (async (target, migration) => {

    await target.query(migration_sql(migration))

  })
  const record     = operations.record ?? record_migration
  const final_check = operations.final_check ?? check_release_schema
  const get_versions = operations.get_versions ?? release_schema_ledger_versions
  const verify_guard = operations.verify_guard ?? (async target => {

    await assert_lua_aegis_schema(target)
    await assert_release_schema_ledger(target)

  })
  const log        = operations.log ?? console.log

  const lock = await client.query(
    "select pg_try_advisory_lock(hashtext('lua-aegis-release-schema-142-146')) as acquired",
  )
  if (lock.rows[0]?.acquired !== true) throw new Error('another release schema migration holds the advisory lock')
  try {
      await client.query('begin')
    try {
      await client.query("set local lock_timeout = '5s'")
      await client.query("set local statement_timeout = '10min'")
      await client.query('lock table supabase_migrations.schema_migrations in share row exclusive mode')
      await verify_guard(client)
      let applied_count = 0
      let missing_seen  = false
      const missing_migrations = []
      for (const migration of migrations) {
        const state = await get_state(client, migration)
        if (state.state === 'missing' && migration.version !== 142) missing_migrations.push(migration)
      }
      const versions = missing_migrations.length > 0
        ? await get_versions(client, missing_migrations.length)
        : []
      for (const migration of migrations) {
        const state = await get_state(client, migration)
        if (state.state === 'drift') throw new Error(`migration ${migration.version} is partially applied or drifted`)
        if (state.state === 'applied') {
          if (missing_seen) throw new Error(`migration ${migration.version} is applied after a missing predecessor`)
          await verify(client, migration, true)
          log(`[ - MIGRATE - ] ${migration.file} already verified`)
          continue
        }
        missing_seen = true
        if (migration.version === 142) {
          throw new Error('migration 142 must already exist in the Supabase ledger before this release apply')
        }
        await apply_sql(client, migration)
        await verify(client, migration, false)
        await record(client, migration, versions[applied_count])
        await verify(client, migration, true)
        applied_count++
        log(`[ - MIGRATE - ] applied ${migration.file}`)
      }
      await verify_guard(client)
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }
  } finally {
    await client.query("select pg_advisory_unlock(hashtext('lua-aegis-release-schema-142-146'))")
  }
  await final_check(client)

}

async function main() {

  const mode = process.argv[2] ?? '--check'
  if (!['--source-check', '--preflight', '--check', '--apply'].includes(mode)) {
    throw new Error('usage: db_migrate_release_schema_20260813.mjs [--source-check|--preflight|--check|--apply]')
  }
  verify_release_schema_sources()
  if (mode === '--source-check') {
    console.log('[ - MIGRATE - ] release schema source ledger verified (142-146)')
    return
  }

  if (mode === '--apply') {
    if (process.env.RELEASE_SCHEMA_MIGRATION_APPROVED !== '1'
        || process.env.RELEASE_SCHEMA_BACKUP_CONFIRMED !== '1') {
      throw new Error('release schema apply requires explicit approval and backup confirmation')
    }
    verify_release_schema_backup(process.env.RELEASE_SCHEMA_BACKUP_PATH ?? '')
  }

  const client = await connect_database()
  try {
    if (mode === '--apply') {
      await assert_lua_aegis_schema(client)
      await assert_release_schema_ledger(client)
      await apply_release_schema(client)
    } else if (mode === '--preflight') {
      const missing = await preflight_release_schema(client)
      console.log(`[ - MIGRATE - ] release schema preflight verified; missing ${missing.join(', ') || 'none'}`)
    } else {
      await verify_release_schema_database(client)
    }
    if (mode !== '--preflight') {
      console.log(`[ - MIGRATE - ] release schema ${mode === '--apply' ? 'applied and ' : ''}verified (142-146)`)
    }
  } finally {
    await client.end()
  }

}

if (path.resolve(process.argv[1] ?? '') === __filename) {
  main().catch(error => {
    console.error(`[ - MIGRATE - ] failed: ${error.message}`)
    process.exit(1)
  })
}
