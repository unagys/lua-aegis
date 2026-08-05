import { createHash, randomBytes }                 from 'node:crypto'
import { readFile }                                from 'node:fs/promises'
import { join }                                    from 'node:path'
import { loadEnvConfig }                           from '@next/env'
import { customer_e2e_origin,
  require_customer_e2e_manifest_contract }        from '@core/loader/customer_e2e_build'
import { close_redis }                             from '@core/cache/redis'
import { preflight_public_artifacts,
  type public_preflight_report }                  from '@/scripts/__production_roblox_mcp_e2e'

const __default_origin       = 'http://192.168.1.9:3000'
const __default_mcp_origin   = 'http://127.0.0.1:16384'
const __production_sdk_origin = 'https://sdk.luaegis.net'
const __maximum_deadline_ms  = 7 * 60 * 1000
const __default_deadline_ms  = 6 * 60 * 1000
const __default_poll_ms      = 1_000
const __proof_prefix         = '[LUA_AEGIS_AUTONOMOUS_REJOIN]'
const __default_payload_marker = 'hello_world'
const __fixture_path         = process.env.LUA_AEGIS_E2E_FIXTURE ?? join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)
const __manifest_path        = process.env.LUA_AEGIS_E2E_ARTIFACT_MANIFEST ?? join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/customer_path_artifact_current.json',
)

interface fixture_state {
  project_id: string
  script_id: string
  user_id  : string
  user_key : string
}

interface mcp_client {
  clientId : string
  username : string
  userId   : number
  jobId    : string
  transport: string
  scriptSync?: {
    hasFinishedMapping?: boolean
    mappedSources      ?: number
    processedSources   ?: number
    skippedSources     ?: number
  }
}

interface mcp_status {
  connected: boolean
  clients  : mcp_client[]
}

interface checkpoint_state {
  checkpoint: number
  job_id    : string
  stages    : Map<string, number>
  payload_executed: boolean
}

interface proof_line {
  checkpoint: number
  sequence  : number
  stage     : string
}

function assert_fixture(state: fixture_state): void {

  const __uuid_pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  if (
    !__uuid_pattern.test(state.project_id)
    || !__uuid_pattern.test(state.script_id)
    || !__uuid_pattern.test(state.user_id)
  ) {
    throw new Error('the disposable E2E fixture has an invalid script identifier')
  }
  if (!/^[A-Za-z0-9]{32}$/.test(state.user_key)) {
    throw new Error('the disposable E2E fixture has an invalid key shape')
  }

}

function campaign_origin(production_mode: boolean, raw: string): string {

  if (!production_mode) return customer_e2e_origin(raw)
  if (raw !== __production_sdk_origin) {
    throw new Error('production autonomous rejoin must use the canonical public SDK origin')
  }
  return __production_sdk_origin

}

function expected_sha256(name: string, raw: string | undefined): string {

  if (typeof raw !== 'string' || !/^[0-9a-f]{64}$/.test(raw)) {
    throw new Error(`${name} must be an explicit lowercase SHA-256 identity`)
  }
  return raw

}

function assert_public_identity(preflight: public_preflight_report): void {

  const __expected_sdk = expected_sha256(
    'AUTONOMOUS_REJOIN_E2E_EXPECTED_SDK_SHA256',
    process.env.AUTONOMOUS_REJOIN_E2E_EXPECTED_SDK_SHA256,
  )
  const __expected_loader = expected_sha256(
    'AUTONOMOUS_REJOIN_E2E_EXPECTED_LOADER_SHA256',
    process.env.AUTONOMOUS_REJOIN_E2E_EXPECTED_LOADER_SHA256,
  )
  if (preflight.sdk.sha256 !== __expected_sdk) {
    throw new Error('production autonomous rejoin detected public SDK identity drift')
  }
  if (preflight.live_luraph_artifact.sha256 !== __expected_loader) {
    throw new Error('production autonomous rejoin detected public loader identity drift')
  }

}

