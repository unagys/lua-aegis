#!/usr/bin/env node
// - Creates a stabilized logical snapshot of every relation exposed by PostgREST. - \\

import { createClient }                              from '@supabase/supabase-js'
import next_env                                      from '@next/env'
import { spawn }                                     from 'node:child_process'
import { createHash }                                from 'node:crypto'
import { chmod, mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep }                     from 'node:path'
import { createInterface }                           from 'node:readline'
import { setTimeout as sleep }                       from 'node:timers/promises'
import * as backup_core                              from './db_backup_core.mjs'

const __page_size          = 1000
const __min_page_size      = 125
const __max_attempts       = 4
const __retry_backoff_ms   = 250
const __request_timeout_ms = 60_000

// - These relations must never disappear silently from a migration-grade backup. - \\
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
const __a7mc_relations = [
  'a7mc_signing_keys',
  'a7mc_releases',
  'a7mc_devices',
  'a7mc_sessions',
  'a7mc_device_audit',
]

// - This historical copy has no database primary key, so every column forms its stable order. - \\
const __fallback_order_by = {
  users_bak_thanhub_premium_2026_06_22: [
    'id',
    'project_id',
    'key_id',
    'discord_id',
    'hwid',
    'status',
    'total_execs',
    'last_seen_at',
    'expires_at',
    'note',
    'created_at',
    'updated_at',
    'user_key',
    'script_id',
    'fingerprint',
    'total_executions',
    'total_resets',
    'last_reset',
    'key_expire',
    'key_note',
    'ban_reason',
    'ban_until',
    'unban_token',
    'banned_ip_hash',
    'last_executor',
    'last_place_id',
    'last_login_ip_hash',
    'discord_username',
    'discord_avatar',
    'roblox_uids',
    'reward_click_id',
    'reward_id',
    'pending_reset_old_hwid',
    'total_sessions',
  ],
}

function safe_error_message(error) {

  if (error instanceof Error && error.message) return error.message
  return 'unknown backup error'

}

function supabase_error_message(error, status) {

  const code    = typeof error?.code === 'string' && error.code ? ` code ${error.code}` : ''
  const message = typeof error?.message === 'string' && error.message.trim()
    ? `: ${error.message.trim()}`
    : ''
  return `status ${status}${code}${message}`

}

function relation_page_error(spec, error, status) {

  const page_error = new Error(
    `${spec.name} page read failed: ${supabase_error_message(error, status)}`,
  )
  page_error.page_read = true
  page_error.transient = error?.code === '57014'
    || (Number.isInteger(status) && status >= 500 && status <= 599)
  return page_error

}

function is_page_read_error(error) {

  return error instanceof Error && error.page_read === true

}

function is_transient_page_error(error) {

  return is_page_read_error(error) && error.transient === true

}

function assert_safe_child(parent, child) {

  if (!child.startsWith(`${parent}${sep}`)) throw new Error('backup path escaped its root')

}

function fetch_with_timeout(input, init = {}) {

  const timeout_signal = AbortSignal.timeout(__request_timeout_ms)
  const signal         = init.signal
    ? AbortSignal.any([init.signal, timeout_signal])
    : timeout_signal
  return fetch(input, { ...init, signal })

}

function apply_cutoff(query, spec, cutoff_at) {

  if (!spec.cutoff_column) return query
  return query.or(`${spec.cutoff_column}.is.null,${spec.cutoff_column}.lte.${cutoff_at}`)

}

async function fetch_openapi(url, key) {

  const response = await fetch_with_timeout(new URL('/rest/v1/', url), {
    headers: {
      Accept       : 'application/openapi+json',
      Authorization: `Bearer ${key}`,
      apikey       : key,
    },
  })
  if (!response.ok) throw new Error(`PostgREST schema request failed with status ${response.status}`)
  return response.json()

}

async function count_relation(client, spec, cutoff_at) {

  let query = client
    .from(spec.name)
    .select('*', { count: 'exact', head: true })
  query = apply_cutoff(query, spec, cutoff_at)
  const { count, error, status } = await query
  if (error) {
    throw new Error(`${spec.name} exact count failed: ${supabase_error_message(error, status)}`)
  }
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error(`${spec.name} exact count was unavailable`)
  }
  return count

}

