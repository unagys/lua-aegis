// - disposable real-Roblox MCP fixture. provision uploads a wrapped payload, enables loader debug - \
// - for only that script, and writes the exact cleanup identifiers to the local runtime artifact. - \

import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join }                    from 'node:path'
import { get_supabase }                     from '@core/database/supabase'
import { hash_password }                    from '@core/crypto/password'
import { wrap_script_static }               from '@core/loader/wrap_script'
import { validate_wrapped }                 from '@core/loader/validate_wrapped'
import * as projects_dal                    from '@core/database/dal/projects'
import * as loader_testing                  from '@core/cache/loader_testing'
import * as exec_log                        from '@core/cache/exec_log'
import * as r2                              from '@core/storage/r2'

const __state_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)
const __profile_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_optimized_profile_2026-08-01.json',
)
const __evidence_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_optimized_server_evidence_2026-08-01.json',
)

interface fixture_state {
  account_id     : string
  project_id     : string
  script_id      : string
  user_id        : string
  user_key       : string
  r2_key         : string
  previous_testing: loader_testing.loader_testing_config
}

function assert_safe_database(): void {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive database E2E fixture blocked in production')
  }
  if (process.env.E2E_DB_BACKUP_CONFIRMED !== '1') {
    throw new Error('database backup confirmation required before the real Roblox E2E fixture')
  }

}

function make_key(): string {

  const __alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const __bytes    = randomBytes(32)
  let   __out      = ''
  for (const __byte of __bytes) __out += __alphabet[__byte % __alphabet.length]
  return __out

}

function payload_source(): string {

  return [
    'local __started = os.clock()',
    'local __checksum = 0',
    'for __i = 1, 25000 do',
    '    __checksum = (__checksum + (__i * 17)) % 2147483647',
    'end',
    'local __http = game:GetService("HttpService")',
    'local __encoded = __http:JSONEncode({ checksum = __checksum, marker = "optimized-post-handoff" })',
    'local __decoded = __http:JSONDecode(__encoded)',
    'local __probe = Instance.new("Folder")',
    '__probe.Name = "LuaAegisE2EProbe"',
    '__probe:SetAttribute("checksum", __checksum)',
    'local __instance_ok = __probe:GetAttribute("checksum") == __checksum',
    '__probe:Destroy()',
    'getgenv().__lua_aegis_e2e_result = {',
    '    executed = true,',
    '    marker = __decoded.marker,',
    '    checksum = __checksum,',
    '    json_ok = __decoded.checksum == __checksum,',
    '    instance_ok = __instance_ok,',
    '    work_elapsed_s = os.clock() - __started,',
    '}',
    'print("[ Lua Aegis E2E ] protected payload executed")',
  ].join('\n')

}

