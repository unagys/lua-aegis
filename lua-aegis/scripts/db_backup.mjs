#!/usr/bin/env node
// - Creates a stabilized logical snapshot of every relation exposed by PostgREST. - \\

import { createClient }                              from '@supabase/supabase-js'
import next_env                                      from '@next/env'
import { spawn }                                     from 'node:child_process'
import { createHash }                                from 'node:crypto'
import { createReadStream }                          from 'node:fs'
import { chmod, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep }                     from 'node:path'
import { createInterface }                           from 'node:readline'
import * as backup_core                              from './db_backup_core.mjs'

const __page_size          = 1000
const __max_attempts       = 3
const __request_timeout_ms = 60_000
const __partition_workers  = 6

// - These relations must never disappear silently from a migration-grade backup. - \\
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

const __primary_key_order = {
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
const __cutoff_disabled_relations = ['execution_receipts', 'loader_debug_daily']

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

  if (!spec.cutoff_column || !cutoff_at) return query
  return query.or(`${spec.cutoff_column}.is.null,${spec.cutoff_column}.lte.${cutoff_at}`)

}

function apply_partition_bounds(query, bounds) {

  if (!bounds) return query
  if (bounds.equals) {
    if (!/^[a-z_][a-z0-9_]*$/.test(bounds.column)) {
      throw new Error('backup partition column is unsafe')
    }
    return query.eq(bounds.column, bounds.equals)
  }
  query = query.gte('script_id', bounds.lower)
  return bounds.upper ? query.lt('script_id', bounds.upper) : query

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

async function fetch_relation_page(
  client,
  spec,
  cutoff_at,
  select_columns,
  page,
  cursor,
  bounds,
  keyset_columns = spec.primary_key,
  order_columns = spec.order_by,
) {

  let query = client.from(spec.name).select(select_columns)
  query = apply_cutoff(query, spec, cutoff_at)
  query = apply_partition_bounds(query, bounds)
  for (const column_name of order_columns) {
    query = query.order(column_name, { ascending: true, nullsFirst: true })
  }
  if (keyset_columns.length > 0) {
    if (cursor !== null) {
      query = keyset_columns.length === 1
        ? query.gt(keyset_columns[0], cursor[keyset_columns[0]])
        : query.or(backup_core.relation_keyset_filter(keyset_columns, cursor))
    }
    query = query.limit(page.limit)
  } else {
    query = query.range(page.offset, page.offset + page.limit - 1)
  }
  const { data, error, status } = await query
  if (error) {
    throw new Error(`${spec.name} page read failed: ${supabase_error_message(error, status)}`)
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

async function stream_relation_data(
  client,
  spec,
  cutoff_at,
  path,
  bounds = null,
  keep_identity = false,
  keyset_columns = spec.primary_key,
  order_columns = spec.order_by,
) {

  const file_hash       = createHash('sha256')
  const identity_hash   = createHash('sha256')
  const identity_state  = { previous_identity: null }
  const identity_path   = `${path}.identities`
  const handle          = await open(path, 'wx', 0o600)
  let identity_handle   = null
  let downloaded_count  = 0
  let page_count        = 0
  let cursor            = null

  const write_chunk = async chunk => {

    await handle.writeFile(chunk, 'utf8')
    file_hash.update(chunk)

  }

  try {
    identity_handle = spec.has_unique_identity
      ? await open(identity_path, 'wx', 0o600)
      : null
    await write_chunk('[')
    while (true) {
      const page  = { offset: downloaded_count, limit: __page_size }
      let rows
      try {
        rows = await fetch_relation_page(
          client,
          spec,
          cutoff_at,
          '*',
          page,
          cursor,
          bounds,
          keyset_columns,
          order_columns,
        )
      } catch (error) {
        throw new Error(`${safe_error_message(error)} after ${downloaded_count} rows`)
      }
      if (rows.length > page.limit) {
        throw new Error(`${spec.name} returned an invalid page length`)
      }
      if (rows.length === 0) break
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
      page_count++
      if (spec.primary_key.length > 0) {
        const next_cursor = rows.at(-1) ?? null
        if (next_cursor === null
            || backup_core.relation_identity_key(spec, next_cursor)
              === (cursor ? backup_core.relation_identity_key(spec, cursor) : null)) {
          throw new Error(`${spec.name} keyset cursor did not advance`)
        }
        cursor = next_cursor
      }
      if (rows.length < page.limit) break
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

  await assert_unique_identity_file(spec, identity_path)
  if (!keep_identity) await rm(identity_path, { force: true }).catch(() => {})

  return {
    exact_count     : downloaded_count,
    downloaded_count,
    page_count,
    content_sha256 : file_hash.digest('hex'),
    identity_sha256: identity_hash.digest('hex'),
    identity_path  : keep_identity ? identity_path : null,
  }

}

async function verify_relation_identity(
  client,
  spec,
  cutoff_at,
  identity_path,
  bounds = null,
  keyset_columns = spec.primary_key,
  order_columns = spec.order_by,
) {

  const identity_hash   = createHash('sha256')
  const identity_state  = { previous_identity: null }
  const select_columns  = [...spec.primary_key, ...order_columns]
    .filter((column_name, index, columns) => columns.indexOf(column_name) === index)
    .join(',')
  const identity_handle = spec.has_unique_identity
    ? await open(identity_path, 'wx', 0o600)
    : null
  let downloaded_count  = 0
  let page_count        = 0
  let cursor            = null

  try {
    while (true) {
      const page  = { offset: downloaded_count, limit: __page_size }
      let rows
      try {
        rows = await fetch_relation_page(
          client,
          spec,
          cutoff_at,
          select_columns,
          page,
          cursor,
          bounds,
          keyset_columns,
          order_columns,
        )
      } catch (error) {
        throw new Error(`${safe_error_message(error)} after ${downloaded_count} verification rows`)
      }
      if (rows.length > page.limit) {
        throw new Error(`${spec.name} returned an invalid verification page length`)
      }
      if (rows.length === 0) break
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
      page_count++
      if (spec.primary_key.length > 0) {
        const next_cursor = rows.at(-1) ?? null
        if (next_cursor === null
            || backup_core.relation_identity_key(spec, next_cursor)
              === (cursor ? backup_core.relation_identity_key(spec, cursor) : null)) {
          throw new Error(`${spec.name} verification cursor did not advance`)
        }
        cursor = next_cursor
      }
      if (rows.length < page.limit) break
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

  return {
    exact_count     : downloaded_count,
    downloaded_count,
    page_count,
    identity_sha256: identity_hash.digest('hex'),
  }

}

async function capture_relation(client, spec, cutoff_at, staging_dir, options = {}) {

  let last_error = null
  const output_name = options.output_name ?? spec.name
  for (let attempt = 1; attempt <= __max_attempts; attempt++) {
    const attempt_path = resolve(staging_dir, `.${output_name}.${attempt}.tmp`)
    const verify_path  = `${attempt_path}.verify.identities`
    assert_safe_child(staging_dir, attempt_path)
    assert_safe_child(staging_dir, verify_path)
    try {
      const data_pass = await stream_relation_data(
        client,
        spec,
        cutoff_at,
        attempt_path,
        options.bounds,
        options.keep_identity,
        options.keyset_columns,
        options.order_columns,
      )
      const identity_pass = await verify_relation_identity(
        client,
        spec,
        cutoff_at,
        verify_path,
        options.bounds,
        options.keyset_columns,
        options.order_columns,
      )
      if (data_pass.exact_count !== identity_pass.exact_count
          || data_pass.downloaded_count !== identity_pass.downloaded_count
          || data_pass.identity_sha256 !== identity_pass.identity_sha256) {
        throw new Error(`${spec.name} changed between data and identity passes`)
      }

      const final_path = resolve(staging_dir, `${output_name}.json`)
      assert_safe_child(staging_dir, final_path)
      await rename(attempt_path, final_path)
      return {
        exact_count          : data_pass.exact_count,
        downloaded_count     : data_pass.downloaded_count,
        page_count           : data_pass.page_count,
        verification_pages   : identity_pass.page_count,
        stabilization_attempt: attempt,
        content_sha256       : data_pass.content_sha256,
        identity_sha256      : data_pass.identity_sha256,
        identity_path        : data_pass.identity_path,
        path                 : final_path,
      }
    } catch (error) {
      last_error = error
      await rm(attempt_path, { force: true }).catch(() => {})
      await rm(`${attempt_path}.identities`, { force: true }).catch(() => {})
      await rm(verify_path, { force: true }).catch(() => {})
    }
  }

  throw new Error(`${output_name} did not stabilize: ${safe_error_message(last_error)}`)

}

async function capture_partitioned_relation(
  client,
  spec,
  cutoff_at,
  staging_dir,
  partitions,
  options,
) {

  const parts = []
  try {
    for (let offset = 0; offset < partitions.length; offset += __partition_workers) {
      const batch = partitions.slice(offset, offset + __partition_workers)
      const settled = await Promise.allSettled(batch.map((bounds, index) => capture_relation(
        client,
        spec,
        cutoff_at,
        staging_dir,
        {
          bounds,
          keep_identity: true,
          keyset_columns: options.keyset_columns,
          order_columns : options.order_columns,
          output_name   : `${spec.name}_part_${String(offset + index).padStart(4, '0')}`,
        },
      )))
      const failure = settled.find(result => result.status === 'rejected')
      for (const result of settled) {
        if (result.status === 'fulfilled') parts.push(result.value)
      }
      if (failure?.status === 'rejected') throw failure.reason
    }

    const final_path    = resolve(staging_dir, `${spec.name}.json`)
    const identity_path = resolve(staging_dir, `.${spec.name}.identities`)
    assert_safe_child(staging_dir, final_path)
    assert_safe_child(staging_dir, identity_path)
    const final_handle    = await open(final_path, 'wx', 0o600)
    const identity_handle = await open(identity_path, 'wx', 0o600)
    const content_hash    = createHash('sha256')
    const identity_hash   = createHash('sha256')
    let downloaded_count  = 0

    try {
      await final_handle.writeFile('[', 'utf8')
      content_hash.update('[')
      for (const part of parts) {
        if (part.downloaded_count > 0) {
          if (downloaded_count > 0) {
            await final_handle.writeFile(',', 'utf8')
            content_hash.update(',')
          }
          const part_stat = await stat(part.path)
          for await (const chunk of createReadStream(part.path, { start: 1, end: part_stat.size - 2 })) {
            await final_handle.write(chunk)
            content_hash.update(chunk)
          }
        }
        for await (const chunk of createReadStream(part.identity_path)) {
          await identity_handle.write(chunk)
          identity_hash.update(chunk)
        }
        downloaded_count += part.downloaded_count
      }
      await final_handle.writeFile(']', 'utf8')
      content_hash.update(']')
      await final_handle.sync()
      await identity_handle.sync()
    } finally {
      await final_handle.close().catch(() => {})
      await identity_handle.close().catch(() => {})
    }
    await assert_unique_identity_file(spec, identity_path)
    await rm(identity_path, { force: true })

    return {
      exact_count          : downloaded_count,
      downloaded_count,
      page_count           : parts.reduce((total, part) => total + part.page_count, 0),
      verification_pages   : parts.reduce((total, part) => total + part.verification_pages, 0),
      stabilization_attempt: parts.length > 0
        ? Math.max(...parts.map(part => part.stabilization_attempt))
        : 1,
      content_sha256       : content_hash.digest('hex'),
      identity_sha256      : identity_hash.digest('hex'),
    }
  } finally {
    for (const part of parts) {
      await rm(part.path, { force: true }).catch(() => {})
      if (part.identity_path) await rm(part.identity_path, { force: true }).catch(() => {})
    }
  }

}

async function capture_partitioned_execution_receipts(client, spec, cutoff_at, staging_dir) {

  const partitions = []
  let script_cursor = null
  while (true) {
    let query = client.from('scripts').select('id').order('id', { ascending: true }).limit(__page_size)
    if (script_cursor) query = query.gt('id', script_cursor)
    const { data, error, status } = await query
    if (error) {
      throw new Error(`execution receipt partitions failed: ${supabase_error_message(error, status)}`)
    }
    const rows = data ?? []
    for (const row of rows) {
      if (typeof row.id !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.id)) {
        throw new Error('scripts returned an invalid receipt partition key')
      }
      partitions.push({ column: 'script_id', equals: row.id })
    }
    if (rows.length < __page_size) break
    const next_cursor = rows.at(-1)?.id ?? null
    if (!next_cursor || next_cursor === script_cursor) {
      throw new Error('script partition cursor did not advance')
    }
    script_cursor = next_cursor
  }

  return capture_partitioned_relation(client, spec, cutoff_at, staging_dir, partitions, {
    keyset_columns: ['execution_key'],
    order_columns : ['script_id', 'execution_key'],
  })

}

async function capture_partitioned_loader_debug(client, spec, cutoff_at, staging_dir) {

  const first = await client.from(spec.name).select('day').order('day', { ascending: true }).limit(1)
  const last  = await client.from(spec.name).select('day').order('day', { ascending: false }).limit(1)
  if (first.error || last.error) {
    throw new Error(`loader debug partitions failed: ${supabase_error_message(
      first.error ?? last.error,
      first.error ? first.status : last.status,
    )}`)
  }
  if (!first.data?.[0] || !last.data?.[0]) {
    return capture_partitioned_relation(client, spec, cutoff_at, staging_dir, [], {
      keyset_columns: ['subject_key'],
      order_columns : ['day', 'subject_key'],
    })
  }

  const minimum = String(first.data[0].day)
  const maximum = String(last.data[0].day)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(minimum) || !/^\d{4}-\d{2}-\d{2}$/.test(maximum)) {
    throw new Error('loader debug returned an invalid day partition')
  }
  const cursor       = new Date(`${minimum}T00:00:00.000Z`)
  const maximum_time = new Date(`${maximum}T00:00:00.000Z`).getTime()
  if (!Number.isFinite(cursor.getTime()) || !Number.isFinite(maximum_time)) {
    throw new Error('loader debug returned an invalid day range')
  }

  const partitions = []
  while (cursor.getTime() <= maximum_time && partitions.length <= 3660) {
    partitions.push({ column: 'day', equals: cursor.toISOString().slice(0, 10) })
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  if (cursor.getTime() <= maximum_time) throw new Error('loader debug day range is unexpectedly large')

  return capture_partitioned_relation(client, spec, cutoff_at, staging_dir, partitions, {
    keyset_columns: ['subject_key'],
    order_columns : ['day', 'subject_key'],
  })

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
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required')
  }

  const openapi = await fetch_openapi(url, key)
  const specs   = backup_core.relation_specs_from_openapi(
    openapi,
    __fallback_order_by,
    __primary_key_order,
  )
  backup_core.assert_required_relations(specs, __required_relations)

  const schema_json   = backup_core.canonical_json(specs)
  const schema_sha256 = createHash('sha256').update(schema_json).digest('hex')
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
    await writeFile(resolve(staging_dir, 'schema.json'), schema_json, {
      encoding: 'utf8',
      flag    : 'wx',
      mode    : 0o600,
    })
    for (const spec of specs) {
      process.stdout.write(`[ - BACKUP - ] ${spec.name.padEnd(42)} `)
      const relation_cutoff = __cutoff_disabled_relations.includes(spec.name) ? null : started_at
      let captured
      if (spec.name === 'execution_receipts') {
        captured = await capture_partitioned_execution_receipts(client, spec, relation_cutoff, staging_dir)
      } else if (spec.name === 'loader_debug_daily') {
        captured = await capture_partitioned_loader_debug(client, spec, relation_cutoff, staging_dir)
      } else {
        captured = await capture_relation(client, spec, relation_cutoff, staging_dir)
      }
      tables.push({
        name                 : spec.name,
        primary_key          : spec.primary_key,
        order_by             : spec.order_by,
        cutoff_column        : spec.cutoff_column,
        cutoff_at            : spec.cutoff_column ? relation_cutoff : null,
        exact_count          : captured.exact_count,
        downloaded_count     : captured.downloaded_count,
        page_count           : captured.page_count,
        verification_pages   : captured.verification_pages,
        stabilization_attempt: captured.stabilization_attempt,
        content_sha256       : captured.content_sha256,
        identity_sha256      : captured.identity_sha256,
        completed_at         : new Date().toISOString(),
      })
      console.log(`ok ${captured.downloaded_count} rows`)
    }

    const manifest = backup_core.build_manifest({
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
