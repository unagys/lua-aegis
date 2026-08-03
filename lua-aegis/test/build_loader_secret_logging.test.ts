import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'

const __source = readFileSync(resolve('scripts/build_loader.ts'), 'utf8')

test('loader build logs never include derived bootstrap secret material', () => {

  assert.doesNotMatch(__source, /__bsdata_master\.slice/)
  assert.doesNotMatch(__source, /__bsdata_cipher\.slice/)
  assert.match(__source, /__AEGIS_BSDATA_HMAC_KEY__.*replacement\(s\)/)
  assert.match(__source, /__AEGIS_BSDATA_CIPHER_KEY__.*replacement\(s\)/)

})

test('production loader build uses the canonical non-redirecting origin', () => {

  assert.match(__source, /const __app_url = 'https:\/\/loader\.luaegis\.net'/)
  assert.doesNotMatch(__source, /const __app_url = 'https:\/\/luaegis\.net'/)

})