async function assert_production_fixture_capacity(
  state: fixture_state,
): Promise<{ active_sessions: number; instance_limit: number; required_slots: number }> {

  const __required_slots = 3
  loadEnvConfig(process.cwd(), true)
  const [__sessions, __projects] = await Promise.all([
    import('@core/database/dal/sessions'),
    import('@core/database/dal/projects'),
  ])
  const [__active_sessions, __settings] = await Promise.all([
    __sessions.sessions_active_count_by_user_project(state.user_id, state.project_id),
    __projects.project_settings_by_id(state.project_id),
  ])
  if (
    __settings.instance_limit > 0
    && __active_sessions + __required_slots > __settings.instance_limit
  ) {
    throw new Error(
      `production fixture lacks ${__required_slots} campaign slots (${__active_sessions} / ${__settings.instance_limit} active)`,
    )
  }
  return {
    active_sessions: __active_sessions,
    instance_limit : __settings.instance_limit,
    required_slots : __required_slots,
  }

}

function bounded_integer(raw: string | undefined, fallback: number, maximum: number): number {

  if (raw === undefined) return fallback
  const __value = Number(raw)
  if (!Number.isSafeInteger(__value) || __value <= 0 || __value > maximum) {
    throw new Error(`E2E timing value must be an integer between 1 and ${maximum}`)
  }
  return __value

}

function lua_string(value: string): string {

  return JSON.stringify(value)

}

function local_mcp_origin(raw: string): string {

  let __url: URL
  try {
    __url = new URL(raw)
  } catch {
    throw new Error('executor MCP origin must be a valid loopback HTTP URL')
  }
  if (
    __url.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]'].includes(__url.hostname)
    || __url.port.length === 0
    || __url.username.length > 0
    || __url.password.length > 0
    || (__url.pathname !== '/' && __url.pathname !== '')
    || __url.search.length > 0
    || __url.hash.length > 0
  ) {
    throw new Error('executor MCP origin must be a credential-free loopback HTTP origin with an explicit port')
  }
  return __url.origin

}

function build_hop_code(
  checkpoint: number,
  run_id    : string,
  origin    : string,
  script_id : string,
  user_key  : string,
  next_code : string | null,
): string {

  const __armed_sequence    = 1
  const __payload_sequence  = next_code === null ? 1 : 2
  const __terminal_sequence = next_code === null ? 2 : 3

  return `
local __run_id = ${lua_string(run_id)}
local __checkpoint = ${checkpoint}
local __proof_prefix = ${lua_string(__proof_prefix)}

local function __emit(__stage, __sequence, __extra)
    local __line = __proof_prefix
        .. " run=" .. __run_id
        .. " checkpoint=" .. tostring(__checkpoint)
        .. " sequence=" .. tostring(__sequence)
        .. " stage=" .. __stage
    if type(__extra) == "string" and #__extra > 0 then
        __line = __line .. " " .. __extra
    end
    print(__line)
end

local function __queue_function()
    local __qot = queue_on_teleport
    if type(__qot) ~= "function" then __qot = queueonteleport end
    if type(__qot) ~= "function"
        and type(syn) == "table"
        and type(syn.queue_on_teleport) == "function" then
        __qot = syn.queue_on_teleport
    end
    return __qot
end

local function __clear_queue()
    if type(clearteleportqueue) ~= "function" then return false end
    return pcall(clearteleportqueue) == true
end

local function __set_run_context()
    if type(getgenv) ~= "function" then return end
    local __env = getgenv()
    if type(__env) == "table" then
        rawset(__env, "__lua_aegis_production_mcp_run_id", __run_id)
    end
end

local function __clear_run_context()
    if type(getgenv) ~= "function" then return end
    local __env = getgenv()
    if type(__env) == "table"
        and rawget(__env, "__lua_aegis_production_mcp_run_id") == __run_id then
        rawset(__env, "__lua_aegis_production_mcp_run_id", nil)
    end
end

local function __run_customer_path()
    __set_run_context()
    local __api = assert(loadstring(game:HttpGet(${lua_string(`${origin}/sdk/library.lua`)})))()
    __api.script_id = ${lua_string(script_id)}
    local __status = __api.check_key(${lua_string(user_key)})
    assert(type(__status) == "table" and __status.code == "KEY_VALID", "SDK key check failed")
    __api.load_script()
end

local __continuation_armed = false
local __ok = pcall(function()
${next_code === null ? `
    __run_customer_path()
    __emit("loader_returned", ${__payload_sequence}, "status=KEY_VALID")
    __clear_run_context()

    assert(__clear_queue(), "teleport queue cleanup failed")
    __emit("cleanup_complete", ${__terminal_sequence}, "queue_cleared=true")
` : `
    assert(__clear_queue(), "stale teleport queue cleanup failed")
    local __qot = __queue_function()
    assert(type(__qot) == "function", "queue-on-teleport is unavailable")
    local __armed_ok = pcall(__qot, ${lua_string(next_code)})
    assert(__armed_ok, "queue-on-teleport arm failed")
    __continuation_armed = true
    __emit("armed", ${__armed_sequence}, "continuation=next")
    task.delay(15, function()
        if __continuation_armed then
            local __cleanup_ok = __clear_queue()
            __continuation_armed = false
            __emit("teleport_timeout_cleanup", 4, "queue_clear_invoked=" .. tostring(__cleanup_ok))
        end
    end)

    __run_customer_path()
    __emit("loader_returned", ${__payload_sequence}, "status=KEY_VALID")
    __clear_run_context()
    __emit("teleporting", ${__terminal_sequence}, "continuation=armed")
    task.wait(2)
    game:GetService("TeleportService"):Teleport(game.PlaceId)
`}
end)

if not __ok then
    __clear_run_context()
    if __continuation_armed then
        __clear_queue()
        __continuation_armed = false
    end
    __emit("failed", 99, "reason=runtime")
end`

}

