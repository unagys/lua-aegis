#!/usr/bin/env node
// - Guards, applies, and verifies the additive A7MC schema after release schema 142-146. - \\

import { createHash }      from 'node:crypto'
import fs                  from 'node:fs'
import path                from 'node:path'
import { fileURLToPath }   from 'node:url'
import next_env            from '@next/env'
import {
  __release_schema_ledger,
  connect_release_schema_database,
  verify_release_schema_backup,
  verify_backup_relation_file,
  verify_release_schema_database,
}                          from './db_migrate_release_schema_20260813.mjs'

const __filename       = fileURLToPath(import.meta.url)
const __dirname        = path.dirname(__filename)
const __root           = path.resolve(__dirname, '..')
const __migration_path = path.join(__root, 'core/database/migrations/147_a7mc_external_auth.sql')
const __migration      = {
  version: 147,
  name   : 'a7mc_external_auth_147',
  file   : '147_a7mc_external_auth.sql',
  sha256 : 'c2daade25a69b92710e4bee83edc64bfa096bd028f0200bac370d25b06ec7a38',
}
const __predecessor = __release_schema_ledger.find(migration => migration.version === 146)
const __tables = [
  'a7mc_signing_keys',
  'a7mc_releases',
  'a7mc_devices',
  'a7mc_sessions',
  'a7mc_device_audit',
]
const __table_privileges = {
  a7mc_device_audit: ['INSERT', 'SELECT'],
  a7mc_devices     : ['INSERT', 'SELECT', 'UPDATE'],
  a7mc_releases    : ['INSERT', 'SELECT', 'UPDATE'],
  a7mc_sessions    : ['INSERT', 'SELECT', 'UPDATE'],
  a7mc_signing_keys: ['SELECT'],
}
const __base_table_privileges = ['DELETE', 'INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']
const __runtime_table_privileges = {
  projects   : ['SELECT', 'UPDATE'],
  scripts    : ['SELECT', 'UPDATE'],
  unused_keys: ['DELETE', 'SELECT', 'UPDATE'],
  users      : ['INSERT', 'SELECT', 'UPDATE'],
}
const __functions = [
  ['a7mc_register_staged_release', 'uuid, uuid, text, bytea, bytea, bytea, bytea, bigint, text, uuid, bytea, bytea, bytea, bytea, text, text'],
  ['a7mc_init_session', 'uuid, uuid, uuid, uuid, uuid, text, text, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, text, text, bytea, timestamp with time zone, bytea, bytea, smallint, timestamp with time zone'],
  ['a7mc_activate_session', 'uuid, uuid, text, bigint, bytea, bytea, bytea, bytea, bytea, bytea, bytea, bytea, timestamp with time zone, bytea, bytea, smallint, timestamp with time zone'],
  ['a7mc_refresh_session', 'uuid, uuid, bigint, bigint, bytea, bytea, timestamp with time zone, bytea, bytea, smallint, timestamp with time zone'],
  ['a7mc_reset_device', 'uuid, uuid, uuid, uuid, text'],
]

function sha256(value) {

  return createHash('sha256').update(value).digest('hex')

}

function migration_sql() {

  return fs.readFileSync(__migration_path, 'utf8')

}

/**
 * @description Verifies the exact migration 147 source identity without opening a database.
 * @param {string} [sql] Exact migration source.
 * @returns {void}
 */
export function verify_a7mc_schema_source(sql = migration_sql()) {

  if (sha256(sql) !== __migration.sha256) {
    throw new Error(`${__migration.file} does not match its pinned SHA-256`)
  }
  if (/\bsecurity\s+definer\b/i.test(sql)
      || (sql.match(/\bsecurity\s+invoker\b/gi) ?? []).length !== __functions.length
      || (sql.match(/set\s+search_path\s*=\s*''/gi) ?? []).length !== __functions.length) {
    throw new Error('migration 147 RPC security contract drifted')
  }

}

