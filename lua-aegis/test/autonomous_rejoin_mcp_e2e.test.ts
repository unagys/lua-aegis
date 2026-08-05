import assert                                 from 'node:assert/strict'
import { spawn }                              from 'node:child_process'
import { mkdtempSync, readFileSync,
  rmSync, writeFileSync }                     from 'node:fs'
import { createServer, type IncomingMessage,
  type ServerResponse }                       from 'node:http'
import { tmpdir }                             from 'node:os'
import { join, resolve }                      from 'node:path'
import test                                   from 'node:test'

const __harness_path = resolve('scripts/__autonomous_rejoin_mcp_e2e.ts')
const __source       = readFileSync(__harness_path, 'utf8')
const __contract_id  = 'customer-e2e-30734892839-1-autonomous'
const __script_id    = '38ae6234-7c33-4ef2-971c-97a92ce8d0fc'
const __fixture_key  = 'AutonomousRejoinFixtureKey1234AB'
const __job_ids      = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
]

interface mock_result {
  status      : number | null
  stdout      : string
  stderr      : string
  request_types: string[]
  execute_code: string
}

function read_body(request: IncomingMessage): Promise<string> {

  return new Promise((resolve_body, reject_body) => {
    let __body = ''
    request.setEncoding('utf8')
    request.on('data', chunk => { __body += chunk })
    request.on('end', () => resolve_body(__body))
    request.on('error', reject_body)
  })

}

function send_json(response: ServerResponse, body: unknown): void {

  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))

}

function proof(run_id: string, checkpoint: number, leak_secret: boolean): string {

  const __suffix = leak_secret ? ` secret=${__fixture_key}` : ''
  if (checkpoint === 3) {
    return [
      `[LUA_AEGIS_AUTONOMOUS_REJOIN] run=${run_id} checkpoint=3 sequence=1 stage=loader_returned status=KEY_VALID${__suffix}`,
      `[LUA_AEGIS_AUTONOMOUS_REJOIN] run=${run_id} checkpoint=3 sequence=2 stage=cleanup_complete queue_cleared=true`,
    ].join('\n')
  }
  return [
    `[LUA_AEGIS_AUTONOMOUS_REJOIN] run=${run_id} checkpoint=${checkpoint} sequence=1 stage=armed continuation=next${__suffix}`,
    `[LUA_AEGIS_AUTONOMOUS_REJOIN] run=${run_id} checkpoint=${checkpoint} sequence=2 stage=loader_returned status=KEY_VALID`,
    `[LUA_AEGIS_AUTONOMOUS_REJOIN] run=${run_id} checkpoint=${checkpoint} sequence=3 stage=teleporting continuation=armed`,
  ].join('\n')

}

