import assert                         from 'node:assert/strict'
import { createHash }                 from 'node:crypto'
import { readFileSync }               from 'node:fs'
import { resolve }                    from 'node:path'
import test                           from 'node:test'
import {
  assert_expected_public_identity,
  build_sdk_executor_code,
  classify_executor_output,
  latest_exact_marker_time,
  preflight_public_artifacts,
  sanitize_executor_output,
  select_single_mcp_client,
} from '../scripts/__production_roblox_mcp_e2e'

const __source      = readFileSync(resolve('scripts/__production_roblox_mcp_e2e.ts'), 'utf8')
const __script_id   = '38ae6234-7c33-4ef2-971c-97a92ce8d0fc'
const __fixture_key = 'ProductionMcpFixtureKey1234567AB'
const __cache_hash  = 'c'.repeat(40)
const __cache_root  = '95,95,108,103,99,97,99,104,101,56'

function text_response(body: string): Response {

  return new Response(body, {
    status : 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

}

test('production preflight fingerprints only the fixed public SDK, bootstrap, and Luraph artifact', async () => {

  const __artifact      = `LPH${'x'.repeat(100_000)}`
  const __artifact_hash = createHash('sha256').update(__artifact).digest('hex')
  const __requests: string[] = []
  const __report = await preflight_public_artifacts(__script_id, async (input) => {
    __requests.push(input)
    if (input.endsWith('/sdk/library.lua')) return text_response(`return ${'sdk '.repeat(200)}`)
    if (input.includes(`/scripts/v4/loaders/${__script_id}.lua`)) {
      return text_response(`return "${__artifact_hash}" ${__cache_hash} ${__cache_hash} ${__cache_root} ${'bootstrap '.repeat(100)}`)
    }
    if (input.endsWith('/scripts/v4/req/luaegisinit.luau')) return text_response(__artifact)
    return new Response('not found', { status: 404 })
  })

  assert.deepEqual(__requests.sort(), [
    'https://loader.luaegis.net/scripts/v4/loaders/38ae6234-7c33-4ef2-971c-97a92ce8d0fc.lua',
    'https://loader.luaegis.net/scripts/v4/req/luaegisinit.luau',
    'https://sdk.luaegis.net/sdk/library.lua',
  ])
  assert.equal(__report.public_origin, 'https://loader.luaegis.net')
  assert.equal(__report.sdk_origin, 'https://sdk.luaegis.net')
  assert.equal(__report.live_luraph_artifact.bytes, Buffer.byteLength(__artifact, 'utf8'))
  assert.equal(__report.checks.bootstrap_binds_artifact_hash, true)
  assert.equal(__report.script_fingerprint.length, 16)
  assert.deepEqual(__report.scoped_cache, { root: '__lgcache8', hash: __cache_hash })

})

test('production preflight fails closed on live artifact or bootstrap provenance drift', async () => {

  const __artifact = `LPH${'x'.repeat(100_000)}`
  await assert.rejects(
    preflight_public_artifacts(__script_id, async (input) => {
      if (input.endsWith('/sdk/library.lua')) return text_response(`return ${'sdk '.repeat(200)}`)
      if (input.includes('/scripts/v4/loaders/')) {
        return text_response(`return "${'b'.repeat(64)}" ${__cache_hash} ${__cache_hash} ${__cache_root} ${'bootstrap '.repeat(100)}`)
      }
      return text_response(__artifact)
    }),
    /does not bind the fetched live Luraph artifact hash/,
  )
  await assert.rejects(
    preflight_public_artifacts(__script_id, async (input) => {
      if (input.endsWith('/sdk/library.lua')) return text_response(`return ${'sdk '.repeat(200)}`)
      if (input.includes('/scripts/v4/loaders/')) {
        return text_response(`return "${'a'.repeat(64)}" ${__cache_hash} ${__cache_hash} ${__cache_root} ${'bootstrap '.repeat(100)}`)
      }
      return text_response(`LPH__AEGIS_BASE_URL__${'x'.repeat(100_000)}`)
    }),
    /unresolved loader placeholder/,
  )

})

test('production execution pins the approved public SDK and loader identities', () => {

  const __report = {
    public_origin       : 'https://loader.luaegis.net',
    sdk_origin          : 'https://sdk.luaegis.net',
    script_fingerprint  : 'a'.repeat(16),
    sdk                 : { bytes: 100, sha256: 'a'.repeat(64) },
    bootstrap           : { bytes: 100, sha256: 'b'.repeat(64) },
    live_luraph_artifact: { bytes: 100_000, sha256: 'c'.repeat(64) },
    scoped_cache        : { root: '__lgcache9' as const, hash: 'd'.repeat(40) },
    checks              : {
      sdk_no_placeholders          : true,
      bootstrap_no_placeholders    : true,
      artifact_has_lph             : true,
      artifact_no_placeholders     : true,
      artifact_is_not_readable     : true,
      bootstrap_binds_artifact_hash: true,
    },
  }

  assert.doesNotThrow(() => assert_expected_public_identity(__report, 'a'.repeat(64), 'c'.repeat(64)))
  assert.throws(
    () => assert_expected_public_identity(__report, 'e'.repeat(64), 'c'.repeat(64)),
    /public SDK identity drifted/,
  )
  assert.throws(
    () => assert_expected_public_identity(__report, 'a'.repeat(64), 'f'.repeat(64)),
    /public loader identity drifted/,
  )
  assert.throws(
    () => assert_expected_public_identity(__report, 'A'.repeat(64), 'c'.repeat(64)),
    /lowercase SHA-256/,
  )

})

test('production execution selects exactly one executor client without an environment selector', () => {

  assert.equal(
    select_single_mcp_client({ connected: true, clients: [{ clientId: 'only-client' }] }).clientId,
    'only-client',
  )
  assert.throws(
    () => select_single_mcp_client({ connected: true, clients: [] }),
    /no executor MCP client is connected/,
  )
  assert.throws(
    () => select_single_mcp_client({
      connected: true,
      clients  : [{ clientId: 'client-one' }, { clientId: 'client-two' }],
    }),
    /requires exactly one connected executor MCP client/,
  )
  assert.doesNotMatch(__source, /ROBLOX_MCP_CLIENT_ID/)

})

test('executor payload uses the public SDK check-and-load path and observes queue capability without mutation', () => {

  const __code = build_sdk_executor_code(
    'production-test',
    __script_id,
    __fixture_key,
    { root: '__lgcache8', hash: __cache_hash },
    'b'.repeat(64),
    'a'.repeat(64),
  )

  assert.match(__code, /\/sdk\/library\.lua/)
  assert.match(__code, /https:\/\/sdk\.luaegis\.net\/sdk\/library\.lua/)
  assert.match(__code, /__api\.check_key\(__key\)/)
  assert.match(__code, /__api\.load_script\)/)
  assert.match(__code, /queue_on_teleport_available/)
  assert.match(__code, /stage=executor_identity|sdk_attestation/)
  assert.match(__code, /__lua_aegis_production_mcp_run_id/)
  assert.match(__code, /KEY_HWID_LOCKED/)
  assert.match(__code, /KEY_FROZEN/)
  assert.doesNotMatch(__code, /\/scripts\/v4\/loaders\//)
  assert.doesNotMatch(__code, /clearteleportqueue/)
  assert.doesNotMatch(__code, /TeleportService/)
  assert.match(__code, /legacy_key/)
  assert.match(__code, /cache_evidence/)

})

test('executor output is redacted and separates HWID mismatch from connection loss', () => {

  const __other_key = 'Z'.repeat(32)
  const __hwid_lines = sanitize_executor_output(
    `[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID\nHWID mismatch key=${__other_key}`,
    __fixture_key,
  )
  const __hwid = classify_executor_output(__hwid_lines)
  assert.equal(__hwid.classification, 'hwid_mismatch')
  assert.equal(__hwid.hwid_mismatch, true)
  assert.equal(__hwid.connection_lost, false)
  assert.equal(__hwid_lines.join('\n').includes(__other_key), false)

  const __connection = classify_executor_output(sanitize_executor_output(
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true\nConnection lost',
    __fixture_key,
  ))
  assert.equal(__connection.classification, 'connection_lost')
  assert.equal(__connection.hwid_mismatch, false)
  assert.equal(__connection.connection_lost, true)

  const __bound_key = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_HWID_LOCKED',
  ])
  assert.equal(__bound_key.classification, 'hwid_mismatch')

  const __request_failed = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=REQUEST_FAILED',
  ])
  assert.equal(__request_failed.classification, 'connection_lost')

  const __success = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=queue_capability queue_on_teleport_available=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=sdk_attestation supported=true matched=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_returned ok=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=legacy_key cleared=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=cache_evidence supported=true present=true hash_bound=true',
  ], true)
  assert.equal(__success.classification, 'payload_marker_observed')

  const __potassium_https_success = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=sdk_attestation supported=true matched=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=queue_capability queue_on_teleport_available=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_returned ok=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=legacy_key cleared=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=cache_evidence supported=true present=false hash_bound=nil',
  ], true)
  assert.equal(__potassium_https_success.classification, 'payload_marker_observed')

  const __incomplete = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=queue_capability queue_on_teleport_available=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=sdk_attestation supported=true matched=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_returned ok=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=legacy_key cleared=false',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=cache_evidence supported=true present=true hash_bound=false',
  ], true)
  assert.equal(__incomplete.classification, 'incomplete')

  const __marker_only = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true',
  ], true)
  assert.notEqual(__marker_only.classification, 'payload_marker_observed')

  const __failed_load = classify_executor_output([
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=queue_capability queue_on_teleport_available=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=sdk_attestation supported=true matched=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=key_check code=KEY_VALID',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_started sdk_handoff=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=load_script_returned ok=false',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=legacy_key cleared=true',
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=x stage=cache_evidence supported=true present=true hash_bound=true',
  ], true)
  assert.equal(__failed_load.classification, 'incomplete')

})

