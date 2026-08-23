import assert                                      from 'node:assert/strict'
import test                                        from 'node:test'
import {
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  hkdfSync,
}                                                  from 'node:crypto'
import { ak1_decrypt }                             from '@core/crypto/ak1'
import {
  a7mc_b64url,
  a7mc_derive_key,
  a7mc_device_verify,
  a7mc_encode_body,
  a7mc_encode_lease,
  a7mc_lease_transcript,
  a7mc_lp,
  a7mc_mac,
  a7mc_parse_body,
  a7mc_parse_frame,
  a7mc_prior_lease_hash,
  a7mc_request_hash,
  a7mc_serialize_frame,
  a7mc_server_kid,
  a7mc_server_sign,
  a7mc_server_verify,
  a7mc_transcript,
  a7mc_u64be,
  a7mc_uuid_bytes,
}                                                  from '@core/crypto/a7mc_protocol'
import { a7mc_wrap_material }                      from '@core/crypto/a7mc_wrap'
import type { a7mc_frame }                         from '@/models'
import __lease_fixture                             from './fixtures/a7mc_lease_v1.json'

const __license     = Buffer.from('0123456789abcdef0123456789abcdef', 'ascii')
const __session_id  = '22222222-2222-4222-8222-222222222222'
const __device_id   = '33333333-3333-4333-8333-333333333333'
const __release_id  = '44444444-4444-4444-8444-444444444444'
const __script_id   = '11111111-1111-4111-8111-111111111111'
const __nonce       = Buffer.from(Array.from({ length: 32 }, (_, index) => index))
const __mac_fill    = Buffer.alloc(32, 0x55)
const __sig_fill    = Buffer.alloc(64, 0x66)
const __ed_seed     = Buffer.alloc(32, 0x01)
const __ed_pkcs8    = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), __ed_seed])
const __ed_private  = createPrivateKey({ key: __ed_pkcs8, format: 'der', type: 'pkcs8' })
const __ed_public   = createPublicKey(__ed_private)
const __ed_spki     = __ed_public.export({ format: 'der', type: 'spki' })
const __lease_seed  = Buffer.from(Array.from({ length: 32 }, (_, index) => index))
const __lease_pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), __lease_seed])
const __lease_private = createPrivateKey({ key: __lease_pkcs8, format: 'der', type: 'pkcs8' })
const __lease_public  = createPublicKey(__lease_private)
const __p256_x      = Buffer.from('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', 'hex')
const __p256_y      = Buffer.from('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5', 'hex')
const __p256_order  = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const __p256_private = createPrivateKey({
  key: {
    kty: 'EC',
    crv: 'P-256',
    x  : __p256_x.toString('base64url'),
    y  : __p256_y.toString('base64url'),
    d  : Buffer.concat([Buffer.alloc(31), Buffer.from([1])]).toString('base64url'),
  },
  format: 'jwk',
})
const __p256_public = createPublicKey(__p256_private)
const __p256_spki   = __p256_public.export({ format: 'der', type: 'spki' })

function golden(name: string, actual: string, expected: string): void {

  if (process.env.A7MC_PRINT_VECTORS === '1') console.log(`${name}=${actual}`)
  else assert.equal(actual, expected)

}

function device_wrap_key(): { private_key: ReturnType<typeof createPrivateKey>; spki: Buffer } {

  const __ecdh = createECDH('prime256v1')
  __ecdh.setPrivateKey(Buffer.concat([Buffer.alloc(31), Buffer.from([2])]))
  const __point = __ecdh.getPublicKey(undefined, 'uncompressed')
  const __private_key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x  : __point.subarray(1, 33).toString('base64url'),
      y  : __point.subarray(33, 65).toString('base64url'),
      d  : Buffer.concat([Buffer.alloc(31), Buffer.from([2])]).toString('base64url'),
    },
    format: 'jwk',
  })
  return {
    private_key: __private_key,
    spki       : createPublicKey(__private_key).export({ format: 'der', type: 'spki' }),
  }

}