function build_campaign_code(
  run_id   : string,
  origin   : string,
  script_id: string,
  user_key : string,
): string {

  const __hop_3 = build_hop_code(3, run_id, origin, script_id, user_key, null)
  const __hop_2 = build_hop_code(2, run_id, origin, script_id, user_key, __hop_3)
  return build_hop_code(1, run_id, origin, script_id, user_key, __hop_2)

}

function assert_secret_absent(value: string, secret: string, source: string): void {

  if (value.includes(secret)) {
    throw new Error(`${source} contained the disposable fixture secret`)
  }

}

function collapse_duplicate_clients(clients: mcp_client[]): mcp_client[] {

  const __by_runtime = new Map<string, mcp_client>()
  for (const __client of clients) {
    __by_runtime.set(`${__client.userId}:${__client.jobId}`, __client)
  }
  return [...__by_runtime.values()]

}

function parse_proof_lines(raw: string, run_id: string): proof_line[] {

  const __escaped = run_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const __pattern = new RegExp(
    `\\[LUA_AEGIS_AUTONOMOUS_REJOIN\\] run=${__escaped} checkpoint=(\\d+) sequence=(\\d+) stage=([a-z_]+)`,
    'g',
  )
  return [...raw.matchAll(__pattern)].map((match) => ({
    checkpoint: Number(match[1]),
    sequence  : Number(match[2]),
    stage     : match[3],
  }))

}

function job_fingerprint(job_id: string): string {

  return createHash('sha256').update(job_id).digest('hex').slice(0, 16)

}

function assert_job_id(job_id: string): void {

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(job_id)) {
    throw new Error('executor MCP reported a non-canonical Roblox job identifier')
  }

}

function campaign_complete(checkpoints: Map<number, checkpoint_state>): boolean {

  const __first  = checkpoints.get(1)
  const __second = checkpoints.get(2)
  const __third  = checkpoints.get(3)
  return __first?.stages.get('armed') === 1
    && __first.stages.get('loader_returned') === 2
    && __first.stages.get('teleporting') === 3
    && __first.payload_executed
    && __second?.stages.get('armed') === 1
    && __second.stages.get('loader_returned') === 2
    && __second.stages.get('teleporting') === 3
    && __second.payload_executed
    && __third?.stages.get('loader_returned') === 1
    && __third.stages.get('cleanup_complete') === 2
    && __third.payload_executed

}

async function fetch_status(mcp_origin: string, deadline_at: number): Promise<mcp_status> {

  const __timeout  = Math.max(1, Math.min(10_000, deadline_at - Date.now()))
  const __response = await fetch(`${mcp_origin}/api/status`, {
    signal: AbortSignal.timeout(__timeout),
  })
  if (!__response.ok) throw new Error(`executor MCP status failed with HTTP ${__response.status}`)
  return await __response.json() as mcp_status

}

async function select_initial_client(mcp_origin: string, deadline_at: number): Promise<mcp_client> {

  const __status = await fetch_status(mcp_origin, deadline_at)
  if (!__status.connected || __status.clients.length === 0) {
    throw new Error('no executor MCP client is connected')
  }

  const __requested_id = process.env.ROBLOX_MCP_CLIENT_ID
  if (__requested_id) {
    const __selected = __status.clients.find(client => client.clientId === __requested_id)
    if (!__selected) throw new Error('the requested executor MCP client is not connected')
    return __selected
  }

  const __runtimes = collapse_duplicate_clients(__status.clients)
  if (__runtimes.length !== 1) {
    throw new Error('multiple executor MCP runtimes are connected; set ROBLOX_MCP_CLIENT_ID')
  }
  return __runtimes[0]

}

