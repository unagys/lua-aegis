// - guarded Luraph refresh for the dedicated production Roblox MCP fixture. - \\

import { readFile, stat }                       from 'node:fs/promises'
import { join }                                 from 'node:path'
import { pathToFileURL }                        from 'node:url'
import { get_supabase }                         from '@core/database/supabase'
import { wrap_script_static }                   from '@core/loader/wrap_script'
import { validate_wrapped }                     from '@core/loader/validate_wrapped'
import { obfuscate_and_store }                  from '@core/loader/luraph'
import { script_cache_invalidate }              from '@core/cache/script_cache'
import { __bootstrap_cache_ttl_ms,
         invalidate_bootstrap_cache }           from '@core/cache/bootstrap_cache'
import { publish_invalidate_strict }             from '@core/cache/regional_publish'
import { close_redis }                           from '@core/cache/redis'
import * as users                               from '@core/database/dal/users'

const __state_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)

interface fixture_state {
  account_id: string
  project_id: string
  script_id : string
  user_id   : string
  user_key  : string
  r2_key    : string
}

type cache_convergence = 'subscriber' | 'ttl_wait'

function assert_guardrails(): { backup_path: string; cache_mode: cache_convergence } {

  if (process.env.PRODUCTION_MCP_FIXTURE_REFRESH !== '1') {
    throw new Error('production MCP fixture refresh requires explicit acknowledgement')
  }
  if (process.env.E2E_DB_BACKUP_CONFIRMED !== '1') {
    throw new Error('verified database backup confirmation is required')
  }
  const __cache_mode: cache_convergence = process.env.REGIONAL_AUTH === '1'
    ? 'subscriber'
    : 'ttl_wait'
  if (__cache_mode === 'ttl_wait' && process.env.PRODUCTION_MCP_FIXTURE_CACHE_TTL_FALLBACK !== '1') {
    throw new Error('production fixture cache convergence is unavailable')
  }
  const __backup_path = process.env.PRODUCTION_MCP_FIXTURE_BACKUP_PATH ?? ''
  if (!__backup_path.includes('/backups/snapshot_')) {
    throw new Error('a concrete snapshot backup path is required')
  }
  return { backup_path: __backup_path, cache_mode: __cache_mode }

}

function assert_state(value: unknown): fixture_state {

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('production MCP fixture state is malformed')
  }
  const __state = value as Partial<fixture_state>
  const __uuid  = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  for (const __field of ['account_id', 'project_id', 'script_id', 'user_id'] as const) {
    if (typeof __state[__field] !== 'string' || !__uuid.test(__state[__field])) {
      throw new Error('production MCP fixture state contains an invalid identifier')
    }
  }
  if (typeof __state.user_key !== 'string' || !/^[A-Za-z0-9]{32}$/.test(__state.user_key)) {
    throw new Error('production MCP fixture state contains an invalid key shape')
  }
  if (typeof __state.r2_key !== 'string' || __state.r2_key.length < 8 || __state.r2_key.length > 512) {
    throw new Error('production MCP fixture state contains an invalid object path')
  }
  return __state as fixture_state

}

function payload_source(): string {

  return [
    'local __env = type(getgenv) == "function" and getgenv() or nil',
    'local __run_id = type(__env) == "table" and rawget(__env, "__lua_aegis_production_mcp_run_id") or nil',
    'if type(__run_id) ~= "string" or not string.match(__run_id, "^production%-%x%x%x%x%x%x%x%x%-") then',
    '    error("production MCP run context is missing", 0)',
    'end',
    'local __checksum = 0',
    'for __i = 1, 25000 do',
    '    __checksum = (__checksum + (__i * 17)) % 2147483647',
    'end',
    'local __probe = Instance.new("Folder")',
    '__probe.Name = "LuaAegisProductionMCPProbe"',
    '__probe:SetAttribute("checksum", __checksum)',
    'local __instance_ok = __probe:GetAttribute("checksum") == __checksum',
    '__probe:Destroy()',
    'if type(__env) == "table" then',
    '    __env.__lua_aegis_e2e_result = {',
    '        executed = true,',
    '        run_id = __run_id,',
    '        checksum = __checksum,',
    '        instance_ok = __instance_ok,',
    '    }',
    'end',
    'print("protected payload executed run=" .. __run_id)',
  ].join('\n')

}

