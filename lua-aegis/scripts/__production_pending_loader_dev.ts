import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomBytes }                                  from 'node:crypto'
import { join }                                         from 'node:path'
import { pathToFileURL }                                from 'node:url'
import { get_supabase }                                from '@core/database/supabase'
import * as loader_dev                                 from '@core/cache/loader_dev'
import { close_redis, get_redis }                      from '@core/cache/redis'
import { inspect_verified_pending_loader }             from './__publish_production_pending_loader'

const __uuid_pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

interface fixture_state {
  script_id?: unknown
  user_id  ?: unknown
}

function same_config(left: loader_dev.loader_dev_config, right: loader_dev.loader_dev_config): boolean {

  return JSON.stringify(left) === JSON.stringify(right)

}

async function wait_for_config_cache_expiry(): Promise<void> {

  await new Promise(resolve => setTimeout(resolve, loader_dev.DEV_CONFIG_CACHE_TTL_MS + 100))

}

async function persisted_config(): Promise<loader_dev.loader_dev_config> {

  const __redis = get_redis()
  if (!__redis) throw new Error('production loader development staging requires Redis')
  const __raw = await __redis.get('loader:dev:config')
  if (!__raw) throw new Error('production loader development config was not persisted')
  const __parsed = JSON.parse(__raw) as loader_dev.loader_dev_config
  return __parsed

}

async function stage_loader(
  target_app_dir: string,
  fixture_path  : string,
  previous_path : string,
): Promise<void> {

  try {
    await stat(previous_path)
    throw new Error('production loader development snapshot already exists')
  } catch (error) {
    if (error instanceof Error && error.message === 'production loader development snapshot already exists') {
      throw error
    }
    const __code = (error as NodeJS.ErrnoException).code
    if (__code !== 'ENOENT') throw error
  }
  const __fixture = JSON.parse(await readFile(fixture_path, 'utf8')) as fixture_state
  if (
    typeof __fixture.script_id !== 'string'
    || !__uuid_pattern.test(__fixture.script_id)
    || typeof __fixture.user_id !== 'string'
    || !__uuid_pattern.test(__fixture.user_id)
  ) {
    throw new Error('production loader fixture identity is invalid')
  }

  const __user = await get_supabase()
    .from('users')
    .select('id,script_id')
    .eq('id', __fixture.user_id)
    .eq('script_id', __fixture.script_id)
    .maybeSingle()
  if (__user.error || !__user.data) {
    throw new Error('production loader fixture identity does not match the database')
  }

  const __pending = await inspect_verified_pending_loader(target_app_dir)
  const __previous = await loader_dev.get_dev_config()
  const __next: loader_dev.loader_dev_config = {
    ...__previous,
    enabled       : true,
    dev_version   : __pending.version,
    dev_stage_id  : randomBytes(16).toString('hex'),
    dev_sha256    : __pending.sha256,
    dev_size_bytes: __pending.size_bytes,
    script_ids    : [__fixture.script_id],
    key_ids       : [__fixture.user_id],
    roblox_ids    : [],
  }
  await mkdir(join(target_app_dir, 'artifacts', 'e2e_audit', 'runtime'), { recursive: true, mode: 0o700 })
  const __snapshot_temp = `${previous_path}.${process.pid}.tmp`
  await writeFile(__snapshot_temp, JSON.stringify(__previous), { flag: 'wx', mode: 0o600 })
  await rename(__snapshot_temp, previous_path)
  const __persisted_next = await loader_dev.set_dev_config(__next)
  if (!same_config(await persisted_config(), __persisted_next)) {
    throw new Error('production loader development config verification failed')
  }
  await wait_for_config_cache_expiry()
  console.log(`[ - PENDING_LOADER_DEV - ] ${JSON.stringify({
    enabled          : true,
    version          : __pending.version,
    size_bytes       : __pending.size_bytes,
    sha256           : __pending.sha256,
    script_allowlist : 1,
    key_allowlist    : 1,
    roblox_allowlist : 0,
    previous_snapshot: true,
  })}`)

}

async function restore_loader(previous_path: string): Promise<void> {

  const __raw_previous = JSON.parse(await readFile(previous_path, 'utf8')) as Partial<loader_dev.loader_dev_config>
  const __previous = {
    ...__raw_previous,
    dev_stage_id  : typeof __raw_previous.dev_stage_id === 'string' ? __raw_previous.dev_stage_id : null,
    dev_sha256    : typeof __raw_previous.dev_sha256 === 'string' ? __raw_previous.dev_sha256 : null,
    dev_size_bytes: typeof __raw_previous.dev_size_bytes === 'number' ? __raw_previous.dev_size_bytes : null,
  } as loader_dev.loader_dev_config
  const __restored = await loader_dev.set_dev_config(__previous)
  if (!same_config(await persisted_config(), __restored)) {
    throw new Error('production loader development restore verification failed')
  }
  await wait_for_config_cache_expiry()
  await rm(previous_path)
  console.log('[ - PENDING_LOADER_DEV - ] restored=true snapshot_removed=true')

}

async function main(): Promise<void> {

  if (process.env.PRODUCTION_PENDING_LOADER_DEV !== '1') {
    throw new Error('production pending loader development action requires explicit acknowledgement')
  }
  const __target_app_dir = process.env.PRODUCTION_PENDING_LOADER_TARGET_APP_DIR
  if (__target_app_dir !== '/srv/lua-aegis/lua-aegis') {
    throw new Error('production pending loader target path is invalid')
  }
  const __action = process.env.PRODUCTION_PENDING_LOADER_DEV_ACTION
  if (__action !== 'stage' && __action !== 'restore') {
    throw new Error('production pending loader development action is invalid')
  }
  const __fixture_path = join(
    process.cwd(),
    'artifacts',
    'e2e_audit',
    'runtime',
    'real_roblox_mcp_fixture_current.json',
  )
  const __previous_path = join(
    __target_app_dir,
    'artifacts',
    'e2e_audit',
    'runtime',
    'production_pending_loader_dev_previous.json',
  )
  try {
    if (__action === 'stage') {
      await stage_loader(__target_app_dir, __fixture_path, __previous_path)
    } else {
      await restore_loader(__previous_path)
    }
  } finally {
    await close_redis()
  }

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  main().catch(error => {
    const __message = error instanceof Error ? error.message : 'production pending loader development action failed'
    console.error(`[ - PENDING_LOADER_DEV - ] ${__message}`)
    process.exitCode = 1
  })
}
