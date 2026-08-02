import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('heartbeat dependency failures stay retryable instead of becoming policy kicks', () => {

  const __heartbeat  = source('controller/v9/v9.heartbeat.controller.ts')
  const __lookup_try = __heartbeat.indexOf('try {\n      __script = await projects_dal.script_by_id')
  const __retryable  = __heartbeat.indexOf('return v9.v9_retryable()', __lookup_try)
  const __inactive   = __heartbeat.indexOf("reason: 'script_inactive'", __retryable)

  assert.ok(__lookup_try >= 0)
  assert.ok(__retryable > __lookup_try)
  assert.ok(__inactive > __retryable)
  assert.match(__heartbeat, /catch \{\n    return v9\.v9_retryable\(\)\n  \}/)

})

test('lease fields are issued by start, resume, heartbeat, and WebSocket frames', () => {

  const __start     = source('controller/v9/v9.auth_start.controller.ts')
  const __resume    = source('controller/v9/v9.rs.controller.ts')
  const __heartbeat = source('controller/v9/v9.heartbeat.controller.ts')
  const __registry  = source('core/realtime/ws_registry.ts')

  assert.match(__start, /__lease_until/)
  assert.match(__resume, /__lease_until/)
  assert.match(__heartbeat, /__lease_until/)
  assert.match(__registry, /__seal\(__live\.key, __live\.env_key, 'ready', __lease_payload\(lease_until\)\)/)
  assert.match(__registry, /__lease_sequence/)

})

test('WebSocket ticks are single-flight and ping or pong frames are not detail logged', () => {

  const __server   = source('server.ts')
  const __registry = source('core/realtime/ws_registry.ts')

  assert.match(__server, /let __tick_in_flight = false/)
  assert.match(__server, /if \(__tick_in_flight\) return/)
  assert.doesNotMatch(__registry, /record_ws_msg\(\{ direction: 'send', type: 'ping'/)

  const __pong_branch = __server.indexOf("if (__env.type === 'pong')")
  const __detail_log  = __server.indexOf('record_ws_msg(', __pong_branch)
  assert.ok(__pong_branch >= 0)
  assert.ok(__detail_log > __pong_branch, 'non-pong messages should still reach the detailed log')

})

test('Redis heartbeat refresh advances the embedded expiry and key TTL atomically', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')

  assert.match(__cache, /row\.expires_at = tonumber\(ARGV\[2\]\)/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[1\], encoded, 'EX', ARGV\[1\], 'XX'\)/)
  assert.match(__dal, /session_cache_refresh_ttl\(session_id, extend_s, __expires_at\)/)

})
