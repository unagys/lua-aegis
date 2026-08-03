import { createHash }     from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join }           from 'node:path'
import { pathToFileURL }  from 'node:url'
import * as exec_log      from '@core/cache/exec_log'
import { close_redis, get_redis } from '@core/cache/redis'
import { get_supabase }   from '@core/database/supabase'

const __state_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)
const __window_minutes   = 180
const __uuid_pattern     = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const __safe_statuses    = new Set(['no_hwid', 'active', 'reset', 'banned', 'frozen'])
const __safe_protocols   = new Set(['v8', 'v9'])
const __safe_env_files   = new Set(['.env.production.local', '.env.production', '.env.local', '.env'])
const __build_env_order  = ['.env.local', '.env.production.local', '.env.production', '.env'] as const
const __safe_auth_failure_reasons = new Set([
  'envelope_sig',
  'envelope_stale',
  'envelope_future',
  'envelope_parse',
  'nonce_replay',
  'nonce_store_error',
  'binding_mismatch',
  'ip_roamed',
  'binding_unbound',
  'session_expired',
  'session_not_found',
  'key_invalid',
  'key_banned',
  'key_expired',
  'key_frozen',
  'hwid_mismatch',
  'rate_limit_key',
  'rate_limit_script',
  'schema',
  'outdated_loader',
  'metrics_unavailable',
  'unknown',
])

interface fixture_runtime_state {
  script_id?: unknown
  user_id  ?: unknown
  user_key ?: unknown
}

interface fixture_auth_failure_probe {
  ts    ?: unknown
  reason?: unknown
}

interface fixture_session_probe {
  started         ?: unknown
  executions      ?: unknown
  expires_at      ?: unknown
  created_at      ?: unknown
  protocol_version?: unknown
  bound_executor  ?: unknown
}

interface fixture_script_probe {
  obf_format          ?: unknown
  obf_build           ?: unknown
  obf_weave           ?: unknown
  weave_local_uw      ?: unknown
  obfuscated_file_path?: unknown
  injection_id        ?: unknown
}

interface fixture_user_probe {
  status     ?: unknown
  fingerprint?: unknown
}

interface fixture_runtime_probe_input {
  now_ms                    : number
  window_minutes            : number
  session_count             : number
  started_session_count     : number
  newest_session            : fixture_session_probe | null
  activity_count            : number
  auth_failure_count        : number
  newest_auth_failure       : fixture_auth_failure_probe | null
  script                    : fixture_script_probe | null
  user                      : fixture_user_probe | null
  loader_env_alignment      : loader_env_alignment
  loader_artifact_alignment : loader_artifact_alignment
}

interface loader_env_alignment {
  runtime_source        : string | null
  build_loader_source   : string | null
  secret_values_match   : boolean | null
  multiple_secret_values: boolean
}

interface loader_artifact_alignment {
  artifact_bytes            : number
  artifact_sha256_prefix    : string | null
  artifact_manifest_tracked : boolean
  artifact_version          : number | null
  artifact_status           : string | null
  min_loader_version        : number | null
  artifact_version_allowed  : boolean | null
}

interface fixture_runtime_summary {
  window_minutes            : number
  session_count             : number
  started_session_count     : number
  newest_session            : {
    started               : boolean
    executions            : number
    age_seconds           : number | null
    expires_in_seconds    : number | null
    protocol_version      : string | null
    executor_is_potassium : boolean
  } | null
  activity_count            : number
  auth_failure_count        : number
  newest_auth_failure       : {
    reason     : string | null
    age_seconds: number | null
  } | null
  script                    : {
    obf_format          : number
    obf_build_present   : boolean
    obf_weave           : boolean
    weave_local_uw      : boolean
    versioned_artifact  : boolean
    injection_bound     : boolean
  } | null
  user                      : {
    status             : string | null
    fingerprint_bound  : boolean
  } | null
  loader_env_alignment      : loader_env_alignment
  loader_artifact_alignment : loader_artifact_alignment
}

