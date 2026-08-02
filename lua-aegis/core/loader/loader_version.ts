// - server-only: reads .min_loader_version from disk at module init. NOT imported by middleware. - \\

import { createHash }               from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join }                     from 'node:path'

const __min_lv_path = join(process.cwd(), 'core', 'loader', '.min_loader_version')
const __use_obfuscated_artifact = process.env.NODE_ENV === 'production'
  || process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
const __loader_artifact_path = join(
  process.cwd(),
  'core',
  'loader',
  __use_obfuscated_artifact ? 'loader.obfuscated.luau' : 'loader.template.lua',
)

let __artifact_hash_cache: { tag: string; value: string } | null = null

function __loader_artifact_sha256(): string {

  try {
    const __stat = statSync(__loader_artifact_path)
    const __tag  = `${__stat.mtimeMs}:${__stat.size}`
    if (__artifact_hash_cache?.tag === __tag) return __artifact_hash_cache.value

    const __value = createHash('sha256').update(readFileSync(__loader_artifact_path)).digest('hex')
    __artifact_hash_cache = { tag: __tag, value: __value }
    return __value
  } catch {
    __artifact_hash_cache = null
    return 'missing'
  }

}

// - per-script format-2 (server re-key) gate. a loader is only allowed to receive a format-2 body  - \\
// - if its baked loader_version >= this value (i.e. it's new enough to decode the re-keyed inner    - \\
// - core). written ON THE VPS during the format-2 rollout (FASE 2), AFTER build-loader bumps the    - \\
// - loader. defaults to MAX_SAFE_INTEGER (= nobody qualifies) so /start fail-closes a format-2 body  - \\
// - to an OUTDATED_LOADER kick (→ self-heal) until the file is written. gitignored like             - \\
// - .min_loader_version; NEVER committed (a dev-written value would brick prod).                     - \\
const __format2_min_lv_path = join(process.cwd(), 'core', 'loader', '.format2_min_loader_version')

// - body-trailer gate: a loader only receives the /start body as a '\n'-separated trailer (single-      - \\
// - decrypt fast path) if its baked loader_version >= this value (i.e. it has the get_v9 trailer split). - \\
// - same rollout shape + safety as format-2: written ON THE VPS after build-loader, gitignored, NEVER    - \\
// - committed. MAX = fail-closed → a stale loader keeps getting the inline `s` (no '\n' to choke on)     - \\
// - until the file is written, so flipping LUA_AEGIS_BODY_TRAILER alone can never break an old loader.   - \\
const __body_trailer_min_lv_path = join(process.cwd(), 'core', 'loader', '.body_trailer_min_loader_version')

// - unix-seconds timestamp baked by build_loader.ts. loaders with lv < this value get kicked.        - \\
// - RUNTIME-READ (TTL-cached): an operator "promote" rewrites .min_loader_version at runtime, so the - \\
// - gate must re-read it WITHOUT a server restart (the old module-init const went stale until reload). - \\
// - DEV always returns 0 — the luaegisinit route serves the plain template with loader_version forced - \\
// - to 0 ("accept all"); reading a leftover .min_loader_version locally would OUTDATED_LOADER-self-DoS. - \\
// - prod reads the file (anti-rollback gate). 5s cache keeps the hot /init path off the disk.           - \\
let   __min_lv_cache: { value: number; at: number } | null = null
const __MIN_LV_TTL_MS = 5_000

export function read_min_loader_version(): number {

  if (process.env.NODE_ENV !== 'production') return 0

  const __now = Date.now()
  if (__min_lv_cache && __now - __min_lv_cache.at < __MIN_LV_TTL_MS) return __min_lv_cache.value

  let __v = 0
  try {
    if (existsSync(__min_lv_path)) {
      const n = parseInt(readFileSync(__min_lv_path, 'utf-8').trim(), 10)
      __v = isNaN(n) ? 0 : n
    }
  } catch { __v = 0 }
  __min_lv_cache = { value: __v, at: __now }
  return __v

}

// - minimum loader_version allowed to receive a format-2 (re-keyed) body. MAX = fail-closed until - \\
// - the rollout writes the file on the VPS.                                                       - \\
export const __FORMAT2_MIN_LOADER_VERSION: number = (() => {
  // - DEV: the dev template loader (version 0) is always new enough to decode a format-2 body, so   - \\
  // - accept all in dev (0) instead of the fail-closed MAX that would OUTDATED_LOADER-brick local    - \\
  // - format-2 testing. prod keeps the MAX-until-the-rollout-writes-the-file fail-closed default.    - \\
  if (process.env.NODE_ENV !== 'production') return 0
  try {
    if (!existsSync(__format2_min_lv_path)) return Number.MAX_SAFE_INTEGER
    const raw = readFileSync(__format2_min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? Number.MAX_SAFE_INTEGER : n
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
})()

// - per-script constant-weave (C1.a) gate. a loader is only allowed to receive a `g` (weave key)    - \\
// - body if its baked loader_version >= this value (new enough to thread W into the wrapper). same   - \\
// - rollout shape as format-2: written ON THE VPS after build-loader, gitignored, NEVER committed.   - \\
// - MAX = fail-closed until the file is written → a woven script on an old loader gets OUTDATED_LOADER - \\
// - (→ self-heal) instead of a broken 2-arg/1-arg arity kick.                                          - \\
const __weave_min_lv_path = join(process.cwd(), 'core', 'loader', '.weave_min_loader_version')

export const __WEAVE_MIN_LOADER_VERSION: number = (() => {
  if (process.env.NODE_ENV !== 'production') return 0
  try {
    if (!existsSync(__weave_min_lv_path)) return Number.MAX_SAFE_INTEGER
    const raw = readFileSync(__weave_min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? Number.MAX_SAFE_INTEGER : n
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
})()

// - minimum loader_version allowed to receive the /start body as a '\n'-separated trailer. MAX = fail- - \\
// - closed (inline `s` for everyone) until the rollout writes the file on the VPS. dev = 0 (the dev    - \\
// - template carries the trailer split, so accept it locally).                                         - \\
export const __BODY_TRAILER_MIN_LOADER_VERSION: number = (() => {
  if (process.env.NODE_ENV !== 'production') return 0
  try {
    if (!existsSync(__body_trailer_min_lv_path)) return Number.MAX_SAFE_INTEGER
    const raw = readFileSync(__body_trailer_min_lv_path, 'utf-8').trim()
    const n   = parseInt(raw, 10)
    return isNaN(n) ? Number.MAX_SAFE_INTEGER : n
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
})()

export interface loader_contract_snapshot {
  contract_version                : number
  min_loader_version              : number
  format2_min_loader_version      : number
  weave_min_loader_version        : number
  body_trailer_min_loader_version : number
  loader_artifact_sha256          : string
  contract_id                     : string
}

/**
 * @description return the exact loader gates and artifact identity enforced by this auth node.
 * @returns {loader_contract_snapshot}
 */
export function loader_contract(): loader_contract_snapshot {

  const __values = {
    contract_version                : 1,
    min_loader_version              : read_min_loader_version(),
    format2_min_loader_version      : __FORMAT2_MIN_LOADER_VERSION,
    weave_min_loader_version        : __WEAVE_MIN_LOADER_VERSION,
    body_trailer_min_loader_version : __BODY_TRAILER_MIN_LOADER_VERSION,
    loader_artifact_sha256          : __loader_artifact_sha256(),
  }
  const contract_id = createHash('sha256').update(JSON.stringify(__values)).digest('hex')
  return { ...__values, contract_id }

}