test('executor evidence is canonical, run-scoped, and exact-marker timestamp bound', () => {

  const __first_half  = __fixture_key.slice(0, 16)
  const __second_half = __fixture_key.slice(16)
  const __raw = [
    `<log level="MessageOutput" time={10}>[LUA_AEGIS_PRODUCTION_MCP_E2E] run=old-run stage=key_check code=KEY_VALID</log>`,
    `<log level="MessageOutput" time={11}>[LUA_AEGIS_PRODUCTION_MCP_E2E] run=current-run stage=key_check code=KEY_VALID ${__first_half}</log>`,
    `<log level="MessageOutput" time={12}>[LUA_AEGIS_PRODUCTION_MCP_E2E] run=current-run stage=load_script_started sdk_handoff=true ${__second_half}</log>`,
    '<log level="MessageOutput" time={13}>[LUA_AEGIS_PRODUCTION_MCP_E2E] run=current-run stage=sdk_attestation supported=true matched=true</log>',
  ].join('\n')
  const __sanitized = sanitize_executor_output(__raw, __fixture_key, 'current-run')
  assert.deepEqual(__sanitized, [
    '[LUA_AEGIS_PRODUCTION_MCP_E2E] run=current-run stage=sdk_attestation supported=true matched=true',
  ])
  assert.equal(__sanitized.join('').includes(__first_half), false)
  assert.equal(__sanitized.join('').includes(__second_half), false)

  const __marker = 'protected payload executed run=production-current'
  const __marker_raw = [
    `<log level="MessageOutput" time={20}>${__marker}</log>`,
    '<log level="MessageOutput" time={999}>unrelated newer record</log>',
  ].join('\n')
  assert.equal(latest_exact_marker_time(__marker_raw, __marker), 20)

})

