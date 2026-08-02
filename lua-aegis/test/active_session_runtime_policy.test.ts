import assert             from 'node:assert/strict'
import test               from 'node:test'
import { readFileSync }   from 'node:fs'
import { resolve }        from 'node:path'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('heartbeat policy runs after authentication and before any authoritative renewal', () => {

  const heartbeat   = source('controller/v9/v9.heartbeat.controller.ts')
  const policy_mode = heartbeat.indexOf('const __policy_mode = active_session_policy.get_active_session_policy_mode()')
  const direct_read = heartbeat.indexOf('sessions_dal.session_get_for_policy_admission(session_id)', policy_mode)
  const parsed      = heartbeat.indexOf('const parsed = await v9.parse_v9_request', direct_read)
  const policy      = heartbeat.indexOf('active_session_policy.refresh_active_session_policy(', parsed)
  const unavailable = heartbeat.indexOf("if (__policy.decision === 'unavailable') return v9.v9_retryable()", policy)
  const sealed      = heartbeat.indexOf('const __response = v9.seal_v9_response(', unavailable)
  const dispatch    = heartbeat.indexOf('active_session_terminal.dispatch_active_session_terminal({', sealed)
  const drain       = heartbeat.indexOf('outbound.outbound_drain_for_session(session_id)', dispatch)
  const legacy      = heartbeat.indexOf('session_store.session_refresh(', drain)

  assert.ok(policy_mode >= 0)
  assert.ok(direct_read > policy_mode)
  assert.ok(parsed > direct_read)
  assert.ok(policy > parsed)
  assert.ok(unavailable > policy)
  assert.ok(sealed > unavailable)
  assert.ok(dispatch > sealed)
  assert.ok(drain > dispatch)
  assert.ok(legacy > drain)

})

test('resume policy runs before script delivery, legacy refresh, and WebSocket token rotation', () => {

  const resume      = source('controller/v9/v9.rs.controller.ts')
  const policy_mode = resume.indexOf('const __policy_mode = active_session_policy.get_active_session_policy_mode()')
  const direct_read = resume.indexOf('session_store.session_get_for_policy_admission(session_id)', policy_mode)
  const binding     = resume.indexOf('sessions_dal.session_check_binding(', direct_read)
  const policy      = resume.indexOf('active_session_policy.refresh_active_session_policy(', binding)
  const sealed      = resume.indexOf('const __response = v9.seal_v9_response(', policy)
  const dispatch    = resume.indexOf('active_session_terminal.dispatch_active_session_terminal({', sealed)
  const script      = resume.indexOf('projects_dal.script_by_id(session.script_uuid)', policy)
  const refresh     = resume.indexOf('session_store.session_refresh(', script)
  const token       = resume.indexOf("randomBytes(24).toString('base64url')", refresh)

  assert.ok(policy_mode >= 0)
  assert.ok(direct_read > policy_mode)
  assert.ok(binding > direct_read)
  assert.ok(policy > binding)
  assert.ok(sealed > policy)
  assert.ok(dispatch > sealed)
  assert.ok(script > policy)
  assert.ok(refresh > script)
  assert.ok(token > refresh)

})

test('terminal resume policy stops the queued VM instead of falling back to fresh authentication', () => {

  const resume = source('controller/v9/v9.rs.controller.ts')
  const loader = source('core/loader/loader.template.lua')
  const policy = resume.indexOf("if (__policy.decision === 'terminal')")
  const sealed = resume.indexOf('{ __status: __policy.outcome, __messages: [__policy.payload] }', policy)
  const dispatch = resume.indexOf('active_session_terminal.dispatch_active_session_terminal({', sealed)
  const terminal = loader.indexOf("if stdlib.type(__resp.__status) == 'string' and __resp.__status ~= 'ok' then")
  const kick     = loader.indexOf("__sealed_kick_by_server_code(__resp.__status, 'access_denied')", terminal)
  const validate = loader.indexOf("if stdlib.type(__resp.k)  ~= 'string'", kick)

  assert.ok(policy >= 0)
  assert.ok(sealed > policy)
  assert.ok(dispatch > sealed)
  assert.ok(terminal >= 0)
  assert.ok(kick > terminal)
  assert.ok(validate > kick)

})

