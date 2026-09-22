import assert                              from 'node:assert/strict'
import test                                from 'node:test'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync } from 'node:crypto'
import {
  a7mc_parse_init_body,
  a7mc_parse_init_v3_body,
  a7mc_parse_refresh_body,
  a7mc_parse_refresh_v3_body,
  a7mc_parse_start_body,
  a7mc_parse_start_v3_body,
  a7mc_v3_version_allowed,
}                                          from '@core/auth/a7mc_contract'
import { a7mc_encode_body }                 from '@core/crypto/a7mc_protocol'
import { a7mc_wrap_session }                from '@core/crypto/a7mc_wrap'
import type { a7mc_session_wrap_input }     from '@/models'

const __script  = '11111111-1111-4111-8111-111111111111'
const __session = '22222222-2222-4222-8222-222222222222'
const __device  = '33333333-3333-4333-8333-333333333333'
const __auth    = '44444444-4444-4444-8444-444444444444'
const __client  = '55555555-5555-4555-8555-555555555555'

test('v3 SemVer matches prerelease precedence and preserves u64 precision', () => {

  const __ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta',
    '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1']
  for (let __index = 1; __index < __ordered.length; __index++) {
    assert.equal(a7mc_v3_version_allowed(__ordered[__index], __ordered[__index - 1]), true)
    assert.equal(a7mc_v3_version_allowed(__ordered[__index - 1], __ordered[__index]), false)
  }
  assert.equal(a7mc_v3_version_allowed('1.0.0+first', '1.0.0+second'), true)
  assert.equal(a7mc_v3_version_allowed('9007199254740992.0.0', '9007199254740993.0.0'), false)
  assert.equal(a7mc_v3_version_allowed('1.0.0-a-b', '1.0.0-a'), true)
  for (const __bad of ['01.0.0', '1.0.0-01', '18446744073709551616.0.0', '1.0.0\n']) {
    assert.throws(() => a7mc_v3_version_allowed(__bad, '1.0.0'))
    assert.throws(() => a7mc_v3_version_allowed('1.0.0', __bad))
  }

})

test('v3 refresh accepts its original shape with Rust SemVer and positive u64 generation', () => {

  const __body = [1, __device, '18446744073709551615', Buffer.alloc(32, 3).toString('base64url'), '1.0.0-rc.1+build', 'auth-build']
  assert.deepEqual(a7mc_parse_refresh_v3_body(a7mc_encode_body(__body)), __body)
  assert.throws(() => a7mc_parse_refresh_body(a7mc_encode_body(__body)))
  for (const __generation of ['0', '-1', '01', '18446744073709551616', '1\n']) {
    assert.throws(() => a7mc_parse_refresh_v3_body(a7mc_encode_body(__body.map((value, index) => index === 2 ? __generation : value))))
  }
  assert.throws(() => a7mc_parse_refresh_v3_body(a7mc_encode_body([...__body, 'extra'])))

})

function p256(scalar: number) {

  const __ecdh = createECDH('prime256v1')
  __ecdh.setPrivateKey(Buffer.concat([Buffer.alloc(31), Buffer.from([scalar])]))
  const __point = __ecdh.getPublicKey(undefined, 'uncompressed')
  const __spki = createPublicKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: __point.subarray(1, 33).toString('base64url'), y: __point.subarray(33).toString('base64url') },
  }).export({ format: 'der', type: 'spki' })
  return { ecdh: __ecdh, spki: __spki }

}

function requests(purpose: 'runtime' | 'bootstrapper') {

  const __sign = p256(1).spki.toString('base64')
  const __wrap = p256(2).spki.toString('base64')
  const __hash = Buffer.alloc(32, 4).toString('base64url')
  const __hwid = Buffer.alloc(32, 5).toString('base64url')
  const __challenge = Buffer.alloc(32, 6).toString('base64url')
  return {
    init: [3, 'a7mc-desktop', '1', __script, '1.2.3', 'auth-build', __hash,
      'tpm-ek-sha256-v1', __hwid, 'ecdsa-p256-sha256', __sign, 'ecdh-p256', __wrap, 'claimed', purpose, __client, 'client-build'],
    start: [3, __challenge, 'tpm-ek-sha256-v1', __hwid, __sign, __wrap,
      '1.2.3', 'auth-build', __hash, purpose, __client, 'client-build'],
  }

}

