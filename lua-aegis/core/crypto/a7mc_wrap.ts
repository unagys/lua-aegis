import {
  createCipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
}                                  from 'node:crypto'
import type {
  a7mc_wrap_input,
  a7mc_wrap_result,
}                                  from '@/models'
import {
  a7mc_lp,
  a7mc_u64be,
  a7mc_uuid_bytes,
}                                  from '@core/crypto/a7mc_protocol'

const __kdf_domain = Buffer.from('A7MC-WRAP-KDF-V1', 'ascii')
const __aad_domain = Buffer.from('A7MC-WRAP-AAD-V1', 'ascii')

function decode_jwk_coordinate(value: string | undefined): Buffer {

  if (!value) throw new Error('missing P-256 coordinate')
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== 32 || __decoded.toString('base64url') !== value) {
    throw new Error('invalid P-256 coordinate')
  }
  return __decoded

}

function device_sec1(spki: Buffer): Buffer {

  const __key = createPublicKey({ key: spki, format: 'der', type: 'spki' })
  if (__key.asymmetricKeyType !== 'ec' || __key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('P-256 wrap key required')
  }
  const __jwk = __key.export({ format: 'jwk' })
  return Buffer.concat([Buffer.from([0x04]), decode_jwk_coordinate(__jwk.x), decode_jwk_coordinate(__jwk.y)])

}

function require_length(value: Buffer, length: number, name: string): void {

  if (value.length !== length) throw new Error(`invalid ${name} length`)

}

/**
 * @description wrap session and release material to one device P-256 key using deterministic inputs.
 *   production callers must provide fresh random ephemeral_private, salt, and iv values.
 * @param {a7mc_wrap_input} input exact session, release, and device bindings
 * @returns {a7mc_wrap_result} SEC1 ephemeral key and split AES-GCM fields
 */
export function a7mc_wrap_material(input: a7mc_wrap_input): a7mc_wrap_result {

  require_length(input.cipher_hash,       32, 'cipher hash')
  require_length(input.plain_hash,        32, 'plain hash')
  require_length(input.request_hash,      32, 'request hash')
  require_length(input.session_secret,    32, 'session secret')
  require_length(input.release_dek,       32, 'release DEK')
  require_length(input.ephemeral_private, 32, 'ephemeral private key')
  require_length(input.salt,              32, 'salt')
  require_length(input.iv,                12, 'iv')

  const __session = a7mc_uuid_bytes(input.session_id)
  const __device  = a7mc_uuid_bytes(input.device_id)
  const __release = a7mc_uuid_bytes(input.release_id)
  const __gen     = a7mc_u64be(input.generation)
  const __seq     = a7mc_u64be(input.lease_sequence)

  const __ecdh = createECDH('prime256v1')
  __ecdh.setPrivateKey(input.ephemeral_private)
  const __ephemeral_public = __ecdh.getPublicKey(undefined, 'uncompressed')
  const __shared           = __ecdh.computeSecret(device_sec1(input.device_wrap_spki))
  // - CNG BCRYPT_KDF_RAW_SECRET is little-endian. Windows reverses its 32 bytes before this HKDF. - \
  const __info             = a7mc_lp([
    __kdf_domain,
    __session,
    __device,
    __gen,
    __release,
    input.request_hash,
  ])
  let __key: Buffer
  try {
    __key = Buffer.from(hkdfSync('sha256', __shared, input.salt, __info, 32))
  } finally {
    __shared.fill(0)
  }

  const __plaintext = Buffer.concat([
    Buffer.from('A7W1', 'ascii'),
    input.session_secret,
    input.release_dek,
    __gen,
    __seq,
  ])
  const __aad = a7mc_lp([
    __aad_domain,
    __session,
    __device,
    Buffer.from(input.build_id, 'utf8'),
    input.cipher_hash,
    input.plain_hash,
    input.request_hash,
  ])

  let __ciphertext: Buffer
  let __tag       : Buffer
  try {
    const __cipher = createCipheriv('aes-256-gcm', __key, input.iv, { authTagLength: 16 })
    __cipher.setAAD(__aad, { plaintextLength: __plaintext.length })
    __ciphertext = Buffer.concat([__cipher.update(__plaintext), __cipher.final()])
    __tag        = __cipher.getAuthTag()
  } finally {
    __key.fill(0)
    __plaintext.fill(0)
  }

  return {
    ephemeral_public: __ephemeral_public,
    salt            : Buffer.from(input.salt),
    iv              : Buffer.from(input.iv),
    ciphertext      : __ciphertext,
    tag             : __tag,
  }

}
