// - upload-avatar-templates — one-time push of the 5 default avatar templates into the PUBLIC R2     - \\
// - bucket so the cdn custom domain (R2_PUBLIC_URL) serves them too. run ONCE after creating the      - \\
// - public bucket + wiring cdn.luaegis.net:                                                            - \\
// -   npx tsx scripts/upload-avatar-templates.ts                                                        - \\
// - (reads R2_* from .env — make sure R2_PUBLIC_BUCKET + R2_PUBLIC_URL are set there or exported).      - \\
// -                                                                                                      - \\
// - op cost: 5 PutObject (Class A), one time. idempotent — re-running overwrites the same keys. reads   - \\
// - afterwards are cdn-edge-cached (immutable) so they don't bill Class B. NEVER targets the private    - \\
// - scripts bucket — refuses if R2_PUBLIC_BUCKET is unset.                                               - \\

import { existsSync, readFileSync } from 'node:fs'
import { resolve }                  from 'node:path'

// !!! ENV LOADING (mirrors scripts/backfill_wrap_scripts.ts) !!! \\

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
  console.log(`[ - AVATAR TPL - ] loaded ${rel_path}`)
  return true

}

const __mode = process.env.NODE_ENV ?? 'development'
for (const __f of ['.env.local', `.env.${__mode}.local`, `.env.${__mode}`, '.env']) {
  __load_env_file(__f)
}

// - refuse BEFORE touching R2 if the public bucket isn't configured — never pollute the private    - \\
// - scripts bucket with public assets.                                                              - \\
if (!process.env.R2_PUBLIC_BUCKET) {
  console.error('[ - AVATAR TPL - ] R2_PUBLIC_BUCKET is not set — refusing (would target the private scripts bucket). set R2_PUBLIC_BUCKET + R2_PUBLIC_URL and re-run.')
  process.exit(1)
}

// !!! IMPORT AFTER ENV LOAD (r2 reads env at module init) !!! \\

import { upload_public_asset } from '../core/storage/r2'

const __template_count = 5

/**
 * @description read each public/assets/avatar/template/{n}.png and upload it to the public bucket at
 *   the matching key so cdn.luaegis.net/assets/avatar/template/{n}.png resolves.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  const __dir = resolve(process.cwd(), 'public/assets/avatar/template')
  let   __ok  = 0

  for (let __n = 1; __n <= __template_count; __n++) {
    const __file = resolve(__dir, `${__n}.png`)
    if (!existsSync(__file)) {
      console.error(`[ - AVATAR TPL - ] missing ${__file} — skipped`)
      continue
    }
    const __key = `assets/avatar/template/${__n}.png`
    await upload_public_asset(__key, readFileSync(__file), 'image/png')
    console.log(`[ - AVATAR TPL - ] uploaded ${__key}  →  ${process.env.R2_PUBLIC_URL ?? ''}/${__key}`)
    __ok++
  }

  console.log(`[ - AVATAR TPL - ] done: ${__ok}/${__template_count} templates in bucket '${process.env.R2_PUBLIC_BUCKET}'.`)

}

main().catch(err => { console.error('[ - AVATAR TPL - ] failed:', err); process.exit(1) })
