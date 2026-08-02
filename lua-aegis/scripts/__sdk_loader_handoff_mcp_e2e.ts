import { loadEnvConfig }                          from '@next/env'
import { randomUUID }                             from 'node:crypto'
import { readFile }                               from 'node:fs/promises'
import { join }                                   from 'node:path'
import { require_customer_e2e_manifest_contract } from '@core/loader/customer_e2e_build'

const __fixture_path = process.env.LUA_AEGIS_E2E_FIXTURE ?? join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)
const __mcp_origin     = 'http://127.0.0.1:16384'
const __default_origin = 'http://192.168.1.9:3000'
const __manifest_path  = process.env.LUA_AEGIS_E2E_ARTIFACT_MANIFEST ?? join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/customer_path_artifact_current.json',
)

interface fixture_state {
  script_id: string
  user_key : string
  r2_key  ?: string
}

type payload_proof =
  | { type: 'runtime_marker'; marker: 'optimized-post-handoff' }
  | { type: 'production_runtime_marker'; marker: 'protected payload executed' }
  | { type: 'console'; marker: 'hello_world' }

interface mcp_client {
  clientId: string
  username: string
  jobId   : string
  transport: string
}

interface mcp_status {
  connected: boolean
  clients  : mcp_client[]
}

interface case_result {
  case_name       : string
  status_code     : string | null
  loader_done     : boolean
  loader_ok       : boolean
  loader_error    : string | null
  key_cleared     : boolean
  cache_supported : boolean
  cache_before    : boolean
  cache_after     : boolean
  payload_executed: boolean
  payload_marker  : string | null
}

function assert_fixture(state: fixture_state): void {

  if (!/^[0-9a-f-]{36}$/i.test(state.script_id)) {
    throw new Error('the disposable E2E fixture has an invalid script identifier')
  }
  if (!/^[A-Za-z0-9]{32}$/.test(state.user_key)) {
    throw new Error('the disposable E2E fixture has an invalid key shape')
  }
  if (state.r2_key && (
    !state.r2_key.startsWith('scripts/obfuscated/')
    || !state.r2_key.endsWith(`/${state.script_id}.lua`)
  )) {
    throw new Error('the disposable E2E fixture has an invalid protected object path')
  }

}

function sanitize(value: string, secret: string): string {

  return value.split(secret).join('[REDACTED]')

}

function parse_mcp_json_result(raw: string): case_result {

  const __match = raw.match(/^\{\s*"((?:\\.|[^"\\])*)"/s)
  if (!__match) {
    throw new Error(`the executor MCP returned an unexpected value format: ${raw.slice(0, 160)}`)
  }
  const __json_text = JSON.parse(`"${__match[1]}"`) as string
  return JSON.parse(__json_text) as case_result

}

async function fetch_mcp_status(): Promise<mcp_status> {

  const __response = await fetch(`${__mcp_origin}/api/status`)
  if (!__response.ok) throw new Error(`executor MCP status failed with HTTP ${__response.status}`)
  return await __response.json() as mcp_status

}

async function select_client(): Promise<mcp_client> {

  const __status = await fetch_mcp_status()
  if (!__status.connected || __status.clients.length === 0) {
    throw new Error('no executor MCP client is connected')
  }

  const __requested_id = process.env.ROBLOX_MCP_CLIENT_ID
  if (__requested_id) {
    const __selected = __status.clients.find((client) => client.clientId === __requested_id)
    if (!__selected) throw new Error('the requested executor MCP client is not connected')
    return __selected
  }

  if (__status.clients.length !== 1) {
    const __first = __status.clients[0]
    const __same_runtime = __status.clients.every((client) => (
      client.jobId === __first.jobId && client.username === __first.username
    ))
    if (__same_runtime) return __status.clients[__status.clients.length - 1]
    throw new Error('multiple executor MCP runtimes are connected; set ROBLOX_MCP_CLIENT_ID')
  }
  return __status.clients[0]

}