function finite_nonnegative_integer(value: unknown): number {

  const __number = Number(value)
  return Number.isFinite(__number) && __number >= 0 ? Math.floor(__number) : 0

}

function safe_timestamp_ms(value: unknown): number | null {

  if (typeof value !== 'string') return null
  const __timestamp = Date.parse(value)
  return Number.isFinite(__timestamp) ? __timestamp : null

}

async function read_bootstrap_secret(file_path: string): Promise<string | null> {

  let __raw: string
  try {
    __raw = await readFile(file_path, 'utf8')
  } catch {
    return null
  }

  for (const __line of __raw.split(/\r?\n/)) {
    const __match = __line.match(/^\s*BOOTSTRAP_SECRET\s*=\s*(.*)\s*$/)
    if (!__match) continue
    let __value = __match[1]
    if (
      (__value.startsWith('"') && __value.endsWith('"'))
      || (__value.startsWith("'") && __value.endsWith("'"))
    ) {
      __value = __value.slice(1, -1)
    }
    return __value.length > 0 ? __value : null
  }
  return null

}

async function inspect_loader_env_alignment(): Promise<loader_env_alignment> {

  const __vps_app_dir    = process.env.PRODUCTION_MCP_FIXTURE_VPS_APP_DIR
  const __runtime_source = process.env.PRODUCTION_MCP_FIXTURE_VPS_ENV_SOURCE
  if (__vps_app_dir !== '/srv/lua-aegis/lua-aegis') {
    throw new Error('production fixture VPS application path is invalid')
  }
  if (typeof __runtime_source !== 'string' || !__safe_env_files.has(__runtime_source)) {
    throw new Error('production fixture VPS environment source is invalid')
  }

  const __values = new Map<string, string>()
  for (const __file_name of __safe_env_files) {
    const __value = await read_bootstrap_secret(join(__vps_app_dir, __file_name))
    if (__value !== null) __values.set(__file_name, __value)
  }

  const __build_loader_source = __build_env_order.find(__file_name => __values.has(__file_name)) ?? null
  const __build_secret        = __build_loader_source ? __values.get(__build_loader_source) ?? null : null
  const __runtime_secret      = process.env.BOOTSTRAP_SECRET ?? null

  return {
    runtime_source        : __runtime_source,
    build_loader_source   : __build_loader_source,
    secret_values_match   : __build_secret !== null && __runtime_secret !== null
      ? __build_secret === __runtime_secret
      : null,
    multiple_secret_values: new Set(__values.values()).size > 1,
  }

}

async function inspect_loader_artifact_alignment(): Promise<loader_artifact_alignment> {

  const __vps_app_dir = process.env.PRODUCTION_MCP_FIXTURE_VPS_APP_DIR
  if (__vps_app_dir !== '/srv/lua-aegis/lua-aegis') {
    throw new Error('production fixture VPS application path is invalid')
  }

  const __loader_dir    = join(__vps_app_dir, 'core', 'loader')
  const __artifact_path = join(__loader_dir, 'loader.obfuscated.luau')
  const __manifest_path = join(__loader_dir, 'loader_builds', 'manifest.json')
  const __minimum_path  = join(__loader_dir, '.min_loader_version')
  const [__artifact, __manifest_raw, __minimum_raw] = await Promise.all([
    readFile(__artifact_path),
    readFile(__manifest_path, 'utf8'),
    readFile(__minimum_path, 'utf8'),
  ])
  const __artifact_sha = createHash('sha256').update(__artifact).digest('hex')
  const __manifest     = JSON.parse(__manifest_raw) as unknown
  const __minimum      = Number.parseInt(__minimum_raw.trim(), 10)
  if (!Array.isArray(__manifest) || !Number.isSafeInteger(__minimum) || __minimum < 0) {
    throw new Error('production loader artifact manifest or minimum version is invalid')
  }

  const __tracked = __manifest.find(__entry => {
    if (typeof __entry !== 'object' || __entry === null) return false
    const __record = __entry as Record<string, unknown>
    return typeof __record.sha256 === 'string' && __record.sha256 === __artifact_sha
  }) as Record<string, unknown> | undefined
  const __version = typeof __tracked?.version === 'number'
    && Number.isSafeInteger(__tracked.version)
    && __tracked.version >= 0
    ? __tracked.version
    : null
  const __status = typeof __tracked?.status === 'string'
    && ['pending', 'live', 'archived'].includes(__tracked.status)
    ? __tracked.status
    : null

  return {
    artifact_bytes           : __artifact.length,
    artifact_sha256_prefix   : __artifact_sha.slice(0, 16),
    artifact_manifest_tracked: __tracked !== undefined,
    artifact_version         : __version,
    artifact_status          : __status,
    min_loader_version       : __minimum,
    artifact_version_allowed : __version === null ? null : __version >= __minimum,
  }

}

