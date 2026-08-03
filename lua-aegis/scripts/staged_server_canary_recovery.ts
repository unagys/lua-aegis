import { closeSync, existsSync, fsyncSync, lstatSync, openSync,
         readFileSync, renameSync, statSync, unlinkSync,
         writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type staged_server_canary_state = {
  base_head            : string
  base_tree            : string
  base_build_id        : string
  canary_build_id      : string
  canary_marker        : string
  loader_sha256        : string
  sdk_library_sha256   : string
}

export type staged_server_canary_paths = {
  active_dir   : string
  backup_dir   : string
  candidate_dir: string
  retired_dir  : string
  state_file   : string
}

type __build_kind = 'missing' | 'base' | 'canary'
type __failure_point = 'after_base_to_backup' | 'after_candidate_to_active'
  | 'after_canary_to_retired' | 'after_backup_to_active' | null

function __required(value: string | undefined, name: string): string {

  if (!value) throw new Error(`Missing ${name}`)
  return value

}

function __fsync_directory(path: string): void {

  const __fd = openSync(path, 'r')
  try {
    fsyncSync(__fd)
  } finally {
    closeSync(__fd)
  }

}

function __fsync_parents(...paths: string[]): void {

  const __parents = [...new Set(paths.map(path => dirname(path)))]
  for (const __parent of __parents) __fsync_directory(__parent)

}

function __assert_not_symlink(path: string): void {

  try {
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Symlink path is not allowed: ${path}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

}

function __read_build(path: string): { build_id: string; marker: string } | null {

  __assert_not_symlink(path)
  if (!existsSync(path)) return null
  if (!statSync(path).isDirectory()) throw new Error(`Build path is not a directory: ${path}`)
  const __build_id_path = resolve(path, 'BUILD_ID')
  if (!existsSync(__build_id_path)) throw new Error(`Build identity is missing: ${path}`)
  const __marker_path = resolve(path, '.staged-loader-canary')
  return {
    build_id: readFileSync(__build_id_path, 'utf8').trim(),
    marker  : existsSync(__marker_path) ? readFileSync(__marker_path, 'utf8').trim() : '',
  }

}

function __classify(path: string, state: staged_server_canary_state): __build_kind {

  const __identity = __read_build(path)
  if (!__identity) return 'missing'
  if (__identity.build_id === state.base_build_id && __identity.marker === '') return 'base'
  if (__identity.build_id === state.canary_build_id && __identity.marker === state.canary_marker) return 'canary'
  throw new Error(`Build identity does not match the recovery ledger: ${path}`)

}

function __validate_state(state: staged_server_canary_state): void {

  if (!/^[0-9a-f]{40}$/.test(state.base_head) || !/^[0-9a-f]{40}$/.test(state.base_tree)) {
    throw new Error('Invalid recovery revision identity')
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(state.base_build_id)
    || !/^[A-Za-z0-9_-]{1,128}$/.test(state.canary_build_id)) {
    throw new Error('Invalid recovery build identity')
  }
  if (!/^[0-9]+-[0-9a-f]{40}$/.test(state.canary_marker)) {
    throw new Error('Invalid recovery canary marker')
  }
  if (!/^[0-9a-f]{64}$/.test(state.loader_sha256)
    || !/^[0-9a-f]{64}$/.test(state.sdk_library_sha256)) {
    throw new Error('Invalid recovery artifact identity')
  }

}

function __fail_after(actual: __failure_point, expected: __failure_point): void {

  if (actual === expected) throw new Error(`Injected failure: ${actual}`)

}

function __durable_rename(source: string, destination: string): void {

  __assert_not_symlink(source)
  __assert_not_symlink(destination)
  if (existsSync(destination)) throw new Error(`Rename destination already exists: ${destination}`)
  if (statSync(source).dev !== statSync(dirname(destination)).dev) {
    throw new Error('Canary renames must stay on one filesystem')
  }
  renameSync(source, destination)
  __fsync_parents(source, destination)

}

/**
 * @description read and validate a staged-server canary recovery ledger.
 * @param {string} state_file - absolute ledger path
 * @returns {staged_server_canary_state} validated state
 */
export function read_staged_server_canary_state(state_file: string): staged_server_canary_state {

  __assert_not_symlink(state_file)
  const __state = JSON.parse(readFileSync(state_file, 'utf8')) as staged_server_canary_state
  __validate_state(__state)
  return __state

}

/**
 * @description durably create the recovery ledger through a same-directory atomic rename.
 * @param {string} state_file - absolute ledger path
 * @param {staged_server_canary_state} state - immutable activation identities
 * @returns {void}
 */
export function prepare_staged_server_canary_state(
  state_file: string,
  state     : staged_server_canary_state,
): void {

  __validate_state(state)
  __assert_not_symlink(state_file)
  if (existsSync(state_file)) throw new Error('Recovery ledger already exists')
  const __temporary = `${state_file}.tmp-${process.pid}`
  __assert_not_symlink(__temporary)
  if (existsSync(__temporary)) throw new Error('Recovery ledger temporary path already exists')

  try {
    const __fd = openSync(__temporary, 'wx', 0o600)
    try {
      writeFileSync(__fd, JSON.stringify(state), 'utf8')
      fsyncSync(__fd)
    } finally {
      closeSync(__fd)
    }
    renameSync(__temporary, state_file)
    __fsync_directory(dirname(state_file))
  } catch (error) {
    try { unlinkSync(__temporary) } catch {}
    throw error
  }

}

/**
 * @description atomically activate a candidate build while retaining the base build and ledger.
 * @param {staged_server_canary_paths} paths - transaction paths
 * @param {staged_server_canary_state} state - expected build identities
 * @param {__failure_point} fail_after - test-only failure injection point
 * @returns {void}
 */
export function activate_staged_server_canary(
  paths     : staged_server_canary_paths,
  state     : staged_server_canary_state,
  fail_after: __failure_point = null,
): void {

  __validate_state(state)
  if (!existsSync(paths.state_file)) throw new Error('Recovery ledger is missing')
  if (__classify(paths.active_dir, state) !== 'base') throw new Error('Active build is not the base build')
  if (__classify(paths.candidate_dir, state) !== 'canary') throw new Error('Candidate identity is invalid')
  if (__classify(paths.backup_dir, state) !== 'missing') throw new Error('Base backup already exists')

  __durable_rename(paths.active_dir, paths.backup_dir)
  __fail_after(fail_after, 'after_base_to_backup')
  __durable_rename(paths.candidate_dir, paths.active_dir)
  __fail_after(fail_after, 'after_candidate_to_active')

}

/**
 * @description restore the base build from every recoverable activation or restoration state.
 * @param {staged_server_canary_paths} paths - transaction paths
 * @param {staged_server_canary_state} state - expected build identities
 * @param {__failure_point} fail_after - test-only failure injection point
 * @returns {string} recovery classification
 */
export function restore_staged_server_canary(
  paths     : staged_server_canary_paths,
  state     : staged_server_canary_state,
  fail_after: __failure_point = null,
): string {

  __validate_state(state)
  const __active  = __classify(paths.active_dir, state)
  const __backup  = __classify(paths.backup_dir, state)
  const __retired = __classify(paths.retired_dir, state)

  if (__backup === 'canary' || __retired === 'base') throw new Error('Recovery directories have invalid roles')
  if (__active === 'base' && __backup === 'missing') return 'base_already_active'

  if (__active === 'missing' && __backup === 'base') {
    __durable_rename(paths.backup_dir, paths.active_dir)
    __fail_after(fail_after, 'after_backup_to_active')
    return __retired === 'canary' ? 'base_restored_after_retirement' : 'base_restored_after_activation'
  }

  if (__active === 'canary' && __backup === 'base' && __retired === 'missing') {
    __durable_rename(paths.active_dir, paths.retired_dir)
    __fail_after(fail_after, 'after_canary_to_retired')
    __durable_rename(paths.backup_dir, paths.active_dir)
    __fail_after(fail_after, 'after_backup_to_active')
    return 'canary_retired_and_base_restored'
  }

  throw new Error('Recovery ledger does not describe a recoverable filesystem state')

}

/**
 * @description remove the ledger only after the base directory identity is restored.
 * @param {staged_server_canary_paths} paths - transaction paths
 * @param {staged_server_canary_state} state - expected build identities
 * @returns {void}
 */
export function finalize_staged_server_canary_recovery(
  paths: staged_server_canary_paths,
  state: staged_server_canary_state,
): void {

  if (__classify(paths.active_dir, state) !== 'base' || __classify(paths.backup_dir, state) !== 'missing') {
    throw new Error('Base recovery is not proven')
  }
  unlinkSync(paths.state_file)
  __fsync_directory(dirname(paths.state_file))

}

function __paths_from_env(): staged_server_canary_paths {

  return {
    active_dir   : __required(process.env.STAGED_SERVER_CANARY_ACTIVE_DIR, 'active directory'),
    backup_dir   : __required(process.env.STAGED_SERVER_CANARY_BACKUP_DIR, 'backup directory'),
    candidate_dir: __required(process.env.STAGED_SERVER_CANARY_CANDIDATE_DIR, 'candidate directory'),
    retired_dir  : __required(process.env.STAGED_SERVER_CANARY_RETIRED_DIR, 'retired directory'),
    state_file   : __required(process.env.STAGED_SERVER_CANARY_STATE_FILE, 'state file'),
  }

}

function __state_from_env(): staged_server_canary_state {

  return {
    base_head          : __required(process.env.STAGED_SERVER_CANARY_BASE_HEAD, 'base revision'),
    base_tree          : __required(process.env.STAGED_SERVER_CANARY_BASE_TREE, 'base tree'),
    base_build_id      : __required(process.env.STAGED_SERVER_CANARY_BASE_BUILD_ID, 'base build identity'),
    canary_build_id    : __required(process.env.STAGED_SERVER_CANARY_BUILD_ID, 'canary build identity'),
    canary_marker      : __required(process.env.STAGED_SERVER_CANARY_MARKER, 'canary marker'),
    loader_sha256      : __required(process.env.STAGED_SERVER_CANARY_LOADER_SHA, 'loader digest'),
    sdk_library_sha256 : __required(process.env.STAGED_SERVER_CANARY_SDK_SHA, 'SDK digest'),
  }

}

async function __run(): Promise<void> {

  const __action = __required(process.argv[2], 'action')
  const __paths  = __paths_from_env()
  if (__action === 'prepare') {
    prepare_staged_server_canary_state(__paths.state_file, __state_from_env())
    return
  }
  const __state = read_staged_server_canary_state(__paths.state_file)
  if (__action === 'activate') {
    activate_staged_server_canary(__paths, __state)
    return
  }
  if (__action === 'restore') {
    console.log(`[ - STAGED_CANARY - ] ${restore_staged_server_canary(__paths, __state)}`)
    return
  }
  if (__action === 'finalize') {
    finalize_staged_server_canary_recovery(__paths, __state)
    return
  }
  throw new Error(`Unsupported staged server canary action: ${__action}`)

}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  __run().catch((error: unknown) => {
    console.log(`[ - STAGED_CANARY - ] ${(error as Error).message}`)
    process.exit(1)
  })
}
