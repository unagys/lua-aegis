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
import { execFileSync }                                                               from 'node:child_process'

export type loader_build_status = 'pending' | 'live' | 'archived'
export type loader_safety_profile = 'balanced-v1'

export interface loader_build {
  version         : number               // - unix-seconds stamp baked by build_loader.ts (== loader_version) - \\
  size_bytes      : number
  sha256          : string
  status          : loader_build_status
  created_at      : number               // - unix ms - \\
  safety_profile ?: loader_safety_profile // - absent only on builds created before attestation - \\
  note           ?: string               // - optional label (commit msg / source) - \\
  r2_key         ?: string               // - mirror location (follow-up) - \\
}

const __loader_dir   = join(process.cwd(), 'core', 'loader')
const __builds_dir   = join(__loader_dir, 'loader_builds')
const __manifest     = join(__builds_dir, 'manifest.json')
const __live_artifact = join(__loader_dir, 'loader.obfuscated.luau')
const __min_lv_path  = join(__loader_dir, '.min_loader_version')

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
 * @param {loader_safety_profile} safety_profile - source guard and effective runtime profile attestation
 * @param {string} [note]
 * @returns {loader_build}
 */
export function record_build(
  version       : number,
  content       : string,
  safety_profile: loader_safety_profile,
  note?         : string,
): loader_build {

  const __artifact = __build_artifact(version)
  if (existsSync(__artifact) || read_manifest().some(build => build.version === version)) {
    throw new Error(`loader build ${version} already exists — generate a new version before rebuilding`)
  }
  mkdirSync(dirname(__artifact), { recursive: true })
  writeFileSync(__artifact, content, 'utf-8')

  const __entry: loader_build = {
    version,
    size_bytes: Buffer.byteLength(content, 'utf-8'),
    sha256    : createHash('sha256').update(content).digest('hex'),
    status    : 'pending',
    created_at: Date.now(),
    safety_profile,
    note,
  }

  const __manifest_rows = read_manifest()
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

/**
 * @description read an archived build's artifact bytes (loader_builds/<version>/). returns null if the
 *   build isn't archived. used to serve a dev-STAGED (un-released) build via the dev loader route.
 * @param {number} version
 * @returns {string | null}
 */
export function read_build(version: number): string | null {

  try {
    const __p = __build_artifact(version)
    if (!existsSync(__p)) return null
    return readFileSync(__p, 'utf-8')
  } catch {
    return null
  }

}

export interface verified_loader_build {
  build  : loader_build
  content: string
}

/**
 * @description Validate one attested manifest row against exact archived artifact bytes.
 * @param {loader_build | null | undefined} build
 * @param {string | null} content
 * @returns {boolean}
 */
export function is_verified_build_identity(
  build  : loader_build | null | undefined,
  content: string | null,
): build is loader_build {

  if (!build || content == null) return false
  if (!Number.isSafeInteger(build.version) || build.version <= 0) return false
  if (build.safety_profile !== 'balanced-v1') return false
  return Buffer.byteLength(content, 'utf-8') === build.size_bytes
    && createHash('sha256').update(content).digest('hex') === build.sha256

}

/**
 * @description Validate one pending manifest row against exact archived artifact bytes.
 * @param {loader_build | null | undefined} build
 * @param {string | null} content
 * @returns {boolean}
 */
export function is_verified_pending_build_identity(
  build  : loader_build | null | undefined,
  content: string | null,
): build is loader_build {

  return build?.status === 'pending' && is_verified_build_identity(build, content)

}

/**
 * @description Read one exact attested archived artifact after manifest size and digest verification.
 * @param {number} version
 * @returns {verified_loader_build | null}
 */
export function read_verified_build(version: number): verified_loader_build | null {

  if (!Number.isSafeInteger(version) || version <= 0) return null
  const __build   = read_manifest().find(row => row.version === version)
  const __content = read_build(version)
  if (__content == null || !is_verified_build_identity(__build, __content)) return null
  return { build: __build, content: __content }

}

/**
 * @description Read one exact pending artifact only when its status, safety profile, size, and digest
 *   match the manifest. Returns null for every incomplete, stale, or mutable identity.
 * @param {number} version
 * @returns {verified_loader_build | null}
 */
export function read_verified_pending_build(version: number): verified_loader_build | null {

  const __verified = read_verified_build(version)
  return __verified?.build.status === 'pending' ? __verified : null

}

/**
 * @description promote a build to live: copy its archived artifact over the live slot, write
 *   .min_loader_version, mark it 'live', and demote any other 'live'/'pending' rows to 'archived'.
 *   used for both "update now" (promote pending) and "revert" (promote an older build).
 * @param {number} version
 * @returns {loader_build} the now-live build
 */
interface edge_node { ssh: string; url: string }

const __msg_module = join(__loader_dir, 'cdn', '_msg.lg.luau')

/**
 * @description parse EDGE_LOADER_NODES (JSON [{ssh,url}]) — node regional yang nyajiin loader byte lokal.
 *   kosong/invalid → [] (single-region, barrier no-op).
 * @returns {edge_node[]}
 */
function __edge_nodes(): edge_node[] {

  const raw = (process.env.EDGE_LOADER_NODES ?? '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((n): n is edge_node =>
      n && typeof n.ssh === 'string' && typeof n.url === 'string')
  } catch {
    return []
  }

}

