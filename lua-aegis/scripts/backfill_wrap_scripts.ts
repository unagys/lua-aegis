// - backfill_wrap_scripts — one-off migration for the wrap-once architecture, also a re-wrap tool. - \\
// -                                                                                                  - \\
// - usage:                                                                                            - \\
// -   1. RUN db:backup FIRST: `npm run db:backup`                                                       - \\
// -   2. apply migration 039 (scripts/039_scripts_wrap_artifacts.sql) via the Supabase dashboard         - \\
// -   3. run this script: `npx tsx scripts/backfill_wrap_scripts.ts`                                      - \\
// -                                                                                                       - \\
// - flags:                                                                                                  - \\
// -   --force              re-wrap even if wrapped_file_path is already set (overwrites R2 blob)             - \\
// -   --script-id=<UUID>   only process one script (combine with --force to re-wrap a specific script)         - \\
// -   --obfuscate          also run luraph on each wrapped output (requires LURAPH_ENABLED=1 and API key)       - \\
// -                                                                                                            - \\
// - what this script does:                                                                                      - \\
// -   - finds every scripts row where file_path is set (default: only those with wrapped_file_path null)         - \\
// -   - per row: download raw from R2 → wrap_script_static → validate_wrapped → upload wrapped → DB update        - \\
// -   - if validation fails → log + skip (does not stop the loop). the owner must re-upload the script.            - \\
// -   - idempotent without --force: rerunning is safe; rows that already have wrapped_file_path are skipped.        - \\
// -                                                                                                                  - \\
// - SAFETY: only UPDATEs additive columns (wrapped_*, injection_id). no DELETE / ALTER.                              - \\

import { createHash }                  from 'node:crypto'
import { existsSync, readFileSync }    from 'node:fs'
import { resolve }                     from 'node:path'
import { wrap_script_static }          from '../core/loader/wrap_script'
import { validate_wrapped }            from '../core/loader/validate_wrapped'
import { __branding }                  from '../core/loader/branding'

// !!! ENV LOADING (mirrors db_backup.mjs) !!! \\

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
  console.log(`[ - BACKFILL - ] loaded ${rel_path}`)
  return true

}

const __mode  = process.env.NODE_ENV ?? 'development'
for (const __f of ['.env.local', `.env.${__mode}.local`, `.env.${__mode}`, '.env']) {
  __load_env_file(__f)
}

// !!! CLI FLAGS !!! \\

const __force          = process.argv.includes('--force')
const __obfuscate      = process.argv.includes('--obfuscate')
const __script_id_flag = process.argv.find(a => a.startsWith('--script-id='))
const __target_id      = __script_id_flag ? __script_id_flag.slice('--script-id='.length) : null

console.log(`[ - BACKFILL - ] mode: force=${__force} obfuscate=${__obfuscate} target_id=${__target_id ?? '(all pending)'}`)

// !!! IMPORT AFTER ENV LOAD (supabase + r2 read env at init time) !!! \\

import { get_supabase }                from '../core/database/supabase'
import { upload_wrapped_file,
         upload_obfuscated_file,
         get_script_file }              from '../core/storage/r2'
import { obfuscate_lua,
         is_luraph_enabled }            from '../core/loader/luraph'

// !!! REPORT ACCUMULATOR !!! \\

interface __report {
  total_pending     : number
  ok                : number
  validate_failed   : string[]
  errored           : Array<{ id: string; message: string }>
  obfuscated        : number
  obfuscate_skipped : Array<{ id: string; reason: string }>
}

const __report: __report = {
  total_pending     : 0,
  ok                : 0,
  validate_failed   : [],
  errored           : [],
  obfuscated        : 0,
  obfuscate_skipped : [],
}

// !!! MAIN !!! \\

