import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'
import {
  bootstrap_cache_get,
  bootstrap_cache_set,
  invalidate_bootstrap_cache,
} from '@core/cache/bootstrap_cache'

const __source = readFileSync(resolve('scripts/__refresh_production_roblox_mcp_fixture.ts'), 'utf8')
const __luraph = readFileSync(resolve('core/loader/luraph.ts'), 'utf8')
const __projects = readFileSync(resolve('core/database/dal/projects.ts'), 'utf8')
const __users = readFileSync(resolve('core/database/dal/users.ts'), 'utf8')

test('production MCP fixture refresh is guarded, identity-bound, Luraph-only, and run-bound', () => {

  assert.match(__source, /PRODUCTION_MCP_FIXTURE_REFRESH/)
  assert.match(__source, /E2E_DB_BACKUP_CONFIRMED/)
  assert.match(__source, /PRODUCTION_MCP_FIXTURE_BACKUP_PATH/)
  assert.match(__source, /manifest\.json/)
  assert.match(__source, /completed_at/)
  assert.match(__source, /row_count/)
  assert.match(__source, /real\.roblox\.e2e\./)
  assert.match(__source, /Real Roblox MCP E2E/)
  assert.match(__source, /Optimized Loader E2E/)
  assert.match(__source, /obfuscate_and_store/)
  assert.match(__source, /expected_obfuscated_file_path/)
  assert.match(__source, /versioned_publish\s*:\s*true/)
  assert.match(__source, /REGIONAL_AUTH/)
  assert.match(__source, /PRODUCTION_MCP_FIXTURE_CACHE_TTL_FALLBACK/)
  assert.match(__source, /__bootstrap_cache_ttl_ms \+ 15_000/)
  assert.equal((__source.match(/await close_redis\(\)/g) ?? []).length, 2)
  assert.equal((__source.match(/publish_invalidate_strict/g) ?? []).length, 3)
  assert.match(__source, /__lua_aegis_production_mcp_run_id/)
  assert.match(__source, /protected payload executed run=/)
  assert.match(__source, /user_reset_fingerprint_scoped/)
  assert.match(__source, /project_id\s*:\s*__state\.project_id/)
  assert.match(__source, /script_id\s*:\s*__state\.script_id/)
  assert.match(__source, /user_key\s*:\s*__state\.user_key/)
  assert.doesNotMatch(__source, /upload_obfuscated_file|wrap_script_static\([^)]*\)\s*;?\s*await .*upload/)
  assert.doesNotMatch(__source, /\.delete\(|\.insert\(|\.upsert\(/)

  const __cache_probe = __source.indexOf("publish_invalidate_strict('script', __state.script_id)")
  const __obfuscate   = __source.indexOf('const __obfuscated = await obfuscate_and_store')
  const __cache_ack   = __source.indexOf("publish_invalidate_strict('script', __state.script_id)", __cache_probe + 1)
  const __ttl_wait    = __source.indexOf('setTimeout(resolve, __bootstrap_cache_ttl_ms + 15_000)')
  const __reset       = __source.indexOf('user_reset_fingerprint_scoped')
  assert.ok(__cache_probe >= 0 && __cache_probe < __obfuscate)
  assert.ok(__cache_ack > __obfuscate && __cache_ack < __reset)
  assert.ok(__ttl_wait > __obfuscate && __ttl_wait < __reset)

})

test('fixture artifact publication uses a fresh key and compare-and-swap metadata update', () => {

  assert.match(__luraph, /upload_obfuscated_file_versioned/)
  assert.match(__luraph, /expected_obfuscated_file_path/)
  assert.match(__luraph, /delete_script_file\(__uploaded_key\)/)
  assert.match(__projects, /\.eq\('obfuscated_file_path', guard\.expected_obfuscated_file_path\)/)
  assert.match(__projects, /\.select\(\)\s*\.single\(\)/)

})

test('fixture fingerprint reset is bound to every immutable identity field', () => {

  const __start = __users.indexOf('export async function user_reset_fingerprint_scoped')
  const __end   = __users.indexOf('\n}\n', __start)
  const __reset = __users.slice(__start, __end)

  assert.match(__reset, /\.eq\('id',\s+input\.user_id\)/)
  assert.match(__reset, /\.eq\('project_id',\s+input\.project_id\)/)
  assert.match(__reset, /\.eq\('script_id',\s+input\.script_id\)/)
  assert.match(__reset, /\.eq\('user_key',\s+input\.user_key\)/)
  assert.match(__reset, /\.neq\('status', 'banned'\)/)
  assert.match(__reset, /\.select\('id'\)\s*\.single\(\)/)

})

test('script invalidation also clears loader bootstrap caches in every subscribed process', () => {

  const __regional = readFileSync(resolve('core/cache/regional_invalidation.ts'), 'utf8')

  assert.match(__regional, /invalidate_bootstrap_cache/)
  assert.match(__regional, /__event\.kind === 'script'/)

})

test('bootstrap cache invalidation clears every country variant for one script only', () => {

  const __now = Date.now()
  bootstrap_cache_set('script-a', 'US', 'nodes-a', 'a-us', __now)
  bootstrap_cache_set('script-a', 'SG', 'nodes-a', 'a-sg', __now)
  bootstrap_cache_set('script-b', 'US', 'nodes-b', 'b-us', __now)

  invalidate_bootstrap_cache('script-a')

  assert.equal(bootstrap_cache_get('script-a', 'US', 'nodes-a', __now), null)
  assert.equal(bootstrap_cache_get('script-a', 'SG', 'nodes-a', __now), null)
  assert.equal(bootstrap_cache_get('script-b', 'US', 'nodes-b', __now), 'b-us')
  invalidate_bootstrap_cache('script-b')

})