/**
 * @description Verifies the recent baseline backup required before migration 147.
 * @param {string} backup_path Published snapshot directory.
 * @param {number} [now_ms] Current clock in milliseconds.
 * @returns {object} Parsed backup manifest.
 */
export function verify_a7mc_schema_backup(
  backup_path,
  now_ms = Date.now(),
  expected_project_ref = process.env.RELEASE_SCHEMA_EXPECTED_PROJECT_REF ?? '',
) {

  const manifest = verify_release_schema_backup(backup_path, now_ms, expected_project_ref)
  const receipt  = manifest.relations.find(relation => relation.name === 'session_terminal_receipts')
  if (!receipt
      || receipt.exact_count !== receipt.downloaded_count
      || !/^[0-9a-f]{64}$/.test(String(receipt.content_sha256 ?? ''))
      || !/^[0-9a-f]{64}$/.test(String(receipt.identity_sha256 ?? ''))) {
    throw new Error('A7MC schema backup is missing verified session_terminal_receipts')
  }
  verify_backup_relation_file(
    path.resolve(backup_path, 'session_terminal_receipts.json'),
    receipt,
  )
  return manifest

}

/**
 * @description Rejects unknown, duplicate, or source-divergent migration 147 ledger rows.
 * @param {Array<object>} rows Candidate Supabase migration ledger rows.
 * @returns {'applied'|'missing'} Exact ledger state.
 */
export function verify_a7mc_schema_ledger_rows(rows) {

  if (rows.length === 0) throw new Error('missing A7MC schema ledger evidence')
  const targets = rows.filter(row => row.name !== null)
  for (const row of targets) {
    if (row.name !== __migration.name) throw new Error(`unknown A7MC schema ledger row ${row.name}`)
  }
  if (targets.length > 1) throw new Error(`duplicate A7MC schema ledger row ${__migration.name}`)
  if (targets.length === 0) {
    if (rows.length !== 1) throw new Error('invalid missing A7MC schema ledger evidence')
    const row          = rows[0]
    const tail_version = String(row.ledger_tail_version ?? '')
    const tail_sql     = Array.isArray(row.ledger_tail_statements)
      ? row.ledger_tail_statements.join('')
      : ''
    if (row.version !== null
        || row.statements !== null
        || row.idempotency_key !== null
        || row.prior_version !== null
        || row.prior_name !== null
        || row.prior_statements !== null) {
      throw new Error('invalid missing A7MC schema ledger evidence')
    }
    if (!__predecessor
        || !/^[0-9]{14}$/.test(tail_version)
        || row.ledger_tail_name !== __predecessor.name
        || sha256(tail_sql) !== __predecessor.sha256) {
      throw new Error('A7MC schema ledger canonical predecessor is missing')
    }
    return 'missing'
  }
  if (targets.length !== rows.length) throw new Error('invalid applied A7MC schema ledger evidence')
  const row                   = targets[0]
  const version               = String(row.version ?? '')
  const prior_version         = String(row.prior_version ?? '')
  if (!/^[0-9]{14}$/.test(version)
      || !/^[0-9]{14}$/.test(prior_version)) {
    throw new Error('invalid A7MC schema ledger version')
  }
  if (BigInt(version) <= BigInt(prior_version)) {
    throw new Error('A7MC schema ledger version order drift')
  }
  const prior_sql = Array.isArray(row.prior_statements) ? row.prior_statements.join('') : ''
  if (!__predecessor
      || row.prior_name !== __predecessor.name
      || sha256(prior_sql) !== __predecessor.sha256) {
    throw new Error('A7MC schema ledger canonical predecessor drift')
  }
  const sql = Array.isArray(row.statements) ? row.statements.join('') : ''
  if (sha256(sql) !== __migration.sha256) throw new Error('divergent A7MC schema ledger source')
  return 'applied'

}

