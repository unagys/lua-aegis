import test                         from 'node:test'
import assert                       from 'node:assert/strict'
import { readFile }                 from 'node:fs/promises'
import { fileURLToPath }            from 'node:url'
import { dirname, join }            from 'node:path'
import { ws_upgrade_enabled }       from '@core/realtime/ws_capability'

const __root = join(dirname(fileURLToPath(import.meta.url)), '..')

async function __source(path: string): Promise<string> {

  return readFile(join(__root, path), 'utf8')

}

test('WebSocket capability is disabled unless the custom runtime enables it', () => {
  const __previous = process.env.LUA_AEGIS_WS_ENABLED
  try {
    delete process.env.LUA_AEGIS_WS_ENABLED
    assert.equal(ws_upgrade_enabled(), false)
    process.env.LUA_AEGIS_WS_ENABLED = '0'
    assert.equal(ws_upgrade_enabled(), false)
    process.env.LUA_AEGIS_WS_ENABLED = '1'
    assert.equal(ws_upgrade_enabled(), true)
  } finally {
    if (__previous == null) delete process.env.LUA_AEGIS_WS_ENABLED
    else process.env.LUA_AEGIS_WS_ENABLED = __previous
  }
})

test('start and resume omit ws_token when the upgrade runtime is unavailable', async () => {
  const [__boot, __start, __resume] = await Promise.all([
    __source('server.boot.ts'),
    __source('controller/v9/v9.auth_start.controller.ts'),
    __source('controller/v9/v9.rs.controller.ts'),
  ])

  assert.match(__boot, /process\.env\.LUA_AEGIS_WS_ENABLED = '1'/)
  assert.equal((__start.match(/ws_upgrade_enabled\(\) \? randomBytes/g) ?? []).length, 2)
  assert.match(__start, /if \(__ws_token_ff\) __body_ffa\.w = __ws_token_ff/)
  assert.match(__start, /if \(__ws_token\) __body_wl\.w = __ws_token/)
  assert.match(__resume, /ws_upgrade_enabled\(\) \? randomBytes/)
  assert.match(__resume, /if \(__delivered_ws_token\) __body\.w = __delivered_ws_token/)
})