for (const __purpose of ['runtime', 'bootstrapper'] as const) {
  test(`v3 ${__purpose} requests retain separate auth, hardware, and client bindings`, () => {

    const __request = requests(__purpose)
    const __init = a7mc_parse_init_v3_body(a7mc_encode_body(__request.init))
    const __start = a7mc_parse_start_v3_body(a7mc_encode_body(__request.start))
    assert.deepEqual(__init.body, __request.init)
    assert.deepEqual(__start.body, __request.start)
    assert.deepEqual(__init.sign_spki, p256(1).spki)
    assert.deepEqual(__start.wrap_spki, p256(2).spki)
    assert.throws(() => a7mc_parse_init_body(a7mc_encode_body(__request.init)))
    assert.throws(() => a7mc_parse_start_body(a7mc_encode_body(__request.start)))

  })
}

test('v3 init rejects malformed or ambiguous identity fields', () => {

  const __valid = requests('runtime').init
  const __mutations: Array<[number, unknown]> = [
    [0, 1], [1, 'other-client'], [2, '3'], [3, __script.replace('-4111-', '-1111-')],
    [4, '01.2.3'], [5, 'bad build'], [6, Buffer.alloc(31).toString('base64url')],
    [7, 'unverified-hardware'], [8, `${__valid[8]}=`], [9, 'rsa-sha256'],
    [10, `${__valid[10]}\n`], [11, 'ecdh-p384'], [12, p256(2).spki.subarray(0, 90).toString('base64')],
    [13, 'attested'], [14, 'admin'], [15, __client.replace('-4555-', '-1555-')],
    [16, 'bad/client'], [15, null], [15, `${__client}\n`], [5, 'auth-build\n'],
  ]
  for (const [__index, __value] of __mutations) {
    const __body = [...__valid]
    __body[__index] = __value as string
    assert.throws(() => a7mc_parse_init_v3_body(a7mc_encode_body(__body)), `field ${__index}`)
  }
  assert.throws(() => a7mc_parse_init_v3_body(a7mc_encode_body([...__valid, 'extra'])))
  assert.throws(() => a7mc_parse_init_v3_body(a7mc_encode_body(__valid.slice(0, -1))))

})

test('v3 start rejects invalid TPM, purpose, client identity, and shifted fields', () => {

  const __valid = requests('bootstrapper').start
  for (const [__index, __value] of [[0, 2], [1, 'bad'], [2, 'none'], [3, 'bad'], [4, 'bad'],
    [5, 'bad'], [6, '1'], [7, '/build'], [8, 'bad'], [9, 'runtime-admin'], [10, __client.toUpperCase().replace('5555', 'ABCD')], [11, '']] as const) {
    const __body = [...__valid]
    __body[__index] = __value
    assert.throws(() => a7mc_parse_start_v3_body(a7mc_encode_body(__body)), `field ${__index}`)
  }
  assert.throws(() => a7mc_parse_start_v3_body(a7mc_encode_body([...__valid, 'extra'])))

})

test('v3 requests preserve canonical prerelease and build metadata', () => {

  const __request = requests('runtime')
  const __version = '1.2.3-beta.1+build.01'
  __request.init[4] = __version
  __request.start[6] = __version
  assert.equal(a7mc_parse_init_v3_body(a7mc_encode_body(__request.init)).body[4], __version)
  assert.equal(a7mc_parse_start_v3_body(a7mc_encode_body(__request.start)).body[6], __version)

})

function wrap_input(): a7mc_session_wrap_input {

  return {
    session_id: __session, device_id: __device, release_id: __auth, build_id: 'bootstrapper-auth-build',
    generation: 7n, lease_sequence: 1n, cipher_hash: Buffer.alloc(32, 4), request_hash: Buffer.alloc(32, 5),
    session_secret: Buffer.alloc(32, 6), device_wrap_spki: p256(2).spki,
    ephemeral_private: Buffer.concat([Buffer.alloc(31), Buffer.from([3])]),
    salt: Buffer.alloc(32, 7), iv: Buffer.alloc(12, 8),
  }

}