async function connect_database() {

  next_env.loadEnvConfig(__root, false)
  const url          = process.env.SUPABASE_DB_URL
  const expected_ref = process.env.RELEASE_SCHEMA_EXPECTED_PROJECT_REF
  return connect_release_schema_database(url, expected_ref)

}

async function ledger_rows(client) {

  const result = await client.query(`
    select target.version, target.name, target.statements, target.idempotency_key,
           predecessor.version as prior_version,
           predecessor.name as prior_name,
           predecessor.statements as prior_statements,
           ledger_tail.version as ledger_tail_version,
           ledger_tail.name as ledger_tail_name,
           ledger_tail.statements as ledger_tail_statements
      from (select 1) anchor
      left join lateral (
        select candidate.version, candidate.name, candidate.statements, candidate.idempotency_key
          from supabase_migrations.schema_migrations candidate
         where candidate.name = $1 or candidate.name ~ '_147$'
         order by candidate.version
      ) target on true
      left join lateral (
        select candidate.version, candidate.name, candidate.statements
          from supabase_migrations.schema_migrations candidate
         where candidate.version < target.version
         order by candidate.version desc
         limit 1
      ) predecessor on true
      left join lateral (
        select candidate.version, candidate.name, candidate.statements
          from supabase_migrations.schema_migrations candidate
         order by candidate.version desc
         limit 1
      ) ledger_tail on true
     order by target.version
  `, [__migration.name])
  return result.rows

}

async function object_state(client) {

  const table_result = await client.query(`
    select count(*)::int as n
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname = any($1::text[])
  `, [__tables])
  const function_result = await client.query(`
    select count(*)::int as n
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any($1::text[])
  `, [__functions.map(spec => spec[0])])
  const tables    = Number(table_result.rows[0]?.n ?? 0)
  const functions = Number(function_result.rows[0]?.n ?? 0)
  if (tables === 0 && functions === 0) return 'missing'
  if (tables === __tables.length && functions === __functions.length) return 'applied'
  return 'drift'

}

async function schema_state(client) {

  const rows   = await ledger_rows(client)
  const ledger = verify_a7mc_schema_ledger_rows(rows)
  const object = await object_state(client)
  if (ledger === 'missing' && object === 'missing') return { state: 'missing', row: null }
  if (ledger === 'applied' && object === 'applied') return { state: 'applied', row: rows[0] }
  return { state: 'drift', row: rows[0] ?? null }

}

async function runtime_access(client) {

  const tables = await client.query(`
    select c.relname as name,
           pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as can_select,
           pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as can_insert,
           pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') as can_update,
           pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') as can_delete
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname = any($1::text[])
     order by c.relname
  `, [Object.keys(__runtime_table_privileges)])
  const role = await client.query(`
    select coalesce((
             select r.rolbypassrls
               from pg_catalog.pg_roles r
              where r.rolname = 'service_role'
           ), false) as bypass_rls,
           pg_catalog.has_schema_privilege('service_role', 'public', 'USAGE') as public_usage,
           pg_catalog.has_schema_privilege('service_role', 'extensions', 'USAGE') as extensions_usage,
           pg_catalog.has_function_privilege(
             'service_role', 'extensions.digest(text,text)', 'EXECUTE'
           ) as digest_execute
  `)
  return { role: role.rows[0] ?? null, tables: tables.rows }

}

/**
 * @description Verifies existing service-role prerequisites without widening legacy privileges.
 * @param {Array<object>} tables Effective legacy table privileges.
 * @param {object | null} role Effective role, schema, and digest privileges.
 * @returns {void}
 */