async function dispatch_initial_code(
  mcp_origin: string,
  client_id : string,
  code      : string,
  secret    : string,
  deadline_at: number,
): Promise<void> {

  const __timeout  = Math.max(1, Math.min(15_000, deadline_at - Date.now()))
  const __response = await fetch(`${mcp_origin}/api/tool`, {
    method : 'POST',
    headers: { 'content-type': 'application/json' },
    body   : JSON.stringify({ type: 'execute', clientId: client_id, code }),
    signal : AbortSignal.timeout(__timeout),
  })
  const __raw = await __response.text()
  assert_secret_absent(__raw, secret, 'initial executor MCP response')
  if (!__response.ok) throw new Error(`executor MCP dispatch failed with HTTP ${__response.status}`)

  const __body = JSON.parse(__raw) as { result?: string; error?: string }
  if (__body.error) throw new Error('executor MCP rejected the autonomous rejoin dispatch')

}

async function fetch_console(
  mcp_origin: string,
  client_id : string,
  run_id    : string,
  secret    : string,
  deadline_at: number,
): Promise<string | null> {

  const __timeout  = Math.max(1, Math.min(10_000, deadline_at - Date.now()))
  let __response: Response
  try {
    __response = await fetch(`${mcp_origin}/api/tool`, {
      method : 'POST',
      headers: { 'content-type': 'application/json' },
      body   : JSON.stringify({
        type    : 'get-console-output',
        clientId: client_id,
        limit   : 200,
        filter  : run_id,
      }),
      signal: AbortSignal.timeout(__timeout),
    })
  } catch {
    return null
  }
  const __raw = await __response.text()
  assert_secret_absent(__raw, secret, 'captured console proof')
  if (!__response.ok) return null

  let __body: { result?: string; error?: string }
  try {
    __body = JSON.parse(__raw) as { result?: string; error?: string }
  } catch {
    return null
  }
  if (__body.error || typeof __body.result !== 'string') return null
  return __body.result

}

async function latest_payload_time(
  mcp_origin: string,
  client_id : string,
  marker    : string,
  secret    : string,
  deadline_at: number,
): Promise<number> {

  const __timeout  = Math.max(1, Math.min(10_000, deadline_at - Date.now()))
  let __response: Response
  try {
    __response = await fetch(`${mcp_origin}/api/tool`, {
      method : 'POST',
      headers: { 'content-type': 'application/json' },
      body   : JSON.stringify({
        type    : 'get-console-output',
        clientId: client_id,
        limit   : 200,
        filter  : marker,
      }),
      signal: AbortSignal.timeout(__timeout),
    })
  } catch {
    return 0
  }
  const __raw = await __response.text()
  assert_secret_absent(__raw, secret, 'captured payload proof')
  if (!__response.ok) return 0

  let __body: { result?: string; error?: string }
  try {
    __body = JSON.parse(__raw) as { result?: string; error?: string }
  } catch {
    return 0
  }
  if (__body.error || typeof __body.result !== 'string') return 0
  const __times = [...__body.result.matchAll(/time=\{([0-9.]+)\}/g)]
    .map(match => Number(match[1]))
    .filter(Number.isFinite)
  return __times.length > 0 ? Math.max(...__times) : 0

}

function record_proofs(
  checkpoints: Map<number, checkpoint_state>,
  job_id     : string,
  proofs     : proof_line[],
): void {

  for (const __proof of proofs) {
    if (![1, 2, 3].includes(__proof.checkpoint)) continue
    if (__proof.stage === 'failed') {
      throw new Error(`autonomous rejoin checkpoint ${__proof.checkpoint} failed in the executor`)
    }

    const __existing = checkpoints.get(__proof.checkpoint)
    if (__existing && __existing.job_id !== job_id) continue

    const __job_reuse = [...checkpoints.values()].find(checkpoint => (
      checkpoint.checkpoint !== __proof.checkpoint && checkpoint.job_id === job_id
    ))
    if (__job_reuse) {
      throw new Error('autonomous rejoin checkpoints reused a Roblox job identifier')
    }

    const __checkpoint = __existing ?? {
      checkpoint: __proof.checkpoint,
      job_id     : job_id,
      stages     : new Map<string, number>(),
      payload_executed: false,
    }
    const __prior_sequence = __checkpoint.stages.get(__proof.stage)
    if (__prior_sequence !== undefined && __prior_sequence !== __proof.sequence) {
      throw new Error(`checkpoint ${__proof.checkpoint} emitted inconsistent proof ordering`)
    }
    __checkpoint.stages.set(__proof.stage, __proof.sequence)
    checkpoints.set(__proof.checkpoint, __checkpoint)
  }

}