async function provision(): Promise<void> {

  assert_safe_database()

  const __supabase = get_supabase()
  const __suffix   = `${Date.now()}-${randomBytes(3).toString('hex')}`
  const __email    = `real.roblox.e2e.${__suffix}@luaegis.dev`
  const __password = await hash_password(`LuaAegis-${randomBytes(12).toString('hex')}`)

  const { data: __account, error: __account_error } = await __supabase
    .from('accounts')
    .insert({
      username      : `roblox_e2e_${__suffix}`.slice(0, 48),
      email         : __email,
      password_hash : __password,
      email_verified: true,
      plan          : 'max',
    })
    .select('id')
    .single()
  if (__account_error || !__account) throw new Error(`account insert failed: ${__account_error?.message}`)

  const { data: __project, error: __project_error } = await __supabase
    .from('projects')
    .insert({ owner_id: __account.id, name: 'Real Roblox MCP E2E' })
    .select('id')
    .single()
  if (__project_error || !__project) throw new Error(`project insert failed: ${__project_error?.message}`)

  const { data: __script, error: __script_error } = await __supabase
    .from('scripts')
    .insert({
      project_id : __project.id,
      name       : 'Optimized Loader E2E',
      status     : 'active',
      heartbeat  : true,
      dev_consoles: true,
    })
    .select('id')
    .single()
  if (__script_error || !__script) throw new Error(`script insert failed: ${__script_error?.message}`)

  const __source                            = payload_source()
  const { wrapped, injection_id, header_lines } = wrap_script_static(__source)
  const __validation                        = validate_wrapped(wrapped, __source, header_lines)
  if (!__validation.ok) throw new Error(`wrapped payload validation failed: ${__validation.message}`)

  const __wrapped = Buffer.from(wrapped, 'utf-8')
  const __r2_key  = await r2.upload_obfuscated_file(__project.id, __script.id, __wrapped)
  await projects_dal.script_set_obfuscated_artifacts(__script.id, __project.id, {
    obfuscated_file_path: __r2_key,
    obfuscated_file_size: __wrapped.length,
    obf_format         : 1,
    obf_build          : createHash('sha256').update(__wrapped).digest('hex').slice(0, 16),
  })
  const { error: __injection_error } = await __supabase
    .from('scripts')
    .update({ injection_id })
    .eq('id', __script.id)
    .eq('project_id', __project.id)
  if (__injection_error) throw new Error(`injection identifier update failed: ${__injection_error.message}`)

  const __user_key = make_key()
  const { data: __user, error: __user_error } = await __supabase
    .from('users')
    .insert({
      project_id: __project.id,
      script_id : __script.id,
      user_key  : __user_key,
      status    : 'no_hwid',
    })
    .select('id')
    .single()
  if (__user_error || !__user) throw new Error(`user insert failed: ${__user_error?.message}`)

  const __previous_testing = await loader_testing.get_testing_config()
  await loader_testing.set_testing_config({
    enabled   : true,
    script_ids: [...new Set([...__previous_testing.script_ids, __script.id])],
  })

  const __state: fixture_state = {
    account_id     : __account.id,
    project_id     : __project.id,
    script_id      : __script.id,
    user_id        : __user.id,
    user_key       : __user_key,
    r2_key         : __r2_key,
    previous_testing: __previous_testing,
  }
  await mkdir(dirname(__state_path), { recursive: true })
  await writeFile(__state_path, `${JSON.stringify(__state, null, 2)}\n`, 'utf-8')
  console.log(JSON.stringify(__state))

}

async function cleanup(): Promise<void> {

  assert_safe_database()

  const __state = JSON.parse(await readFile(__state_path, 'utf-8')) as fixture_state
  const __sb    = get_supabase()

  await loader_testing.set_testing_config(__state.previous_testing)
  await r2.delete_script_file(__state.r2_key)
  await __sb.from('loader_debug_daily').delete().eq('project_id', __state.project_id)
  await __sb.from('sessions')          .delete().eq('project_id', __state.project_id)
  await __sb.from('activity')          .delete().eq('project_id', __state.project_id)
  await __sb.from('users')             .delete().eq('id', __state.user_id).eq('project_id', __state.project_id)
  await __sb.from('scripts')           .delete().eq('id', __state.script_id).eq('project_id', __state.project_id)
  await __sb.from('projects')          .delete().eq('id', __state.project_id).eq('owner_id', __state.account_id)
  await __sb.from('accounts')          .delete().eq('id', __state.account_id)
  await unlink(__state_path)
  console.log(JSON.stringify({ cleaned: true, project_id: __state.project_id, script_id: __state.script_id }))

}

function parse_mcp_json_result(raw: string): unknown {

  const __match = raw.match(/^\{\s*"((?:\\.|[^"\\])*)"/s)
  if (!__match) throw new Error(`unexpected MCP return format: ${raw.slice(0, 120)}`)
  const __json_text = JSON.parse(`"${__match[1]}"`) as string
  return JSON.parse(__json_text)

}

async function mcp_request(body: Record<string, unknown>): Promise<{ result?: string; error?: string }> {

  const __response = await fetch('http://127.0.0.1:16384/api/tool', {
    method : 'POST',
    headers: { 'content-type': 'application/json' },
    body   : JSON.stringify(body),
  })
  if (!__response.ok) throw new Error(`MCP HTTP request failed: ${__response.status}`)
  return await __response.json() as { result?: string; error?: string }

}