function init_request(): a7mc_frame {

  return [
    1,
    'init',
    'c2s',
    '1700000000',
    a7mc_b64url(__nonce),
    '0',
    '',
    '',
    a7mc_encode_body([
      1,
      'a7mc-desktop',
      '1',
      __script_id,
      '1.0.0',
      'fixture-build-1',
      a7mc_b64url(Buffer.alloc(32, 0x10)),
      'ecdsa-p256-sha256',
      __p256_spki.toString('base64'),
      'ecdh-p256',
      device_wrap_key().spki.toString('base64'),
      'claimed',
    ]),
    a7mc_b64url(__mac_fill),
    '',
    '',
    '',
  ]

}

test('A7MC request transcript, directional key, HMAC, and request hash match golden bytes', () => {

  const __frame      = init_request()
  const __wire       = a7mc_serialize_frame(__frame)
  const __parsed     = a7mc_parse_frame(__wire)
  const __input      = {
    host  : 'ext.luaegis.net' as const,
    method: 'POST' as const,
    path  : '/api/v9/auth/init',
    frame : __parsed,
  }
  const __transcript = a7mc_transcript(__input)
  const __key        = a7mc_derive_key(__license, 'init', 'c2s')
  const __hash       = a7mc_request_hash(__input)

  assert.equal(__wire.toString('utf8'), JSON.stringify(__frame))
  assert.deepEqual(a7mc_parse_body(__frame[8]), [
    1,
    'a7mc-desktop',
    '1',
    __script_id,
    '1.0.0',
    'fixture-build-1',
    a7mc_b64url(Buffer.alloc(32, 0x10)),
    'ecdsa-p256-sha256',
    __p256_spki.toString('base64'),
    'ecdh-p256',
    device_wrap_key().spki.toString('base64'),
    'claimed',
  ])

  golden('TRANSCRIPT', __transcript.toString('hex'), '0000001741374d432d415554482d5452414e5343524950542d56310000000200010000000f6578742e6c7561656769732e6e657400000004504f5354000000112f6170692f76392f617574682f696e697400000004696e69740000000363327300000008000000006553f10000000020000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f00000008000000000000000000000000000000000000000000000020e463da0bea5351d982f5b60ba2f7d9d831d469df725b8a76651eb6ee372b4e76')
  golden('HKDF', __key.toString('hex'), '5b675b6c551d706bde6f84d7136da3ee6d6136afab958eaf77f648cecf728728')
  golden('MAC', a7mc_mac(__key, __transcript).toString('hex'), 'ffeaf8bb58c600048095555a47cf6f03ed936a73d4395629ca04bcb30a3ba80a')
  golden('REQUEST_HASH', __hash.toString('hex'), '958fd2f738c4f7db91d7fd28e0f5e0849c2f746746265ba09997770022ec6ff4')

})