async function verify_fixture(state: fixture_state): Promise<string> {

  const __supabase = get_supabase()
  const [__account_result, __project_result, __script_result, __user_result] = await Promise.all([
    __supabase.from('accounts').select('id,username,email').eq('id', state.account_id).maybeSingle(),
    __supabase.from('projects').select('id,owner_id,name').eq('id', state.project_id).maybeSingle(),
    __supabase.from('scripts').select('id,project_id,name,status,obfuscated_file_path').eq('id', state.script_id).maybeSingle(),
    __supabase.from('users').select('id,project_id,script_id,user_key,status').eq('id', state.user_id).maybeSingle(),
  ])
  if (__account_result.error || __project_result.error || __script_result.error || __user_result.error) {
    throw new Error('production MCP fixture verification query failed')
  }
  const __account = __account_result.data
  const __project = __project_result.data
  const __script  = __script_result.data
  const __user    = __user_result.data
  const __versioned_path = new RegExp(
    `^scripts/obfuscated/${state.project_id}/${state.script_id}\\.[0-9a-f]{24}\\.lua$`,
  )
  if (
    !__account
    || !__account.username?.startsWith('roblox_e2e_')
    || !__account.email?.startsWith('real.roblox.e2e.')
    || !__account.email.endsWith('@luaegis.dev')
    || !__project
    || __project.owner_id !== state.account_id
    || __project.name !== 'Real Roblox MCP E2E'
    || !__script
    || __script.project_id !== state.project_id
    || __script.name !== 'Optimized Loader E2E'
    || __script.status !== 'active'
    || typeof __script.obfuscated_file_path !== 'string'
    || (__script.obfuscated_file_path !== state.r2_key && !__versioned_path.test(__script.obfuscated_file_path))
    || !__user
    || __user.project_id !== state.project_id
    || __user.script_id !== state.script_id
    || __user.user_key !== state.user_key
    || __user.status === 'banned'
  ) {
    throw new Error('production MCP fixture identity verification failed')
  }

  return __script.obfuscated_file_path

}

async function main(): Promise<void> {

  const { backup_path: __backup_path, cache_mode: __cache_mode } = assert_guardrails()
  const __manifest_path = join(__backup_path, 'manifest.json')
  const [__backup, __manifest_file, __state_file] = await Promise.all([
    stat(__backup_path),
    stat(__manifest_path),
    stat(__state_path),
  ])
  if (!__backup.isDirectory()) throw new Error('verified database backup path is not a directory')
  if (!__manifest_file.isFile()) throw new Error('verified database backup manifest is missing')
  if ((__state_file.mode & 0o077) !== 0) throw new Error('production MCP fixture state must use mode 0600')

  const __manifest = JSON.parse(await readFile(__manifest_path, 'utf8')) as {
    completed_at ?: unknown
    relation_count?: unknown
    row_count    ?: unknown
  }
  if (
    typeof __manifest.completed_at !== 'string'
    || typeof __manifest.relation_count !== 'number'
    || __manifest.relation_count < 1
    || typeof __manifest.row_count !== 'number'
    || __manifest.row_count < 1
  ) {
    throw new Error('verified database backup manifest is incomplete')
  }

  const __state        = assert_state(JSON.parse(await readFile(__state_path, 'utf8')))
  const __current_path = await verify_fixture(__state)

  if (__cache_mode === 'subscriber') {
    // - refuse before Luraph unless a production worker can evict its bootstrap map. - \\
    await publish_invalidate_strict('script', __state.script_id)
  }

  const __source = payload_source()
  const __wrapped = wrap_script_static(__source)
  const __validation = validate_wrapped(__wrapped.wrapped, __source, __wrapped.header_lines)
  if (!__validation.ok) throw new Error('production MCP fixture wrapper validation failed')

  const __obfuscated = await obfuscate_and_store(
    __state.project_id,
    __state.script_id,
    __wrapped.wrapped,
    { obf_weave: false, weave_id: null, weave_local_uw: false },
    {
      expected_obfuscated_file_path: __current_path,
      injection_id                 : __wrapped.injection_id,
      versioned_publish            : true,
    },
  )
  if (!__obfuscated.ok) throw new Error('production MCP fixture Luraph refresh failed')

  await script_cache_invalidate(__state.script_id)
  invalidate_bootstrap_cache(__state.script_id)
  if (__cache_mode === 'subscriber') {
    await publish_invalidate_strict('script', __state.script_id)
  } else {
    // - no production subscriber is available, so outwait every pre-publication bootstrap entry. - \\
    await new Promise(resolve => setTimeout(resolve, __bootstrap_cache_ttl_ms + 15_000))
  }
  await users.user_reset_fingerprint_scoped({
    user_id   : __state.user_id,
    project_id: __state.project_id,
    script_id : __state.script_id,
    user_key  : __state.user_key,
  })

  console.log(`[ - PRODUCTION_MCP_FIXTURE - ] ${JSON.stringify({
    refreshed        : true,
    luraph_obfuscated: true,
    artifact_bytes   : __obfuscated.size,
    run_bound_proof  : true,
    hwid_reset       : true,
    cache_convergence: __cache_mode,
  })}`)

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  main().then(async () => {
    await close_redis()
  }).catch(async error => {
    const __message = error instanceof Error ? error.message : 'production MCP fixture refresh failed'
    console.error(`[ - PRODUCTION_MCP_FIXTURE - ] ${__message}`)
    await close_redis()
    process.exitCode = 1
  })
}