function profile_code(state: fixture_state): string {

  return `
local __http = game:GetService("HttpService")
local __stats = game:GetService("Stats")
local __timeline = {}

local function __metric(stage, previous)
    local __now = os.clock()
    local __frame_ms = nil
    pcall(function() __frame_ms = tonumber(__stats.FrameTime) * 1000 end)
    local __ping_ms = nil
    pcall(function() __ping_ms = __stats.Network.ServerStatsItem["Data Ping"]:GetValue() end)
    local __memory_mb = nil
    pcall(function() __memory_mb = __stats:GetTotalMemoryUsageMb() end)
    table.insert(__timeline, {
        stage = stage,
        t = __now,
        sample_gap_ms = (__now - previous) * 1000,
        cpu_ms = __frame_ms,
        fps = workspace:GetRealPhysicsFPS(),
        ping_ms = __ping_ms,
        memory_mb = __memory_mb,
    })
    return __now
end

local __previous = os.clock()
for _ = 1, 30 do
    task.wait(0.1)
    __previous = __metric("baseline", __previous)
end

getgenv().__lua_aegis_e2e_result = nil
local __loader_done = false
local __loader_ok = false
local __loader_error = nil
task.spawn(function()
    local __ok, __err = pcall(function()
        getgenv().script_key = "${state.user_key}"
        local __source = game:HttpGet("http://192.168.1.9:3000/scripts/v4/loaders/${state.script_id}.lua")
        local __chunk = assert(loadstring(__source))
        __chunk()
    end)
    __loader_ok = __ok
    __loader_error = __ok and nil or tostring(__err)
    __loader_done = true
end)

for _ = 1, 300 do
    task.wait(0.1)
    __previous = __metric("during", __previous)
end

return __http:JSONEncode({
    loader_done = __loader_done,
    loader_ok = __loader_ok,
    loader_error = __loader_error,
    key_consumed = rawget(getgenv(), "script_key") == nil,
    payload = getgenv().__lua_aegis_e2e_result,
    timeline = __timeline,
})`

}

function percentile(values: number[], ratio: number): number | null {

  if (values.length === 0) return null
  const __sorted = [...values].sort((a, b) => a - b)
  return __sorted[Math.max(0, Math.ceil(__sorted.length * ratio) - 1)] ?? null

}

function summarize_timeline(rows: Array<Record<string, unknown>>, stage: string): Record<string, unknown> {

  const __stage = rows.filter(row => row.stage === stage)
  const __number = (field: string) => __stage
    .map(row => row[field])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const __gaps = __number('sample_gap_ms')
  const __cpu  = __number('cpu_ms')
  const __fps  = __number('fps')
  const __avg  = (values: number[]) => values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null
  return {
    samples            : __stage.length,
    sample_gap_avg_ms  : __avg(__gaps),
    sample_gap_p95_ms  : percentile(__gaps, 0.95),
    sample_gap_max_ms  : __gaps.length > 0 ? Math.max(...__gaps) : null,
    spikes_over_250_ms : __gaps.filter(value => value > 250).length,
    spikes_over_1000_ms: __gaps.filter(value => value > 1000).length,
    cpu_avg_ms         : __avg(__cpu),
    cpu_p95_ms         : percentile(__cpu, 0.95),
    cpu_max_ms         : __cpu.length > 0 ? Math.max(...__cpu) : null,
    fps_avg            : __avg(__fps),
    fps_p05            : percentile(__fps, 0.05),
    fps_min            : __fps.length > 0 ? Math.min(...__fps) : null,
  }

}

