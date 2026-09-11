#!/usr/bin/env node
// - Restores one verified logical snapshot into an empty local PostgreSQL database. - \\

import { createHash }        from 'node:crypto'
import { createReadStream }  from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolve, sep }      from 'node:path'
import pg                    from 'pg'
import { parser }            from 'stream-json'
import { streamArray }       from 'stream-json/streamers/stream-array.js'

const { Client } = pg

const __batch_size        = 250
const __identifier_pattern = /^[a-z_][a-z0-9_]*$/

function __safe_error_message(error) {

  if (error instanceof Error && error.message) return error.message
  return 'unknown PostgreSQL restore error'

}

function __assert_identifier(value, label) {

  if (typeof value !== 'string' || !__identifier_pattern.test(value)) {
    throw new Error(`${label} is not a safe PostgreSQL identifier`)
  }

}

function __is_loopback_hostname(hostname) {

  if (hostname === 'localhost' || hostname === '::1' || hostname === '[::1]') return true
  const octets = hostname.split('.')
  return octets.length === 4
    && octets[0] === '127'
    && octets.every(octet => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)

}

function __assert_local_database_url(value) {

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('LOCAL_DATABASE_URL is invalid')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('LOCAL_DATABASE_URL must use PostgreSQL')
  }
  const hostname = url.hostname.toLowerCase()
  if (!__is_loopback_hostname(hostname)) {
    throw new Error('LOCAL_DATABASE_URL must stay on loopback')
  }
  if (url.pathname !== '/lua_aegis') {
    throw new Error('LOCAL_DATABASE_URL must target the isolated lua_aegis database')
  }
  if (url.search || url.hash) {
    throw new Error('LOCAL_DATABASE_URL must not contain query or fragment overrides')
  }
  return url.toString()

}

async function __resolve_snapshot_path(input) {

  const backup_root  = await realpath(resolve(process.cwd(), '..', 'backups'))
  const snapshot     = await realpath(resolve(input))
  if (!snapshot.startsWith(`${backup_root}${sep}`)) {
    throw new Error('snapshot path escaped the private backup root')
  }
  const snapshot_stat = await stat(snapshot)
  if (!snapshot_stat.isDirectory()) throw new Error('snapshot path is not a directory')
  return snapshot

}

async function __read_manifest(snapshot) {

  const manifest = JSON.parse(await readFile(resolve(snapshot, 'manifest.json'), 'utf8'))
  if (manifest?.format_version !== 3 || !Array.isArray(manifest.relations)) {
    throw new Error('snapshot manifest format is unsupported')
  }
  if (manifest.relation_count !== manifest.relations.length) {
    throw new Error('snapshot manifest relation count is invalid')
  }
  if (typeof manifest.schema_sha256 !== 'string'
      || !/^[0-9a-f]{64}$/.test(manifest.schema_sha256)) {
    throw new Error('snapshot schema hash is invalid')
  }

  const names = new Set()
  for (const relation of manifest.relations) {
    __assert_identifier(relation?.name, 'snapshot relation')
    if (names.has(relation.name)) throw new Error(`snapshot repeats relation ${relation.name}`)
    names.add(relation.name)
    if (!Number.isSafeInteger(relation.downloaded_count) || relation.downloaded_count < 0) {
      throw new Error(`${relation.name} has an invalid row count`)
    }
    if (typeof relation.content_sha256 !== 'string'
        || !/^[0-9a-f]{64}$/.test(relation.content_sha256)) {
      throw new Error(`${relation.name} has an invalid content hash`)
    }
  }
  return manifest

}

