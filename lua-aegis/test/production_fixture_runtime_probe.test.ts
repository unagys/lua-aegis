import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'
import { build_production_fixture_runtime_summary } from '../scripts/__production_fixture_runtime_probe'

const __source   = readFileSync(resolve('scripts/__production_fixture_runtime_probe.ts'), 'utf8')
const __workflow = readFileSync(resolve('../.github/workflows/luraph_customer_e2e.yml'), 'utf8')

test('production runtime probe emits only bounded stage evidence', () => {

  const __now_ms       = Date.parse('2026-08-02T15:00:00.000Z')
  const __path_secret  = 'fixture/path/script.1234567890abcdef12345678.lua'
  const __build_secret = 'secret-build-tag'
  const __fingerprint  = 'secret-fingerprint'
  const __summary = build_production_fixture_runtime_summary({
    now_ms               : __now_ms,
    window_minutes       : 180,
    session_count        : 2,
    started_session_count: 1,
    newest_session       : {
      started         : true,
      executions      : 1,
      expires_at      : __now_ms / 1000 + 30,
      created_at      : '2026-08-02T14:59:30.000Z',
      protocol_version: 'v9',
      bound_executor  : 'Potassium 2.3.5 secret-executor-detail',
    },
    activity_count    : 1,
    auth_failure_count: 0,
    newest_auth_failure: {
      ts    : __now_ms - 10_000,
      reason: 'envelope_sig',
    },
    script            : {
      obf_format          : 2,
      obf_build           : __build_secret,
      obf_weave           : false,
      weave_local_uw      : false,
      obfuscated_file_path: __path_secret,
      injection_id        : 'secret-injection-id',
    },
    user              : {
      status     : 'active',
      fingerprint: __fingerprint,
    },
    loader_env_alignment: {
      runtime_source        : '.env.production.local',
      build_loader_source   : '.env.local',
      secret_values_match   : false,
      multiple_secret_values: true,
    },
    loader_artifact_alignment: {
      artifact_bytes           : 424_041,
      artifact_sha256_prefix   : '2e85d6850d21d7d1',
      artifact_manifest_tracked: true,
      artifact_version         : 1785651209,
      artifact_status          : 'live',
      min_loader_version       : 1785552930,
      artifact_version_allowed : true,
    },
  })
  const __serialized = JSON.stringify(__summary)

  assert.deepEqual(__summary.newest_session, {
    started               : true,
    executions            : 1,
    age_seconds           : 30,
    expires_in_seconds    : 30,
    protocol_version      : 'v9',
    executor_is_potassium : true,
  })
  assert.deepEqual(__summary.script, {
    obf_format         : 2,
    obf_build_present  : true,
    obf_weave          : false,
    weave_local_uw     : false,
    versioned_artifact : true,
    injection_bound    : true,
  })
  assert.deepEqual(__summary.user, { status: 'active', fingerprint_bound: true })
  assert.deepEqual(__summary.newest_auth_failure, {
    reason     : 'envelope_sig',
    age_seconds: 10,
  })
  assert.deepEqual(__summary.loader_env_alignment, {
    runtime_source        : '.env.production.local',
    build_loader_source   : '.env.local',
    secret_values_match   : false,
    multiple_secret_values: true,
  })
  assert.deepEqual(__summary.loader_artifact_alignment, {
    artifact_bytes           : 424_041,
    artifact_sha256_prefix   : '2e85d6850d21d7d1',
    artifact_manifest_tracked: true,
    artifact_version         : 1785651209,
    artifact_status          : 'live',
    min_loader_version       : 1785552930,
    artifact_version_allowed : true,
  })
  assert.equal(__serialized.includes(__path_secret), false)
  assert.equal(__serialized.includes(__build_secret), false)
  assert.equal(__serialized.includes(__fingerprint), false)
  assert.equal(__serialized.includes('secret-executor-detail'), false)

})

test('production runtime probe is private, explicit, and read-only', () => {

  assert.match(__source, /PRODUCTION_MCP_FIXTURE_RUNTIME_PROBE/)
  assert.match(__source, /PRODUCTION_MCP_FIXTURE_VPS_APP_DIR/)
  assert.match(__source, /PRODUCTION_MCP_FIXTURE_VPS_ENV_SOURCE/)
  assert.match(__source, /__state_file\.mode & 0o077/)
  assert.match(__source, /\.select\('session_id', \{ count: 'exact', head: true \}\)/)
  assert.match(__source, /\.select\('started,executions,expires_at,created_at,protocol_version,bound_executor'\)/)
  assert.match(__source, /\.select\('obf_format,obf_build,obf_weave,weave_local_uw,obfuscated_file_path,injection_id'\)/)
  assert.match(__source, /exec_log\.read_loader_errors\(\)/)
  assert.match(__source, /__redis\.ping\(\)\.catch\(\(\) => null\) !== 'PONG'/)
  assert.match(__source, /__entry\.endpoint === 'v9\.init'/)
  assert.match(__source, /__entry\.key_prefix === __key_prefix/)
  assert.match(__source, /__entry\.script_uuid === __state\.script_id/)
  assert.match(__source, /\^\[A-Za-z0-9\]\{32\}\$/)
  assert.match(__source, /\.finally\(\(\) => close_redis\(\)\)/)
  assert.doesNotMatch(__source, /\.(?:insert|upsert|delete|rpc)\(|\n\s*\.update\(/)
  assert.doesNotMatch(__source, /console\.log\([^\n]*(?:script_id|user_id|fingerprint|obfuscated_file_path|obf_build)/)

  assert.match(__workflow, /- diagnose/)
  assert.match(__workflow, /if: inputs\.action == 'probe' \|\| inputs\.action == 'refresh'/)
  assert.match(__workflow, /if: inputs\.action == 'diagnose'/)
  assert.match(__workflow, /PRODUCTION_MCP_FIXTURE_RUNTIME_PROBE: '1'/)
  assert.match(__workflow, /PRODUCTION_MCP_FIXTURE_VPS_APP_DIR: \/srv\/lua-aegis\/lua-aegis/)

})
