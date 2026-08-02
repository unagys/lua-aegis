import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

const __source = readFileSync(
  resolve(process.cwd(), 'app/sdk/library.lua/route.ts'),
  'utf8',
)

test('customer E2E SDK renders the same gated runtime origin as the loader bootstrap', () => {

  const __resolver = __source.indexOf('customer_e2e_runtime_origin(')
  const __flag     = __source.indexOf('process.env.LOADER_CUSTOMER_E2E_RUNTIME', __resolver)
  const __origin   = __source.indexOf('process.env.E2E_LOADER_ORIGIN', __flag)
  const __replace  = __source.indexOf('__runtime_base_url.replace', __origin)

  assert.ok(__resolver >= 0, 'SDK route must use the shared customer E2E origin resolver')
  assert.ok(__flag > __resolver, 'SDK origin override must require the explicit runtime flag')
  assert.ok(__origin > __flag, 'SDK origin override must use the validated E2E origin')
  assert.ok(__replace > __origin, 'SDK source must embed the resolved runtime origin')

})

test('customer E2E runtime excludes production auth nodes from SDK and bootstrap routing', () => {

  const __sync_source   = readFileSync('controller/v3/system/v3.system_sync.controller.ts', 'utf8')
  const __loader_source = readFileSync('controller/v4/v4.loader_serve.controller.ts', 'utf8')

  for (const __source of [__sync_source, __loader_source]) {
    const __production_gate = __source.indexOf("process.env.NODE_ENV !== 'production'")
    const __runtime_gate = __source.indexOf("process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'")
    const __empty_nodes  = __source.indexOf('live: [], unavailable: []', __runtime_gate)
    const __inspection   = __source.indexOf('inspect_auth_nodes(', __runtime_gate)

    assert.ok(__production_gate >= 0, 'isolated auth routing must reject production processes')
    assert.ok(__runtime_gate > __production_gate, 'isolated auth routing must require the explicit runtime flag')
    assert.ok(__empty_nodes > __runtime_gate, 'isolated auth routing must emit no production nodes')
    assert.ok(__inspection > __empty_nodes, 'production node inspection must remain the non-E2E branch')
  }

})

test('customer E2E runtime serves and fingerprints the isolated obfuscated artifact', () => {

  const __route_source     = readFileSync('app/scripts/v4/req/luaegisinit.luau/route.ts', 'utf8')
  const __bootstrap_source = readFileSync('core/loader/build_bootstrap.ts', 'utf8')
  const __version_source   = readFileSync('core/loader/loader_version.ts', 'utf8')

  for (const __source of [__route_source, __bootstrap_source, __version_source]) {
    const __production_gate = __source.indexOf("process.env.NODE_ENV === 'production'")
    const __runtime_gate    = __source.indexOf("process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'", __production_gate)
    const __artifact_path   = __source.indexOf('loader.obfuscated.luau')

    assert.ok(__production_gate >= 0, 'artifact selection must retain the production gate')
    assert.ok(__runtime_gate > __production_gate, 'artifact selection must include the isolated runtime gate')
    assert.ok(__artifact_path >= 0, 'artifact selection must target the obfuscated loader')
  }

})

test('customer E2E bootstrap bypasses process cache across artifact rebuilds', () => {

  const __loader_source = readFileSync('controller/v4/v4.loader_serve.controller.ts', 'utf8')
  const __cache_read    = __loader_source.indexOf('(__want_dev || __isolated_runtime)')
  const __cache_write   = __loader_source.indexOf('if (!__isolated_runtime)')

  assert.ok(__cache_read >= 0, 'isolated bootstrap reads must bypass the process cache')
  assert.ok(__cache_write > __cache_read, 'isolated bootstrap writes must bypass the process cache')

})