export function verify_a7mc_runtime_access(tables, role) {

  const access_fields = {
    DELETE: 'can_delete',
    INSERT: 'can_insert',
    SELECT: 'can_select',
    UPDATE: 'can_update',
  }
  if (tables.length !== Object.keys(__runtime_table_privileges).length
      || tables.some(row => __runtime_table_privileges[row.name] === undefined)
      || role?.bypass_rls !== true
      || role?.public_usage !== true
      || role?.extensions_usage !== true
      || role?.digest_execute !== true) {
    throw new Error('migration 147 service-role runtime prerequisite drift')
  }
  for (const [name, privileges] of Object.entries(__runtime_table_privileges)) {
    const matches = tables.filter(row => row.name === name)
    if (matches.length !== 1
        || privileges.some(privilege => matches[0][access_fields[privilege]] !== true)) {
      throw new Error(`migration 147 service-role runtime prerequisite drift for ${name}`)
    }
  }

}

async function verify_runtime_access(client) {

  const access = await runtime_access(client)
  verify_a7mc_runtime_access(access.tables, access.role)

}

async function schema_catalog(client) {

  const server = await client.query("select current_setting('server_version_num')::integer as version_num")
  const server_version_num = Number(server.rows[0]?.version_num)
  if (!Number.isSafeInteger(server_version_num) || server_version_num < 140000) {
    throw new Error('migration 147 unsupported PostgreSQL version')
  }
  const maintain_columns = server_version_num >= 170000
    ? `pg_catalog.has_table_privilege('service_role', c.oid, 'MAINTAIN') as service_maintain,
           pg_catalog.has_table_privilege('anon', c.oid, 'MAINTAIN') as anon_maintain,
           pg_catalog.has_table_privilege('authenticated', c.oid, 'MAINTAIN') as authenticated_maintain,`
    : `false as service_maintain,
           false as anon_maintain,
           false as authenticated_maintain,`
  const tables = await client.query(`
    select c.relname as name, c.relrowsecurity, c.relforcerowsecurity, c.relacl::text as acl
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname = any($1::text[])
     order by c.relname
  `, [__tables])
  const table_grants = await client.query(`
    select c.relname as name,
           coalesce(r.rolname, 'PUBLIC') as grantee,
           a.privilege_type,
           a.is_grantable,
           r.oid = c.relowner as is_owner
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
      ) a
      left join pg_catalog.pg_roles r on r.oid = a.grantee
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname = any($1::text[])
     order by c.relname, grantee, a.privilege_type
  `, [__tables])
  const table_access = await client.query(`
    select c.relname as name,
           pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
           pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
           pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
           pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') as service_delete,
           pg_catalog.has_table_privilege('service_role', c.oid, 'TRUNCATE') as service_truncate,
           pg_catalog.has_table_privilege('service_role', c.oid, 'REFERENCES') as service_references,
           pg_catalog.has_table_privilege('service_role', c.oid, 'TRIGGER') as service_trigger,
           ${maintain_columns}
           (pg_catalog.has_table_privilege('anon', c.oid, 'SELECT')
             or pg_catalog.has_table_privilege('anon', c.oid, 'INSERT')
             or pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE')
             or pg_catalog.has_table_privilege('anon', c.oid, 'DELETE')
             or pg_catalog.has_table_privilege('anon', c.oid, 'TRUNCATE')
             or pg_catalog.has_table_privilege('anon', c.oid, 'REFERENCES')
             or pg_catalog.has_table_privilege('anon', c.oid, 'TRIGGER')) as anon_any,
           (pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'UPDATE')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'DELETE')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'TRUNCATE')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'REFERENCES')
             or pg_catalog.has_table_privilege('authenticated', c.oid, 'TRIGGER')) as authenticated_any
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relname = any($1::text[])
     order by c.relname
  `, [__tables])
  const functions = await client.query(`
    select p.proname as name,
           pg_catalog.oidvectortypes(p.proargtypes) as args,
           p.prosecdef as security_definer,
           p.proconfig as config,
           encode(extensions.digest(convert_to(p.prosrc, 'UTF8'), 'sha256'), 'hex') as body_sha256
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any($1::text[])
     order by p.proname, args
  `, [__functions.map(spec => spec[0])])
  const function_grants = await client.query(`
    select p.proname as name,
           pg_catalog.oidvectortypes(p.proargtypes) as args,
           coalesce(r.rolname, 'PUBLIC') as grantee,
           a.privilege_type,
           a.is_grantable,
           r.oid = p.proowner as is_owner
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
      ) a
      left join pg_catalog.pg_roles r on r.oid = a.grantee
     where n.nspname = 'public' and p.proname = any($1::text[])
     order by p.proname, args, grantee, a.privilege_type
  `, [__functions.map(spec => spec[0])])
  const function_access = await client.query(`
    select p.proname as name,
           pg_catalog.oidvectortypes(p.proargtypes) as args,
           pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') as service_execute,
           pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
           pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any($1::text[])
     order by p.proname, args
  `, [__functions.map(spec => spec[0])])
  const indexes = await client.query(`
    select c.relname as name, i.indisvalid, i.indisready, i.indisunique,
           pg_catalog.pg_get_indexdef(i.indexrelid) as definition
      from pg_catalog.pg_index i
      join pg_catalog.pg_class c on c.oid = i.indexrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname like 'idx_a7mc_%'
     order by c.relname
  `)
  const sequence_grants = await client.query(`
    select coalesce(r.rolname, 'PUBLIC') as grantee,
           a.privilege_type,
           a.is_grantable,
           r.oid = c.relowner as is_owner
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(c.relacl, pg_catalog.acldefault('S', c.relowner))
      ) a
      left join pg_catalog.pg_roles r on r.oid = a.grantee
     where n.nspname = 'public'
       and c.relkind = 'S'
       and c.relname = 'a7mc_device_audit_id_seq'
     order by grantee, a.privilege_type
  `)
  const sequence_access = await client.query(`
    select pg_catalog.has_sequence_privilege('service_role', c.oid, 'USAGE') as service_usage,
           pg_catalog.has_sequence_privilege('service_role', c.oid, 'SELECT') as service_select,
           pg_catalog.has_sequence_privilege('service_role', c.oid, 'UPDATE') as service_update,
           pg_catalog.has_sequence_privilege('anon', c.oid, 'USAGE') as anon_usage,
           pg_catalog.has_sequence_privilege('anon', c.oid, 'SELECT') as anon_select,
           pg_catalog.has_sequence_privilege('anon', c.oid, 'UPDATE') as anon_update,
           pg_catalog.has_sequence_privilege('authenticated', c.oid, 'USAGE') as authenticated_usage,
           pg_catalog.has_sequence_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
           pg_catalog.has_sequence_privilege('authenticated', c.oid, 'UPDATE') as authenticated_update
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'S'
       and c.relname = 'a7mc_device_audit_id_seq'
  `)
  return {
    function_access: function_access.rows,
    function_grants: function_grants.rows,
    functions      : functions.rows,
    indexes        : indexes.rows,
    sequence_grants: sequence_grants.rows,
    sequence_access: sequence_access.rows[0] ?? null,
    server_version_num,
    table_access   : table_access.rows,
    table_grants   : table_grants.rows,
    tables         : tables.rows,
  }

}