/**
 * @description Build a secret-free production fixture runtime summary from narrow database fields.
 * @param {fixture_runtime_probe_input} input Narrow production probe input.
 * @returns {fixture_runtime_summary} Sanitized counts, booleans, and bounded stage evidence.
 */
export function build_production_fixture_runtime_summary(

  input: fixture_runtime_probe_input,

): fixture_runtime_summary {

  const __session_created_ms = safe_timestamp_ms(input.newest_session?.created_at)
  const __expires_at_seconds = Number(input.newest_session?.expires_at)
  const __protocol           = input.newest_session?.protocol_version
  const __status             = input.user?.status
  const __failure_ts         = typeof input.newest_auth_failure?.ts === 'number'
    && Number.isFinite(input.newest_auth_failure.ts)
    ? input.newest_auth_failure.ts
    : null
  const __failure_reason     = input.newest_auth_failure?.reason

  return {
    window_minutes       : finite_nonnegative_integer(input.window_minutes),
    session_count        : finite_nonnegative_integer(input.session_count),
    started_session_count: finite_nonnegative_integer(input.started_session_count),
    newest_session       : input.newest_session ? {
      started               : input.newest_session.started === true,
      executions            : finite_nonnegative_integer(input.newest_session.executions),
      age_seconds           : __session_created_ms === null
        ? null
        : Math.max(0, Math.round((input.now_ms - __session_created_ms) / 1000)),
      expires_in_seconds    : Number.isFinite(__expires_at_seconds)
        ? Math.round(__expires_at_seconds - input.now_ms / 1000)
        : null,
      protocol_version      : typeof __protocol === 'string' && __safe_protocols.has(__protocol)
        ? __protocol
        : null,
      executor_is_potassium : typeof input.newest_session.bound_executor === 'string'
        && input.newest_session.bound_executor.toLowerCase().includes('potassium'),
    } : null,
    activity_count       : finite_nonnegative_integer(input.activity_count),
    auth_failure_count   : finite_nonnegative_integer(input.auth_failure_count),
    newest_auth_failure  : input.newest_auth_failure ? {
      reason     : typeof __failure_reason === 'string' && __safe_auth_failure_reasons.has(__failure_reason)
        ? __failure_reason
        : null,
      age_seconds: __failure_ts === null
        ? null
        : Math.max(0, Math.round((input.now_ms - __failure_ts) / 1000)),
    } : null,
    script               : input.script ? {
      obf_format         : finite_nonnegative_integer(input.script.obf_format),
      obf_build_present  : typeof input.script.obf_build === 'string' && input.script.obf_build.length > 0,
      obf_weave          : input.script.obf_weave === true,
      weave_local_uw     : input.script.weave_local_uw === true,
      versioned_artifact : typeof input.script.obfuscated_file_path === 'string'
        && /\.[0-9a-f]{24}\.lua$/i.test(input.script.obfuscated_file_path),
      injection_bound    : typeof input.script.injection_id === 'string' && input.script.injection_id.length > 0,
    } : null,
    user                 : input.user ? {
      status            : typeof __status === 'string' && __safe_statuses.has(__status) ? __status : null,
      fingerprint_bound : typeof input.user.fingerprint === 'string' && input.user.fingerprint.length > 0,
    } : null,
    loader_env_alignment : {
      runtime_source        : typeof input.loader_env_alignment.runtime_source === 'string'
        && __safe_env_files.has(input.loader_env_alignment.runtime_source)
        ? input.loader_env_alignment.runtime_source
        : null,
      build_loader_source   : typeof input.loader_env_alignment.build_loader_source === 'string'
        && __safe_env_files.has(input.loader_env_alignment.build_loader_source)
        ? input.loader_env_alignment.build_loader_source
        : null,
      secret_values_match   : typeof input.loader_env_alignment.secret_values_match === 'boolean'
        ? input.loader_env_alignment.secret_values_match
        : null,
      multiple_secret_values: input.loader_env_alignment.multiple_secret_values === true,
    },
    loader_artifact_alignment: {
      artifact_bytes           : finite_nonnegative_integer(input.loader_artifact_alignment.artifact_bytes),
      artifact_sha256_prefix   : typeof input.loader_artifact_alignment.artifact_sha256_prefix === 'string'
        && /^[0-9a-f]{16}$/i.test(input.loader_artifact_alignment.artifact_sha256_prefix)
        ? input.loader_artifact_alignment.artifact_sha256_prefix.toLowerCase()
        : null,
      artifact_manifest_tracked: input.loader_artifact_alignment.artifact_manifest_tracked === true,
      artifact_version         : typeof input.loader_artifact_alignment.artifact_version === 'number'
        && Number.isSafeInteger(input.loader_artifact_alignment.artifact_version)
        && input.loader_artifact_alignment.artifact_version >= 0
        ? input.loader_artifact_alignment.artifact_version
        : null,
      artifact_status          : typeof input.loader_artifact_alignment.artifact_status === 'string'
        && ['pending', 'live', 'archived'].includes(input.loader_artifact_alignment.artifact_status)
        ? input.loader_artifact_alignment.artifact_status
        : null,
      min_loader_version       : typeof input.loader_artifact_alignment.min_loader_version === 'number'
        && Number.isSafeInteger(input.loader_artifact_alignment.min_loader_version)
        && input.loader_artifact_alignment.min_loader_version >= 0
        ? input.loader_artifact_alignment.min_loader_version
        : null,
      artifact_version_allowed : typeof input.loader_artifact_alignment.artifact_version_allowed === 'boolean'
        ? input.loader_artifact_alignment.artifact_version_allowed
        : null,
    },
  }

}