async function run_mock_campaign(leak_secret = false): Promise<mock_result> {

  const __temp_dir      = mkdtempSync(join(tmpdir(), 'lua-aegis-autonomous-rejoin-'))
  const __fixture_path  = join(__temp_dir, 'fixture.json')
  const __manifest_path = join(__temp_dir, 'manifest.json')
  writeFileSync(__fixture_path, JSON.stringify({
    project_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    script_id: __script_id,
    user_id  : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    user_key : __fixture_key,
  }))
  writeFileSync(__manifest_path, JSON.stringify({
    schema_version: 2,
    contract_id   : __contract_id,
  }))

  const __request_types: string[] = []
  let __execute_code = ''
  let __dispatched   = false
  let __status_calls = 0
  let __run_id       = ''
  const __server = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/api/status') {
      __status_calls += 1
      const __checkpoint = !__dispatched || __status_calls <= 2
        ? 1
        : __status_calls === 3 ? 2 : 3
      const __job_id = __job_ids[__checkpoint - 1]
      const __clients = [{
        clientId : `client-${__checkpoint}-first`,
        username : 'fixture-player',
        userId   : 42,
        jobId    : __job_id,
        transport: 'ws',
      }, {
        clientId : `client-${__checkpoint}-latest`,
        username : 'fixture-player',
        userId   : 42,
        jobId    : __job_id,
        transport: 'ws',
      }]
      send_json(response, { connected: true, clients: __clients })
      return
    }

    if (request.method === 'POST' && request.url === '/api/tool') {
      const __body = JSON.parse(await read_body(request)) as {
        type?: string
        code?: string
        clientId?: string
        filter?: string
      }
      __request_types.push(__body.type ?? 'unknown')
      if (__body.type === 'execute') {
        __dispatched   = true
        __execute_code = __body.code ?? ''
        const __match  = __execute_code.match(/local __run_id = "([a-z0-9-]+)"/)
        __run_id       = __match?.[1] ?? ''
        send_json(response, { result: 'executed' })
        return
      }
      if (__body.type === 'get-console-output') {
        const __match      = __body.clientId?.match(/^client-(\d)-/) ?? null
        const __checkpoint = Number(__match?.[1] ?? 0)
        if (__body.filter === 'hello_world') {
          send_json(response, {
            result: __dispatched ? `time={${__checkpoint}} message={hello_world}` : '',
          })
          return
        }
        send_json(response, {
          result: proof(__run_id, __checkpoint, leak_secret && __checkpoint === 2),
        })
        return
      }
      send_json(response, { error: 'unexpected tool type' })
      return
    }

    response.writeHead(404)
    response.end()
  })

  await new Promise<void>((resolve_listen) => __server.listen(0, '127.0.0.1', resolve_listen))
  const __address = __server.address()
  assert.ok(__address && typeof __address === 'object')

  try {
    const __child = spawn(
      process.execPath,
      ['--import', 'tsx', __harness_path],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          LUA_AEGIS_E2E_FIXTURE             : __fixture_path,
          LUA_AEGIS_E2E_ARTIFACT_MANIFEST   : __manifest_path,
          LUA_AEGIS_E2E_EXPECTED_CONTRACT_ID: __contract_id,
          LUA_AEGIS_E2E_ORIGIN              : 'http://127.0.0.1:3000',
          ROBLOX_MCP_ORIGIN                  : `http://127.0.0.1:${__address.port}`,
          AUTONOMOUS_REJOIN_E2E_DEADLINE_MS : '5000',
          AUTONOMOUS_REJOIN_E2E_POLL_MS     : '10',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let __stdout = ''
    let __stderr = ''
    __child.stdout.setEncoding('utf8').on('data', chunk => { __stdout += chunk })
    __child.stderr.setEncoding('utf8').on('data', chunk => { __stderr += chunk })
    const __status = await new Promise<number | null>((resolve_exit, reject_exit) => {
      __child.on('error', reject_exit)
      __child.on('exit', resolve_exit)
    })
    return {
      status       : __status,
      stdout       : __stdout,
      stderr       : __stderr,
      request_types: __request_types,
      execute_code : __execute_code,
    }
  } finally {
    await new Promise<void>(resolve_close => __server.close(() => resolve_close()))
    rmSync(__temp_dir, { recursive: true, force: true })
  }

}