async function write_evidence(state: fixture_state, client_id: string): Promise<void> {

  const __console = await mcp_request({
    type    : 'get-console-output',
    clientId: client_id,
    limit   : 100,
  })
  const __sb = get_supabase()
  const [__sessions_result, __debug_result, __activity_result, __test_logs] = await Promise.all([
    __sb.from('sessions').select('session_id,started,created_at,expires_at,metadata').eq('project_id', state.project_id).order('created_at', { ascending: false }),
    __sb.from('loader_debug_daily').select('*').eq('project_id', state.project_id).order('created_at', { ascending: false }),
    __sb.from('activity').select('id,kind,executor,place_id,created_at,metadata').eq('project_id', state.project_id).order('created_at', { ascending: false }),
    exec_log.read_test().catch(() => []),
  ])
  if (__sessions_result.error) throw new Error(`session evidence query failed: ${__sessions_result.error.message}`)
  if (__debug_result.error) throw new Error(`debug evidence query failed: ${__debug_result.error.message}`)
  if (__activity_result.error) throw new Error(`activity evidence query failed: ${__activity_result.error.message}`)

  const __sessions   = __sessions_result.data ?? []
  const __session_ids = new Set(__sessions.map(row => row.session_id))
  const __sanitized_sessions = __sessions.map(row => {
    const __metadata = row.metadata as Record<string, unknown> | null
    return {
      ...row,
      metadata: __metadata
        ? { ...__metadata, key: __metadata.key ? '[redacted-disposable-test-key]' : undefined }
        : null,
    }
  })
  const __evidence = {
    script_id       : state.script_id,
    project_id      : state.project_id,
    runtime         : 'plain-next-dev-without-websocket-upgrade-handler',
    ws_tokens       : __sessions.map(row => {
      const __metadata = row.metadata as Record<string, unknown> | null
      return {
        session_id      : row.session_id,
        property_present: __metadata ? Object.hasOwn(__metadata, 'ws_token') : false,
        ws_token        : __metadata?.ws_token ?? null,
      }
    }),
    sessions         : __sanitized_sessions,
    debug_snapshots  : __debug_result.data ?? [],
    activity         : __activity_result.data ?? [],
    test_logs        : __test_logs.filter(row => row.session_id && __session_ids.has(row.session_id)),
    roblox_console   : __console.result ?? __console.error ?? null,
  }
  await writeFile(__evidence_path, `${JSON.stringify(__evidence, null, 2)}\n`, 'utf-8')

}

async function run_profile(): Promise<void> {

  const __state     = JSON.parse(await readFile(__state_path, 'utf-8')) as fixture_state
  const __client_id = process.env.ROBLOX_MCP_CLIENT_ID ?? 'e76db7ab-1538-44d0-85a9-d834aae4f678'
  const __started   = Date.now()
  const __mcp       = await mcp_request({
    type    : 'get-data-by-code',
    clientId: __client_id,
    code    : profile_code(__state),
    timeout : 120_000,
  })
  if (__mcp.error || !__mcp.result || __mcp.result.startsWith('Error:')) {
    throw new Error(__mcp.error ?? __mcp.result ?? 'MCP returned no profile')
  }

  const __profile = parse_mcp_json_result(__mcp.result) as {
    timeline?: Array<Record<string, unknown>>
    [key: string]: unknown
  }
  const __timeline = Array.isArray(__profile.timeline) ? __profile.timeline : []
  const __artifact = {
    client_id       : __client_id,
    wall_elapsed_ms : Date.now() - __started,
    loader_done     : __profile.loader_done,
    loader_ok       : __profile.loader_ok,
    loader_error    : __profile.loader_error,
    key_consumed    : __profile.key_consumed,
    payload         : __profile.payload,
    baseline        : summarize_timeline(__timeline, 'baseline'),
    during          : summarize_timeline(__timeline, 'during'),
    timeline        : __timeline,
  }
  await writeFile(__profile_path, `${JSON.stringify(__artifact, null, 2)}\n`, 'utf-8')
  await write_evidence(__state, __client_id)
  console.log(JSON.stringify({ profile: __profile_path, evidence: __evidence_path, summary: __artifact }))

}

async function refresh_evidence(): Promise<void> {

  const __state     = JSON.parse(await readFile(__state_path, 'utf-8')) as fixture_state
  const __client_id = process.env.ROBLOX_MCP_CLIENT_ID ?? 'e76db7ab-1538-44d0-85a9-d834aae4f678'
  await write_evidence(__state, __client_id)
  console.log(JSON.stringify({ evidence: __evidence_path }))

}

async function main(): Promise<void> {

  const __action = process.argv[2]
  if (__action === 'provision') return provision()
  if (__action === 'run') return run_profile()
  if (__action === 'evidence') return refresh_evidence()
  if (__action === 'cleanup') return cleanup()
  throw new Error('usage: tsx scripts/__real_roblox_mcp_e2e.ts <provision|run|evidence|cleanup>')

}

main().catch((error) => {

  console.error(`[ - REAL_ROBLOX_E2E - ] ${(error as Error).message}`)
  process.exit(1)

})