async function __read_schema(snapshot, manifest) {

  const source = await readFile(resolve(snapshot, 'schema.json'))
  const digest = createHash('sha256').update(source).digest('hex')
  if (digest !== manifest.schema_sha256) {
    throw new Error('snapshot schema hash does not match the manifest')
  }

  const schema = JSON.parse(source.toString('utf8'))
  if (!Array.isArray(schema) || schema.length !== manifest.relation_count) {
    throw new Error('snapshot schema relation count is invalid')
  }
  const relation_names = new Set()
  for (const relation of schema) {
    __assert_identifier(relation?.name, 'snapshot schema relation')
    if (relation_names.has(relation.name)) {
      throw new Error(`snapshot schema repeats relation ${relation.name}`)
    }
    relation_names.add(relation.name)
    if (!Array.isArray(relation.column_contracts) || !Array.isArray(relation.primary_key)) {
      throw new Error(`${relation.name} has an invalid schema contract`)
    }
    const names = new Set()
    for (const column of relation.column_contracts) {
      __assert_identifier(column?.name, `${relation.name} schema column`)
      if (names.has(column.name)
          || typeof column.native_type !== 'string'
          || !column.native_type
          || typeof column.not_null !== 'boolean') {
        throw new Error(`${relation.name} has an invalid column contract`)
      }
      names.add(column.name)
    }
    for (const column_name of relation.primary_key) {
      __assert_identifier(column_name, `${relation.name} primary-key column`)
      if (!names.has(column_name)) {
        throw new Error(`${relation.name} primary key is not present in its column contract`)
      }
    }
    if (new Set(relation.primary_key).size !== relation.primary_key.length) {
      throw new Error(`${relation.name} primary key repeats a column`)
    }
  }
  const manifest_names = manifest.relations.map(relation => relation.name).sort()
  if (JSON.stringify([...relation_names].sort()) !== JSON.stringify(manifest_names)) {
    throw new Error('snapshot schema relations do not match the manifest')
  }
  return schema

}

async function __hash_file(path) {

  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')

}

async function __verify_snapshot_files(snapshot, manifest) {

  for (const relation of manifest.relations) {
    const path   = resolve(snapshot, `${relation.name}.json`)
    const digest = await __hash_file(path)
    if (digest !== relation.content_sha256) {
      throw new Error(`${relation.name} content hash does not match the manifest`)
    }
  }

}

async function __assert_empty_target(client, manifest, schema) {

  const result = await client.query(`
    select table_name
      from information_schema.tables
     where table_schema = 'public'
       and table_type = 'BASE TABLE'
     order by table_name
  `)
  const target_names   = result.rows.map(row => row.table_name)
  const snapshot_names = manifest.relations.map(relation => relation.name).sort()
  if (JSON.stringify(target_names) !== JSON.stringify(snapshot_names)) {
    throw new Error('snapshot relations do not exactly match the local schema')
  }

  const column_result = await client.query(`
    select c.relname as table_name,
           a.attname as column_name,
           a.atttypid::regtype::text as native_type,
           a.attnotnull as not_null
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
     order by c.relname, a.attname
  `)
  const primary_result = await client.query(`
    select c.relname as table_name,
           jsonb_agg(a.attname order by key_column.ordinality) as primary_key
      from pg_constraint constraint_row
      join pg_class c on c.oid = constraint_row.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral unnest(constraint_row.conkey)
        with ordinality as key_column(attnum, ordinality)
      join pg_attribute a on a.attrelid = c.oid and a.attnum = key_column.attnum
     where n.nspname = 'public'
       and constraint_row.contype = 'p'
     group by c.relname
     order by c.relname
  `)
  const target_columns = new Map()
  for (const row of column_result.rows) {
    const columns = target_columns.get(row.table_name) ?? []
    columns.push({
      name       : row.column_name,
      native_type: row.native_type,
      not_null   : row.not_null,
    })
    target_columns.set(row.table_name, columns)
  }
  const target_primary_keys = new Map(
    primary_result.rows.map(row => [row.table_name, row.primary_key]),
  )
  for (const relation of schema) {
    const expected_columns = [...relation.column_contracts]
      .sort((left, right) => left.name.localeCompare(right.name))
    if (JSON.stringify(target_columns.get(relation.name) ?? []) !== JSON.stringify(expected_columns)) {
      throw new Error(`${relation.name} column contract does not match the snapshot`)
    }
    if (JSON.stringify(target_primary_keys.get(relation.name) ?? [])
        !== JSON.stringify(relation.primary_key)) {
      throw new Error(`${relation.name} primary key does not match the snapshot`)
    }
  }

  for (const name of target_names) {
    __assert_identifier(name, 'target relation')
    const count = await client.query(`select count(*)::bigint as count from public.${name}`)
    if (count.rows[0].count !== '0') {
      throw new Error(`${name} is not empty; refusing to overwrite it`)
    }
  }

}