test('A7MC Ed25519 and P-256 proof verification enforce raw fixed-width signatures', () => {

  const __request    = init_request()
  const __request_in = {
    host  : 'ext.luaegis.net' as const,
    method: 'POST' as const,
    path  : '/api/v9/auth/init',
    frame : __request,
  }
  const __request_hash = a7mc_request_hash(__request_in)
  const __kid          = a7mc_server_kid(__ed_public)
  const __response: a7mc_frame = [
    1,
    'init',
    's2c',
    '1700000001',
    a7mc_b64url(Buffer.alloc(32, 0x20)),
    '0',
    __session_id,
    a7mc_b64url(__request_hash),
    a7mc_encode_body([1, __session_id, a7mc_b64url(Buffer.alloc(32, 0x21))]),
    a7mc_b64url(__mac_fill),
    __kid,
    a7mc_b64url(__sig_fill),
    '',
  ]
  const __response_transcript = a7mc_transcript({
    host  : 'ext.luaegis.net',
    method: 'POST',
    path  : '/api/v9/auth/init',
    frame : __response,
  })
  const __server_sig = a7mc_server_sign(__ed_private, __response_transcript)
  const __device_sig = Buffer.from('48c364d3d894e9cf0ce8b338e30697932f8c884e3f1a219207d590a07f1838b34361329de77c9f9269f54e179b24472b44060a4e30e2d0376842290be29d51b7', 'hex')
  const __high_s     = Buffer.concat([
    __device_sig.subarray(0, 32),
    Buffer.from((__p256_order - BigInt(`0x${__device_sig.subarray(32).toString('hex')}`)).toString(16).padStart(64, '0'), 'hex'),
  ])

  golden('ED_SPKI', __ed_spki.toString('hex'), '302a300506032b65700321008a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c')
  golden('ED_KID', __kid, '_RENMB0vB33hQUuPmfRBsUA_qyB7IFL70sBl5O6OfcI')
  golden('ED_SIG', __server_sig.toString('hex'), '309d7143d97f2e70aa67b0992b2875c040db8fae5168e01e5232d50d1ba47469cb1ed68a4859cf06d362269ed9119a0c21cb130bb3c7565c5072f0765bca8f0c')
  golden('P256_SPKI', __p256_spki.toString('hex'), '3059301306072a8648ce3d020106082a8648ce3d030107034200046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')
  golden('P256_SIG', __device_sig.toString('hex'), '48c364d3d894e9cf0ce8b338e30697932f8c884e3f1a219207d590a07f1838b34361329de77c9f9269f54e179b24472b44060a4e30e2d0376842290be29d51b7')
  assert.equal(a7mc_server_verify(__ed_public, __response_transcript, __server_sig), true)
  assert.equal(a7mc_server_verify(__ed_public, Buffer.from('wrong'), __server_sig), false)
  assert.equal(a7mc_server_verify(__ed_public, __response_transcript, __server_sig.subarray(1)), false)
  assert.equal(a7mc_device_verify(__p256_public, __response_transcript, __device_sig), true)
  assert.equal(a7mc_device_verify(__p256_public, __response_transcript, __high_s), false)
  assert.equal(a7mc_device_verify(__p256_public, __response_transcript, __device_sig.subarray(1)), false)

})

