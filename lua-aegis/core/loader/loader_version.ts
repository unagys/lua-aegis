// - server-only: reads .min_loader_version from disk at module init. NOT imported by middleware. - \\

import { existsSync, readFileSync } from 'node:fs'
import { join }                     from 'node:path'

const __min_lv_path = join(process.cwd(), 'core', 'loader', '.min_loader_version')

// - per-script format-2 (server re-key) gate. a loader is only allowed to receive a format-2 body  - \\
// - if its baked loader_version >= this value (i.e. it's new enough to decode the re-keyed inner    - \\
// - core). written ON THE VPS during the format-2 rollout (FASE 2), AFTER build-loader bumps the    - \\
// - loader. defaults to MAX_SAFE_INTEGER (= nobody qualifies) so /start fail-closes a format-2 body  - \\
// - to an OUTDATED_LOADER kick (→ self-heal) until the file is written. gitignored like             - \\
// - .min_loader_version; NEVER committed (a dev-written value would brick prod).                     - \\
const __format2_min_lv_path = join(process.cwd(), 'core', 'loader', '.format2_min_loader_version')

// - unix-seconds timestamp baked by build_loader.ts. loaders with lv < this value get kicked.   - \\
// - defaults to 0 (accept all) until first build-loader run writes the file.                     - \\
export const __MIN_LOADER_VERSION: number = (() => {
  try {
    if (!existsSync(__min_lv_path)) return 0
    const raw = readFileSync(__min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? 0 : n
  } catch {
    return 0
  }
})()

// - minimum loader_version allowed to receive a format-2 (re-keyed) body. MAX = fail-closed until - \\
// - the rollout writes the file on the VPS.                                                       - \\
export const __FORMAT2_MIN_LOADER_VERSION: number = (() => {
  try {
    if (!existsSync(__format2_min_lv_path)) return Number.MAX_SAFE_INTEGER
    const raw = readFileSync(__format2_min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? Number.MAX_SAFE_INTEGER : n
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
})()