test('production runner contains no storage, database, deployment, or fixture lifecycle imports', () => {

  for (const __forbidden of [
    '@core/database',
    '@core/storage',
    'supabase',
    'cloudflare',
    'writeFile',
    'unlink',
    'mkdir',
    'build_loader',
    'artifacts/e2e_audit/runtime',
    'real_roblox_mcp_fixture_current',
  ]) {
    assert.equal(__source.includes(__forbidden), false, `runner must not include ${__forbidden}`)
  }
  assert.match(__source, /const __public_origin\s+= 'https:\/\/loader\.luaegis\.net'/)
  assert.match(__source, /const __local_mcp_origin\s+= 'http:\/\/127\.0\.0\.1:16384'/)
  assert.match(__source, /process\.env\.PRODUCTION_MCP_E2E === '1'/)
  assert.match(__source, /process\.env\.PRODUCTION_MCP_E2E_DRY_RUN !== '1'/)
  assert.match(__source, /process\.env\.PRODUCTION_MCP_E2E_DISPOSABLE_FIXTURE === '1'/)
  assert.match(__source, /PRODUCTION_MCP_E2E_EXPECTED_SDK_SHA256/)
  assert.match(__source, /PRODUCTION_MCP_E2E_EXPECTED_LOADER_SHA256/)

})
