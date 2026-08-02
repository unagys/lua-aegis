import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'

const __source = readFileSync(resolve('scripts/__production_fixture_cache_probe.ts'), 'utf8')

test('production fixture cache probe is private, explicit, and subscriber-acknowledged', () => {

  assert.match(__source, /PRODUCTION_MCP_FIXTURE_CACHE_PROBE/)
  assert.match(__source, /PRODUCTION_MCP_FIXTURE_CACHE_TTL_FALLBACK/)
  assert.match(__source, /__state_file\.mode & 0o077/)
  assert.match(__source, /publish_invalidate_strict\('script', __state\.script_id\)/)
  assert.match(__source, /bounded cache TTL fallback selected/)
  assert.doesNotMatch(__source, /user_key|r2_key|console\.log\([^\n]*(?:script_id|__state)/)

})
