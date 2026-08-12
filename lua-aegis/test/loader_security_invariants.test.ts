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

test('loader kick telemetry never hooks datamodel namecalls', async () => {

  const loader = await source('core/loader/loader.template.lua')

  assert.doesNotMatch(loader, /\bhookmetamethod\b/)
  assert.doesNotMatch(loader, /\bgetnamecallmethod\b/)
  assert.doesNotMatch(loader, /['"]__namecall['"]/)
  assert.match(loader, /lua_aegis\.kick_report\.capture_prompt = function\(\)/)
  assert.match(loader, /if __confirm_ok and __confirm_kill then/)

})

test('production loader canonicalizes transport after deriving the node trust suffix', async () => {

  const loader  = await source('core/loader/loader.template.lua')
  const builder = await source('scripts/build_loader.ts')
  const router  = await source('middleware.ts')
  const __loader_paths = router.slice(
    router.indexOf('const __is_loader_path'),
    router.indexOf('const __is_ads_path'),
  )

  assert.match(builder, /const __app_url = 'https:\/\/luaegis\.net'/)
  assert_before(loader, 'local __sealed_base_host', "if __sealed_base_url == 'https://luaegis.net' then")
  assert_before(loader, '__sealed_base_host = __h', "if __sealed_base_url == 'https://luaegis.net' then")
  assert_before(loader, "__sealed_base_url = 'https://loader.luaegis.net'", 'local __resolved_base_url = __sealed_base_url')
  assert.match(loader, /__nh == __sealed_base_host[\s\S]+?'\.' \.\. __sealed_base_host/)
  assert.match(loader, /__resolved_base_url\s+= __live\[1\]/)
  assert.match(loader, /__resolved_base_url = __winner or __cands\[1\]/)
  assert.match(__loader_paths, /p\.startsWith\('\/ws\/session\/'\)/)
  assert.match(__loader_paths, /p === '\/server\/sync'/)

})

test('v9 init checks active state before creating any session', async () => {
  const controller = await source('controller/v9/v9.auth_init.controller.ts')

  assert_before(controller, "script_row.status !== 'active'", 'session_store.session_create')
  assert.doesNotMatch(controller, /typeof body\.h/)
})

test('every loader v9 init producer sends the baked numeric loader version', async () => {

  const loader = await source('core/loader/loader.template.lua')
  assert.match(loader, /local __baked_loader_version = __AEGIS_LOADER_VERSION__/)
  assert.match(
    loader,
    /loader_version\s*= type\(__baked_loader_version\) == 'number' and __baked_loader_version or 0,/,
  )
  const __tamper_start = loader.indexOf('lua_aegis.bootstrapper.__send_tamper_report = function')
  const __tamper_end   = loader.indexOf('-- !!! newcclosure wrap __send_tamper_report', __tamper_start)
  const __kick_start   = loader.indexOf('lua_aegis.bootstrapper.__send_kick_report = function')
  const __kick_end     = loader.indexOf("if type(__sealed_newcclosure) == 'function'", __kick_start)
  const __auth_start   = loader.indexOf('__auth_init = function(ctx)')
  const __auth_end     = loader.indexOf('__build_session_info = function(ctx)', __auth_start)

  assert.ok(__tamper_start >= 0 && __tamper_end > __tamper_start)
  assert.ok(__kick_start >= 0 && __kick_end > __kick_start)
  assert.ok(__auth_start >= 0 && __auth_end > __auth_start)

  for (const __producer of [
    loader.slice(__tamper_start, __tamper_end),
    loader.slice(__kick_start, __kick_end),
    loader.slice(__auth_start, __auth_end),
  ]) {
    assert.match(__producer, /lv\s*= config\.loader_version,/)
    const __version_at = __producer.search(/lv\s*= config\.loader_version,/)
    const __seal_at    = __producer.indexOf('lua_aegis._bs_seal')
    assert.ok(__version_at >= 0 && __seal_at > __version_at)
  }

  assert.equal(loader.match(/lv\s*= config\.loader_version,/g)?.length, 3)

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

test('loader pre-auth checkpoint call sites are fixed and boundary anchored', async () => {

  const loader   = await source('core/loader/loader.template.lua')
  const builder  = await source('scripts/build_loader.ts')
  const workflow = await source('../.github/workflows/luraph_customer_e2e.yml')

  assert.match(loader, /local __mcp_checkpoint_enabled = false/)
  assert.match(loader, /rawget\(__env, '__lua_aegis_production_mcp_run_id'\)/)
  assert.match(loader, /type\(__uuid\) == 'string' and #__uuid == 36/)
  assert.match(loader, /\[LUA_AEGIS_LOADER_CHECKPOINT\] run=/)
  assert.match(loader, /pcall\(task\.spawn, print, __message\)/)
  assert.match(builder, /PRODUCTION_PENDING_LOADER_DIAGNOSTICS === '1'/)
  assert.match(builder, /PRODUCTION_PENDING_LOADER_PUBLISH !== '1'/)
  assert.match(workflow, /PRODUCTION_PENDING_LOADER_DIAGNOSTICS: '1'/)
  const __checkpoint_args = [...loader.matchAll(/__mcp_checkpoint\(([^)]*)\)/g)]
    .map(__match => __match[1])
    .filter(__arg => __arg !== '__stage')
  const __checkpoint_stages = __checkpoint_args.map(__arg => __arg.slice(1, -1))
  assert.ok(__checkpoint_args.every(__arg => /^'[a-z_]+'$/.test(__arg)))
  assert.deepEqual([...new Set(__checkpoint_stages)].sort(), [
    'anti_tamper_ready',
    'anti_tamper_started',
    'auth_init_body_ready',
    'auth_init_encrypt_started',
    'auth_init_envelope_ready',
    'auth_init_native_get_returned',
    'auth_init_native_get_started',
    'auth_init_ready',
    'auth_init_response_decode_ready',
    'auth_init_response_decode_started',
    'auth_init_started',
    'auth_init_token_ready',
    'auth_init_token_started',
    'auth_resume_returned',
    'auth_resume_started',
    'auth_start_ready',
    'auth_start_started',
    'bsdata_validated',
    'bsdata_validation_started',
    'closure_probe_ready',
    'config_ready',
    'http_hardening_ready',
    'http_hardening_started',
    'hwid_ready',
    'hwid_started',
    'loader_entry',
    'node_sync_join_ready',
    'node_sync_join_started',
    'preload_ready',
    'preload_started',
    'run_dispatch',
    'run_entered',
    'session_info_ready',
    'session_info_started',
    'stdlib_ready',
    'user_key_resolution_started',
    'user_key_resolved',
  ])
  const __checkpoint_counts = new Map<string, number>()
  for (const __stage of __checkpoint_stages) {
    __checkpoint_counts.set(__stage, (__checkpoint_counts.get(__stage) ?? 0) + 1)
  }
  const __duplicated_checkpoint_stages = new Set([
    'preload_ready',
    'auth_init_started',
    'auth_init_ready',
    'session_info_started',
    'session_info_ready',
    'auth_start_started',
    'auth_start_ready',
  ])
  for (const [__stage, __count] of __checkpoint_counts) {
    assert.equal(__count, __duplicated_checkpoint_stages.has(__stage) ? 2 : 1)
  }
  assert_before(loader, "__mcp_checkpoint('loader_entry')", "__mcp_checkpoint('config_ready')")
  assert_before(loader, "__mcp_checkpoint('http_hardening_started')", "__mcp_checkpoint('http_hardening_ready')")
  assert_before(loader, "__mcp_checkpoint('stdlib_ready')", "__mcp_checkpoint('closure_probe_ready')")
  assert.match(loader, /end\s+__mcp_checkpoint\('loader_entry'\)\s+-- - stamp boot start/)
  assert.match(loader, /local __sealed_dev_mode = \(lua_aegis\.config\.dev_mode == true\)\s+__mcp_checkpoint\('config_ready'\)/)
  assert.match(loader, /__mcp_checkpoint\('http_hardening_started'\)\s+do\s+local function __resolve\(name\)/)
  assert.match(loader, /assert\(type\(lua_aegis\.http_request\) == 'function',[^\n]+\)\s+__mcp_checkpoint\('http_hardening_ready'\)/)
  assert.match(loader, /os\s+= os,\s+}\s+__mcp_checkpoint\('stdlib_ready'\)/)
  assert.match(loader, /while true do pcall\(task\.wait, 0\.1\) end[\s\S]+?end\s+__mcp_checkpoint\('closure_probe_ready'\)\s+-- !!! __ncl_wrap/)
  assert.match(loader, /bootstrapper\.run = function\(\)\s+__mcp_checkpoint\('run_entered'\)/)
  assert.match(loader, /__validate_bsdata = function\(ctx\)\s+__mcp_checkpoint\('bsdata_validation_started'\)/)
  assert.match(loader, /if not __sealed_validate_bsdata\(ctx\)\s+then return end\s+__mcp_checkpoint\('bsdata_validated'\)/)
  assert.match(loader, /local __sealed_run = lua_aegis\.bootstrapper\.run\s+__mcp_checkpoint\('run_dispatch'\)/)
  assert.match(loader, /__mcp_checkpoint\('user_key_resolution_started'\)\s+if not __sealed_resolve_user_key\(ctx\)\s+then return end\s+__mcp_checkpoint\('user_key_resolved'\)/)
  assert.match(loader, /__mcp_checkpoint\('anti_tamper_started'\)\s+if not __sealed_anti_tamper_gate\(ctx\)\s+then return end\s+__mcp_checkpoint\('anti_tamper_ready'\)/)
  assert.match(loader, /__mcp_checkpoint\('hwid_started'\)[\s\S]+?ctx\.local_hwid\s+= ctx\.device_pin or __sealed_hwid_get\(\)\s+__mcp_checkpoint\('hwid_ready'\)/)
  assert.match(loader, /__mcp_checkpoint\('node_sync_join_started'\)[\s\S]+?__mcp_checkpoint\('node_sync_join_ready'\)[\s\S]+?__emit_test\('info', 'flow', 'node ready/)
  assert.match(loader, /if __preload_started then return true end\s+__mcp_checkpoint\('preload_started'\)/)
  assert.match(loader, /__mcp_checkpoint\('auth_init_started'\)\s+if not __sealed_auth_init\(ctx\)\s+then return end\s+__mcp_checkpoint\('auth_init_ready'\)/)
  const __bs_init_get_at  = loader.indexOf('local function __bs_init_get(url, ak1_key, __trace_auth_init)')
  const __bs_init_get_end = loader.indexOf('if type(__sealed_newcclosure)', __bs_init_get_at)
  const __bs_init_get     = loader.slice(__bs_init_get_at, __bs_init_get_end)
  const __auth_init_at    = loader.indexOf('__auth_init = function(ctx)')
  const __auth_init_end   = loader.indexOf('__build_session_info = function(ctx)', __auth_init_at)
  const __auth_init       = loader.slice(__auth_init_at, __auth_init_end)
  const __auth_resume_at  = loader.indexOf('__auth_resume = function(ctx)')
  const __auth_resume_end = loader.indexOf('__execute_script = function(ctx)', __auth_resume_at)
  const __auth_resume     = loader.slice(__auth_resume_at, __auth_resume_end)
  assert.ok(__bs_init_get_at >= 0 && __bs_init_get_end > __bs_init_get_at)
  assert.ok(__auth_init_at >= 0 && __auth_init_end > __auth_init_at)
  assert.ok(__auth_resume_at >= 0 && __auth_resume_end > __auth_resume_at)
  assert_before(__auth_init, "__mcp_checkpoint('auth_init_body_ready')", 'local function __new_init_token()')
  assert_before(__auth_init, "__mcp_checkpoint('auth_init_token_started')", 'lua_aegis._bs_seal(__init_body)')
  assert_before(__auth_init, 'lua_aegis._bs_seal(__init_body)', "__mcp_checkpoint('auth_init_envelope_ready')")
  assert_before(__auth_init, "__mcp_checkpoint('auth_init_encrypt_started')", 'lua_aegis.ak1.encrypt(__init_envelope_str, user_key)')
  assert_before(__auth_init, 'lua_aegis.ak1.encrypt(__init_envelope_str, user_key)', "__mcp_checkpoint('auth_init_token_ready')")
  assert_before(__bs_init_get, "__mcp_checkpoint('auth_init_native_get_started')", 'lua_aegis.http.get_raw(url)')
  assert_before(__bs_init_get, 'lua_aegis.http.get_raw(url)', "__mcp_checkpoint('auth_init_native_get_returned')")
  assert_before(__bs_init_get, "__mcp_checkpoint('auth_init_response_decode_started')", 'lua_aegis.ak1.decrypt(body, ak1_key)')
  assert_before(__bs_init_get, 'lua_aegis.ak1.decrypt(body, ak1_key)', 'lua_aegis.envelope.open(envelope_str, __bs_k)')
  assert_before(__bs_init_get, 'lua_aegis.envelope.open(envelope_str, __bs_k)', "__mcp_checkpoint('auth_init_response_decode_ready')")
  assert.equal(
    __bs_init_get.match(/if __trace_auth_init then __mcp_checkpoint\('auth_init_[a-z_]+'\) end/g)?.length,
    4,
  )
  assert.equal(__auth_init.match(/lua_aegis\._bs_init_get\(/g)?.length, 2)
  assert.equal(__auth_init.match(/user_key, true\)/g)?.length, 2)
  assert.doesNotMatch(__auth_resume, /user_key,\s*true\)/)
  assert_before(loader, "__mcp_checkpoint('bsdata_validation_started')", "__mcp_checkpoint('bsdata_validated')")

})

test('Potassium serializes startup HTTP before speculative preload work', async () => {

  const loader      = await source('core/loader/loader.template.lua')
  const __run_start = loader.indexOf('lua_aegis.bootstrapper.run = function()')
  const __run_end   = loader.indexOf('local __sealed_run = lua_aegis.bootstrapper.run', __run_start)
  const __run       = loader.slice(__run_start, __run_end)
  const __fresh_at  = __run.indexOf('else\n        if not __start_preload_before_auth()')
  const __fresh_end = __run.indexOf("__emit_test('info', 'flow', '/start ok · session active')", __fresh_at)
  const __fresh     = __run.slice(__fresh_at, __fresh_end)
  const __auth_at   = loader.indexOf('__auth_init = function(ctx)')
  const __auth_end  = loader.indexOf('__build_session_info = function(ctx)', __auth_at)
  const __auth      = loader.slice(__auth_at, __auth_end)

  assert.ok(__run_start >= 0 && __run_end > __run_start)
  assert.ok(__fresh_at >= 0 && __fresh_end > __fresh_at)
  assert.ok(__auth_at >= 0 && __auth_end > __auth_at)
  assert.match(__run, /local __is_potassium = __executor_label:lower\(\):find\('potassium', 1, true\) ~= nil/)
  assert.match(__run, /ctx\.serial_http\s+= __is_potassium/)
  assert.match(__run, /ctx\.clock_synced = false\s+ctx\.sync_done\s+= false/)
  assert.match(__run, /if not ctx\.sync_done then\s+task\.spawn\(__ncl_wrap\(__sync_run\)\)\s+end/)
  assert.match(__run, /if ctx\.sync_done == false then\s+local __sync_wait = 0/)
  assert.match(__run, /if ctx\.sync_done == false or ctx\.transport_poisoned then\s+__sealed_kick_by_server_code\('request_timeout', 'connection_failed'\)\s+return\s+end/)
  assert.match(__run, /if not __is_potassium and ctx\.defer_body and __resolved_base_url ~= __sealed_base_url then/)
  assert.match(__run, /local function __start_preload_before_auth\(\)\s+if __is_potassium then return true end/)
  assert.match(__run, /local function __start_preload_after_auth\(\)\s+if not __is_potassium or ctx\.reblob then return true end/)
  assert_before(__fresh, '__sealed_auth_init(ctx)', '__sealed_auth_start(ctx)')
  assert_before(__fresh, '__sealed_auth_start(ctx)', '__start_preload_after_auth()')
  assert.match(__auth, /local __executor_label = ctx\.executor_label or 'Unknown'/)
  assert.match(__auth, /local __init_primary_base = ctx\.dev_token and __sealed_base_url or __resolved_base_url/)
  assert.match(__auth, /string\.format\('GET %s\/api\/v9\/auth\/init\?k=\.\.\.', __init_primary_base\)/)
  assert.match(__auth, /local __base = \(__try >= 3\) and __sealed_base_url or __init_primary_base/)
  assert.match(__auth, /if ctx\.serial_http and __try_error == 'request_timeout' then\s+__mark_native_transport_poisoned\(ctx\)\s+break/)
  assert_before(
    __auth,
    "if ctx.serial_http and __try_error == 'request_timeout' then",
    'if __try < 3 then task.wait',
  )
  assert.equal(
    loader.match(/if ctx\.serial_http and __try_error == 'request_timeout' then/g)?.length,
    2,
  )
  assert.match(loader, /elseif #__cands > 1 and ctx\.serial_http then\s+[^\n]*\s+__resolved_base_url = __cands\[1\]/)
  assert.match(loader, /if ctx\.serial_http and stdlib\.tostring\(err or ''\) == 'request_timeout' then\s+__mark_native_transport_poisoned\(ctx\)/)
  assert.match(loader, /if ctx\.serial_http and stdlib\.tostring\(__err or ''\) == 'request_timeout' then\s+__mark_native_transport_poisoned\(ctx\)\s+break/)
  assert.match(loader, /if ctx\.serial_http and __e == 'request_timeout' then\s+__mark_native_transport_poisoned\(ctx\)\s+__sealed_kick_by_server_code\(__e, 'connection_failed'\)/)
  assert.match(loader, /if key ~= 'anti_tamper' and not __native_transport_poisoned then/)
  assert.equal(
    loader.match(/if ctx\.serial_http and stdlib\.tostring\(__fresh_err or ''\) == 'request_timeout' then/g)?.length,
    2,
  )
  assert.match(loader, /local __fresh_blob, __fresh_error = lua_aegis\.http\.get_raw\(ctx\.cdn_url, ctx\.cdn_headers\)\s+if ctx\.serial_http and stdlib\.tostring\(__fresh_error or ''\) == 'request_timeout' then\s+__mark_native_transport_poisoned\(ctx\)/)
  assert.match(__run, /local __resume_ok = __sealed_auth_resume\(ctx\)\s+__mcp_checkpoint\('auth_resume_returned'\)\s+if ctx\.transport_poisoned then return end/)

})

test('bootstrap freshness uses server time and keeps the server-side fallback fail closed', async () => {

  const loader         = await source('core/loader/loader.template.lua')
  const preload        = await source('controller/v9/v9.preload.controller.ts')
  const __validate_at  = loader.indexOf('__validate_bsdata = function(ctx)')
  const __validate_end = loader.indexOf('__resolve_user_key = function(ctx)', __validate_at)
  const __run_at       = loader.indexOf('lua_aegis.bootstrapper.run = function()')
  const __run_end      = loader.indexOf('local __sealed_run = lua_aegis.bootstrapper.run', __run_at)

  assert.ok(__validate_at >= 0 && __validate_end > __validate_at)
  assert.ok(__run_at >= 0 && __run_end > __run_at)
  const __validate = loader.slice(__validate_at, __validate_end)
  const __run      = loader.slice(__run_at, __run_end)
  assert.match(__validate, /ctx\.bootstrap_timestamp = bsdata\[5\] or 0/)
  assert.doesNotMatch(__validate, /bootstrap_expired/)
  assert.match(loader, /ctx\.clock_synced = true/)
  assert.match(__run, /if ctx\.clock_synced then[\s\S]+?lua_aegis\.server_time\(\)/)
  assert.match(__run, /clock sync unavailable; deferring token age validation to \/pl/)
  assert_before(__run, "__mcp_checkpoint('node_sync_join_ready')", 'local __current_timestamp   = lua_aegis.server_time()')
  assert_before(__run, "__sealed_kick_by_key('bootstrap_expired')", '__start_preload_before_auth()')
  assert.match(preload, /now_s - build_ts > __bootstrap_ttl_s \|\| build_ts > now_s \+ 60/)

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
