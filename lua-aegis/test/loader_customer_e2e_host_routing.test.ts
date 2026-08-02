import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

const __source = readFileSync(resolve(process.cwd(), 'middleware.ts'), 'utf8')

test('customer E2E host routing is opt-in and limited to SDK, loader, and auth surfaces', () => {

  const __host_gate  = __source.indexOf("process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'")
  const __e2e_match  = __source.indexOf("return 'e2e'", __host_gate)
  const __auth_match = __source.indexOf("return 'auth'", __host_gate)

  assert.ok(__host_gate >= 0, 'customer E2E host must require an explicit runtime flag')
  assert.ok(__e2e_match > __host_gate, 'customer E2E host classification must exist')
  assert.ok(__e2e_match < __auth_match, 'customer E2E host must be classified before auth nodes')
  assert.match(
    __source,
    /__sub === 'e2e'\s+&& !\(__is_sdk_path\(pathname\) \|\| __is_loader_path\(pathname\) \|\| __is_auth_path\(pathname\)\)/,
  )

})
