import assert                        from 'node:assert/strict'
import test                          from 'node:test'
import { loader_src_cache_identity } from '@core/cache/loader_src_cache'

test('loader source cache identity binds file and render contract without exposing it', () => {

  const __prefix     = 'luaegisinit_dev'
  const __mtime_ms   = 1_785_653_767_742
  const __contract_a = 'contract-secret-material-a'
  const __contract_b = 'contract-secret-material-b'

  const __base       = loader_src_cache_identity(__prefix, __mtime_ms, __contract_a)
  const __same       = loader_src_cache_identity(__prefix, __mtime_ms, __contract_a)
  const __rotated    = loader_src_cache_identity(__prefix, __mtime_ms, __contract_b)
  const __rebuilt    = loader_src_cache_identity(__prefix, __mtime_ms + 1, __contract_a)
  const __other_file = loader_src_cache_identity('msg_module', __mtime_ms, __contract_a)

  assert.equal(__base, __same)
  assert.match(__base, /^[0-9a-f]{64}$/)
  assert.notEqual(__base, __rotated)
  assert.notEqual(__base, __rebuilt)
  assert.notEqual(__base, __other_file)
  assert.equal(__base.includes(__contract_a), false)

})