test('non-renewing policy gates proxy, resume-token minting, and script delivery after authentication', () => {

  const cases = [
    {
      path     : 'controller/v9/v9.proxy.controller.ts',
      parse    : 'const parsed = await v9.parse_v9_request',
      binding  : 'const { body, ip_hash } = parsed',
      protected: 'const __result = await __do_proxy_fetch(',
    },
    {
      path     : 'controller/v9/v9.rt.controller.ts',
      parse    : 'const parsed = await v9.parse_v9_request',
      binding  : 'sessions_dal.session_check_binding(',
      protected: 'const rt = await mint_resume_token(session_id)',
    },
    {
      path     : 'controller/v9/v9.script_serve.controller.ts',
      parse    : 'const parsed = await v9.parse_v9_request',
      binding  : 'sessions_dal.session_check_binding(',
      protected: 'script_source = await get_script_file_cached(',
    },
  ]

  for (const entry of cases) {
    const controller  = source(entry.path)
    const policy_mode = controller.indexOf('const __policy_mode = active_session_policy.get_active_session_policy_mode()')
    const direct_read = controller.indexOf('session_get_for_policy_admission(session_id)', policy_mode)
    const parsed      = controller.indexOf(entry.parse, direct_read)
    const binding     = controller.indexOf(entry.binding, parsed)
    const policy      = controller.indexOf('active_session_policy.check_active_session_policy(', binding)
    const unavailable = controller.indexOf("if (__policy.decision === 'unavailable') return v9.v9_retryable()", policy)
    const sealed      = controller.indexOf('const __response =', unavailable)
    const dispatch    = controller.indexOf('active_session_terminal.dispatch_active_session_terminal({', sealed)
    const protected_at= controller.indexOf(entry.protected, dispatch)

    assert.ok(policy_mode >= 0, entry.path)
    assert.ok(direct_read > policy_mode, entry.path)
    assert.ok(parsed > direct_read, entry.path)
    assert.ok(binding >= parsed, entry.path)
    assert.ok(policy > binding, entry.path)
    assert.ok(unavailable > policy, entry.path)
    assert.ok(sealed > unavailable, entry.path)
    assert.ok(dispatch > sealed, entry.path)
    assert.ok(protected_at > dispatch, entry.path)
  }

})

test('WebSocket admission and ticks enforce revocation, direct reads, and generation-safe terminal paths', () => {

  const server          = source('server.ts')
  const first_barrier   = server.indexOf('if (is_token_revocation_pending(__session_id))')
  const direct_read     = server.indexOf('sessions_dal.session_get_for_policy_admission(__session_id)', first_barrier)
  const upgrade         = server.indexOf('__wss.handleUpgrade(req, socket, head', direct_read)
  const second_barrier  = server.indexOf('if (is_token_revocation_pending(__session_id))', upgrade)
  const register        = server.indexOf('if (!register_socket(__session_id, ws, __key, __token)) return', second_barrier)
  const pre_policy_ack  = server.indexOf('const __pre_policy_ack = (data: RawData, is_binary: boolean): void => {', register)
  const pre_ack_listen  = server.indexOf("ws.on('message', __pre_policy_ack)", pre_policy_ack)
  const connect_policy  = server.indexOf('active_session_policy.refresh_active_session_policy(', pre_ack_listen)
  const pre_ack_remove  = server.indexOf("ws.off('message', __pre_policy_ack)", connect_policy)
  const ready           = server.indexOf('notify_ready(__session_id, __connect_expiry, ws)', pre_ack_remove)
  const pump            = server.indexOf('void pump_session(__session_id)', ready)
  const tick_policy     = server.indexOf('active_session_policy.refresh_active_session_policy(', pump)
  const unavailable     = server.indexOf("if (__policy.decision === 'unavailable') return", tick_policy)
  const app_ping        = server.indexOf('notify_ping(__session_id, __policy.expires_at, ws)', unavailable)
  const transport_ping  = server.indexOf('ws.ping()', app_ping)
  const generation_stop = server.indexOf('notify_generation_shutdown(', ready)
  const session_delete  = server.indexOf('sessions_dal.session_delete_by_id(__session_id)', generation_stop)

  assert.ok(first_barrier >= 0)
  assert.ok(direct_read > first_barrier)
  assert.ok(upgrade > direct_read)
  assert.ok(second_barrier > upgrade)
  assert.ok(register > second_barrier)
  assert.ok(pre_policy_ack > register)
  assert.ok(pre_ack_listen > pre_policy_ack)
  assert.ok(connect_policy > pre_ack_listen)
  assert.ok(pre_ack_remove > connect_policy)
  assert.ok(ready > pre_ack_remove)
  assert.ok(pump > ready)
  assert.ok(tick_policy > pump)
  assert.ok(unavailable > tick_policy)
  assert.ok(app_ping > unavailable)
  assert.ok(transport_ping > app_ping)
  assert.ok(generation_stop > ready)
  assert.ok(session_delete > generation_stop)

})