async function __main() {

  console.log('[ - BACKFILL - ] starting wrap-once backfill')
  console.log('[ - BACKFILL - ] reminder: run `npm run db:backup` BEFORE this script if not done.')

  if (__obfuscate && !is_luraph_enabled()) {
    console.error('[ - BACKFILL - ] --obfuscate requested but LURAPH_ENABLED=1 + LURAPH_API_KEY not set; aborting')
    process.exit(1)
  }

  const sb = get_supabase()

  // - paginate: 100 rows per batch so we never load everything into memory at once - \\
  const __batch_size = 100
  let   __offset     = 0

  while (true) {

    let q = sb
      .from('scripts')
      .select('id, project_id, name, file_path, wrapped_file_path')
      .not('file_path', 'is', null)
      .order('created_at', { ascending: true })
      .range(__offset, __offset + __batch_size - 1)

    if (!__force)    q = q.is('wrapped_file_path', null)
    if (__target_id) q = q.eq('id', __target_id)

    const { data: rows, error } = await q

    if (error) {
      console.error(`[ - BACKFILL - ] supabase select failed: ${error.message}`)
      process.exit(1)
    }

    if (!rows || rows.length === 0) break

    __report.total_pending += rows.length

    for (const row of rows) {
      await __process_row(row as { id: string; project_id: string; name: string; file_path: string })
    }

    if (rows.length < __batch_size) break
    __offset += __batch_size

  }

  // !!! REPORT !!! \\

  console.log('')
  console.log('[ - BACKFILL - ] === report ===')
  console.log(`[ - BACKFILL - ] total pending      : ${__report.total_pending}`)
  console.log(`[ - BACKFILL - ] ok                 : ${__report.ok}`)
  console.log(`[ - BACKFILL - ] validate-failed    : ${__report.validate_failed.length}`)
  console.log(`[ - BACKFILL - ] errored            : ${__report.errored.length}`)
  if (__obfuscate) {
    console.log(`[ - BACKFILL - ] obfuscated         : ${__report.obfuscated}`)
    console.log(`[ - BACKFILL - ] obfuscate-skipped  : ${__report.obfuscate_skipped.length}`)
  }

  if (__report.validate_failed.length > 0) {
    console.log('')
    console.log('[ - BACKFILL - ] scripts with syntax errors (owner must fix manually):')
    for (const id of __report.validate_failed) console.log(`  - ${id}`)
  }

  if (__report.errored.length > 0) {
    console.log('')
    console.log('[ - BACKFILL - ] scripts that errored for other reasons:')
    for (const e of __report.errored) console.log(`  - ${e.id}: ${e.message}`)
  }

  process.exit(__report.errored.length === 0 ? 0 : 1)

}

async function __process_row(row: { id: string; project_id: string; name: string; file_path: string }) {

  try {

    // - download raw from R2 - \\
    const raw_text = await get_script_file(row.file_path)
    const raw_buf  = Buffer.from(raw_text, 'utf-8')

    // - wrap - \\
    const { wrapped, injection_id, header_lines } = wrap_script_static(raw_text)
    const wrapped_buf                             = Buffer.from(wrapped, 'utf-8')

    // - validate. on failure, log + skip — this script will keep returning script_not_wrapped to    - \\
    // - the loader until the owner re-uploads with valid source.                                     - \\
    const validation = validate_wrapped(wrapped, raw_text, header_lines)
    if (!validation.ok) {
      console.error(
        `[ - BACKFILL - ] [SKIP] ${row.id} (${row.name}): ` +
        `validate failed at user_source_line=${validation.user_source_line} — ${validation.message}`,
      )
      __report.validate_failed.push(row.id)
      return
    }

    // - upload wrapped to R2 - \\
    const wrapped_key = await upload_wrapped_file(row.project_id, row.id, wrapped_buf)

    // - update DB row - \\
    const raw_checksum = createHash('sha256').update(raw_buf)    .digest('hex')
    const wrapped_sha  = createHash('sha256').update(wrapped_buf).digest('hex')

    const { error: upd_err } = await get_supabase()
      .from('scripts')
      .update({
        // - file_size_bytes + checksum may have been set by the legacy create flow. overwriting is OK - \\
        // - because the source is raw_buf which we just fetched (single source of truth).             - \\
        file_size_bytes  : raw_buf.length,
        checksum         : raw_checksum,
        wrapped_file_path: wrapped_key,
        wrapped_file_size: wrapped_buf.length,
        wrapped_checksum : wrapped_sha,
        injection_id     ,
      })
      .eq('id', row.id)

    if (upd_err) {
      __report.errored.push({ id: row.id, message: `db update: ${upd_err.message}` })
      return
    }

    __report.ok++
    console.log(`[ - BACKFILL - ] [OK] ${row.id} (${row.name}) → ${wrapped_key}`)

    // - optional luraph obfuscation pass on the wrapped output - \\
    if (__obfuscate) {
      const obf = await obfuscate_lua(wrapped, `${row.id}.lua`)
      if (obf.ok) {
        // - prepend branding (luraph strips Lua comments during AST parsing) - \\
        const branded = __branding + obf.data
        const obf_buf = Buffer.from(branded, 'utf-8')
        const obf_key = await upload_obfuscated_file(row.project_id, row.id, obf_buf)
        const { error: obf_err } = await get_supabase()
          .from('scripts')
          .update({
            obfuscated_file_path: obf_key,
            obfuscated_file_size: obf_buf.length,
          })
          .eq('id', row.id)
        if (obf_err) {
          __report.obfuscate_skipped.push({ id: row.id, reason: `db update: ${obf_err.message}` })
        } else {
          __report.obfuscated++
          console.log(`[ - BACKFILL - ] [OBF OK] ${row.id} → ${obf_key}`)
        }
      } else {
        __report.obfuscate_skipped.push({ id: row.id, reason: obf.error })
        console.log(`[ - BACKFILL - ] [OBF SKIP] ${row.id}: ${obf.error}`)
      }
    }

  } catch (e) {
    __report.errored.push({ id: row.id, message: (e as Error).message })
    console.error(`[ - BACKFILL - ] [ERR] ${row.id}: ${(e as Error).message}`)
  }

}

__main().catch((e) => {
  console.error('[ - BACKFILL - ] fatal:', e)
  process.exit(1)
})
