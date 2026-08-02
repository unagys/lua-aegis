import assert                     from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { readFile }               from 'node:fs/promises'
import test                       from 'node:test'

const __loader_path = new URL('../core/loader/loader.template.lua', import.meta.url)
const __long_raw_key = 'this-is-a-very-long-raw-hmac-key-that-exceeds-sixty-four-bytes-in-total-length'
const __long_key_hex = 'aec2b4559853a3efe3ed21f75b91e34b6dc25b5fb0f6517a6d245407ae63cb20'

const __vectors = [
  {
    key     : Buffer.from('abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789', 'hex'),
    message : 'lua_aegis::hmac::selftest',
    expected: 'f221175d90f999f331f8fea95ea9744b66d3187422ea0d1be7aa2d20ec492e67',
  },
  {
    key     : 'short-raw-key',
    message : 'another message 12345',
    expected: '2ae9b9b140ac7e2a88a9ef22b7609025ba268e75e00468b09700f330542470c4',
  },
  {
    key     : 'k',
    message : '',
    expected: '8bb990c40a7d61cb97597a942125025be50ac8beb74436e3735b98893a7f6620',
  },
  {
    key     : Buffer.from(__long_key_hex, 'hex'),
    message : 'x',
    expected: '1aff18fb870da804f6be3804d27504584d525877d1867223b3e1059569b228a7',
  },
  {
    key     : 'deadbeef',
    message : 'multi block boundary message test '.repeat(4),
    expected: '7051264f41669ae807ae29a0254ff512a542605bad7ab191fe5b0dfa5c015bd3',
  },
] as const

test('loader native HMAC startup validation uses fixed known-answer vectors', async () => {

  const __source = await readFile(__loader_path, 'utf8')
  const __derived_long_key = createHash('sha256').update(__long_raw_key).digest('hex')

  assert.equal(__derived_long_key, __long_key_hex)
  assert.equal(
    createHmac('sha256', __long_raw_key).update('x').digest('hex'),
    __vectors[3].expected,
  )
  assert.match(__source, /if #key_bytes > 64 then key_bytes = sha256\(key_bytes\) end/)

  for (const __vector of __vectors) {
    const __actual = createHmac('sha256', __vector.key).update(__vector.message).digest('hex')
    assert.equal(__actual, __vector.expected)
    assert.match(__source, new RegExp(__vector.expected, 'g'))
  }

  const __startup_block = __source.slice(
    __source.indexOf('local __vectors = {', __source.indexOf('native crypt.hmac fast-path')),
    __source.indexOf('if __native_ok then', __source.indexOf('native crypt.hmac fast-path')),
  )
  assert.ok(__startup_block.length > 0)
  assert.doesNotMatch(__startup_block, /__purelua_hex\(__v\[1\], __v\[2\]\)/)
  assert.match(__startup_block, /__native_hex\(__v\[1\], __v\[2\]\) ~= __v\[3\]/)

})