function lp(fields: Buffer[]): Buffer {

  return Buffer.concat(fields.flatMap((field) => {
    const __length = Buffer.alloc(4)
    __length.writeUInt32BE(field.length)
    return [__length, field]
  }))

}

function decrypt(input: a7mc_session_wrap_input, wrapped: ReturnType<typeof a7mc_wrap_session>, purpose = 'bootstrapper'): Buffer {

  const __session_bytes = Buffer.from(input.session_id.replaceAll('-', ''), 'hex')
  const __device_bytes = Buffer.from(input.device_id.replaceAll('-', ''), 'hex')
  const __release_bytes = Buffer.from(input.release_id.replaceAll('-', ''), 'hex')
  const __gen = Buffer.alloc(8)
  __gen.writeBigUInt64BE(input.generation)
  const __info = lp([Buffer.from('A7MC-SESSION-WRAP-KDF-V1'), __session_bytes, __device_bytes, __gen, __release_bytes, input.request_hash])
  const __shared = p256(2).ecdh.computeSecret(wrapped.ephemeral_public)
  const __key = Buffer.from(hkdfSync('sha256', __shared, wrapped.salt, __info, 32))
  const __aad = lp([Buffer.from('A7MC-SESSION-WRAP-AAD-V1'), __session_bytes, __device_bytes,
    Buffer.from(purpose), Buffer.from(input.build_id), input.cipher_hash, input.request_hash])
  const __decipher = createDecipheriv('aes-256-gcm', __key, wrapped.iv)
  __decipher.setAAD(__aad, { plaintextLength: 52 })
  __decipher.setAuthTag(wrapped.tag)
  return Buffer.concat([__decipher.update(wrapped.ciphertext), __decipher.final()])

}

test('bootstrapper wrap matches independent client transcript and carries only the session secret', () => {

  const __input = wrap_input()
  const __wrapped = a7mc_wrap_session(__input)
  const __plaintext = decrypt(__input, __wrapped)
  assert.equal(__wrapped.ephemeral_public.length, 65)
  assert.equal(__wrapped.ephemeral_public[0], 4)
  assert.equal(__wrapped.ciphertext.length, 52)
  assert.equal(__plaintext.subarray(0, 4).toString(), 'A7S1')
  assert.deepEqual(__plaintext.subarray(4, 36), __input.session_secret)
  assert.equal(__plaintext.readBigUInt64BE(36), 7n)
  assert.equal(__plaintext.readBigUInt64BE(44), 1n)

})

test('bootstrapper wrap rejects changed identity, purpose, request, and ciphertext', () => {

  const __input = wrap_input()
  const __wrapped = a7mc_wrap_session(__input)
  for (const __changed of [
    { ...__input, session_id: __client }, { ...__input, device_id: __client },
    { ...__input, release_id: __client }, { ...__input, generation: 8n },
    { ...__input, build_id: 'different-build' }, { ...__input, cipher_hash: Buffer.alloc(32, 1) },
    { ...__input, request_hash: Buffer.alloc(32, 1) },
  ]) assert.throws(() => decrypt(__changed, __wrapped))
  assert.throws(() => decrypt(__input, __wrapped, 'runtime'))
  const __changed = Buffer.from(__wrapped.ciphertext)
  __changed[0] ^= 1
  assert.throws(() => decrypt(__input, { ...__wrapped, ciphertext: __changed }))

})

test('bootstrapper wrap refuses invalid initial sequence, generation, UUID, and secret', () => {

  const __input = wrap_input()
  for (const __changed of [
    { ...__input, lease_sequence: 2n }, { ...__input, generation: 0n },
    { ...__input, generation: 1n << 64n }, { ...__input, build_id: '' },
    { ...__input, release_id: `${__auth.slice(0, 14)}1${__auth.slice(15)}` },
    { ...__input, release_id: `${__auth}\n` }, { ...__input, build_id: 'auth-build\n' },
    { ...__input, session_secret: Buffer.alloc(32) }, { ...__input, salt: Buffer.alloc(31) },
  ]) assert.throws(() => a7mc_wrap_session(__changed))

})