/**
 * @description Verifies exact direct and effective table ACLs for the A7MC runtime role.
 * @param {Array<object>} rows Expanded table ACL rows from pg_catalog.
 * @param {Array<object>} access Effective table access rows from pg_catalog.
 * @param {number} [server_version_num] PostgreSQL server version number.
 * @returns {void}
 */
export function verify_a7mc_table_grants(rows, access, server_version_num = 160000) {

  if (!Number.isSafeInteger(server_version_num) || server_version_num < 140000) {
    throw new Error('migration 147 unsupported PostgreSQL version')
  }
  const owner_privileges = server_version_num >= 170000
    ? [...__base_table_privileges, 'MAINTAIN'].sort()
    : __base_table_privileges
  const access_fields = {
    DELETE    : 'service_delete',
    INSERT    : 'service_insert',
    MAINTAIN  : 'service_maintain',
    REFERENCES: 'service_references',
    SELECT    : 'service_select',
    TRIGGER   : 'service_trigger',
    TRUNCATE  : 'service_truncate',
    UPDATE    : 'service_update',
  }
  if (rows.some(row => !__tables.includes(row.name)) || access.length !== __tables.length) {
    throw new Error('migration 147 table grant drift')
  }
  for (const table of __tables) {
    const expected = __table_privileges[table]
    const direct   = rows.filter(row => row.name === table)
    const owner    = direct.filter(row => row.is_owner === true)
    const service  = direct.filter(row => row.grantee === 'service_role' && row.is_owner !== true)
    const other    = direct.filter(row => row.is_owner !== true && row.grantee !== 'service_role')
    const effective = access.filter(row => row.name === table)
    if (expected === undefined
        || owner.some(row => row.grantee !== 'postgres')
        || owner.map(row => row.privilege_type).sort().join(',') !== owner_privileges.join(',')
        || service.map(row => row.privilege_type).sort().join(',') !== expected.join(',')
        || other.length > 0
        || direct.some(row => row.is_grantable === true)
        || effective.length !== 1
        || effective[0].anon_any !== false
        || effective[0].authenticated_any !== false
        || effective[0].anon_maintain !== false
        || effective[0].authenticated_maintain !== false
        || owner_privileges.some(privilege => (
          effective[0][access_fields[privilege]] !== expected.includes(privilege)
        ))) {
      throw new Error(`migration 147 table grant drift for ${table}`)
    }
  }

}

