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

test('WebSocket ticks bound session refresh writes while preserving socket liveness', () => {

  const __server      = source('server.ts')
  const __tick_start  = __server.indexOf('const __refresh_due = Date.now() >= __next_session_refresh_at')
  const __tick_end    = __server.indexOf('if (__kick_at != null && __kick_at <= __now_s)', __tick_start)
  const __tick        = __server.slice(__tick_start, __tick_end)
  const __near_expiry = __server.indexOf("if (__policy_mode !== 'on' && __next_session_refresh_at <= Date.now())")
  const __ready       = __server.indexOf('__ready_timer = setTimeout', __near_expiry)

  assert.ok(__tick_start >= 0)
  assert.ok(__tick_end > __tick_start)
  assert.ok(__near_expiry >= 0)
  assert.ok(__ready > __near_expiry)
  assert.match(__server, /const __ws_tick_ms\s+= 25_000/)
  assert.match(__server, /const __ws_session_refresh_min_ms\s+= 90_000/)
  assert.match(__server, /const __ws_session_refresh_jitter_ms\s+= 30_000/)
  assert.match(__server, /const __ws_session_refresh_headroom_ms\s+= 120_000/)
  assert.match(__server, /Math\.min\(__now \+ __cadence, Math\.max\(__now, __expiry_deadline\)\)/)
  assert.match(__tick, /let __row\s+= await sessions_dal\.session_get\(__session_id\)/)
  assert.match(__tick, /if \(__row && __refresh_due\)/)
  assert.match(__tick, /await sessions_dal\.session_refresh\(__session_id, __hb_extend_s\)/)
  assert.match(__tick, /\{ \.\.\.__row, expires_at: __refreshed\.expires_at \}/)
  assert.doesNotMatch(__tick, /session_get_for_policy_admission|session_delete|session_force_expire/)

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
  const __row_lookup    = __server.indexOf('sessions_dal.session_get_for_policy_admission(__session_id)')
  const __started_gate  = __server.indexOf('if (!__row.started)', __row_lookup)
  const __token_gate    = __server.indexOf('!timingSafeEqual(__exp_buf, __tok_buf)', __started_gate)
  const __key_gate      = __server.indexOf('if (!__key)', __token_gate)
  const __fault_match   = __server.indexOf('const __fault_matches = __e2e_ws_fault_enabled', __key_gate)
  const __block_gate    = __server.indexOf('__e2e_ws_fault_block_until > Date.now()', __fault_match)
  const __handle        = __server.indexOf('__wss.handleUpgrade(req, socket, head', __block_gate)
  const __claim         = __server.indexOf('__claim_fault = __fault_matches', __handle)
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
  assert.match(__server, /__claim_fault = __fault_matches\s+&& !__e2e_ws_fault_consumed/)
  assert.ok(__server.indexOf('if (__claim_fault) __e2e_ws_fault_claimed_session = __session_id') > __handle)
  assert.equal((__server.match(/__e2e_ws_fault_consumed\s*= false/g) ?? []).length, 1)

})