/**
 * @description PROMOTE BARRIER — push live artifact + msg module ke SEMUA node regional, lalu VERIFY
 *   byte yang DISAJIKAN tiap node === live (HTTP fetch, end-to-end). throw kalau ADA node gagal/mismatch.
 *   dipanggil SEBELUM .min_loader_version naik → mustahil ada "gerbang naik tapi node masih byte lama"
 *   (anti OUTDATED_LOADER self-DoS). key sync di-restrict rrsync (write-only), jadi verify lewat HTTP.
 * @throws kalau ada node gagal sync/verify (promote dibatalkan, gerbang TIDAK naik).
 */
function __sync_live_to_edges(): void {

  const nodes = __edge_nodes()
  if (nodes.length === 0) return

  const key = process.env.EDGE_SYNC_KEY ?? '/root/.ssh/loader_sync_ed25519'
  // - remote-shell string utk rsync -e (rsync mem-parse sendiri; di-pass sebagai SATU arg, no shell). - \\
  const __rsh = `ssh -i ${key} -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -o BatchMode=yes`
  const __local_sha = createHash('sha256').update(readFileSync(__live_artifact)).digest('hex')

  // - guard injeksi: ssh = user@host, url = https://host. tolak metakarakter (config operator, tapi tetap ketat). - \\
  const __ssh_re = /^[a-z0-9_]+@[a-z0-9.\-]+$/i
  const __url_re = /^https:\/\/[a-z0-9.\-]+$/i

  for (const node of nodes) {
    const __base = node.url.replace(/\/+$/, '')
    if (!__ssh_re.test(node.ssh) || !__url_re.test(__base)) {
      throw new Error(`edge node config invalid (rejected): ${node.ssh} / ${node.url}`)
    }
    // - push via execFileSync (arg array, NO shell → no injection). rrsync write-only ke /srv/loader-cache. - \\
    execFileSync('rsync', ['-e', __rsh, __live_artifact, `${node.ssh}:/loader.obfuscated.luau`],
      { stdio: 'pipe', timeout: 90_000 })
    if (existsSync(__msg_module)) {
      execFileSync('rsync', ['-e', __rsh, __msg_module, `${node.ssh}:/_msg.lg.luau`],
        { stdio: 'pipe', timeout: 90_000 })
    }
    // - verify END-TO-END: fetch byte yang DISAJIKAN node, hash di JS (no shell pipe). cache-bust ?cb= - \\
    // - + no-cache header biar nembus CF cache (node bisa di belakang CF orange) → byte node yang fresh. - \\
    const __cb   = `cb=${Date.now()}-${Math.floor(Math.random() * 1e9)}`
    const __body = execFileSync('curl',
      ['-fsS', '-A', 'loader-sync', '-H', 'Cache-Control: no-cache', '-H', 'Pragma: no-cache', '--max-time', '30',
       `${__base}/scripts/v4/req/luaegisinit.luau?${__cb}`],
      { timeout: 35_000, maxBuffer: 8 * 1024 * 1024 })
    const __served = createHash('sha256').update(__body).digest('hex')
    if (__served !== __local_sha) {
      throw new Error(`edge sync verify FAILED for ${__base}: served ${__served.slice(0, 12)} != live ${__local_sha.slice(0, 12)} — promote aborted`)
    }
  }

}

/**
 * @description promote an archived loader only after verifying its manifest hash and balanced
 *   safety-profile attestation. pre-attestation archives must be rebuilt before reuse.
 * @param {number} version
 * @returns {loader_build}
 */
export function promote(version: number): loader_build {

  const __artifact = __build_artifact(version)
  if (!existsSync(__artifact)) {
    throw new Error(`loader build ${version} has no archived artifact — cannot promote`)
  }

  const __tracked = read_manifest().find(build => build.version === version)
  if (!__tracked) {
    throw new Error(`loader build ${version} is not tracked in the manifest — cannot promote`)
  }
  if (__tracked.safety_profile !== 'balanced-v1') {
    throw new Error(`loader build ${version} lacks the balanced safety attestation — rebuild it before promotion`)
  }
  const __artifact_sha = createHash('sha256').update(readFileSync(__artifact)).digest('hex')
  if (__artifact_sha !== __tracked.sha256) {
    throw new Error(`loader build ${version} artifact hash does not match its manifest — cannot promote`)
  }

  // - swap the live slot. mtime bump invalidates the mtime-keyed serve cache automatically. - \\
  copyFileSync(__artifact, __live_artifact)

  // - Barrier: sync and verify the new bytes on every regional node before raising the gate. A - \\
  // - failed sync throws while the old gate remains active, avoiding an outdated-loader window. - \\
  __sync_live_to_edges()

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
