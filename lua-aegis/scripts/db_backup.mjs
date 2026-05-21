#!/usr/bin/env node
// - db_backup — logical snapshot of every public table via supabase-js - \\
// - writes one JSON file per table into ../backups/snapshot_<ts>/ - \\
// - uses SUPABASE_SERVICE_ROLE_KEY (bypasses RLS) - \\
// - reads env in Next.js order: .env.local → .env.{NODE_ENV}.local → .env.{NODE_ENV} → .env - \\

import { createClient } from '@supabase/supabase-js'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// - load env files manually in Next.js priority order (first-set wins) - \\
// - .env.local → .env.development.local → .env.development → .env - \\
// - test mode swaps the .development.* files for .test.* - \\
function load_env_file(rel_path) {
  const __path = resolve(process.cwd(), rel_path)
  if (!existsSync(__path)) return false
  const __raw  = readFileSync(__path, 'utf8')
  for (const line of __raw.split(/\r?\n/)) {
    const __m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!__m) continue
    const __key = __m[1]
    let   __val = __m[2]
    if ((__val.startsWith('"') && __val.endsWith('"')) ||
        (__val.startsWith("'") && __val.endsWith("'"))) {
      __val = __val.slice(1, -1)
    }
    if (process.env[__key] === undefined) process.env[__key] = __val
  }
  console.log(`[ - BACKUP - ] loaded ${rel_path}`)
  return true
}

const __mode  = process.env.NODE_ENV ?? 'development'
const __files = [
  '.env.local',
  `.env.${__mode}.local`,
  `.env.${__mode}`,
  '.env',
]

let __any_loaded = false
for (const __f of __files) {
  if (load_env_file(__f)) __any_loaded = true
}
if (!__any_loaded) {
  console.warn('[ - BACKUP - ] no env file found (tried: ' + __files.join(', ') + ')')
}

const __url = process.env.NEXT_PUBLIC_SUPABASE_URL
const __key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!__url || !__key) {
  console.error(`[ - BACKUP - ] missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY`)
  console.error(`[ - BACKUP - ] checked: ${__files.join(', ')} (NODE_ENV=${__mode})`)
  process.exit(1)
}

const __sb = createClient(__url, __key, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
})

// - tables to snapshot. add new ones here when migrations land. - \\
const __tables = [
  'accounts',
  'invite_codes',
  'projects',
  'scripts',
  'license_keys',                 // - legacy; will be empty / dropped after migration 016 - \\
  'unused_keys',
  'users',
  'sessions',
  'activity',
  'analytics',
  'roblox_place_cache',
]

const __ts        = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const __backup_dir = resolve(process.cwd(), '..', 'backups', `snapshot_${__ts}`)

await mkdir(__backup_dir, { recursive: true })

let __ok    = 0
let __skip  = 0
let __fail  = 0
let __rows_total = 0

for (const __t of __tables) {
  process.stdout.write(`[ - BACKUP - ] ${__t.padEnd(20)} `)
  const { data, error } = await __sb.from(__t).select('*')
  if (error) {
    if (error.code === '42P01'
        || /does not exist/i.test(error.message)
        || /find the table/i.test(error.message)) {
      console.log('— skipped (table does not exist)')
      __skip++
      continue
    }
    console.log(`✗ ${error.message}`)
    __fail++
    continue
  }
  const __rows = data ?? []
  await writeFile(
    resolve(__backup_dir, `${__t}.json`),
    JSON.stringify(__rows, null, 2),
    'utf8',
  )
  console.log(`✓ ${__rows.length} rows`)
  __ok++
  __rows_total += __rows.length
}

console.log('')
console.log(`[ - BACKUP - ] saved to: ${__backup_dir}`)
console.log(`[ - BACKUP - ] tables: ${__ok} ok, ${__skip} skipped, ${__fail} failed | rows: ${__rows_total}`)

if (__fail > 0) process.exit(1)