async function detect_payload_proof(state: fixture_state): Promise<payload_proof> {

  loadEnvConfig(process.cwd(), true)
  const __projects = await import('@core/database/dal/projects')
  const __script   = await __projects.script_by_id(state.script_id)
  const __r2_key   = __script?.obfuscated_file_path ?? state.r2_key
  if (!__r2_key) throw new Error('the disposable E2E fixture has no protected object path')
  const { get_script_file } = await import('@core/storage/r2')
  const __source            = await get_script_file(__r2_key)

  if (
    __source.includes('__lua_aegis_e2e_result')
    && __source.includes('optimized-post-handoff')
  ) {
    return { type: 'runtime_marker', marker: 'optimized-post-handoff' }
  }
  if (/print\(["']hello_world["']\)\s*$/.test(__source)) {
    return { type: 'console', marker: 'hello_world' }
  }
  const __versioned_fixture = new RegExp(
    `^scripts/obfuscated/[^/]+/${state.script_id}\.[0-9a-f]{24}\.lua$`,
  )
  if (__versioned_fixture.test(__r2_key) && __source.length > 50_000) {
    return { type: 'production_runtime_marker', marker: 'protected payload executed' }
  }
  throw new Error('the disposable E2E fixture has no supported execution proof')

}

async function latest_console_time(client_id: string, filter: string): Promise<number> {

  const __response = await fetch(`${__mcp_origin}/api/tool`, {
    method : 'POST',
    headers: { 'content-type': 'application/json' },
    body   : JSON.stringify({
      type    : 'get-console-output',
      clientId: client_id,
      limit   : 200,
      filter,
    }),
  })
  if (!__response.ok) throw new Error(`executor console request failed with HTTP ${__response.status}`)

  const __body = await __response.json() as { result?: string; error?: string }
  if (__body.error) throw new Error(__body.error)
  const __times = [...(__body.result ?? '').matchAll(/time=\{([0-9.]+)\}/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isFinite)
  return __times.length > 0 ? Math.max(...__times) : 0

}

async function wait_for_console_proof(
  client_id : string,
  marker    : string,
  after_time: number,
): Promise<boolean> {

  for (let __attempt = 0; __attempt < 100; __attempt += 1) {
    if (await latest_console_time(client_id, marker) > after_time) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false

}

async function loader_cache_identity(
  origin   : string,
  script_id: string,
): Promise<{ hash: string; root: string }> {

  const __response = await fetch(`${origin}/scripts/v4/loaders/${script_id}.lua`, {
    headers: { accept: 'text/plain' },
  })
  if (!__response.ok) throw new Error(`loader bootstrap fetch failed with HTTP ${__response.status}`)

  const __source = await __response.text()
  const __counts = new Map<string, number>()
  for (const __match of __source.matchAll(/[0-9a-f]{40}/g)) {
    __counts.set(__match[0], (__counts.get(__match[0]) ?? 0) + 1)
  }
  const __candidates = [...__counts.entries()].filter(([, count]) => count === 2)
  if (__candidates.length !== 1) {
    throw new Error('loader bootstrap did not expose one unambiguous scoped cache hash')
  }

  const __root_8 = __source.includes('95,95,108,103,99,97,99,104,101,56')
  const __root_9 = __source.includes('95,95,108,103,99,97,99,104,101,57')
  if (__root_8 === __root_9) {
    throw new Error('loader bootstrap did not expose one unambiguous scoped cache root')
  }
  return { hash: __candidates[0][0], root: __root_9 ? '__lgcache9' : '__lgcache8' }

}

function executor_code(
  case_name            : string,
  origin               : string,
  script_id            : string,
  user_key             : string,
  cache_hash           : string,
  cache_root           : string,
  expect_runtime_marker: boolean,
  production_run_id    : string | null,
): string {

  const __case_name             = JSON.stringify(case_name)
  const __origin                = JSON.stringify(origin)
  const __script_id             = JSON.stringify(script_id)
  const __user_key              = JSON.stringify(user_key)
  const __cache_hash            = JSON.stringify(cache_hash)
  const __cache_root            = JSON.stringify(cache_root)
  const __expect_runtime_marker = expect_runtime_marker ? 'true' : 'false'
  const __production_run_id     = JSON.stringify(production_run_id)

  return `
local __http = game:GetService("HttpService")
local __case_name = ${__case_name}
local __origin = ${__origin}
local __script_id = ${__script_id}
local __user_key = ${__user_key}
local __cache_hash = ${__cache_hash}
local __cache_root = ${__cache_root}
local __expect_runtime_marker = ${__expect_runtime_marker}
local __production_run_id = ${__production_run_id}
local __folder_path = __cache_root .. "/bsloader/" .. __cache_hash .. ".lua"
local __flat_path = __cache_root .. "_" .. __cache_hash .. ".lua"

local function __cache_supported()
    return type(isfile) == "function"
end

local function __cache_present()
    if not __cache_supported() then return false end
    local __folder_ok, __folder_value = pcall(isfile, __folder_path)
    local __flat_ok, __flat_value = pcall(isfile, __flat_path)
    return (__folder_ok and __folder_value == true) or (__flat_ok and __flat_value == true)
end

local function __clear_cache()
    if type(delfile) ~= "function" or not __cache_supported() then return false end
    for _, __path in ipairs({ __folder_path, __flat_path }) do
        local __exists_ok, __exists = pcall(isfile, __path)
        if __exists_ok and __exists then pcall(delfile, __path) end
    end
    return not __cache_present()
end

local function __clear_runtime_state()
    local __prior_thread = rawget(getgenv(), "__lua_aegis_e2e_loader_thread")
    if type(__prior_thread) == "thread" and type(task.cancel) == "function" then
        pcall(task.cancel, __prior_thread)
    end
    rawset(getgenv(), "__lua_aegis_e2e_loader_thread", nil)
    getgenv().__lua_aegis_e2e_result = nil
    rawset(getgenv(), "__lua_aegis_production_mcp_run_id", nil)
    pcall(function() script_key = nil end)
    pcall(function() rawset(getgenv(), "script_key", nil) end)
    pcall(function() __lgs_tsk = nil end)
    pcall(function() rawset(getgenv(), "__lgs_tsk", nil) end)
end

local function __runtime_key_cleared()
    local __bare_ok, __bare_value = pcall(function() return script_key end)
    local __env_ok, __env_value = pcall(function() return rawget(getgenv(), "script_key") end)
    return (not __bare_ok or __bare_value == nil) and (not __env_ok or __env_value == nil)
end

__clear_runtime_state()
if type(__production_run_id) == "string" then
    rawset(getgenv(), "__lua_aegis_production_mcp_run_id", __production_run_id)
end
if __case_name == "cold_sdk_customer" then
    assert(__clear_cache(), "scoped loader cache could not be cleared")
end

local __cache_before = __cache_present()
local __status_code = nil
local __loader_done = false
local __loader_ok = false
local __loader_error = nil
local __loader_thread = nil

if __case_name == "cold_sdk_customer" or __case_name == "warm_sdk_customer" then
    local __api = assert(loadstring(game:HttpGet(__origin .. "/sdk/library.lua")))()
    __api.script_id = __script_id
    local __status = __api.check_key(__user_key)
    __status_code = type(__status) == "table" and tostring(__status.code) or nil
    if __status_code == "KEY_VALID" then
        script_key = __user_key
        __loader_thread = task.spawn(function()
            __loader_ok, __loader_error = pcall(__api.load_script)
            __loader_done = true
        end)
    end
elseif __case_name == "direct_bare_global" then
    script_key = __user_key
    __loader_thread = task.spawn(function()
        __loader_ok, __loader_error = pcall(function()
            return assert(loadstring(game:HttpGet(__origin .. "/scripts/v4/loaders/" .. __script_id .. ".lua")))()
        end)
        __loader_done = true
    end)
elseif __case_name == "direct_getgenv" then
    rawset(getgenv(), "script_key", __user_key)
    __loader_thread = task.spawn(function()
        __loader_ok, __loader_error = pcall(function()
            return assert(loadstring(game:HttpGet(__origin .. "/scripts/v4/loaders/" .. __script_id .. ".lua")))()
        end)
        __loader_done = true
    end)
else
    error("unknown E2E case")
end
rawset(getgenv(), "__lua_aegis_e2e_loader_thread", __loader_thread)

for _ = 1, 600 do
    local __payload = getgenv().__lua_aegis_e2e_result
    if type(__payload) == "table" and __payload.executed == true then break end
    if __loader_done and (not __loader_ok or not __expect_runtime_marker) then break end
    task.wait(0.1)
end

local __payload = getgenv().__lua_aegis_e2e_result
local __production_payload_ok = type(__production_run_id) == "string"
    and type(__payload) == "table"
    and __payload.executed == true
    and __payload.run_id == __production_run_id
    and __payload.instance_ok == true
if not __loader_done and type(__loader_thread) == "thread" and type(task.cancel) == "function" then
    pcall(task.cancel, __loader_thread)
end
rawset(getgenv(), "__lua_aegis_e2e_loader_thread", nil)
rawset(getgenv(), "__lua_aegis_production_mcp_run_id", nil)
return __http:JSONEncode({
    case_name = __case_name,
    status_code = __status_code,
    loader_done = __loader_done,
    loader_ok = __production_payload_ok or (type(__payload) == "table" and __payload.executed == true) or __loader_ok,
    loader_error = __loader_error and tostring(__loader_error):sub(1, 240) or nil,
    key_cleared = __runtime_key_cleared(),
    cache_supported = __cache_supported(),
    cache_before = __cache_before,
    cache_after = __cache_present(),
    payload_executed = __production_payload_ok or (type(__payload) == "table" and __payload.executed == true),
    payload_marker = __production_payload_ok and "protected payload executed"
        or (type(__payload) == "table" and tostring(__payload.marker) or nil),
})`

}

async function run_case(
  client_id : string,
  case_name : string,
  origin    : string,
  state     : fixture_state,
  cache_hash: string,
  cache_root: string,
  proof     : payload_proof,
): Promise<case_result> {

  const __console_before = proof.type === 'console'
    ? await latest_console_time(client_id, proof.marker)
    : 0
  const __production_run_id = proof.type === 'production_runtime_marker'
    ? `production-${randomUUID()}`
    : null

  const __response = await fetch(`${__mcp_origin}/api/tool`, {
    method : 'POST',
    headers: { 'content-type': 'application/json' },
    body   : JSON.stringify({
      type    : 'get-data-by-code',
      clientId: client_id,
      code    : executor_code(
        case_name,
        origin,
        state.script_id,
        state.user_key,
        cache_hash,
        cache_root,
        proof.type !== 'console',
        __production_run_id,
      ),
      timeout : 120_000,
    }),
  })
  if (!__response.ok) throw new Error(`executor MCP request failed with HTTP ${__response.status}`)

  const __body = await __response.json() as { result?: string; error?: string }
  if (__body.error) throw new Error(sanitize(__body.error, state.user_key))
  if (!__body.result) throw new Error('executor MCP returned no result')
  const __result = parse_mcp_json_result(sanitize(__body.result, state.user_key))
  if (proof.type === 'console') {
    __result.payload_executed = await wait_for_console_proof(
      client_id,
      proof.marker,
      __console_before,
    )
    __result.payload_marker = __result.payload_executed ? proof.marker : null
  }
  return __result

}

function assert_case(result: case_result, expected_marker: string): void {

  if (!result.loader_ok) throw new Error(`${result.case_name} loader failed: ${result.loader_error ?? 'unknown error'}`)
  if (!result.key_cleared) throw new Error(`${result.case_name} left a legacy key environment populated`)
  if (!result.payload_executed || result.payload_marker !== expected_marker) {
    throw new Error(`${result.case_name} did not execute the protected fixture payload`)
  }
  if (!result.cache_supported || !result.cache_after) {
    throw new Error(`${result.case_name} did not leave a verified scoped loader cache entry`)
  }
  if (result.case_name === 'cold_sdk_customer' && result.cache_before) {
    throw new Error('cold_sdk_customer unexpectedly started with a loader cache entry')
  }
  if (result.case_name === 'warm_sdk_customer' && !result.cache_before) {
    throw new Error('warm_sdk_customer did not start with the cold case cache entry')
  }
  if (result.case_name.endsWith('sdk_customer') && result.status_code !== 'KEY_VALID') {
    throw new Error(`${result.case_name} SDK key check returned ${result.status_code ?? 'no status'}`)
  }

}

async function main(): Promise<void> {

  const __expected_contract_id = process.env.LUA_AEGIS_E2E_EXPECTED_CONTRACT_ID ?? ''
  const __manifest             = JSON.parse(await readFile(__manifest_path, 'utf8')) as unknown
  const __contract_id          = require_customer_e2e_manifest_contract(
    __manifest,
    __expected_contract_id,
  )
  const __state  = JSON.parse(await readFile(__fixture_path, 'utf8')) as fixture_state
  const __origin = (process.env.LUA_AEGIS_E2E_ORIGIN ?? __default_origin).replace(/\/$/, '')
  assert_fixture(__state)

  const __client             = await select_client()
  const __payload_proof      = await detect_payload_proof(__state)
  const __cache_identity     = await loader_cache_identity(__origin, __state.script_id)
  const __default_case_names = [
    'cold_sdk_customer',
    'warm_sdk_customer',
    'direct_bare_global',
    'direct_getgenv',
  ]
  const __requested_cases = process.env.SDK_LOADER_E2E_CASES
    ?.split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
  const __case_names = __requested_cases && __requested_cases.length > 0
    ? __requested_cases
    : __default_case_names
  if (__case_names.some((case_name) => !__default_case_names.includes(case_name))) {
    throw new Error('SDK_LOADER_E2E_CASES contains an unknown case')
  }
  const __results: case_result[] = []

  for (const __case_name of __case_names) {
    const __result = await run_case(
      __client.clientId,
      __case_name,
      __origin,
      __state,
      __cache_identity.hash,
      __cache_identity.root,
      __payload_proof,
    )
    console.log(`[ - SDK_LOADER_MCP_E2E_CASE - ] ${JSON.stringify({
      case_name       : __result.case_name,
      status_code     : __result.status_code,
      loader_done     : __result.loader_done,
      loader_ok       : __result.loader_ok,
      loader_error    : __result.loader_error,
      key_cleared     : __result.key_cleared,
      cache_before    : __result.cache_before,
      cache_after     : __result.cache_after,
      payload_executed: __result.payload_executed,
      payload_marker  : __result.payload_marker,
    })}`)
    assert_case(__result, __payload_proof.marker)
    __results.push(__result)
  }

  console.log(`[ - SDK_LOADER_MCP_E2E - ] ${JSON.stringify({
    passed    : true,
    contract_id: __contract_id,
    client    : { username: __client.username, transport: __client.transport },
    origin    : __origin,
    payload_proof: __payload_proof.type,
    case_count: __results.length,
    results   : __results.map((result) => ({
      case_name       : result.case_name,
      status_code     : result.status_code,
      loader_done     : result.loader_done,
      loader_ok       : result.loader_ok,
      key_cleared     : result.key_cleared,
      cache_before    : result.cache_before,
      cache_after     : result.cache_after,
      payload_executed: result.payload_executed,
      payload_marker  : result.payload_marker,
    })),
  })}`)
  process.exit(0)

}

main().catch((error: unknown) => {
  const __message = error instanceof Error ? error.message : 'unknown SDK-to-loader MCP E2E failure'
  console.error(`[ - SDK_LOADER_MCP_E2E - ] ${__message}`)
  process.exit(1)
})
