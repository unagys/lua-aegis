import assert                           from 'node:assert/strict'
import { createHmac }                   from 'node:crypto'
import test                             from 'node:test'
import {
  customer_e2e_origin,
  customer_e2e_runtime_origin,
  patch_customer_e2e_template,
  validate_customer_e2e_artifact,
} from '@core/loader/customer_e2e_build'

const __template = [
  "local base = '__AEGIS_BASE_URL__'",
  "local master = '__AEGIS_BSDATA_HMAC_KEY__'",
  "local cipher = '__AEGIS_BSDATA_CIPHER_KEY__'",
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