test('terminal WebSocket delivery is acknowledged before the session is treated as delivered', () => {

  const registry    = source('core/realtime/ws_registry.ts')
  const server      = source('server.ts')
  const loader      = source('core/loader/loader.template.lua')
  const send        = registry.indexOf("'kick',\n      __terminal_wire_payload(payload, acknowledgement_id)")
  const wait        = registry.indexOf('const acknowledged = await Promise.race([', send)
  const delivered   = registry.indexOf("return 'delivered'", wait)
  const server_ack  = server.indexOf("if (__env.type === 'kick_ack')")
  const registry_ack = server.indexOf('acknowledge_terminal_delivery(__session_id, __env.payload, ws)', server_ack)
  const loader_ack  = loader.indexOf("lua_aegis.json.encode({ type = 'kick_ack', payload = __kick_ack })")
  const loader_kick = loader.indexOf('__sealed_kick(__k_title, __k_desc)', loader_ack)

  assert.ok(send >= 0)
  assert.ok(wait > send)
  assert.ok(delivered > wait)
  assert.ok(server_ack >= 0)
  assert.ok(registry_ack > server_ack)
  assert.ok(loader_ack >= 0)
  assert.ok(loader_kick > loader_ack)

})

test('administrative revoke paths commit authority before a bounded terminal sweep', () => {

  const key_revoke  = source('controller/v3/keys/v3.keys_revoke.controller.ts')
  const user_update = source('controller/v3/projects/v3.user_actions.controller.ts')
  const user_ban    = source('controller/v3/projects/v3.user_lookup.controller.ts')

  for (const controller of [key_revoke, user_update, user_ban]) {
    const authority = controller.indexOf('users_dal.user_ban(')
    const snapshot  = controller.indexOf('sessions_dal.sessions_policy_targets_by_user(', authority)
    const legacy_v8 = controller.indexOf("'v8'", snapshot)
    const dispatch  = controller.indexOf('active_session_terminal.dispatch_active_session_terminal({', legacy_v8)
    assert.ok(authority >= 0)
    assert.ok(snapshot > authority)
    assert.ok(legacy_v8 > snapshot)
    assert.ok(dispatch > legacy_v8)
  }
  assert.doesNotMatch(key_revoke, /user_ban\([\s\S]{0,300}\.catch\(\(\) => \{\}\)/)

})

test('an idempotent bot ban retries its active-session sweep', () => {

  const controller = source('controller/v3/projects/v3.user_lookup.controller.ts')
  const handler     = controller.indexOf('export async function handle_user_ban_v3(')
  const already     = controller.indexOf("const __already_banned = __user.status === 'banned'", handler)
  const mutation    = controller.indexOf('if (!__already_banned)', already)
  const sweep       = controller.indexOf('sessions_dal.sessions_policy_targets_by_user(', mutation)
  const response    = controller.indexOf('models.ok_response({ banned: true, already: __already_banned', sweep)

  assert.ok(handler >= 0)
  assert.ok(already > handler)
  assert.ok(mutation > already)
  assert.ok(sweep > mutation)
  assert.ok(response > sweep)
  assert.doesNotMatch(controller.slice(already, sweep), /already: true[\s\S]*return NextResponse/)

})

test('immediate key expiry terminates existing sessions on dashboard and bot update paths', () => {

  const dashboard = source('controller/v3/projects/v3.user_actions.controller.ts')
  const bot       = source('controller/v3/projects/v3.users_unified.controller.ts')

  const dashboard_mutation = dashboard.indexOf('await users_dal.user_update_expire(user.id, key_expire)')
  const dashboard_reason   = dashboard.indexOf("? 'user_expired' as const", dashboard_mutation)
  const dashboard_sweep    = dashboard.indexOf('sessions_dal.sessions_policy_targets_by_user(', dashboard_reason)
  const dashboard_policy   = dashboard.indexOf('administrative_active_session_policy(__administrative_reason)', dashboard_sweep)
  assert.ok(dashboard_mutation >= 0)
  assert.ok(dashboard_reason > dashboard_mutation)
  assert.ok(dashboard_sweep > dashboard_reason)
  assert.ok(dashboard_policy > dashboard_sweep)

  const bot_mutation = bot.indexOf('await users_dal.user_update_expire(__user.id, __exp)')
  const bot_gate     = bot.indexOf('if (__exp != null && __exp < Math.floor(Date.now() / 1000))', bot_mutation)
  const bot_sweep    = bot.indexOf('sessions_dal.sessions_policy_targets_by_user(', bot_gate)
  const bot_policy   = bot.indexOf("administrative_active_session_policy('user_expired')", bot_sweep)
  assert.ok(bot_mutation >= 0)
  assert.ok(bot_gate > bot_mutation)
  assert.ok(bot_sweep > bot_gate)
  assert.ok(bot_policy > bot_sweep)

})

test('script disable preserves legacy expiry outside policy-on and drains before removal', () => {

  const script       = source('controller/v3/projects/v3.script_manage.controller.ts')
  const helper       = script.indexOf('async function __dispatch_script_inactive(')
  const mode         = script.indexOf("active_session_policy.get_active_session_policy_mode() !== 'on'", helper)
  const legacy       = script.indexOf('sessions_dal.sessions_force_expire_by_script(', mode)
  const fallback_end = script.indexOf('return', legacy)
  const target       = script.indexOf('sessions_dal.sessions_policy_targets_by_script(', fallback_end)
  const legacy_v8    = script.indexOf("'v8'", target)
  const dispatch     = script.indexOf('active_session_terminal.dispatch_active_session_terminal({', legacy_v8)
  const delete_start = script.indexOf('export async function handle_delete_script(')
  const disable      = script.indexOf("projects.script_set_status(script_uuid, project.id, 'inactive')", delete_start)
  const invalidate   = script.indexOf('invalidate_bootstrap_cache(script_uuid)', disable)
  const sweep        = script.indexOf('__dispatch_script_inactive(script_uuid, project.id)', invalidate)
  const remove       = script.indexOf('projects.script_delete(script_uuid, project.id)', sweep)
  const patch_start  = script.indexOf('export async function handle_patch_script(')
  const patch_state  = script.indexOf('row = await projects.script_set_status(script_uuid, project.id, status)', patch_start)
  const patch_cache  = script.indexOf('await Promise.all([', patch_state)
  const patch_sweep  = script.indexOf('__dispatch_script_inactive(script_uuid, project.id)', patch_cache)

  assert.ok(helper >= 0)
  assert.ok(mode > helper)
  assert.ok(legacy > mode)
  assert.ok(fallback_end > legacy)
  assert.ok(target > fallback_end)
  assert.ok(legacy_v8 > target)
  assert.ok(dispatch > legacy_v8)
  assert.ok(disable > delete_start)
  assert.ok(invalidate > disable)
  assert.ok(sweep > invalidate)
  assert.ok(remove > sweep)
  assert.ok(patch_state > patch_start)
  assert.ok(patch_cache > patch_state)
  assert.ok(patch_sweep > patch_cache)

})

test('freeze preserves legacy expiry outside policy-on and otherwise uses bounded snapshots', () => {

  const freeze       = source('controller/v3/projects/v3.users_manage.controller.ts')
  const helper       = freeze.indexOf('async function __dispatch_frozen_user_sweeps(')
  const mode         = freeze.indexOf("active_session_policy.get_active_session_policy_mode() !== 'on'", helper)
  const project_expiry = freeze.indexOf('sessions_dal.sessions_force_expire_by_project(', mode)
  const user_expiry  = freeze.indexOf('sessions_dal.sessions_force_expire_by_users(', project_expiry)
  const fallback_end = freeze.indexOf('return', user_expiry)
  const project_target = freeze.indexOf('sessions_dal.sessions_policy_targets_claimed_by_project(', fallback_end)
  const user_target  = freeze.indexOf('sessions_dal.sessions_policy_targets_by_users(', project_target)
  const legacy_v8    = freeze.indexOf("'v8'", user_target)
  const dispatch     = freeze.indexOf('active_session_terminal.dispatch_active_session_terminal({', legacy_v8)
  const handler      = freeze.indexOf('export async function handle_users_freeze(')
  const mutation     = freeze.indexOf('await users_dal.users_freeze', handler)
  const sweep        = freeze.indexOf('await __dispatch_frozen_user_sweeps(', mutation)

  assert.ok(helper >= 0)
  assert.ok(mode > helper)
  assert.ok(project_expiry > mode)
  assert.ok(user_expiry > project_expiry)
  assert.ok(fallback_end > user_expiry)
  assert.ok(project_target > fallback_end)
  assert.ok(user_target > project_target)
  assert.ok(legacy_v8 > user_target)
  assert.ok(dispatch > legacy_v8)
  assert.ok(mutation > handler)
  assert.ok(sweep > mutation)

})

test('legacy bulk expiry applies an optional protocol scope before returning affected rows', () => {

  const sessions = source('core/database/dal/sessions.ts')

  for (const name of [
    'sessions_force_expire_by_script',
    'sessions_force_expire_by_users',
    'sessions_force_expire_by_project',
  ]) {
    const start = sessions.indexOf(`export async function ${name}(`)
    const end   = sessions.indexOf('\nexport async function ', start + 40)
    const body  = sessions.slice(start, end < 0 ? undefined : end)

    assert.ok(start >= 0)
    assert.match(body, /protocol_version\?: 'v8' \| 'v9'/)
    assert.match(body, /if \(protocol_version\) query = query\.eq\('protocol_version', protocol_version\)/)
    assert.ok(body.indexOf("query.eq('protocol_version', protocol_version)") < body.indexOf("query.select('session_id')"))
  }

})