test('authenticated duplicate upgrades preserve a healthy session owner', () => {

  const __server       = source('server.ts')
  const __path_match   = __server.indexOf('const __session_id = __m[1]')
  const __length_gate  = __server.indexOf("if (__token.length === 0 || __token.length > 256)", __path_match)
  const __fast_owner   = __server.indexOf('if (is_authenticated_duplicate(__session_id, __token))', __length_gate)
  const __fast_bucket  = __server.indexOf('`ws_duplicate:${__ip}`', __fast_owner)
  const __main_bucket  = __server.indexOf('`ws_upgrade:${__ip}`', __fast_bucket)
  const __token_gate   = __server.indexOf('!timingSafeEqual(__exp_buf, __tok_buf)')
  const __key_gate     = __server.indexOf('if (!__key)', __token_gate)
  const __duplicate    = __server.indexOf('!ws_admission.claim_ws_upgrade(__session_id, is_app_alive(__session_id))', __key_gate)
  const __claim        = __duplicate
  const __upgrade      = __server.indexOf('__wss.handleUpgrade(req, socket, head', __claim)
  const __release      = __server.indexOf('ws_admission.release_ws_upgrade(__session_id)', __upgrade)

  assert.ok(__path_match >= 0)
  assert.ok(__length_gate > __path_match)
  assert.ok(__fast_owner > __length_gate)
  assert.ok(__fast_bucket > __fast_owner)
  assert.ok(__main_bucket > __fast_bucket)
  assert.ok(__token_gate > __main_bucket)
  assert.ok(__key_gate > __token_gate)
  assert.ok(__duplicate > __key_gate)
  assert.equal(__claim, __duplicate)
  assert.ok(__upgrade > __claim)
  assert.ok(__release > __upgrade)
  assert.match(__server, /HTTP\/1\.1 409 Conflict/)
  assert.match(__server, /function __end_duplicate_upgrade\(socket: Duplex\): void/)
  assert.match(__server, /socket\.end\('HTTP\/1\.1 409 Conflict/)
  assert.equal((__server.match(/__end_duplicate_upgrade\(socket\)/g) ?? []).length, 2)
  assert.doesNotMatch(__server, /console\.log\(`\[ - SERVER - \] WS upgrade attempt/)
  assert.doesNotMatch(__server, /console\.log\(`\[ - SERVER - \] WS duplicate suppressed/)
  assert.doesNotMatch(__server, /token_prefix=/)
  assert.doesNotMatch(__server, /expected_prefix=/)
  assert.doesNotMatch(__server, /got_prefix=/)

})

test('loader WebSocket frames are bounded before decrypt and token mismatches never mutate sessions', () => {

  const __server        = source('server.ts')
  const __wss           = __server.indexOf('const __wss = new WebSocketServer({')
  const __max_payload   = __server.indexOf('maxPayload       : __max_ws_frame_payload', __wss)
  const __register      = __server.indexOf('if (!register_socket(__session_id, ws, __key, __token)) return')
  const __close_handler = __server.indexOf("ws.once('close', __on_socket_close)", __register)
  const __error_handler = __server.indexOf("ws.once('error', __on_socket_error)", __close_handler)
  const __connect_policy= __server.indexOf('active_session_policy.refresh_active_session_policy(', __error_handler)
  const __pre_handler   = __server.indexOf('const __pre_policy_ack = (data: RawData, is_binary: boolean): void => {', __register)
  const __pre_guard     = __server.indexOf('__read_loader_ws_frame(__session_id, ws, data, is_binary)', __pre_handler)
  const __pre_decrypt   = __server.indexOf('ak1_decrypt(__raw, __key)', __pre_guard)
  const __main_handler  = __server.indexOf("ws.on('message', (data, is_binary) => {", __connect_policy)
  const __main_guard    = __server.indexOf('__read_loader_ws_frame(__session_id, ws, data, is_binary)', __main_handler)
  const __main_decrypt  = __server.indexOf('ak1_decrypt(__raw, __key)', __main_guard)
  const __fail_gate     = __server.indexOf('const __existing_fail = __ws_get_fails(__session_id, __ip)')
  const __validation    = __server.indexOf('// - token validation runs against', __fail_gate)
  const __fail_branch   = __server.slice(__fail_gate, __validation)

  assert.ok(__wss >= 0)
  assert.ok(__max_payload > __wss)
  assert.ok(__close_handler > __register)
  assert.ok(__error_handler > __close_handler)
  assert.ok(__connect_policy > __error_handler)
  assert.ok(__pre_guard > __pre_handler)
  assert.ok(__pre_decrypt > __pre_guard)
  assert.ok(__main_guard > __main_handler)
  assert.ok(__main_decrypt > __main_guard)
  assert.match(__server, /const __max_ws_frame_payload\s+= 64 \* 1024/)
  assert.match(__server, /Buffer\.byteLength\(__env\.payload, 'utf8'\) > __max_ws_debug_payload/)
  assert.doesNotMatch(__fail_branch, /sessions_dal\.|session_force_expire|session_get_for_policy_admission/)

})

test('pre-policy socket closure clears the registered owner and falls back from generation delivery', () => {

  const __server           = source('server.ts')
  const __register         = __server.indexOf('if (!register_socket(__session_id, ws, __key, __token)) return')
  const __cleanup          = __server.indexOf('const __cleanup_socket = (): void => {', __register)
  const __idempotent_guard = __server.indexOf('if (__socket_cleaned) return', __cleanup)
  const __unregister       = __server.indexOf('unregister_socket(__session_id, ws)', __idempotent_guard)
  const __close_listener   = __server.indexOf("ws.once('close', __on_socket_close)", __unregister)
  const __error_listener   = __server.indexOf("ws.once('error', __on_socket_error)", __close_listener)
  const __policy           = __server.indexOf('active_session_policy.refresh_active_session_policy(', __error_listener)
  const __closed_terminal  = __server.indexOf('if (__socket_cleaned || ws.readyState !== ws.OPEN)', __policy)
  const __durable_dispatch = __server.indexOf('dispatch_active_session_terminal(__terminal_input)', __closed_terminal)
  const __generation_dispatch = __server.indexOf('expected_socket: ws', __durable_dispatch)
  const __stale_fallback   = __server.indexOf('if (__terminal_delivery?.stale_count)', __generation_dispatch)
  const __fallback_dispatch= __server.indexOf('dispatch_active_session_terminal(__terminal_input)', __stale_fallback)

  assert.ok(__cleanup > __register)
  assert.ok(__idempotent_guard > __cleanup)
  assert.ok(__unregister > __idempotent_guard)
  assert.ok(__close_listener > __unregister)
  assert.ok(__error_listener > __close_listener)
  assert.ok(__policy > __error_listener)
  assert.ok(__closed_terminal > __policy)
  assert.ok(__durable_dispatch > __closed_terminal)
  assert.ok(__generation_dispatch > __durable_dispatch)
  assert.ok(__stale_fallback > __generation_dispatch)
  assert.ok(__fallback_dispatch > __stale_fallback)
  assert.equal((__server.match(/record_ws_event\(\{ event: 'disconnect'/g) ?? []).length, 1)

})

test('resume publishes a rotated WebSocket token only after persistence and registry synchronization', () => {

  const __resume       = source('controller/v9/v9.rs.controller.ts')
  const __token_create = __resume.indexOf("const __ws_token = ws_upgrade_enabled() ? randomBytes(24).toString('base64url') : null")
  const __persist      = __resume.indexOf('await session_store.session_set_metadata(session_id, updated.project_id, { ws_token: __ws_token })', __token_create)
  const __rotate       = __resume.indexOf('ws_registry.rotate_authenticated_token(session_id, __ws_token)', __persist)
  const __delivery_set = __resume.indexOf('__delivered_ws_token = __ws_token', __rotate)
  const __catch        = __resume.indexOf('} catch { /* non-fatal — loader falls back to HTTP heartbeat */ }', __delivery_set)
  const __body_token   = __resume.indexOf('if (__delivered_ws_token) __body.w = __delivered_ws_token', __catch)

  assert.ok(__token_create >= 0)
  assert.ok(__persist > __token_create)
  assert.ok(__rotate > __persist)
  assert.ok(__delivery_set > __rotate)
  assert.ok(__catch > __delivery_set)
  assert.ok(__body_token > __catch)
  assert.doesNotMatch(__resume, /if \(__ws_token\) __body\.w = __ws_token/)

})

test('Redis heartbeat alignment updates only an existing cached row', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')
  const __align_start = __cache.indexOf('export async function session_cache_align_expiry')
  const __align_end   = __cache.indexOf('export async function session_cache_invalidate', __align_start)
  const __align       = __cache.slice(__align_start, __align_end)

  assert.match(__align, /if not raw then return 0 end/)
  assert.match(__align, /row\.expires_at = tonumber\(ARGV\[1\]\)/)
  assert.match(__align, /redis\.call\('SET', KEYS\[1\], encoded, 'XX'\)/)
  assert.match(__align, /redis\.call\('EXPIREAT', KEYS\[1\], ARGV\[1\]\)/)
  assert.match(__dal, /session_cache_align_expiry\(session_id, row\.expires_at, __now\)/)

})

test('v9 freshness failures preserve a bounded clock-skew diagnostic', () => {

  const __envelope = source('controller/v9/_v9_envelope.ts')

  assert.match(__envelope, /typeof __opened\.skew_s === 'number'/)
  assert.match(__envelope, /v9_unauthorized\(__reason, opts, ip_hash, __skew_meta\)/)

})
