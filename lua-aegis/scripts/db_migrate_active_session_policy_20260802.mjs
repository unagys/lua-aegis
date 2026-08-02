#!/usr/bin/env node
// - Applies active-session policy migrations after an operator confirms a verified logical backup. - \\

import fs                         from 'node:fs'
import path                       from 'node:path'
import { fileURLToPath }          from 'node:url'
import next_env                   from '@next/env'
import pg                         from 'pg'

const __filename       = fileURLToPath(import.meta.url)
const __dirname        = path.dirname(__filename)
const __root           = path.resolve(__dirname, '..')
const __migration_file = '137_v9_active_session_policy.sql'
const __index_file     = '138_v9_active_session_policy_indexes.sql'
const __bulk_file      = '139_v9_active_session_bulk_user_targets.sql'
const __check_file     = '140_v9_check_active_session_policy.sql'
const __delete_file    = '141_user_delete_session_fence.sql'

async function main() {

  next_env.loadEnvConfig(__root, false)

  if (process.env.ACTIVE_SESSION_POLICY_MIGRATION_APPROVED !== '1'
      || process.env.ACTIVE_SESSION_POLICY_BACKUP_CONFIRMED !== '1') {
    throw new Error('active-session policy migration requires explicit approval and backup confirmation')
  }
  if (process.env.ACTIVE_SESSION_POLICY_REFRESH === 'on') {
    throw new Error('active-session policy migration cannot run while policy ownership is enabled')
  }

  const url = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL
  if (!url) throw new Error('SUPABASE_DB_URL / DATABASE_URL is required for the active-session migration')

  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await client.connect()

  try {
    const guard = await client.query(
      "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name in ('sessions','users','scripts')",
    )
    if (guard.rows[0].n !== 3) throw new Error('connected database is not the Lua Aegis session schema')

    const sql = [__migration_file, __bulk_file, __check_file, __delete_file]
      .map(file => fs.readFileSync(path.join(__root, 'core/database/migrations', file), 'utf8'))
      .join('\n')
    await client.query('begin')
    try {
      await client.query("set local lock_timeout = '5s'")
      await client.query("set local statement_timeout = '120s'")
      await client.query(sql)
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    }

    const index_sql = fs.readFileSync(path.join(__root, 'core/database/migrations', __index_file), 'utf8')
    const index_statements = index_sql
      .split(';')
      .map(statement => statement.trim())
      .filter(Boolean)
    await client.query("set lock_timeout = '5s'")
    await client.query("set statement_timeout = '10min'")
    for (const statement of index_statements) {
      await client.query(statement)
    }

    const column = await client.query(
      "select count(*)::int as n from information_schema.columns where table_schema='public' and table_name='sessions' and column_name='auth_kind'",
    )
    if (column.rows[0].n !== 1) throw new Error('active-session authority column verification failed')

    const constraint = await client.query(
      "select count(*)::int as n from pg_constraint where conrelid='public.sessions'::regclass and conname='sessions_auth_kind_check' and convalidated=true",
    )
    if (constraint.rows[0].n !== 1) throw new Error('active-session authority constraint verification failed')

    const indexes = await client.query(
      "select count(*)::int as n from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_index i on i.indexrelid=c.oid where n.nspname='public' and c.relname in ('idx_sessions_v9_policy_user','idx_sessions_v9_policy_script','idx_sessions_v9_policy_claimed') and i.indisvalid=true and i.indisready=true",
    )
    if (indexes.rows[0].n !== 3) throw new Error('active-session policy index verification failed')

    const functions = await client.query(
      "select count(*)::int as n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and ((p.proname='v9_stamp_active_session_auth_kind' and p.pronargs=2) or (p.proname='session_clear_ws_token_atomic' and p.pronargs=2) or (p.proname='v9_refresh_active_session_policy' and p.pronargs=3) or (p.proname='v9_check_active_session_policy' and p.pronargs=2) or (p.proname='v9_evaluate_active_session_policy_internal' and p.pronargs=4) or (p.proname='v9_active_sessions_for_user' and p.pronargs=2) or (p.proname='v9_active_sessions_for_users' and p.pronargs=2) or (p.proname='v9_active_sessions_for_script' and p.pronargs=2) or (p.proname='v9_active_claimed_sessions_for_project' and p.pronargs=1) or (p.proname='user_delete_with_session_expiry' and p.pronargs=2))",
    )
    if (functions.rows[0].n !== 10) throw new Error('active-session policy function verification failed')

    const forbidden = await client.query(
      "select count(*)::int as n from information_schema.routine_privileges where specific_schema='public' and routine_name in ('v9_stamp_active_session_auth_kind','session_clear_ws_token_atomic','v9_refresh_active_session_policy','v9_check_active_session_policy','v9_evaluate_active_session_policy_internal','v9_active_sessions_for_user','v9_active_sessions_for_users','v9_active_sessions_for_script','v9_active_claimed_sessions_for_project','user_delete_with_session_expiry') and grantee in ('PUBLIC','anon','authenticated') and privilege_type='EXECUTE'",
    )
    if (forbidden.rows[0].n !== 0) throw new Error('active-session policy function privilege verification failed')

    const service_role = await client.query(
      "select count(*)::int as n from information_schema.routine_privileges where specific_schema='public' and routine_name in ('v9_stamp_active_session_auth_kind','session_clear_ws_token_atomic','v9_refresh_active_session_policy','v9_check_active_session_policy','v9_active_sessions_for_user','v9_active_sessions_for_users','v9_active_sessions_for_script','v9_active_claimed_sessions_for_project','user_delete_with_session_expiry') and grantee='service_role' and privilege_type='EXECUTE'",
    )
    if (service_role.rows[0].n !== 9) throw new Error('active-session service-role privilege verification failed')

    const internal_service_role = await client.query(
      "select has_function_privilege('service_role', 'public.v9_evaluate_active_session_policy_internal(text, uuid, boolean, integer)', 'EXECUTE') as allowed",
    )
    if (internal_service_role.rows[0].allowed !== false) throw new Error('active-session internal evaluator privilege verification failed')

    console.log(`[ - MIGRATE - ] applied and verified ${__migration_file}, ${__bulk_file}, ${__check_file}, and ${__delete_file}`)
  } finally {
    await client.end()
  }

}

main().catch(error => {
  console.error(`[ - MIGRATE - ] failed: ${error.message}`)
  process.exit(1)
})