async function main(): Promise<void> {

  if (process.env.PRODUCTION_MCP_FIXTURE_RUNTIME_PROBE !== '1') {
    throw new Error('production fixture runtime probe requires explicit acknowledgement')
  }

  const __state_file = await stat(__state_path)
  if (!__state_file.isFile() || (__state_file.mode & 0o077) !== 0) {
    throw new Error('production MCP fixture state must be a private file')
  }

  const __state = JSON.parse(await readFile(__state_path, 'utf8')) as fixture_runtime_state
  if (
    typeof __state.script_id !== 'string'
    || !__uuid_pattern.test(__state.script_id)
    || typeof __state.user_id !== 'string'
    || !__uuid_pattern.test(__state.user_id)
    || typeof __state.user_key !== 'string'
    || !/^[A-Za-z0-9]{32}$/.test(__state.user_key)
  ) {
    throw new Error('production MCP fixture state contains an invalid runtime identity')
  }

  const __supabase = get_supabase()
  const __now_ms   = Date.now()
  const __since    = new Date(__now_ms - __window_minutes * 60_000).toISOString()
  const [
    __sessions,
    __started_sessions,
    __newest_session,
    __activity,
    __auth_failures,
    __script,
    __user,
  ] = await Promise.all([
    __supabase
      .from('sessions')
      .select('session_id', { count: 'exact', head: true })
      .eq('user_id', __state.user_id)
      .eq('script_id', __state.script_id)
      .gte('created_at', __since),
    __supabase
      .from('sessions')
      .select('session_id', { count: 'exact', head: true })
      .eq('user_id', __state.user_id)
      .eq('script_id', __state.script_id)
      .eq('started', true)
      .gte('created_at', __since),
    __supabase
      .from('sessions')
      .select('started,executions,expires_at,created_at,protocol_version,bound_executor')
      .eq('user_id', __state.user_id)
      .eq('script_id', __state.script_id)
      .gte('created_at', __since)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    __supabase
      .from('activity')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', __state.user_id)
      .eq('script_id', __state.script_id)
      .gte('created_at', __since),
    __supabase
      .from('audit_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', __state.user_id)
      .eq('script_id', __state.script_id)
      .eq('event', 'auth.failure')
      .gte('created_at', __since),
    __supabase
      .from('scripts')
      .select('obf_format,obf_build,obf_weave,weave_local_uw,obfuscated_file_path,injection_id')
      .eq('id', __state.script_id)
      .maybeSingle(),
    __supabase
      .from('users')
      .select('status,fingerprint')
      .eq('id', __state.user_id)
      .maybeSingle(),
  ])

  for (const __response of [
    __sessions,
    __started_sessions,
    __newest_session,
    __activity,
    __auth_failures,
    __script,
    __user,
  ]) {
    if (__response.error) throw new Error(`production fixture runtime probe failed: ${__response.error.message}`)
  }

  const __failure_since_ms = __now_ms - __window_minutes * 60_000
  const __key_prefix       = __state.user_key.slice(0, 12)
  const __redis            = get_redis()
  if (!__redis || await __redis.ping().catch(() => null) !== 'PONG') {
    throw new Error('production fixture Redis error log is unavailable')
  }
  const __newest_auth_failure = (await exec_log.read_loader_errors()).find(__entry =>
    __entry.endpoint === 'v9.init'
    && __entry.key_prefix === __key_prefix
    && __entry.script_uuid === __state.script_id
    && Number.isFinite(__entry.ts)
    && __entry.ts >= __failure_since_ms
    && __entry.ts <= __now_ms + 60_000,
  ) ?? null

  const __summary = build_production_fixture_runtime_summary({
    now_ms               : __now_ms,
    window_minutes       : __window_minutes,
    session_count        : __sessions.count ?? 0,
    started_session_count: __started_sessions.count ?? 0,
    newest_session       : (__newest_session.data as fixture_session_probe | null) ?? null,
    activity_count       : __activity.count ?? 0,
    auth_failure_count   : __auth_failures.count ?? 0,
    newest_auth_failure  : __newest_auth_failure ? {
      ts    : __newest_auth_failure.ts,
      reason: __newest_auth_failure.reason,
    } : null,
    script               : (__script.data as fixture_script_probe | null) ?? null,
    user                 : (__user.data as fixture_user_probe | null) ?? null,
    loader_env_alignment      : await inspect_loader_env_alignment(),
    loader_artifact_alignment : await inspect_loader_artifact_alignment(),
  })
  console.log(`[ - PRODUCTION_MCP_FIXTURE - ] runtime ${JSON.stringify(__summary)}`)

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  main()
    .catch(error => {
      const __message = error instanceof Error ? error.message : 'production fixture runtime probe failed'
      console.error(`[ - PRODUCTION_MCP_FIXTURE - ] ${__message}`)
      process.exitCode = 1
    })
    .finally(() => close_redis())
}
