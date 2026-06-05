// - loader build manifest — filesystem source-of-truth for the operator "Loader" tab (version list, - \\
// - pending-update gate, promote/revert). chosen over a DB table so build_loader.ts (a CLI script) can - \\
// - record builds without a migration dependency, and so the gitignored artifacts + manifest travel    - \\
// - together like .min_loader_version already does.                                                     - \\
// -                                                                                                       - \\
// - layout (all under core/loader/, gitignored):                                                          - \\
// -   loader.obfuscated.luau                 → LIVE artifact actually served (path unchanged).             - \\
// -   loader_builds/manifest.json            → list of builds (newest-first).                               - \\
// -   loader_builds/<version>/loader.obfuscated.luau → archived artifact per build.                          - \\
// -   .min_loader_version                     → gate; written ONLY on promote/revert (not at build time).     - \\
// -                                                                                                            - \\
// - NOTE: history starts fresh — builds made before this module existed have no archive entry. R2 mirror     - \\
// - (durability/audit) is a follow-up; disk is the functional source-of-truth.                                - \\

import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs'
import { join, dirname }                                                              from 'node:path'
import { createHash }                                                                 from 'node:crypto'

export type loader_build_status = 'pending' | 'live' | 'archived'

export interface loader_build {
  version   : number               // - unix-seconds stamp baked by build_loader.ts (== loader_version) - \\
  size_bytes: number
  sha256    : string
  status    : loader_build_status
  created_at: number               // - unix ms - \\
  note     ?: string               // - optional label (commit msg / source) - \\
  r2_key   ?: string               // - mirror location (follow-up) - \\
}

const __loader_dir   = join(process.cwd(), 'core', 'loader')
const __builds_dir   = join(__loader_dir, 'loader_builds')
const __manifest     = join(__builds_dir, 'manifest.json')
const __live_artifact = join(__loader_dir, 'loader.obfuscated.luau')
const __min_lv_path  = join(__loader_dir, '.min_loader_version')
const __dev_artifact = join(__loader_dir, 'loader.dev.obfuscated.luau')

function __build_artifact(version: number): string {

  return join(__builds_dir, String(version), 'loader.obfuscated.luau')

}

/**
 * @description read the build manifest, newest-first. returns [] when absent or corrupt (never throws).
 * @returns {loader_build[]}
 */
export function read_manifest(): loader_build[] {

  try {
    if (!existsSync(__manifest)) return []
    const raw = JSON.parse(readFileSync(__manifest, 'utf-8')) as loader_build[]
    if (!Array.isArray(raw)) return []
    return [...raw].sort((a, b) => b.version - a.version)
  } catch {
    return []
  }

}

/**
 * @description persist the manifest (newest-first). best-effort — throws only on a real write failure.
 * @param {loader_build[]} builds
 * @returns {void}
 */
function __write_manifest(builds: loader_build[]): void {

  mkdirSync(__builds_dir, { recursive: true })
  const __sorted = [...builds].sort((a, b) => b.version - a.version)
  writeFileSync(__manifest, JSON.stringify(__sorted, null, 2), 'utf-8')

}

/**
 * @description read the currently-gated min loader version (0 when unset).
 * @returns {number}
 */
export function read_min_version(): number {

  try {
    if (!existsSync(__min_lv_path)) return 0
    const n = parseInt(readFileSync(__min_lv_path, 'utf-8').trim(), 10)
    return isNaN(n) ? 0 : n
  } catch {
    return 0
  }

}

/**
 * @description record a freshly-built loader as a PENDING build: archive its artifact under
 *   loader_builds/<version>/ and prepend a manifest entry. does NOT touch the live artifact or
 *   .min_loader_version — promotion is an explicit operator action. called by scripts/build_loader.ts.
 * @param {number} version - unix-seconds loader version stamp
 * @param {string} content - the final obfuscated loader bytes (branding + obfuscated)
 * @param {string} [note]
 * @returns {loader_build}
 */