async function __insert_batch(client, relation_name, rows) {

  if (rows.length === 0) return
  await client.query(
    `insert into public.${relation_name} overriding system value
     select * from jsonb_populate_recordset(null::public.${relation_name}, $1::jsonb)`,
    [JSON.stringify(rows)],
  )

}

async function __restore_relation(client, snapshot, relation) {

  const input = createReadStream(resolve(snapshot, `${relation.name}.json`))
    .pipe(parser.asStream())
    .pipe(streamArray.asStream())
  const rows = []
  let restored_count = 0

  for await (const entry of input) {
    if (!entry || typeof entry !== 'object' || !Object.hasOwn(entry, 'value')) {
      throw new Error(`${relation.name} contains an invalid streamed row`)
    }
    rows.push(entry.value)
    if (rows.length === __batch_size) {
      await __insert_batch(client, relation.name, rows)
      restored_count += rows.length
      rows.length = 0
    }
  }
  await __insert_batch(client, relation.name, rows)
  restored_count += rows.length
  if (restored_count !== relation.downloaded_count) {
    throw new Error(`${relation.name} restored row count does not match the manifest`)
  }

}

async function __reset_sequences(client) {

  const result = await client.query(`
    select n.nspname as schema_name,
           t.relname as table_name,
           a.attname as column_name,
           pg_get_serial_sequence(format('%I.%I', n.nspname, t.relname), a.attname) as sequence_name
      from pg_class t
      join pg_namespace n on n.oid = t.relnamespace
      join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
     where n.nspname = 'public'
       and t.relkind in ('r', 'p')
       and pg_get_serial_sequence(format('%I.%I', n.nspname, t.relname), a.attname) is not null
  `)
  for (const row of result.rows) {
    __assert_identifier(row.table_name, 'sequence table')
    __assert_identifier(row.column_name, 'sequence column')
    const maximum = await client.query(
      `select max(${row.column_name})::bigint as value from public.${row.table_name}`,
    )
    if (maximum.rows[0].value === null) {
      await client.query('select setval($1::regclass, 1, false)', [row.sequence_name])
    } else {
      await client.query('select setval($1::regclass, $2::bigint, true)', [
        row.sequence_name,
        maximum.rows[0].value,
      ])
    }
  }

}