test('A7MC device wrap matches golden bytes and decrypts under the fixture device key', () => {

  const __device       = device_wrap_key()
  const __request_hash = Buffer.alloc(32, 0x30)
  const __cipher_hash  = Buffer.alloc(32, 0x31)
  const __plain_hash   = Buffer.alloc(32, 0x32)
  const __salt         = Buffer.alloc(32, 0x33)
  const __iv           = Buffer.alloc(12, 0x34)
  const __wrapped      = a7mc_wrap_material({
    session_id       : __session_id,
    device_id        : __device_id,
    generation       : 7n,
    release_id       : __release_id,
    build_id         : 'fixture-build-1',
    cipher_hash      : __cipher_hash,
    plain_hash       : __plain_hash,
    request_hash     : __request_hash,
    session_secret   : Buffer.alloc(32, 0x35),
    release_dek      : Buffer.alloc(32, 0x36),
    device_wrap_spki : __device.spki,
    lease_sequence   : 1n,
    ephemeral_private: Buffer.concat([Buffer.alloc(31), Buffer.from([3])]),
    salt             : __salt,
    iv               : __iv,
  })

  golden('WRAP_EPHEMERAL', __wrapped.ephemeral_public.toString('hex'), '045ecbe4d1a6330a44c8f7ef951d4bf165e6c6b721efada985fb41661bc6e7fd6c8734640c4998ff7e374b06ce1a64a2ecd82ab036384fb83d9a79b127a27d5032')
  golden('WRAP_CIPHERTEXT', __wrapped.ciphertext.toString('hex'), '9b45d5bdaee7f51c0b5e341aded964c0c3c4668f89fcbf7ae70a698c2948d1bc531b8e3f4ed52a21638c3145a5457957a2cab66f5ef564747af048baa157c4528660dcbfa31d28101e412b8bc103b5fbd32c3ecd')
  golden('WRAP_TAG', __wrapped.tag.toString('hex'), '2540172956995403db1c5c16859975cf')

  const __ephemeral_jwk = {
    kty: 'EC',
    crv: 'P-256',
    x  : __wrapped.ephemeral_public.subarray(1, 33).toString('base64url'),
    y  : __wrapped.ephemeral_public.subarray(33, 65).toString('base64url'),
  }
  const __shared = diffieHellman({
    privateKey: __device.private_key,
    publicKey : createPublicKey({ key: __ephemeral_jwk, format: 'jwk' }),
  })
  // - NCryptDeriveKey(BCRYPT_KDF_RAW_SECRET) exposes this x-coordinate little-endian. Windows must reverse it before HKDF. - \\
  golden('ECDH_SHARED_BIG_ENDIAN', __shared.toString('hex'), 'b01a172a76a4602c92d3242cb897dde3024c740debb215b4c6b0aae93c2291a9')
  golden('CNG_RAW_SECRET_LITTLE_ENDIAN', Buffer.from(__shared).reverse().toString('hex'), 'a991223ce9aab0c6b415b2eb0d744c02e3dd97b82c24d3922c60a4762a171ab0')
  const __info = a7mc_lp([
    Buffer.from('A7MC-WRAP-KDF-V1', 'ascii'),
    a7mc_uuid_bytes(__session_id),
    a7mc_uuid_bytes(__device_id),
    a7mc_u64be(7n),
    a7mc_uuid_bytes(__release_id),
    __request_hash,
  ])
  const __key = Buffer.from(hkdfSync('sha256', __shared, __salt, __info, 32))
  const __aad = a7mc_lp([
    Buffer.from('A7MC-WRAP-AAD-V1', 'ascii'),
    a7mc_uuid_bytes(__session_id),
    a7mc_uuid_bytes(__device_id),
    Buffer.from('fixture-build-1', 'utf8'),
    __cipher_hash,
    __plain_hash,
    __request_hash,
  ])
  const __decipher = createDecipheriv('aes-256-gcm', __key, __iv, { authTagLength: 16 })
  __decipher.setAAD(__aad, { plaintextLength: __wrapped.ciphertext.length })
  __decipher.setAuthTag(__wrapped.tag)
  const __plaintext = Buffer.concat([__decipher.update(__wrapped.ciphertext), __decipher.final()])

  assert.equal(__plaintext.length, 84)
  assert.equal(__plaintext.subarray(0, 4).toString('ascii'), 'A7W1')
  assert.deepEqual(__plaintext.subarray(4, 36), Buffer.alloc(32, 0x35))
  assert.deepEqual(__plaintext.subarray(36, 68), Buffer.alloc(32, 0x36))
  assert.equal(__plaintext.readBigUInt64BE(68), 7n)
  assert.equal(__plaintext.readBigUInt64BE(76), 1n)

})

test('A7MC canonical parsing fails closed on ambiguous or malformed input', () => {

  const __frame = init_request()
  assert.throws(() => a7mc_parse_frame(` ${JSON.stringify(__frame)}`), /non-canonical/)
  assert.throws(() => a7mc_parse_frame(JSON.stringify([...__frame, 'extra'])), /shape/)
  assert.throws(() => a7mc_parse_frame(JSON.stringify(__frame).replace('1700000000', '01700000000')), /u64/)

  const __padded = [...__frame] as a7mc_frame
  __padded[4] = `${__padded[4]}=`
  assert.throws(() => a7mc_parse_frame(JSON.stringify(__padded)), /base64url/)

  const __upper_session: a7mc_frame = [
    1, 'start', 'c2s', '1700000000', a7mc_b64url(__nonce), '1',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', '', a7mc_encode_body([1]), a7mc_b64url(__mac_fill), '', '', a7mc_b64url(__sig_fill),
  ]
  assert.throws(() => a7mc_parse_frame(JSON.stringify(__upper_session)), /uuid/)
  assert.throws(() => a7mc_transcript({
    host: 'ext.luaegis.net', method: 'POST', path: '/api/v9/heartbeat', frame: __frame,
  }), /path/)

})