export function record_build(version: number, content: string, note?: string): loader_build {

  const __artifact = __build_artifact(version)
  mkdirSync(dirname(__artifact), { recursive: true })
  writeFileSync(__artifact, content, 'utf-8')

  const __entry: loader_build = {
    version,
    size_bytes: Buffer.byteLength(content, 'utf-8'),
    sha256    : createHash('sha256').update(content).digest('hex'),
    status    : 'pending',
    created_at: Date.now(),
    note,
  }

  // - drop any prior entry for the same version (re-build), then prepend the new pending one. - \\
  const __manifest_rows = read_manifest().filter(b => b.version !== version)
  __write_manifest([__entry, ...__manifest_rows])

  return __entry

}

/**
 * @description synthesize the live build. if the manifest has a 'live' row, use it; else fall back to a
 *   pseudo-entry describing the currently-served artifact (the pre-history loader) so the dashboard can
 *   always show what's live.
 * @returns {loader_build | null}
 */
function __live_build(): loader_build | null {

  const __live_row = read_manifest().find(b => b.status === 'live')
  if (__live_row) return __live_row

  // - no managed live yet: describe the on-disk artifact (build predates this feature). - \\
  if (!existsSync(__live_artifact)) return null
  try {
    const __st  = statSync(__live_artifact)
    const __min = read_min_version()
    return {
      version   : __min,
      size_bytes: __st.size,
      sha256    : '(pre-history)',
      status    : 'live',
      created_at: __st.mtimeMs,
      note      : 'current (pre-history)',
    }
  } catch {
    return null
  }

}

export interface loader_status {
  live       : loader_build | null
  pending    : loader_build | null
  min_version: number
  versions   : loader_build[]
}

/**
 * @description full status for the operator tab: live build, newest pending build (if any), the gated
 *   min version, and the full build list.
 * @returns {loader_status}
 */
export function get_status(): loader_status {

  const __versions = read_manifest()
  return {
    live       : __live_build(),
    pending    : __versions.find(b => b.status === 'pending') ?? null,
    min_version: read_min_version(),
    versions   : __versions,
  }

}

export interface dev_build_info {
  exists: boolean
  mtime : number | null
  size  : number | null
}

/**
 * @description stat the dev loader artifact (built by `build_loader.ts --dev`, served at
 *   /scripts/v4/req/luaegisdev.luau). the dashboard uses mtime to show when dev was last built. dev has
 *   no manifest/promote — it's a throwaway experiment artifact — so its status is just file presence.
 * @returns {dev_build_info}
 */
export function get_dev_build_info(): dev_build_info {

  try {
    const __st = statSync(__dev_artifact)
    return { exists: true, mtime: __st.mtimeMs, size: __st.size }
  } catch {
    return { exists: false, mtime: null, size: null }
  }

}

/**
 * @description promote a build to live: copy its archived artifact over the live slot, write
 *   .min_loader_version, mark it 'live', and demote any other 'live'/'pending' rows to 'archived'.
 *   used for both "update now" (promote pending) and "revert" (promote an older build).
 * @param {number} version
 * @returns {loader_build} the now-live build
 */
export function promote(version: number): loader_build {

  const __artifact = __build_artifact(version)
  if (!existsSync(__artifact)) {
    throw new Error(`loader build ${version} has no archived artifact — cannot promote`)
  }

  // - swap the live slot. mtime bump invalidates the mtime-keyed serve cache automatically. - \\
  copyFileSync(__artifact, __live_artifact)
  writeFileSync(__min_lv_path, String(version), 'utf-8')

  const __rows = read_manifest().map(b => ({
    ...b,
    status: b.version === version ? 'live' as const : (b.status === 'live' ? 'archived' as const : b.status),
  }))
  __write_manifest(__rows)

  return __rows.find(b => b.version === version)!

}

/**
 * @description update a build's note in the manifest. returns the updated build, or null if the version
 *   isn't tracked (e.g. the synthesized pre-history live entry).
 * @param {number} version
 * @param {string} note
 * @returns {loader_build | null}
 */
export function set_note(version: number, note: string): loader_build | null {

  const __rows = read_manifest()
  if (!__rows.some(b => b.version === version)) return null
  const __next = __rows.map(b => (b.version === version ? { ...b, note } : b))
  __write_manifest(__next)
  return __next.find(b => b.version === version) ?? null

}