/**
 * @description Verifies exact direct and effective function ACLs for the A7MC runtime role.
 * @param {Array<object>} rows Expanded function ACL rows from pg_catalog.
 * @param {Array<object>} access Effective function access rows from pg_catalog.
 * @returns {void}
 */
export function verify_a7mc_function_grants(rows, access) {

  if (rows.some(row => !__functions.some(spec => spec[0] === row.name && spec[1] === row.args))
      || access.length !== __functions.length) {
    throw new Error('migration 147 function grant drift')
  }
  for (const [name, args] of __functions) {
    const direct    = rows.filter(row => row.name === name && row.args === args)
    const owner     = direct.filter(row => row.is_owner === true)
    const service   = direct.filter(row => row.grantee === 'service_role' && row.is_owner !== true)
    const other     = direct.filter(row => row.is_owner !== true && row.grantee !== 'service_role')
    const effective = access.filter(row => row.name === name && row.args === args)
    if (owner.length !== 1
        || owner[0].grantee !== 'postgres'
        || owner[0].privilege_type !== 'EXECUTE'
        || service.length !== 1
        || service[0].privilege_type !== 'EXECUTE'
        || other.length > 0
        || direct.some(row => row.is_grantable === true)
        || effective.length !== 1
        || effective[0].service_execute !== true
        || effective[0].anon_execute !== false
        || effective[0].authenticated_execute !== false) {
      throw new Error(`migration 147 function grant drift for ${name}`)
    }
  }

}

