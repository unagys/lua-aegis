import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { createHash, createHmac } from 'node:crypto'
import { readFile }              from 'node:fs/promises'
import { resolve }               from 'node:path'
import * as luaparse             from 'luaparse'
import { build_bootstrap }       from '@core/loader/build_bootstrap'
import { env, req_secret }       from '@/lib/env'

function bootstrap_source(): string {

  return build_bootstrap({
    script_uuid       : '11111111-1111-4111-8111-111111111111',
    project_id        : '22222222-2222-4222-8222-222222222222',
    app_url           : env.loader_url,
    version           : '1',
    heartbeat_interval: 20,
    flags_src         : {
      ffa_mode       : false,
      dev_consoles   : false,
      heartbeat      : true,
      fast_mode      : false,
      auto_sec_update: true,
      cacheable      : true,
      deferred_body  : false,
    },
  })

}

test('shared loader bootstrap embeds the exact served digest and parses as Lua', async () => {
  const secret = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const master = createHmac('sha256', secret).update('bsdata-master-v1').digest('hex')
  const cipher = createHmac('sha256', secret).update('bsdata-cipher-v1').digest('hex')
  const handoff_cipher = createHmac('sha256', secret).update('sdk-loader-handoff-cipher-v2').digest('hex')
  const handoff_mac    = createHmac('sha256', secret).update('sdk-loader-handoff-mac-v2').digest('hex')
  const raw    = await readFile(resolve(process.cwd(), 'core/loader/loader.template.lua'), 'utf8')
  const served = raw
    .replace(/__AEGIS_BASE_URL__/g, env.app_url.replace(/'/g, "\\'"))
    .replace(/__AEGIS_BSDATA_HMAC_KEY__/g, master)
    .replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, cipher)
    .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, handoff_cipher)
    .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, handoff_mac)
    .replace(/__AEGIS_LOADER_VERSION__/g, '0')
  const digest = createHash('sha256').update(served).digest('hex')
  const source = bootstrap_source()

  assert.ok(source.includes(digest))
  assert.ok(source.includes('sha256'))
  assert.doesNotThrow(() => luaparse.parse(source, { luaVersion: '5.3' }))
})

test('workspace source is accepted only after a positive digest result', () => {
  const source = bootstrap_source()

  assert.match(source, /0x200000 and _[0-9a-f]+\(_[0-9a-f]+\)==true then local/)
  assert.match(source, /==false then error\(/)
  assert.match(source, /==true and _[0-9a-f]+\(_[0-9a-f]+\)==_[0-9a-f]+ then _[0-9a-f]+\(/)
})

test('bootstrap carries a VM-safe proof without removing the legacy proof', async () => {

  const __source = bootstrap_source()
  const __loader = await readFile(resolve(process.cwd(), 'core/loader/loader.template.lua'), 'utf8')

  assert.match(__source, /,__h2="[0-9a-f]{64}"/)
  assert.match(__source, /(?:_7sync|_bsdata0)=\{[^\n]+,"[0-9a-f]{64}",/)
  assert.match(__loader, /local __hmac_v2\s+= stdlib\.rawget\(bsdata, '__h2'\)/)
  assert.match(__loader, /if __use_hmac_v2 and stdlib\.type\(__hmac_v2\) ~= 'string' then/)
  assert.match(__loader, /local expected_hmac\s+= __use_hmac_v2 and __hmac_v2 or bsdata\[21\]/)
  assert.match(__loader, /len_prefix = stdlib\.tostring\(len\) \.\. ':'/)

})
