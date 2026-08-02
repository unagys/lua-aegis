import assert                                  from 'node:assert/strict'
import { spawnSync }                           from 'node:child_process'
import { createHmac }                          from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync,
         writeFileSync }                      from 'node:fs'
import { tmpdir }                              from 'node:os'
import { join, resolve }                       from 'node:path'
import test                                    from 'node:test'
import {
  customer_e2e_bootstrap_secret,
  customer_e2e_contract_id,
  customer_e2e_origin,
  customer_e2e_runtime_origin,
  patch_customer_e2e_template,
  require_customer_e2e_manifest_contract,
  resolve_customer_e2e_bootstrap_secret,
  validate_customer_e2e_artifact,
} from '@core/loader/customer_e2e_build'

const __template = [
  "local base = '__AEGIS_BASE_URL__'",
  "local master = '__AEGIS_BSDATA_HMAC_KEY__'",
  "local cipher = '__AEGIS_BSDATA_CIPHER_KEY__'",
  "local handoff_cipher = '__AEGIS_SDK_HANDOFF_CIPHER_KEY__'",
  "local handoff_mac = '__AEGIS_SDK_HANDOFF_MAC_KEY__'",
  'local version = __AEGIS_LOADER_VERSION__',
].join('\n')

test('customer E2E origin accepts only explicit local HTTP origins', () => {

  assert.equal(customer_e2e_origin('http://192.168.1.9:3000'), 'http://192.168.1.9:3000')
  assert.equal(customer_e2e_origin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  assert.equal(customer_e2e_origin('http://localhost:3000'), 'http://localhost:3000')

  for (const value of [
    'https://192.168.1.9:3000',
    'http://8.8.8.8:3000',
    'http://user:pass@192.168.1.9:3000',
    'http://192.168.1.9:3000/path',
    'http://192.168.1.9:3000?dev=1',
    'http://192.168.1.9',
  ]) {
    assert.throws(() => customer_e2e_origin(value))
  }

})

test('customer E2E contract accepts only explicit sanitized identifiers', () => {

  const __contract_id = 'customer-e2e-30734892839-1-a1b2c3d4'
  assert.equal(customer_e2e_contract_id(__contract_id), __contract_id)

  for (const __value of [
    '',
    'customer-e2e-short',
    'customer-e2e-UPPERCASE-30734892839',
    ' customer-e2e-30734892839-1',
    'customer-e2e-30734892839-1 ',
    'customer-e2e-30734892839/1',
    'production-30734892839-1',
  ]) {
    assert.throws(() => customer_e2e_contract_id(__value))
  }

})

test('customer E2E bootstrap secret is deterministic and rejects configured drift', () => {

  const __contract_a = 'customer-e2e-30734892839-1-a1b2c3d4'
  const __contract_b = 'customer-e2e-30734892839-2-a1b2c3d4'
  const __derived_a  = customer_e2e_bootstrap_secret(__contract_a)
  const __derived_b  = customer_e2e_bootstrap_secret(__contract_b)

  assert.match(__derived_a, /^[0-9a-f]{64}$/)
  assert.equal(customer_e2e_bootstrap_secret(__contract_a), __derived_a)
  assert.notEqual(__derived_a, __derived_b)
  assert.equal(resolve_customer_e2e_bootstrap_secret(__contract_a, undefined), __derived_a)
  assert.equal(resolve_customer_e2e_bootstrap_secret(__contract_a, __derived_a), __derived_a)
  assert.throws(() => resolve_customer_e2e_bootstrap_secret(__contract_a, __derived_b))

})

test('customer E2E manifest provenance requires an exact schema-v2 contract match', () => {

  const __contract_id = 'customer-e2e-30734892839-1-a1b2c3d4'
  const __manifest = { schema_version: 2, contract_id: __contract_id }

  assert.equal(
    require_customer_e2e_manifest_contract(__manifest, __contract_id),
    __contract_id,
  )
  assert.throws(() => require_customer_e2e_manifest_contract(
    { schema_version: 1, contract_id: __contract_id },
    __contract_id,
  ))
  assert.throws(() => require_customer_e2e_manifest_contract(
    __manifest,
    'customer-e2e-30734892839-2-a1b2c3d4',
  ))
  assert.throws(() => require_customer_e2e_manifest_contract(
    { schema_version: 2 },
    __contract_id,
  ))

})

test('customer E2E MCP harness rejects artifact drift before contacting the executor', () => {

  const __temp_dir      = mkdtempSync(join(tmpdir(), 'lua-aegis-e2e-contract-'))
  const __manifest_path = join(__temp_dir, 'manifest.json')
  writeFileSync(__manifest_path, JSON.stringify({
    schema_version: 2,
    contract_id   : 'customer-e2e-30734892839-1-a1b2c3d4',
  }))

  try {
    const __result = spawnSync(
      process.execPath,
      ['--import', 'tsx', resolve('scripts/__sdk_loader_handoff_mcp_e2e.ts')],
      {
        cwd     : process.cwd(),
        encoding: 'utf8',
        env     : {
          ...process.env,
          LUA_AEGIS_E2E_ARTIFACT_MANIFEST    : __manifest_path,
          LUA_AEGIS_E2E_EXPECTED_CONTRACT_ID: 'customer-e2e-30734892839-2-a1b2c3d4',
        },
        timeout: 5_000,
      },
    )

    assert.notEqual(__result.status, 0)
    assert.match(__result.stderr, /artifact contract does not match the expected runtime contract/)
    assert.doesNotMatch(__result.stderr, /executor MCP/)
  } finally {
    rmSync(__temp_dir, { recursive: true, force: true })
  }

})

test('customer E2E runtime origin requires an explicit flag and validated local origin', () => {

  const __production = 'https://loader.luaegis.net'

  assert.equal(
    customer_e2e_runtime_origin(__production, undefined, 'http://192.168.1.9:3000'),
    __production,
  )
  assert.equal(
    customer_e2e_runtime_origin(__production, '1', 'http://192.168.1.9:3000'),
    'http://192.168.1.9:3000',
  )
  assert.throws(() => customer_e2e_runtime_origin(__production, '1', 'http://8.8.8.8:3000'))
  assert.throws(() => customer_e2e_runtime_origin(__production, '1', undefined))

})

test('customer E2E runtime origin fails closed in production', () => {

  const __production = 'https://loader.example.com'

  assert.equal(
    customer_e2e_runtime_origin(__production, '1', 'http://192.168.1.9:3000', 'production'),
    __production,
  )

})

test('customer E2E payload proof follows the authoritative production fixture object', () => {

  const __source = readFileSync('scripts/__sdk_loader_handoff_mcp_e2e.ts', 'utf8')
  const __row     = __source.indexOf('script_by_id(state.script_id)')
  const __path    = __source.indexOf('__script?.obfuscated_file_path ?? state.r2_key', __row)
  const __run_id  = __source.indexOf('__lua_aegis_production_mcp_run_id', __path)
  const __binding = __source.indexOf('__payload.run_id == __production_run_id', __run_id)

  assert.ok(__row >= 0, 'payload proof must resolve the live script row')
  assert.ok(__path > __row, 'the live object path must win over persisted fixture state')
  assert.ok(__run_id > __path, 'the production fixture must receive a per-run marker')
  assert.ok(__binding > __run_id, 'payload proof must bind execution to the current run')

})

test('customer E2E template patch uses the approved origin and secret derivatives', () => {

  const __secret = 'test-bootstrap-secret'
  const __patched = patch_customer_e2e_template({
    template_src    : __template,
    origin          : 'http://192.168.1.9:3000',
    bootstrap_secret: __secret,
    loader_version  : 1785600000,
  })
  const __master = createHmac('sha256', __secret).update('bsdata-master-v1').digest('hex')
  const __cipher = createHmac('sha256', __secret).update('bsdata-cipher-v1').digest('hex')

  assert.match(__patched, /http:\/\/192\.168\.1\.9:3000/)
  assert.match(__patched, new RegExp(__master))
  assert.match(__patched, new RegExp(__cipher))
  assert.match(__patched, /1785600000/)
  assert.doesNotMatch(__patched, /__AEGIS_/)

})

test('customer E2E artifact validation rejects readable and incomplete bodies', () => {

  const __branding = '--[[ LuaAegis ]]\n'
  const __protected = `${__branding}LPH${'x'.repeat(120_000)}`
  const __input = {
    artifact_src: __protected,
    branding_src: __branding,
    template_src: __template,
    patched_src : __template.replace('__AEGIS_BASE_URL__', 'http://192.168.1.9:3000'),
  }

  assert.doesNotThrow(() => validate_customer_e2e_artifact(__input))
  assert.throws(() => validate_customer_e2e_artifact({ ...__input, artifact_src: 'LPH' }))
  assert.throws(() => validate_customer_e2e_artifact({
    ...__input,
    artifact_src: `${__protected}lua_aegis.config`,
  }))
  assert.throws(() => validate_customer_e2e_artifact({
    ...__input,
    artifact_src: `${__protected}__AEGIS_LOADER_VERSION__`,
  }))

})