async function observe_campaign(
  mcp_origin: string,
  initial   : mcp_client,
  run_id    : string,
  secret    : string,
  payload_marker: string,
  initial_payload_time: number,
  deadline_at: number,
  poll_ms   : number,
): Promise<Map<number, checkpoint_state>> {

  const __checkpoints = new Map<number, checkpoint_state>()
  const __seen_jobs   = new Set<string>()
  const __payload_baselines = new Map<string, number>([[initial.jobId, initial_payload_time]])

  while (Date.now() < deadline_at) {
    let __status: mcp_status
    try {
      __status = await fetch_status(mcp_origin, deadline_at)
    } catch {
      await new Promise(resolve => setTimeout(resolve, poll_ms))
      continue
    }

    const __runtimes = collapse_duplicate_clients(
      __status.clients.filter(client => client.userId === initial.userId),
    )
    for (const __runtime of __runtimes) {
      assert_job_id(__runtime.jobId)
      __seen_jobs.add(__runtime.jobId)
      if (__seen_jobs.size > 3) {
        throw new Error('autonomous rejoin campaign observed more than three Roblox jobs')
      }

      const __console = await fetch_console(
        mcp_origin,
        __runtime.clientId,
        run_id,
        secret,
        deadline_at,
      )
      if (__console !== null) {
        record_proofs(__checkpoints, __runtime.jobId, parse_proof_lines(__console, run_id))
      }
      const __payload_time = await latest_payload_time(
        mcp_origin,
        __runtime.clientId,
        payload_marker,
        secret,
        deadline_at,
      )
      const __payload_baseline = __payload_baselines.get(__runtime.jobId) ?? 0
      __payload_baselines.set(__runtime.jobId, __payload_baseline)
      const __checkpoint = [...__checkpoints.values()].find(checkpoint => (
        checkpoint.job_id === __runtime.jobId
      ))
      if (__checkpoint && __payload_time > __payload_baseline) {
        __checkpoint.payload_executed = true
      }
    }

    if (campaign_complete(__checkpoints)) {
      const __jobs = [...__checkpoints.values()].map(checkpoint => checkpoint.job_id)
      if (new Set(__jobs).size !== 3) {
        throw new Error('autonomous rejoin checkpoints did not use three distinct Roblox jobs')
      }
      if (__seen_jobs.size !== 3) {
        throw new Error('autonomous rejoin status did not observe exactly three Roblox jobs')
      }
      return __checkpoints
    }

    await new Promise(resolve => setTimeout(resolve, poll_ms))
  }

  throw new Error('autonomous rejoin campaign exceeded its bounded deadline')

}

