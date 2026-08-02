import assert                                      from 'node:assert/strict'
import { readFileSync }                            from 'node:fs'
import { resolve }                                 from 'node:path'
import test                                        from 'node:test'
import { substitute_dev_loader_placeholders }     from '@/app/scripts/v4/req/luaegisdev.luau/route'

test('development loader fallback resolves every loader template placeholder', () => {

  const template = readFileSync(resolve('core/loader/loader.template.lua'), 'utf8')
  const served   = substitute_dev_loader_placeholders(template)

  assert.doesNotMatch(served, /__AEGIS_[A-Z0-9_]+__/)
  assert.doesNotMatch(served, /__AEGIS_BSDATA_CIPHER_KEY__/)

})
