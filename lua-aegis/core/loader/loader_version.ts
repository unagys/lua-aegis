// - server-only: reads .min_loader_version from disk at module init. NOT imported by middleware. - \\

import { existsSync, readFileSync } from 'node:fs'
import { join }                     from 'node:path'

const __min_lv_path = join(process.cwd(), 'core', 'loader', '.min_loader_version')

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