async function verify_catalog(client, verify_ledger = true) {

  const catalog = await schema_catalog(client)
  if (catalog.tables.length !== __tables.length
      || catalog.tables.some(row => row.relrowsecurity !== true)) {
    throw new Error('migration 147 table RLS drift')
  }
  verify_a7mc_table_grants(catalog.table_grants, catalog.table_access, catalog.server_version_num)
  if (catalog.functions.length !== __functions.length) throw new Error('migration 147 function count drift')
  for (const [name, args] of __functions) {
    const matches = catalog.functions.filter(row => row.name === name && row.args === args)
    if (matches.length !== 1) throw new Error(`migration 147 function signature drift for ${name}`)
    const row = matches[0]
    const search_path = Array.isArray(row.config) && row.config.length === 1 ? row.config[0] : ''
    if (row.security_definer !== false
        || !['search_path=', 'search_path=""'].includes(search_path)
        || !/^[0-9a-f]{64}$/.test(row.body_sha256)) {
      throw new Error(`migration 147 function security drift for ${name}`)
    }
  }
  verify_a7mc_function_grants(catalog.function_grants, catalog.function_access)
  verify_a7mc_sequence_grants(catalog.sequence_grants, catalog.sequence_access)
  if (catalog.indexes.length < 8
      || catalog.indexes.some(row => row.indisvalid !== true || row.indisready !== true)) {
    throw new Error('migration 147 index drift')
  }
  if (verify_ledger) {
    const rows = await ledger_rows(client)
    if (verify_a7mc_schema_ledger_rows(rows) !== 'applied') throw new Error('migration 147 ledger missing')
    const expected = `lua-aegis-catalog-sha256:${sha256(JSON.stringify(catalog))}`
    if (rows[0].idempotency_key !== expected) throw new Error('migration 147 catalog signature drift')
  }
  return catalog

}

/**
 * @description Verifies that the A7MC audit sequence is service-role only with its exact privileges.
 * @param {Array<{grantee: string, privilege_type: string, is_grantable: boolean, is_owner: boolean}>} rows Expanded sequence ACL rows.
 * @param {Record<string, boolean> | null} access Effective sequence privileges for exposed roles.
 * @returns {void}
 */
export function verify_a7mc_sequence_grants(rows, access) {

  const forbidden = rows.filter(row => ['PUBLIC', 'anon', 'authenticated'].includes(row.grantee))
  const unexpected = rows.filter(row => row.grantee !== 'service_role' && row.is_owner !== true)
  const service    = rows
    .filter(row => row.grantee === 'service_role')
    .map(row => row.privilege_type)
    .sort()
  const owner = rows
    .filter(row => row.is_owner === true)
    .map(row => row.privilege_type)
    .sort()
  if (forbidden.length > 0
      || unexpected.length > 0
      || rows.filter(row => row.is_owner === true).some(row => row.grantee !== 'postgres')
      || service.join(',') !== 'USAGE'
      || owner.join(',') !== 'SELECT,UPDATE,USAGE'
      || rows.some(row => row.is_grantable === true)
      || access?.service_usage !== true
      || access?.service_select !== false
      || access?.service_update !== false
      || access?.anon_usage !== false
      || access?.anon_select !== false
      || access?.anon_update !== false
      || access?.authenticated_usage !== false
      || access?.authenticated_select !== false
      || access?.authenticated_update !== false) {
    throw new Error('migration 147 sequence grant drift')
  }

}

/**
 * @description Reserves migration 147 from database time after the live ledger maximum.
 * @param {object} client Connected PostgreSQL client.
 * @returns {Promise<string>} Strictly increasing 14-digit version.
 */
export async function a7mc_schema_ledger_version(client) {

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
  const version = BigInt(db_version) > BigInt(max_version) ? BigInt(db_version) : BigInt(max_version) + 1n
  return String(version).padStart(14, '0')

}

async function record_migration(client) {

  const catalog = await schema_catalog(client)
  const version = await a7mc_schema_ledger_version(client)
  await client.query(`
    insert into supabase_migrations.schema_migrations (
      version, statements, name, created_by, idempotency_key, rollback
    ) values ($1, array[$2]::text[], $3, current_user, $4, null)
  `, [
    version,
    migration_sql(),
    __migration.name,
    `lua-aegis-catalog-sha256:${sha256(JSON.stringify(catalog))}`,
  ])

}

/**
 * @description Applies migration 147 only after the complete 142-146 chain verifies.
 * @param {object} client Connected PostgreSQL client.
 * @param {object} operations Injectable operations for transaction contract tests.
 * @returns {Promise<void>}
 */
