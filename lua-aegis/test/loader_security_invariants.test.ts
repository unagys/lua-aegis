import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFile }              from 'node:fs/promises'
import { fileURLToPath }         from 'node:url'
import { dirname, resolve }      from 'node:path'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

async function source(path: string): Promise<string> {

  return readFile(resolve(__root, path), 'utf8')

}

function assert_before(text: string, first: string, second: string): void {

  const first_at  = text.indexOf(first)
  const second_at = text.indexOf(second)
  assert.ok(first_at >= 0, `Missing source marker: ${first}`)
  assert.ok(second_at >= 0, `Missing source marker: ${second}`)
  assert.ok(first_at < second_at, `${first} must run before ${second}`)

}

test('loader bootstrap checks active state before returning a cached payload', async () => {
  const controller = await source('controller/v4/v4.loader_serve.controller.ts')

  assert_before(controller, "script_row.status !== 'active'", 'const __cached')
})

test('v9 init checks active state before creating any session', async () => {
  const controller = await source('controller/v9/v9.auth_init.controller.ts')

  assert_before(controller, "script_row.status !== 'active'", 'session_store.session_create')
  assert.doesNotMatch(controller, /typeof body\.h/)
})

test('staged loader authorization is fail-closed before session creation and live promotion', async () => {

  const controller = await source('controller/v9/v9.auth_init.controller.ts')
  const actions    = await source('controller/v3/sync/v3.loader.controller.ts')
  const route      = await source('app/scripts/v4/req/luaegisdev.luau/route.ts')
  const loader     = await source('core/loader/loader.template.lua')

  const __ffa_auth   = controller.indexOf('const __dev_auth_ffa')
  const __ffa_create = controller.indexOf('session_store.session_create', __ffa_auth)
  const __wl_auth    = controller.indexOf('const __dev_auth_wl', __ffa_create)
  const __fresh_auth = controller.indexOf('const __fresh_dev_auth', __wl_auth)
  const __wl_create  = controller.indexOf('session_store.session_create', __wl_auth)

  assert.ok(__ffa_auth >= 0 && __ffa_create > __ffa_auth)
  assert.ok(__wl_auth > __ffa_create && __fresh_auth > __wl_auth && __wl_create > __fresh_auth)
  assert_before(actions, 'await loader_dev.set_dev_config({', 'loader_builds.promote(body.version)')
  assert.match(actions, /read_verified_pending_build\(body\.version\)/)
  assert.match(route, /read_verified_pending_build/)
  assert.doesNotMatch(route, /read_manifest/)
  assert.match(loader, /dt = ctx\.dev_token/)
  assert.match(loader, /__init_body\.dt = nil/)
  assert.match(loader, /ctx\.dev_token\s+= nil/)

})

test('v9 start is rate-limited, one-shot, and independent of client identity claims', async () => {
  const controller = await source('controller/v9/v9.auth_start.controller.ts')
  const dal        = await source('core/database/dal/sessions.ts')

  assert.match(controller, /const __rl_start = check_rate_limit/)
  assert.match(controller, /rl_key_credential\('v9\.start', session_id\)/)
  assert.doesNotMatch(controller, /LUA_AEGIS_START_RATE_LIMIT/)
  assert.match(controller, /if \(session\.started\)/)
  assert.match(dal, /\.eq\('started', false\)/)
  assert.doesNotMatch(controller, /typeof body\.h/)
  assert.doesNotMatch(controller, /user_try_track_roblox_uid/)
  assert.doesNotMatch(controller, /user_track_roblox_uid/)

  const first_guard  = controller.indexOf("__script_ffa.status !== 'active'")
  const first_start  = controller.indexOf('session_store.session_start', first_guard)
  const second_guard = controller.indexOf("__script.status !== 'active'", first_start)
  const second_start = controller.indexOf('session_store.session_start', second_guard)
  assert.ok(first_guard >= 0 && first_start > first_guard)
  assert.ok(second_guard > first_start && second_start > second_guard)
})

test('v9 resume and payload paths require live fingerprints and active scripts', async () => {
  const rs          = await source('controller/v9/v9.rs.controller.ts')
  const rt          = await source('controller/v9/v9.rt.controller.ts')
  const serve       = await source('controller/v9/v9.script_serve.controller.ts')
  const heartbeat   = await source('controller/v9/v9.heartbeat.controller.ts')
  const proxy       = await source('controller/v9/v9.proxy.controller.ts')

  assert.doesNotMatch(rs, /typeof body\.h/)
  assert.doesNotMatch(rt, /typeof body\.h/)
  assert.doesNotMatch(serve, /:\s*body\.hwid/)
  assert_before(rs, "__script.status !== 'active'", 'session_store.session_refresh')
  assert_before(rt, "__script.status !== 'active'", 'const rt = await mint_resume_token')
  assert.match(serve, /if \(!__exec_fp\)/)
  assert.match(serve, /script_row\.status !== 'active'/)
  assert.match(heartbeat, /__script\.status !== 'active'/)
  assert.match(proxy, /__script\.status !== 'active'/)
})