async function fetch_relation_page(client, spec, cutoff_at, select_columns, offset, limit) {

  let query = client.from(spec.name).select(select_columns)
  query = apply_cutoff(query, spec, cutoff_at)
  for (const column_name of spec.order_by) {
    query = query.order(column_name, { ascending: true, nullsFirst: true })
  }
  const { data, error, status } = await query.range(offset, offset + limit - 1)
  if (error) {
    throw relation_page_error(spec, error, status)
  }
  return data ?? []

}

async function assert_unique_identity_file(spec, path) {

  if (!spec.has_unique_identity) return

  const sorter = spawn('/usr/bin/sort', [path], {
    env  : {
      LC_ALL: 'C',
      TMPDIR: dirname(path),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr            = ''
  let previous_identity = null
  let duplicate_found   = false
  sorter.stderr.setEncoding('utf8')
  sorter.stderr.on('data', chunk => {
    if (stderr.length < 4096) stderr += chunk.slice(0, 4096 - stderr.length)
  })

  const close_promise = new Promise((resolve_close, reject_close) => {
    sorter.once('error', reject_close)
    sorter.once('close', code => resolve_close(code))
  })
  const lines = createInterface({ input: sorter.stdout, crlfDelay: Infinity })
  for await (const identity of lines) {
    if (identity === previous_identity) duplicate_found = true
    previous_identity = identity
  }

  const exit_code = await close_promise
  if (exit_code !== 0) {
    throw new Error(`${spec.name} identity sort failed${stderr ? `: ${stderr.trim()}` : ''}`)
  }
  if (duplicate_found) throw new Error(`${spec.name} returned a duplicate primary key`)

}

async function stream_relation_data(client, spec, cutoff_at, path, page_size) {

  const exact_count     = await count_relation(client, spec, cutoff_at)
  const file_hash       = createHash('sha256')
  const identity_hash   = createHash('sha256')
  const identity_state  = { previous_identity: null }
  const identity_path   = `${path}.identities`
  const handle          = await open(path, 'wx', 0o600)
  let identity_handle   = null
  let downloaded_count  = 0
  const pages           = backup_core.relation_page_plan(exact_count, page_size)

  const write_chunk = async chunk => {

    await handle.writeFile(chunk, 'utf8')
    file_hash.update(chunk)

  }

  try {
    identity_handle = spec.has_unique_identity
      ? await open(identity_path, 'wx', 0o600)
      : null
    await write_chunk('[')
    for (const page of pages) {
      const rows  = await fetch_relation_page(
        client,
        spec,
        cutoff_at,
        '*',
        page.offset,
        page.limit,
      )
      if (rows.length === 0 || rows.length > page.limit) {
        throw new Error(`${spec.name} returned an invalid page length`)
      }
      backup_core.validate_relation_page(spec, rows, identity_state)

      const serialized_rows = rows.map(row => JSON.stringify(row)).join(',')
      await write_chunk(downloaded_count === 0 ? serialized_rows : `,${serialized_rows}`)
      if (identity_handle) {
        const identities = rows
          .map(row => `${backup_core.relation_identity_key(spec, row)}\n`)
          .join('')
        await identity_handle.writeFile(identities, 'utf8')
      }
      for (const row of rows) {
        identity_hash.update(backup_core.relation_identity_key(spec, row))
        identity_hash.update('\n')
        downloaded_count++
      }
      if (rows.length < page.limit && downloaded_count < exact_count) {
        throw new Error(`${spec.name} returned a short page`)
      }
    }
    await write_chunk(']')
    await handle.sync()
  } finally {
    if (identity_handle) {
      await identity_handle.sync().catch(() => {})
      await identity_handle.close().catch(() => {})
    }
    await handle.close()
  }

  try {
    await assert_unique_identity_file(spec, identity_path)
  } finally {
    await rm(identity_path, { force: true }).catch(() => {})
  }

  const count_after = await count_relation(client, spec, cutoff_at)
  if (count_after !== exact_count || downloaded_count !== exact_count) {
    throw new Error(`${spec.name} changed during the streamed data pass`)
  }

  return {
    exact_count,
    downloaded_count,
    page_count      : pages.length,
    content_sha256 : file_hash.digest('hex'),
    identity_sha256: identity_hash.digest('hex'),
  }

}

async function verify_relation_identity(client, spec, cutoff_at, identity_path, page_size) {

  const exact_count = await count_relation(client, spec, cutoff_at)
  const identity_hash   = createHash('sha256')
  const identity_state  = { previous_identity: null }
  const select_columns  = spec.order_by.join(',')
  const identity_handle = spec.has_unique_identity
    ? await open(identity_path, 'wx', 0o600)
    : null
  let downloaded_count  = 0
  const pages            = backup_core.relation_page_plan(exact_count, page_size)

  try {
    for (const page of pages) {
      const rows  = await fetch_relation_page(
        client,
        spec,
        cutoff_at,
        select_columns,
        page.offset,
        page.limit,
      )
      if (rows.length === 0 || rows.length > page.limit) {
        throw new Error(`${spec.name} returned an invalid verification page length`)
      }
      backup_core.validate_relation_page(spec, rows, identity_state)
      if (identity_handle) {
        const identities = rows
          .map(row => `${backup_core.relation_identity_key(spec, row)}\n`)
          .join('')
        await identity_handle.writeFile(identities, 'utf8')
      }
      for (const row of rows) {
        identity_hash.update(backup_core.relation_identity_key(spec, row))
        identity_hash.update('\n')
        downloaded_count++
      }
      if (rows.length < page.limit && downloaded_count < exact_count) {
        throw new Error(`${spec.name} returned a short verification page`)
      }
    }
  } finally {
    if (identity_handle) {
      await identity_handle.sync().catch(() => {})
      await identity_handle.close().catch(() => {})
    }
  }

  try {
    await assert_unique_identity_file(spec, identity_path)
  } finally {
    await rm(identity_path, { force: true }).catch(() => {})
  }

  const count_after = await count_relation(client, spec, cutoff_at)
  if (count_after !== exact_count || downloaded_count !== exact_count) {
    throw new Error(`${spec.name} changed during the identity verification pass`)
  }

  return {
    exact_count,
    downloaded_count,
    page_count      : pages.length,
    identity_sha256: identity_hash.digest('hex'),
  }

}

async function capture_relation(client, spec, cutoff_at, staging_dir) {

  let last_error = null
  let page_size  = __page_size
  for (let attempt = 1; attempt <= __max_attempts; attempt++) {
    const attempt_path = resolve(staging_dir, `.${spec.name}.${attempt}.tmp`)
    const verify_path  = `${attempt_path}.verify.identities`
    assert_safe_child(staging_dir, attempt_path)
    assert_safe_child(staging_dir, verify_path)
    try {
      const data_pass     = await stream_relation_data(client, spec, cutoff_at, attempt_path, page_size)
      const identity_pass = await verify_relation_identity(client, spec, cutoff_at, verify_path, page_size)
      if (data_pass.exact_count !== identity_pass.exact_count
          || data_pass.downloaded_count !== identity_pass.downloaded_count
          || data_pass.identity_sha256 !== identity_pass.identity_sha256) {
        throw new Error(`${spec.name} changed between data and identity passes`)
      }

      const final_path = resolve(staging_dir, `${spec.name}.json`)
      assert_safe_child(staging_dir, final_path)
      await rename(attempt_path, final_path)
      return {
        exact_count          : data_pass.exact_count,
        downloaded_count     : data_pass.downloaded_count,
        page_count           : data_pass.page_count,
        page_size,
        verification_pages   : identity_pass.page_count,
        stabilization_attempt: attempt,
        content_sha256       : data_pass.content_sha256,
        identity_sha256      : data_pass.identity_sha256,
      }
    } catch (error) {
      last_error = error
      await rm(attempt_path, { force: true }).catch(() => {})
      await rm(`${attempt_path}.identities`, { force: true }).catch(() => {})
      await rm(verify_path, { force: true }).catch(() => {})
      if (is_page_read_error(error) && !is_transient_page_error(error)) throw error
      if (is_transient_page_error(error) && attempt < __max_attempts) {
        page_size = Math.max(__min_page_size, Math.floor(page_size / 2))
        await sleep(__retry_backoff_ms * attempt)
      }
    }
  }

  throw new Error(`${spec.name} did not stabilize: ${safe_error_message(last_error)}`)

}

async function write_private_json(path, value) {

  await writeFile(path, JSON.stringify(value, null, 2), {
    encoding: 'utf8',
    flag    : 'wx',
    mode    : 0o600,
  })

}

async function main() {

  const started_at = new Date().toISOString()
  next_env.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production')

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const expected_project_ref = process.env.RELEASE_SCHEMA_EXPECTED_PROJECT_REF
  if (!url || !key || !expected_project_ref) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and RELEASE_SCHEMA_EXPECTED_PROJECT_REF are required')
  }
  if (!/^[a-z0-9]{20}$/.test(expected_project_ref)) {
    throw new Error('RELEASE_SCHEMA_EXPECTED_PROJECT_REF is invalid')
  }
  const parsed_url = new URL(url)
  const canonical_source_url = `https://${expected_project_ref}.supabase.co`
  const fixture_local = process.env.NODE_ENV === 'test'
    && process.env.DB_BACKUP_FIXTURE_ALLOW_LOCAL === '1'
    && ['127.0.0.1', '::1'].includes(parsed_url.hostname)
  if (!fixture_local && (parsed_url.origin !== canonical_source_url
      || parsed_url.pathname !== '/'
      || parsed_url.search
      || parsed_url.hash
      || parsed_url.username
      || parsed_url.password)) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL does not match RELEASE_SCHEMA_EXPECTED_PROJECT_REF')
  }
  const source_url = fixture_local ? parsed_url.origin : canonical_source_url

  const openapi = await fetch_openapi(url, key)
  const specs   = backup_core.relation_specs_from_openapi(openapi, __fallback_order_by)
  const base_required_relations = process.env.RELEASE_SCHEMA_PRE_MIGRATION_BACKUP === '1'
    ? __required_relations.filter(name => name !== 'session_terminal_receipts')
    : __required_relations
  const required_relations = process.env.A7MC_SCHEMA_POST_MIGRATION_BACKUP === '1'
    ? [...base_required_relations, ...__a7mc_relations]
    : base_required_relations
  backup_core.assert_required_relations(specs, required_relations)

  const schema_sha256 = createHash('sha256')
    .update(backup_core.canonical_json(specs))
    .digest('hex')
  const client = createClient(url, key, {
    auth: {
      autoRefreshToken  : false,
      detectSessionInUrl: false,
      persistSession    : false,
    },
    global: { fetch: fetch_with_timeout },
  })

  const timestamp    = started_at.replace(/[:.]/g, '-').slice(0, 23)
  const backup_root  = resolve(process.cwd(), '..', 'backups')
  const staging_dir  = resolve(backup_root, `.snapshot_${timestamp}_${process.pid}.tmp`)
  const snapshot_dir = resolve(backup_root, `snapshot_${timestamp}`)
  assert_safe_child(backup_root, staging_dir)
  assert_safe_child(backup_root, snapshot_dir)

  await mkdir(backup_root, { recursive: true, mode: 0o700 })
  await chmod(backup_root, 0o700)
  await mkdir(staging_dir, { mode: 0o700 })

  const tables = []
  try {
    for (const spec of specs) {
      process.stdout.write(`[ - BACKUP - ] ${spec.name.padEnd(42)} `)
      const captured = await capture_relation(client, spec, started_at, staging_dir)
      tables.push({
        name                 : spec.name,
        primary_key          : spec.primary_key,
        order_by             : spec.order_by,
        cutoff_column        : spec.cutoff_column,
        cutoff_at            : spec.cutoff_column ? started_at : null,
        exact_count          : captured.exact_count,
        downloaded_count     : captured.downloaded_count,
        page_count           : captured.page_count,
        page_size            : captured.page_size,
        verification_pages   : captured.verification_pages,
        stabilization_attempt: captured.stabilization_attempt,
        content_sha256       : captured.content_sha256,
        identity_sha256      : captured.identity_sha256,
        completed_at         : new Date().toISOString(),
      })
      console.log(`ok ${captured.downloaded_count} rows`)
    }

    const manifest = backup_core.build_manifest({
      project_ref: expected_project_ref,
      source_url_sha256: createHash('sha256').update(source_url).digest('hex'),
      started_at,
      completed_at : new Date().toISOString(),
      page_size    : __page_size,
      schema_sha256,
      tables,
    })
    await write_private_json(resolve(staging_dir, 'manifest.json'), manifest)
    await rename(staging_dir, snapshot_dir)

    console.log(`[ - BACKUP - ] saved to: ${snapshot_dir}`)
    console.log(`[ - BACKUP - ] relations: ${manifest.relation_count} | rows: ${manifest.row_count}`)
  } catch (error) {
    await rm(staging_dir, { recursive: true, force: true }).catch(() => {})
    throw error
  }

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - BACKUP - ] failed: ${safe_error_message(error)}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
