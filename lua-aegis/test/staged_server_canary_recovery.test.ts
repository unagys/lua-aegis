import assert                       from 'node:assert/strict'
import test                         from 'node:test'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir }                   from 'node:os'
import { join }                     from 'node:path'
import {
  activate_staged_server_canary,
  finalize_staged_server_canary_recovery,
  prepare_staged_server_canary_state,
  read_staged_server_canary_state,
  restore_staged_server_canary,
  type staged_server_canary_paths,
  type staged_server_canary_state,
} from '@/scripts/staged_server_canary_recovery'

const __state: staged_server_canary_state = {
  base_head          : '1'.repeat(40),
  base_tree          : '2'.repeat(40),
  base_build_id      : 'base-build',
  canary_build_id    : 'canary-build',
  canary_marker      : `123-${'3'.repeat(40)}`,
  loader_sha256      : '4'.repeat(64),
  sdk_library_sha256 : '5'.repeat(64),
}

async function __write_build(path: string, build_id: string, marker = ''): Promise<void> {

  await mkdir(path, { recursive: false })
  await writeFile(join(path, 'BUILD_ID'), `${build_id}\n`, 'utf8')
  if (marker) await writeFile(join(path, '.staged-loader-canary'), `${marker}\n`, 'utf8')

}

async function __fixture(): Promise<{ root: string; paths: staged_server_canary_paths }> {

  const __root  = await mkdtemp(join(tmpdir(), 'lua-aegis-canary-'))
  const __paths = {
    active_dir   : join(__root, 'active'),
    backup_dir   : join(__root, 'backup'),
    candidate_dir: join(__root, 'candidate'),
    retired_dir  : join(__root, 'retired'),
    state_file   : join(__root, 'state.json'),
  }
  await __write_build(__paths.active_dir, __state.base_build_id)
  await __write_build(__paths.candidate_dir, __state.canary_build_id, __state.canary_marker)
  prepare_staged_server_canary_state(__paths.state_file, __state)
  return { root: __root, paths: __paths }

}

async function __build_id(path: string): Promise<string> {

  return (await readFile(join(path, 'BUILD_ID'), 'utf8')).trim()

}

test('recovery ledger is complete, private, and atomically visible', async () => {

  const { root, paths } = await __fixture()
  try {
    assert.deepEqual(read_staged_server_canary_state(paths.state_file), __state)
    assert.equal((await stat(paths.state_file)).mode & 0o777, 0o600)
    assert.equal((await readFile(paths.state_file, 'utf8')).endsWith('}'), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})

test('normal activation and restoration retain the ledger until finalization', async () => {

  const { root, paths } = await __fixture()
  try {
    activate_staged_server_canary(paths, __state)
    assert.equal(await __build_id(paths.active_dir), __state.canary_build_id)
    assert.equal(await __build_id(paths.backup_dir), __state.base_build_id)

    assert.equal(restore_staged_server_canary(paths, __state), 'canary_retired_and_base_restored')
    assert.equal(await __build_id(paths.active_dir), __state.base_build_id)
    assert.equal(await __build_id(paths.retired_dir), __state.canary_build_id)
    await stat(paths.state_file)

    finalize_staged_server_canary_recovery(paths, __state)
    await assert.rejects(stat(paths.state_file))
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})

test('activation interruption after base retirement is recoverable', async () => {

  const { root, paths } = await __fixture()
  try {
    assert.throws(
      () => activate_staged_server_canary(paths, __state, 'after_base_to_backup'),
      /Injected failure/,
    )
    assert.equal(restore_staged_server_canary(paths, __state), 'base_restored_after_activation')
    assert.equal(await __build_id(paths.active_dir), __state.base_build_id)
    await stat(paths.state_file)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})

test('restoration interruption after canary retirement resumes from the ledger', async () => {

  const { root, paths } = await __fixture()
  try {
    activate_staged_server_canary(paths, __state)
    assert.throws(
      () => restore_staged_server_canary(paths, __state, 'after_canary_to_retired'),
      /Injected failure/,
    )
    assert.equal(restore_staged_server_canary(paths, __state), 'base_restored_after_retirement')
    assert.equal(await __build_id(paths.active_dir), __state.base_build_id)
    assert.equal(await __build_id(paths.retired_dir), __state.canary_build_id)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})

test('restoration interruption after base activation is idempotent', async () => {

  const { root, paths } = await __fixture()
  try {
    activate_staged_server_canary(paths, __state)
    assert.throws(
      () => restore_staged_server_canary(paths, __state, 'after_backup_to_active'),
      /Injected failure/,
    )
    assert.equal(restore_staged_server_canary(paths, __state), 'base_already_active')
    assert.equal(await __build_id(paths.active_dir), __state.base_build_id)
    await stat(paths.state_file)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})

test('finalization refuses to delete evidence while the canary is active', async () => {

  const { root, paths } = await __fixture()
  try {
    activate_staged_server_canary(paths, __state)
    assert.throws(
      () => finalize_staged_server_canary_recovery(paths, __state),
      /Base recovery is not proven/,
    )
    await stat(paths.state_file)
  } finally {
    await rm(root, { recursive: true, force: true })
  }

})