export async function apply_a7mc_schema(client, operations = {}) {

  const verify_base = operations.verify_base ?? verify_release_schema_database
  const verify_runtime = operations.verify_runtime ?? verify_runtime_access
  const get_state   = operations.get_state ?? schema_state
  const apply_sql   = operations.apply_sql ?? (async target => target.query(migration_sql()))
  const verify      = operations.verify ?? verify_catalog
  const record      = operations.record ?? record_migration
  const final_check = operations.final_check ?? (async target => {

    await verify_release_schema_database(target)
    await verify_runtime_access(target)
    const state = await schema_state(target)
    if (state.state !== 'applied') throw new Error('migration 147 is missing after apply')
    await verify_catalog(target)

  })

  const lock = await client.query("select pg_try_advisory_lock(hashtext('lua-aegis-a7mc-schema-147')) as acquired")
  if (lock.rows[0]?.acquired !== true) throw new Error('another A7MC schema migration holds the advisory lock')
  try {
    await client.query('begin')
    try {
      await client.query("set local lock_timeout = '5s'")
      await client.query("set local statement_timeout = '10min'")
      await client.query('lock table supabase_migrations.schema_migrations in share row exclusive mode')
      await verify_base(client)
      await verify_runtime(client)
      const state = await get_state(client)
      if (state.state === 'drift') throw new Error('migration 147 is partially applied or drifted')
      if (state.state === 'missing') {
        await apply_sql(client)
        await verify(client, false)
        await record(client)
        await verify(client, true)
      } else {
        await verify(client, true)
      }
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }
  } finally {
    await client.query("select pg_advisory_unlock(hashtext('lua-aegis-a7mc-schema-147'))")
  }
  await final_check(client)

}

async function check_a7mc_schema(client) {

  await verify_release_schema_database(client)
  await verify_runtime_access(client)
  const state = await schema_state(client)
  if (state.state !== 'applied') throw new Error(`migration 147 is ${state.state}`)
  await verify_catalog(client)

}

async function preflight_a7mc_schema(client) {

  await verify_release_schema_database(client)
  await verify_runtime_access(client)
  const state = await schema_state(client)
  if (state.state === 'drift') throw new Error('migration 147 is partially applied or drifted')
  if (state.state === 'applied') await verify_catalog(client)
  return state.state

}

async function main() {

  const mode = process.argv[2] ?? '--check'
  if (!['--source-check', '--preflight', '--check', '--apply'].includes(mode)) {
    throw new Error('usage: db_migrate_a7mc_20260823.mjs [--source-check|--preflight|--check|--apply]')
  }
  verify_a7mc_schema_source()
  if (mode === '--source-check') {
    console.log('[ - A7MC_SCHEMA - ] migration 147 source verified')
    return
  }
  if (mode === '--apply') {
    if (process.env.A7MC_SCHEMA_MIGRATION_APPROVED !== '1'
        || process.env.A7MC_SCHEMA_BACKUP_CONFIRMED !== '1') {
      throw new Error('A7MC schema apply requires explicit approval and backup confirmation')
    }
    verify_a7mc_schema_backup(process.env.A7MC_SCHEMA_BACKUP_PATH ?? '')
  }
  const client = await connect_database()
  try {
    if (mode === '--apply') await apply_a7mc_schema(client)
    else if (mode === '--preflight') {
      const state = await preflight_a7mc_schema(client)
      console.log(`[ - A7MC_SCHEMA - ] migration 147 preflight verified; state ${state}`)
    } else await check_a7mc_schema(client)
    if (mode !== '--preflight') {
      console.log(`[ - A7MC_SCHEMA - ] migration 147 ${mode === '--apply' ? 'applied and ' : ''}verified`)
    }
  } finally {
    await client.end()
  }

}

if (path.resolve(process.argv[1] ?? '') === __filename) {
  main().catch(error => {
    console.error(`[ - A7MC_SCHEMA - ] failed: ${error.message}`)
    process.exit(1)
  })
}