async function __validate_foreign_keys(client) {

  const result = await client.query(`
    select source_namespace.nspname as source_schema,
           source_table.relname as source_table,
           target_namespace.nspname as target_schema,
           target_table.relname as target_table,
           constraint_row.conname as constraint_name,
           constraint_row.confmatchtype as match_type,
           jsonb_agg(
             jsonb_build_object(
               'source', source_column.attname,
               'target', target_column.attname
             )
             order by key_column.ordinality
           ) as columns
      from pg_constraint constraint_row
      join pg_class source_table on source_table.oid = constraint_row.conrelid
      join pg_namespace source_namespace on source_namespace.oid = source_table.relnamespace
      join pg_class target_table on target_table.oid = constraint_row.confrelid
      join pg_namespace target_namespace on target_namespace.oid = target_table.relnamespace
      cross join lateral unnest(constraint_row.conkey)
        with ordinality as key_column(attnum, ordinality)
      join pg_attribute source_column
        on source_column.attrelid = source_table.oid
       and source_column.attnum = key_column.attnum
      join pg_attribute target_column
        on target_column.attrelid = target_table.oid
       and target_column.attnum = constraint_row.confkey[key_column.ordinality]
     where constraint_row.contype = 'f'
       and source_namespace.nspname = 'public'
     group by source_namespace.nspname,
              source_table.relname,
              target_namespace.nspname,
              target_table.relname,
              constraint_row.conname,
              constraint_row.confmatchtype
     order by source_table.relname, constraint_row.conname
  `)
  for (const row of result.rows) {
    __assert_identifier(row.source_schema, 'foreign key source schema')
    __assert_identifier(row.source_table, 'foreign key source table')
    __assert_identifier(row.target_schema, 'foreign key target schema')
    __assert_identifier(row.target_table, 'foreign key target table')
    if (!Array.isArray(row.columns) || row.columns.length === 0) {
      throw new Error(`${row.constraint_name} has no foreign-key columns`)
    }
    for (const column of row.columns) {
      __assert_identifier(column.source, 'foreign key source column')
      __assert_identifier(column.target, 'foreign key target column')
    }

    const every_source_value = row.columns
      .map(column => `source_row.${column.source} is not null`)
      .join(' and ')
    const any_source_null = row.columns
      .map(column => `source_row.${column.source} is null`)
      .join(' or ')
    const any_source_value = row.columns
      .map(column => `source_row.${column.source} is not null`)
      .join(' or ')
    const target_match = row.columns
      .map(column => `target_row.${column.target} = source_row.${column.source}`)
      .join(' and ')
    const missing_target = `not exists (
      select 1
        from ${row.target_schema}.${row.target_table} target_row
       where ${target_match}
    )`
    const violation_filter = row.match_type === 's'
      ? `(${every_source_value}) and ${missing_target}`
      : row.match_type === 'f'
        ? `((${any_source_null}) and (${any_source_value}))
           or ((${every_source_value}) and ${missing_target})`
        : null
    if (!violation_filter) {
      throw new Error(`${row.constraint_name} uses an unsupported foreign-key match type`)
    }

    const violation = await client.query(`
      select exists (
        select 1
          from ${row.source_schema}.${row.source_table} source_row
         where ${violation_filter}
         limit 1
      ) as found
    `)
    if (violation.rows[0].found) {
      throw new Error(`${row.constraint_name} has an orphaned foreign-key value`)
    }
  }

}

async function main() {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive db op blocked in production — run manually with explicit confirmation')
  }

  const database_url = __assert_local_database_url(process.env.LOCAL_DATABASE_URL ?? '')
  const snapshot     = await __resolve_snapshot_path(process.argv[2] ?? '')
  const manifest     = await __read_manifest(snapshot)
  const schema       = await __read_schema(snapshot, manifest)

  const client = new Client({ connectionString: database_url })
  await client.connect()
  try {
    await __assert_empty_target(client, manifest, schema)
    console.log(`[ - RESTORE - ] verifying ${manifest.relation_count} snapshot files`)
    await __verify_snapshot_files(snapshot, manifest)
    await client.query('begin')
    try {
      await client.query("set local session_replication_role = 'replica'")
      for (const relation of manifest.relations) {
        process.stdout.write(`[ - RESTORE - ] ${relation.name.padEnd(42)} `)
        await __restore_relation(client, snapshot, relation)
        console.log(`ok ${relation.downloaded_count} rows`)
      }
      await __reset_sequences(client)
      await __validate_foreign_keys(client)
      await client.query('analyze')
      await client.query('commit')
    } catch (error) {
      await client.query('rollback').catch(() => {})
      throw error
    }
    console.log(`[ - RESTORE - ] complete: ${manifest.row_count} rows with foreign keys validated`)
  } finally {
    await client.end()
  }

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - RESTORE - ] failed: ${__safe_error_message(error)}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