test('autonomous customer-path campaign uses one mutation and two nested teleports', async () => {

  const __result = await run_mock_campaign()

  assert.equal(__result.status, 0, __result.stderr)
  assert.deepEqual(
    __result.request_types.filter(type => type !== 'get-console-output'),
    ['execute'],
  )
  assert.equal(__result.request_types.filter(type => type === 'execute').length, 1)
  assert.equal(__result.request_types.includes('get-data-by-code'), false)

  const __legacy = __result.execute_code.indexOf('local __qot = queue_on_teleport')
  const __unc    = __result.execute_code.indexOf('__qot = queueonteleport', __legacy)
  const __syn    = __result.execute_code.indexOf('__qot = syn.queue_on_teleport', __unc)
  assert.ok(__legacy >= 0 && __unc > __legacy && __syn > __unc)
  assert.equal((__result.execute_code.match(/:Teleport\(game\.PlaceId\)/g) ?? []).length, 2)
  assert.equal((__result.execute_code.match(/\/sdk\/library\.lua/g) ?? []).length, 3)
  assert.match(__result.execute_code, /clearteleportqueue/)
  assert.match(__result.execute_code, /__lua_aegis_production_mcp_run_id/)
  assert.match(__result.execute_code, /__set_run_context\(\)[\s\S]*\/sdk\/library\.lua/)
  assert.match(__result.execute_code, /__emit\("loader_returned"[\s\S]*__clear_run_context\(\)/)
  assert.equal((__result.execute_code.match(/task\.delay\(15/g) ?? []).length, 2)
  const __first_clear = __result.execute_code.indexOf('assert(__clear_queue(), "stale teleport queue cleanup failed")')
  const __first_arm   = __result.execute_code.indexOf('local __armed_ok = pcall(__qot,', __first_clear)
  const __watchdog    = __result.execute_code.indexOf('task.delay(15', __first_arm)
  const __load        = __result.execute_code.indexOf('__run_customer_path()', __watchdog)
  assert.ok(__first_clear >= 0 && __first_arm > __first_clear)
  assert.ok(__watchdog > __first_arm && __load > __watchdog)
  assert.match(__result.execute_code, /if __continuation_armed then[\s\S]*__clear_queue\(\)[\s\S]*__emit\("failed"/)

  assert.match(__result.stdout, /"mutating_requests":1/)
  assert.match(__result.stdout, /"mode":"isolated"/)
  assert.match(__result.stdout, /"teleport_count":2/)
  assert.match(__result.stdout, /"customer_path_loads":3/)
  assert.match(__result.stdout, /"protected_payload_executions":3/)
  assert.match(__result.stdout, /"queue_cleanup_invoked":true/)
  assert.doesNotMatch(__result.stdout, /session_mode|cleanup_confirmed/)
  assert.doesNotMatch(__result.stdout, new RegExp(__fixture_key))
  assert.doesNotMatch(__result.stderr, new RegExp(__fixture_key))

})

test('autonomous customer-path campaign fails closed when captured proof leaks a secret', async () => {

  const __result = await run_mock_campaign(true)

  assert.notEqual(__result.status, 0)
  assert.match(__result.stderr, /captured console proof contained the disposable fixture secret/)
  assert.doesNotMatch(__result.stdout, new RegExp(__fixture_key))
  assert.doesNotMatch(__result.stderr, new RegExp(__fixture_key))

})

test('autonomous customer-path source gates provenance before the first MCP read', () => {

  const __manifest_gate = __source.indexOf('require_customer_e2e_manifest_contract(')
  const __production_gate = __source.indexOf('await preflight_public_artifacts(')
  const __fixture_gate  = __source.indexOf('assert_fixture(__state)')
  const __mcp_read      = __source.indexOf('await select_initial_client(')

  assert.ok(__manifest_gate >= 0)
  assert.ok(__production_gate >= 0)
  assert.ok(__fixture_gate >= 0)
  assert.ok(__mcp_read > __fixture_gate)
  assert.ok(__mcp_read > __manifest_gate)
  assert.ok(__mcp_read > __production_gate)
  assert.match(__source, /const __maximum_deadline_ms\s+= 7 \* 60 \* 1000/)
  assert.match(__source, /\['127\.0\.0\.1', 'localhost', '\[::1\]'\]/)
  assert.match(__source, /production autonomous rejoin must use the canonical public SDK origin/)
  assert.match(__source, /production autonomous rejoin detected public SDK identity drift/)
  assert.match(__source, /production autonomous rejoin detected public loader identity drift/)
  assert.match(__source, /production autonomous rejoin requires one fully mapped executor client/)
  assert.match(__source, /production fixture lacks.*campaign slots/)
  assert.match(__source, /__active_sessions \+ __required_slots > __settings\.instance_limit/)
  assert.match(__source, /executor MCP reported a non-canonical Roblox job identifier/)

})
