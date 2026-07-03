// - backfill_encrypt_webhooks — one-off migration: encrypt legacy plaintext webhook URLs at rest.  - \\
// -                                                                                                  - \\
// - context: project.settings.{exec,alert,deploy}_logs_wh used to be stored as plaintext Discord     - \\
// -  webhook URLs (bearer secrets). they're now encrypted at rest (core/crypto/webhook_cipher, marker - \\
// -  'enc:v1:'). the app reads BOTH shapes (plaintext rows migrate lazily on next write), so this      - \\
// -  backfill is OPTIONAL — it just encrypts existing plaintext rows immediately for full coverage.     - \\
// -                                                                                                       - \\
// - usage:                                                                                                 - \\
// -   1. RUN db:backup FIRST: `npm run db:backup` (this MUTATES projects.settings)                          - \\
// -   2. dry-run (default, no writes):  `npx tsx scripts/backfill_encrypt_webhooks.ts`                       - \\
// -   3. apply:                         `npx tsx scripts/backfill_encrypt_webhooks.ts --commit`               - \\
// -                                                                                                            - \\
// - SAFETY: idempotent — rows already carrying the 'enc:v1:' marker are skipped. only re-writes the three     - \\
// -  webhook fields inside settings; every other settings key is preserved as-is. no DELETE / ALTER.          - \\

import { existsSync, readFileSync } from 'node:fs'
import { resolve }                  from 'node:path'

// !!! ENV LOADING (mirrors db_backup.mjs / backfill_wrap_scripts.ts) !!! \\

function __load_env_file(rel_path: string): boolean {

  const __path = resolve(process.cwd(), rel_path)
  if (!existsSync(__path)) return false

  const __raw = readFileSync(__path, 'utf8')
  for (const line of __raw.split(/\r?\n/)) {
    const __m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!__m) continue
    let   __val = __m[2]
    if ((__val.startsWith('"') && __val.endsWith('"')) ||
        (__val.startsWith("'") && __val.endsWith("'"))) {
      __val = __val.slice(1, -1)
    }
    if (process.env[__m[1]] === undefined) process.env[__m[1]] = __val
  }
  console.log(`[ - WH_BACKFILL - ] loaded ${rel_path}`)
  return true

}

const __mode = process.env.NODE_ENV ?? 'development'
for (const __f of ['.env.local', `.env.${__mode}.local`, `.env.${__mode}`, '.env']) {
  __load_env_file(__f)
}

// !!! CLI FLAGS !!! \\

const __commit = process.argv.includes('--commit')

console.log(`[ - WH_BACKFILL - ] mode: ${__commit ? 'COMMIT (writes enabled)' : 'DRY-RUN (no writes — pass --commit to apply)'}`)

// !!! IMPORT AFTER ENV LOAD (supabase + cipher read env at init time) !!! \\

import { get_supabase }                            from '../core/database/supabase'
import { encrypt_webhook, is_encrypted_webhook }   from '../core/crypto/webhook_cipher'

const __wh_fields = ['exec_logs_wh', 'alert_logs_wh', 'deploy_logs_wh'] as const

// !!! MAIN !!! \\

async function __main(): Promise<void> {

  console.log('[ - WH_BACKFILL - ] reminder: run `npm run db:backup` BEFORE --commit if not done.')

  const sb = get_supabase()

  const { data, error } = await sb.from('projects').select('id, settings')
  if (error) {
    console.error('[ - WH_BACKFILL - ] failed to load projects:', error.message)
    process.exit(1)
  }

  const __rows = data ?? []
  let __scanned  = 0
  let __changed  = 0
  let __fields   = 0
  let __errored  = 0

  for (const row of __rows) {
    __scanned++

    const __settings = (row.settings ?? {}) as Record<string, unknown>
    const __next     = { ...__settings }
    let   __dirty    = false

    for (const __f of __wh_fields) {
      const __val = __settings[__f]
      // - only touch non-empty plaintext strings; skip null/empty and already-encrypted values. - \\
      if (typeof __val !== 'string' || __val === '') continue
      if (is_encrypted_webhook(__val)) continue
      __next[__f] = encrypt_webhook(__val)
      __dirty = true
      __fields++
    }

    if (!__dirty) continue
    __changed++

    if (!__commit) {
      console.log(`[ - WH_BACKFILL - ] (dry-run) would encrypt project ${row.id}`)
      continue
    }

    const { error: __up_err } = await sb.from('projects').update({ settings: __next }).eq('id', row.id)
    if (__up_err) {
      __errored++
      console.error(`[ - WH_BACKFILL - ] update failed for ${row.id}:`, __up_err.message)
      continue
    }
    console.log(`[ - WH_BACKFILL - ] encrypted project ${row.id}`)
  }

  console.log(`[ - WH_BACKFILL - ] done — scanned ${__scanned}, projects ${__commit ? 'updated' : 'to update'} ${__changed}, fields ${__fields}, errors ${__errored}`)

}

__main().catch(e => {
  console.error('[ - WH_BACKFILL - ] fatal:', e)
  process.exit(1)
})
