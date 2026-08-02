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
