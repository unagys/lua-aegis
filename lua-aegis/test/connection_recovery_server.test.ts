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

test('customer E2E WebSocket fault requires explicit mode and exact disposable identities', () => {

  const __server = source('server.ts')

  assert.match(__server, /process\.env\.LOADER_CUSTOMER_E2E_RUNTIME === '1'/)
  assert.match(__server, /__e2e_ws_fault_mode === 'ready-drop-recover'/)
  assert.match(__server, /process\.env\.E2E_WS_FAULT_SCRIPT_ID/)
  assert.match(__server, /process\.env\.E2E_WS_FAULT_USER_ID/)
  assert.match(__server, /process\.env\.E2E_WS_FAULT_JOB_ID/)
  assert.match(__server, /process\.env\.E2E_WS_FAULT_NOT_BEFORE_MS/)
  assert.match(__server, /__row\.script_id === __e2e_ws_fault_script_id/)
  assert.match(__server, /__row\.user_id === __e2e_ws_fault_user_id/)
  assert.match(__server, /__meta\.job_id === __e2e_ws_fault_job_id/)
  assert.match(__server, /Date\.parse\(__row\.created_at\) >= __e2e_ws_fault_not_before_ms/)
  assert.match(__server, /Number\.isSafeInteger\(__e2e_ws_fault_not_before_ms\)/)
  assert.match(__server, /Math\.min\(\s*35_000,\s*Math\.max\(25_000,/)
  assert.match(__server, /Number\.isFinite\(__e2e_ws_fault_block_raw\)[^:]+: 30_000/)

})

test('customer E2E WebSocket fault drops only after authenticated ready and recovers once', () => {

  const __server        = source('server.ts')
  const __row_lookup    = __server.indexOf('const __row = await sessions_dal.session_get(__session_id)')
  const __started_gate  = __server.indexOf('if (!__row.started)', __row_lookup)
  const __token_gate    = __server.indexOf('!timingSafeEqual(__exp_buf, __tok_buf)', __started_gate)
  const __key_gate      = __server.indexOf('if (!__key)', __token_gate)
  const __fault_match   = __server.indexOf('const __fault_matches = __e2e_ws_fault_enabled', __key_gate)
  const __block_gate    = __server.indexOf('__e2e_ws_fault_block_until > Date.now()', __fault_match)
  const __handle        = __server.indexOf('__wss.handleUpgrade(req, socket, head', __block_gate)
  const __claim         = __server.indexOf('const __claim_fault = __fault_matches', __handle)
  const __ready         = __server.indexOf('const __ready_sent = notify_ready(', __claim)
  const __ready_success = __server.indexOf('if (!__ready_sent)', __ready)
  const __block_start   = __server.indexOf('__e2e_ws_fault_block_until = Date.now() + __e2e_ws_fault_block_ms', __ready_success)
  const __drop          = __server.indexOf("ws.close(1012, 'e2e_ready_drop_recover')", __block_start)

  assert.ok(__row_lookup >= 0)
  assert.ok(__started_gate > __row_lookup)
  assert.ok(__token_gate > __started_gate)
  assert.ok(__key_gate > __token_gate)
  assert.ok(__fault_match > __key_gate)
  assert.ok(__block_gate > __fault_match)
  assert.ok(__handle > __block_gate)
  assert.ok(__claim > __handle)
  assert.ok(__ready > __claim)
  assert.ok(__ready_success > __ready)
  assert.ok(__block_start > __ready_success)
  assert.ok(__drop > __block_start)
  assert.match(__server, /const __e2e_ws_fault_drop_delay_ms = 150/)
  assert.match(__server, /__e2e_ws_fault_claimed_session === __session_id\s+&& __e2e_ws_fault_block_until > Date\.now\(\)/)
  assert.match(__server, /const __claim_fault = __fault_matches\s+&& !__e2e_ws_fault_consumed/)
  assert.ok(__server.indexOf('if (__claim_fault) __e2e_ws_fault_claimed_session = __session_id') > __handle)
  assert.equal((__server.match(/__e2e_ws_fault_consumed\s*= false/g) ?? []).length, 1)

})

test('authenticated duplicate upgrades preserve a healthy session owner', () => {

  const __server       = source('server.ts')
  const __token_gate   = __server.indexOf('!timingSafeEqual(__exp_buf, __tok_buf)')
  const __key_gate     = __server.indexOf('if (!__key)', __token_gate)
  const __duplicate    = __server.indexOf('!ws_admission.claim_ws_upgrade(__session_id, is_app_alive(__session_id))', __key_gate)
  const __claim        = __duplicate
  const __upgrade      = __server.indexOf('__wss.handleUpgrade(req, socket, head', __claim)
  const __release      = __server.indexOf('ws_admission.release_ws_upgrade(__session_id)', __upgrade)

  assert.ok(__token_gate >= 0)
  assert.ok(__key_gate > __token_gate)
  assert.ok(__duplicate > __key_gate)
  assert.equal(__claim, __duplicate)
  assert.ok(__upgrade > __claim)
  assert.ok(__release > __upgrade)
  assert.match(__server, /HTTP\/1\.1 409 Conflict/)
  assert.match(__server, /socket\.end\('HTTP\/1\.1 409 Conflict/)
  assert.doesNotMatch(__server, /token_prefix=/)

})

test('Redis heartbeat refresh advances the embedded expiry and key TTL atomically', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')

  assert.match(__cache, /row\.expires_at = tonumber\(ARGV\[2\]\)/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[1\], encoded, 'EX', ARGV\[1\], 'XX'\)/)
  assert.match(__dal, /session_cache_refresh_ttl\(session_id, extend_s, __expires_at\)/)

})