async function main(): Promise<void> {

  const __deadline_ms = bounded_integer(
    process.env.AUTONOMOUS_REJOIN_E2E_DEADLINE_MS,
    __default_deadline_ms,
    __maximum_deadline_ms,
  )
  const __poll_ms = bounded_integer(
    process.env.AUTONOMOUS_REJOIN_E2E_POLL_MS,
    __default_poll_ms,
    10_000,
  )
  const __deadline_at = Date.now() + __deadline_ms

  const __production_mode = process.env.AUTONOMOUS_REJOIN_E2E_PRODUCTION === '1'
  if (
    __production_mode
    && process.env.PRODUCTION_MCP_E2E_DISPOSABLE_FIXTURE !== '1'
  ) {
    throw new Error('production autonomous rejoin requires disposable-fixture acknowledgement')
  }

  const __state = JSON.parse(await readFile(__fixture_path, 'utf8')) as fixture_state
  assert_fixture(__state)

  let __contract_id     : string | null = null
  let __public_preflight: public_preflight_report | null = null
  let __fixture_capacity: {
    active_sessions: number
    instance_limit : number
    required_slots : number
  } | null = null
  if (__production_mode) {
    __public_preflight = await preflight_public_artifacts(__state.script_id)
    assert_public_identity(__public_preflight)
    __fixture_capacity = await assert_production_fixture_capacity(__state)
  } else {
    const __expected_contract_id = process.env.LUA_AEGIS_E2E_EXPECTED_CONTRACT_ID ?? ''
    const __manifest             = JSON.parse(await readFile(__manifest_path, 'utf8')) as unknown
    __contract_id = require_customer_e2e_manifest_contract(
      __manifest,
      __expected_contract_id,
    )
  }

  const __origin     = campaign_origin(
    __production_mode,
    process.env.LUA_AEGIS_E2E_ORIGIN ?? (__production_mode ? __production_sdk_origin : __default_origin),
  )
  const __mcp_origin = local_mcp_origin(process.env.ROBLOX_MCP_ORIGIN ?? __default_mcp_origin)
  const __payload_marker = process.env.AUTONOMOUS_REJOIN_E2E_PAYLOAD_MARKER ?? __default_payload_marker
  if (!/^[A-Za-z0-9 ._:[\]-]{1,96}$/.test(__payload_marker)) {
    throw new Error('autonomous rejoin payload marker has an invalid shape')
  }
  const __run_id = __production_mode
    ? `production-${randomBytes(4).toString('hex')}-${randomBytes(6).toString('hex')}`
    : `rejoin-${randomBytes(10).toString('hex')}`
  const __initial    = await select_initial_client(__mcp_origin, __deadline_at)
  assert_job_id(__initial.jobId)
  if (__production_mode && (
    __initial.scriptSync?.hasFinishedMapping !== true
    || !Number.isSafeInteger(__initial.scriptSync.mappedSources)
    || __initial.scriptSync.mappedSources !== __initial.scriptSync.processedSources
    || __initial.scriptSync.skippedSources !== 0
  )) {
    throw new Error('production autonomous rejoin requires one fully mapped executor client')
  }
  const __initial_payload_time = await latest_payload_time(
    __mcp_origin,
    __initial.clientId,
    __payload_marker,
    __state.user_key,
    __deadline_at,
  )
  const __code       = build_campaign_code(
    __run_id,
    __origin,
    __state.script_id,
    __state.user_key,
  )

  await dispatch_initial_code(
    __mcp_origin,
    __initial.clientId,
    __code,
    __state.user_key,
    __deadline_at,
  )
  const __checkpoints = await observe_campaign(
    __mcp_origin,
    __initial,
    __run_id,
    __state.user_key,
    __payload_marker,
    __initial_payload_time,
    __deadline_at,
    __poll_ms,
  )

  const __evidence = {
    passed             : true,
    mode               : __production_mode ? 'production' : 'isolated',
    contract_id        : __contract_id,
    public_identity    : __public_preflight ? {
      sdk_sha256   : __public_preflight.sdk.sha256,
      loader_sha256: __public_preflight.live_luraph_artifact.sha256,
    } : null,
    fixture_capacity   : __fixture_capacity,
    run_id             : __run_id,
    mutating_requests  : 1,
    teleport_count     : 2,
    customer_path_loads: 3,
    protected_payload_executions: 3,
    queue_cleanup_invoked: true,
    checkpoints        : [...__checkpoints.values()]
      .sort((left, right) => left.checkpoint - right.checkpoint)
      .map(checkpoint => ({
        checkpoint    : checkpoint.checkpoint,
        job_fingerprint: job_fingerprint(checkpoint.job_id),
        payload_executed: checkpoint.payload_executed,
        stages        : [...checkpoint.stages.entries()]
          .sort((left, right) => left[1] - right[1])
          .map(([stage]) => stage),
      })),
  }
  const __serialized = JSON.stringify(__evidence)
  assert_secret_absent(__serialized, __state.user_key, 'sanitized campaign evidence')
  console.log(`[ - AUTONOMOUS_REJOIN_MCP_E2E - ] ${__serialized}`)

}

main()
  .catch((error: unknown) => {
    const __message = error instanceof Error
      ? error.message
      : 'unknown autonomous rejoin MCP E2E failure'
    console.error(`[ - AUTONOMOUS_REJOIN_MCP_E2E - ] ${__message}`)
    process.exitCode = 1
  })
  .finally(() => close_redis())