test('A7MC prior lease hash and legacy AK1 fixture stay byte-stable', () => {

  const __lease     = Buffer.from('[1,"ext.luaegis.net","fixture"]', 'utf8')
  const __kid       = a7mc_server_kid(__ed_public)
  const __signature = a7mc_server_sign(__ed_private, __lease)
  const __hash      = a7mc_prior_lease_hash(__lease, __kid, __signature)

  golden('LEASE_HASH', __hash.toString('hex'), 'e90c6b25cbc2344ca42e71e9c957c0d6ed0b8209fe24d1dc1d2ae00c04e12e60')
  assert.equal(ak1_decrypt(
    'QkG101GGElI911lkT3l9bl00000013OO919J3ll1T7TTlJl3aa0133OaT101I7JGO3Ilb7',
    '0123456789abcdef0123456789abcdef',
  ), 'a7mc-ak1-golden-v1')

})

test('A7MC typed lease transcript and raw Ed25519 signature match the Rust fixture', () => {

  const __input = {
    session_id       : __session_id,
    device_id        : __device_id,
    generation       : 7n,
    release_id       : __release_id,
    build_id         : 'fixture-build-1',
    cipher_hash      : Buffer.alloc(32, 0x31),
    plain_hash       : Buffer.alloc(32, 0x32),
    min_client_version: '1.0.0',
    issued_at        : 1787418000n,
    not_before       : 1787418000n,
    expires_at       : 1787418090n,
    sequence         : 1n,
  }
  const __lease      = a7mc_encode_lease(__input)
  const __transcript = a7mc_lease_transcript(__input)
  const __kid        = a7mc_server_kid(__lease_public)
  const __signature  = a7mc_server_sign(__lease_private, __transcript)

  golden('LEASE_TRANSCRIPT', __transcript.toString('hex'), '0000000d41374d432d4c454153452d56310000000200010000000f6578742e6c7561656769732e6e65740000001022222222222242228222222222222222000000103333333333334333833333333333333300000008000000000000000700000010444444444444444484444444444444440000000f666978747572652d6275696c642d3100000020313131313131313131313131313131313131313131313131313131313131313100000020323232323232323232323232323232323232323232323232323232323232323200000005312e302e3000000008000000006a89d59000000008000000006a89d59000000008000000006a89d5ea000000080000000000000001')
  golden('LEASE_BYTES', __lease.toString('hex'), '5b312c226578742e6c7561656769732e6e6574222c2232323232323232322d323232322d343232322d383232322d323232323232323232323232222c2233333333333333332d333333332d343333332d383333332d333333333333333333333333222c2237222c2234343434343434342d343434342d343434342d383434342d343434343434343434343434222c22666978747572652d6275696c642d31222c224d5445784d5445784d5445784d5445784d5445784d5445784d5445784d5445784d5445784d5445784d5445222c224d6a49794d6a49794d6a49794d6a49794d6a49794d6a49794d6a49794d6a49794d6a49794d6a49794d6a49222c22312e302e30222c2231373837343138303030222c2231373837343138303030222c2231373837343138303930222c2231225d')
  golden('LEASE_SHA256', createHash('sha256').update(__lease).digest('hex'), '275ba5ffb4eaa4ba8a8e7e83e2ab8af2e88bd6ba899ca10e4abf320b2df94d84')
  golden('LEASE_KID', __kid, 'oFCDfYUHBYLM9zlLCYiEfMMSy4glm4lImfbyOc8XkaU')
  golden('LEASE_SIG_RAW64', __signature.toString('hex'), '20713b622dbd3d727185488a6160e0122363ca2a46ae4f88fb7329f53f1a59edfca9c94bf568de588465fae4cbfbd8f8a04c42d9a73069d503140d2458099306')
  assert.equal(__lease_fixture.lease.hex, __lease.toString('hex'))
  assert.equal(__lease_fixture.transcript.hex, __transcript.toString('hex'))
  assert.equal(__lease_fixture.signing.kid, __kid)
  assert.equal(__lease_fixture.signing.signature_raw64_hex, __signature.toString('hex'))
  assert.equal(__signature.length, 64)
  assert.equal(a7mc_server_verify(__lease_public, __transcript, __signature), true)

})
