import { createHash }                                         from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join }                                               from 'node:path'
import { pathToFileURL }                                      from 'node:url'

interface loader_build_row {
  version        : number
  size_bytes     : number
  sha256         : string
  status         : 'pending' | 'live' | 'archived'
  created_at     : number
  safety_profile?: string
  note          ?: string
}

export interface pending_loader_publish_summary {
  version      : number
  size_bytes   : number
  sha256       : string
  target_status: 'pending'
}

/**
 * @description Resolve and verify the newest pending loader artifact in an application directory.
 * @param {string} app_dir Application directory containing the loader build archive.
 * @returns {Promise<pending_loader_publish_summary>} Verified pending artifact identity.
 */
export async function inspect_verified_pending_loader(
  app_dir: string,
): Promise<pending_loader_publish_summary> {

  const __builds_dir    = join(app_dir, 'core', 'loader', 'loader_builds')
  const __manifest_path = join(__builds_dir, 'manifest.json')
  const __rows = parse_manifest(await readFile(__manifest_path, 'utf8'), 'target')
  if (!__rows.every(valid_build_row)) throw new Error('target loader manifest has an invalid row')
  const __pending = __rows
    .filter(row => row.status === 'pending')
    .sort((left, right) => right.version - left.version)[0]
  if (!__pending || __pending.safety_profile !== 'balanced-v1') {
    throw new Error('target loader has no balanced pending build')
  }
  const __artifact_path = join(__builds_dir, String(__pending.version), 'loader.obfuscated.luau')
  const __artifact      = await readFile(__artifact_path)
  const __sha256        = createHash('sha256').update(__artifact).digest('hex')
  if (__sha256 !== __pending.sha256 || __artifact.length !== __pending.size_bytes) {
    throw new Error('target pending loader artifact does not match its manifest')
  }
  return {
    version      : __pending.version,
    size_bytes   : __pending.size_bytes,
    sha256       : __pending.sha256,
    target_status: 'pending',
  }

}

function parse_manifest(raw: string, label: string): loader_build_row[] {

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`${label} loader manifest is invalid JSON`)
  }
  if (!Array.isArray(parsed)) throw new Error(`${label} loader manifest must be an array`)
  return parsed as loader_build_row[]

}

function valid_build_row(row: loader_build_row): boolean {

  return Number.isSafeInteger(row.version)
    && row.version > 0
    && Number.isSafeInteger(row.size_bytes)
    && row.size_bytes > 0
    && typeof row.sha256 === 'string'
    && /^[0-9a-f]{64}$/i.test(row.sha256)
    && ['pending', 'live', 'archived'].includes(row.status)

}

/**
 * @description Add the newest verified pending build from an isolated worktree to the VPS loader archive.
 * @param {string} source_app_dir Isolated branch worktree application directory.
 * @param {string} target_app_dir Fixed production application directory.
 * @returns {Promise<pending_loader_publish_summary>} Sanitized staged artifact identity.
 */
export async function publish_production_pending_loader(
  source_app_dir: string,
  target_app_dir: string,
): Promise<pending_loader_publish_summary> {

  const __source_loader_dir   = join(source_app_dir, 'core', 'loader')
  const __target_loader_dir   = join(target_app_dir, 'core', 'loader')
  const __source_builds_dir   = join(__source_loader_dir, 'loader_builds')
  const __target_builds_dir   = join(__target_loader_dir, 'loader_builds')
  const __source_manifest_path = join(__source_builds_dir, 'manifest.json')
  const __target_manifest_path = join(__target_builds_dir, 'manifest.json')
  const __lock_path            = join(__target_builds_dir, '.pending-publish.lock')

  const __source_rows = parse_manifest(await readFile(__source_manifest_path, 'utf8'), 'source')
    .filter(row => valid_build_row(row) && row.status === 'pending')
    .sort((left, right) => right.version - left.version)
  const __source_build = __source_rows[0]
  if (!__source_build || __source_build.safety_profile !== 'balanced-v1') {
    throw new Error('source loader has no balanced pending build')
  }

  const __source_artifact_path = join(
    __source_builds_dir,
    String(__source_build.version),
    'loader.obfuscated.luau',
  )
  const __artifact = await readFile(__source_artifact_path)
  const __sha256   = createHash('sha256').update(__artifact).digest('hex')
  if (__sha256 !== __source_build.sha256 || __artifact.length !== __source_build.size_bytes) {
    throw new Error('source pending loader artifact does not match its manifest')
  }

  await mkdir(__target_builds_dir, { recursive: true, mode: 0o700 })
  const __lock = await open(__lock_path, 'wx', 0o600)
  try {
    const __target_raw = await readFile(__target_manifest_path, 'utf8')
    const __target_rows = parse_manifest(__target_raw, 'target')
    if (!__target_rows.every(valid_build_row)) throw new Error('target loader manifest has an invalid row')
    if (__target_rows.some(row => row.version === __source_build.version)) {
      throw new Error('target loader manifest already contains the pending version')
    }

    const __target_build_dir = join(__target_builds_dir, String(__source_build.version))
    await mkdir(__target_build_dir, { mode: 0o700 })
    const __artifact_path = join(__target_build_dir, 'loader.obfuscated.luau')
    const __artifact_temp = `${__artifact_path}.tmp`
    const __manifest_temp = `${__target_manifest_path}.${process.pid}.tmp`
    await writeFile(__artifact_temp, __artifact, { mode: 0o600, flag: 'wx' })
    await rename(__artifact_temp, __artifact_path)
    const __next_rows = [__source_build, ...__target_rows]
      .sort((left, right) => right.version - left.version)
    await writeFile(__manifest_temp, JSON.stringify(__next_rows, null, 2), { mode: 0o600, flag: 'wx' })
    await rename(__manifest_temp, __target_manifest_path)
  } finally {
    await __lock.close().catch(() => {})
    await rm(__lock_path, { force: true }).catch(() => {})
  }

  return {
    version      : __source_build.version,
    size_bytes   : __source_build.size_bytes,
    sha256       : __source_build.sha256,
    target_status: 'pending',
  }

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  const __target_app_dir = process.env.PRODUCTION_PENDING_LOADER_TARGET_APP_DIR
  if (process.env.PRODUCTION_PENDING_LOADER_PUBLISH !== '1') {
    throw new Error('production pending loader publish requires explicit acknowledgement')
  }
  if (__target_app_dir !== '/srv/lua-aegis/lua-aegis') {
    throw new Error('production pending loader target path is invalid')
  }
  const __source_app_dir = process.cwd()
  stat(join(__source_app_dir, 'core', 'loader', 'loader.template.lua'))
    .then(() => publish_production_pending_loader(__source_app_dir, __target_app_dir))
    .then(summary => console.log(`[ - PENDING_LOADER_PUBLISH - ] ${JSON.stringify(summary)}`))
    .catch(error => {
      const __message = error instanceof Error ? error.message : 'production pending loader publish failed'
      console.error(`[ - PENDING_LOADER_PUBLISH - ] ${__message}`)
      process.exitCode = 1
    })
}
