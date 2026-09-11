#!/usr/bin/env node
// - Builds the isolated local PostgreSQL schema from reviewed migrations. - \\

import { readFile, readdir }       from 'node:fs/promises'
import { basename, resolve }       from 'node:path'
import pg                          from 'pg'

const { Client } = pg

const __migration_names = new Map([
  ['143_auth_nonce_uses.sql',                       'auth_nonce_uses_143'],
  ['144_session_terminal_receipts.sql',             'session_terminal_receipts_144'],
  ['145_v9_active_session_policy_v2.sql',            'v9_active_session_policy_v2_145'],
  ['146_session_terminal_receipts_purge_cron.sql',   'session_terminal_receipts_purge_cron_146'],
  ['147_a7mc_external_auth.sql',                     'a7mc_external_auth_147'],
])
const __skipped_migrations = new Set(['001_initial.sql'])

function __safe_error_message(error) {

  if (error instanceof Error && error.message) return error.message
  return 'unknown PostgreSQL bootstrap error'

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

function __postgrest_password() {

  if (process.env.POSTGREST_DB_PASSWORD) return process.env.POSTGREST_DB_PASSWORD
  try {
    return new URL(process.env.PGRST_DB_URI ?? '').password
  } catch {
    return ''
  }

}

function __application_password() {

  if (process.env.APP_DATABASE_PASSWORD) return process.env.APP_DATABASE_PASSWORD
  try {
    return new URL(process.env.APP_DATABASE_URL ?? '').password
  } catch {
    return ''
  }

}

async function __configure_roles(client, password, application_password) {

  if (typeof password !== 'string' || password.length < 32
      || typeof application_password !== 'string' || application_password.length < 32) {
    throw new Error('database login passwords must contain at least 32 characters')
  }

  await client.query(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin bypassrls;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticator') then
        create role authenticator nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'app_database') then
        create role app_database nologin;
      end if;
    end $$;
  `)
  const quoted = await client.query(
    'select quote_literal($1) as postgrest, quote_literal($2) as application',
    [password, application_password],
  )
  await client.query(`alter role authenticator login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password ${quoted.rows[0].postgrest}`)
  await client.query(`alter role app_database login nosuperuser nocreatedb nocreaterole noreplication bypassrls password ${quoted.rows[0].application}`)
  await client.query('alter role service_role nologin nosuperuser nocreatedb nocreaterole noreplication bypassrls')
  await client.query('alter role anon nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls')
  await client.query('alter role authenticated nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls')
  await client.query("alter role authenticator set statement_timeout = '30s'")
  await client.query("alter role authenticator set lock_timeout = '5s'")
  await client.query("alter role app_database set statement_timeout = '30s'")
  await client.query("alter role app_database set lock_timeout = '5s'")
  await client.query('revoke anon, authenticated, service_role from authenticator')
  await client.query('grant anon, authenticated, service_role to authenticator with inherit false, set true')
  await client.query('revoke service_role from app_database')
  await client.query('grant service_role to app_database with inherit true, set true')

}

async function __assert_empty_database(client) {

  const result = await client.query(`
    select count(*)::integer as count
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
  `)
  if (result.rows[0].count !== 0) {
    throw new Error('lua_aegis already contains public tables; refusing to overwrite it')
  }

}

async function __apply_migration(client, migration_path, migration_name) {

  const sql             = await readFile(migration_path, 'utf8')
  const is_concurrent   = /create\s+index\s+concurrently/i.test(sql)
  const ledger_version  = basename(migration_path, '.sql')
  const needs_enum_commit = basename(migration_path) === '072_plan_enum_expand.sql'

  if (is_concurrent || needs_enum_commit) {
    const statements = sql.split(/;\s*(?:\r?\n|$)/).map(value => value.trim()).filter(Boolean)
    for (const statement of statements) await client.query(statement)
    await client.query(
      'insert into supabase_migrations.schema_migrations(version, name, statements) values ($1, $2, $3)',
      [ledger_version, migration_name, [sql]],
    )
    return
  }

  await client.query('begin')
  try {
    await client.query(sql)
    await client.query(
      'insert into supabase_migrations.schema_migrations(version, name, statements) values ($1, $2, $3)',
      [ledger_version, migration_name, [sql]],
    )
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => {})
    throw error
  }

}

async function __lock_down_schema(client) {

  await client.query(`
    revoke create on schema public from public;
    revoke all on all tables in schema public from public, anon, authenticated;
    revoke all on all sequences in schema public from public, anon, authenticated;
    revoke all on all functions in schema public from public, anon, authenticated;
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant usage, select, update on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
    alter default privileges in schema public revoke execute on functions from public;
    alter default privileges in schema public grant all on tables to service_role;
    alter default privileges in schema public grant usage, select, update on sequences to service_role;
    alter default privileges in schema public grant execute on functions to service_role;
  `)

}

async function main() {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive db op blocked in production — run manually with explicit confirmation')
  }

  const database_url = __assert_local_database_url(process.env.LOCAL_DATABASE_URL ?? '')
  const password     = __postgrest_password()
  const application_password = __application_password()
  const migrations  = resolve(process.cwd(), 'core', 'database', 'migrations')
  const local_parity = resolve(process.cwd(), '..', 'deploy', 'postgres', 'local_schema_parity.sql')
  const files       = (await readdir(migrations))
    .filter(file => /^\d{3}_[a-z0-9_]+\.sql$/.test(file) && !__skipped_migrations.has(file))
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
  if (files.at(0) !== '001_init_schema.sql' || files.at(-1) !== '147_a7mc_external_auth.sql') {
    throw new Error('migration set is incomplete or ordered incorrectly')
  }

  const client = new Client({ connectionString: database_url })
  await client.connect()
  try {
    await __assert_empty_database(client)
    await __configure_roles(client, password, application_password)
    await client.query('create schema if not exists extensions authorization postgres')
    await client.query('create extension if not exists pgcrypto with schema extensions')
    await client.query('create extension if not exists "uuid-ossp" with schema extensions')
    await client.query('create extension if not exists pg_cron')
    await client.query(`alter database lua_aegis set search_path = '"$user", public, extensions'`)
    await client.query(`set search_path = public, extensions, pg_catalog`)
    await client.query('create schema if not exists supabase_migrations authorization postgres')
    await client.query(`
      create table if not exists supabase_migrations.schema_migrations (
        version    text primary key,
        statements text[] not null default '{}',
        name       text not null unique
      )
    `)

    for (const file of files) {
      const name = __migration_names.get(file) ?? basename(file, '.sql')
      process.stdout.write(`[ - POSTGRES - ] ${file.padEnd(54)} `)
      await __apply_migration(client, resolve(migrations, file), name)
      console.log('ok')
    }

    await client.query(await readFile(local_parity, 'utf8'))
    await __lock_down_schema(client)
    const result = await client.query(`
      select count(*)::integer as count
        from information_schema.tables
       where table_schema = 'public'
         and table_type = 'BASE TABLE'
    `)
    console.log(`[ - POSTGRES - ] schema ready with ${result.rows[0].count} public tables`)
  } finally {
    await client.end()
  }

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - POSTGRES - ] bootstrap failed: ${__safe_error_message(error)}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
