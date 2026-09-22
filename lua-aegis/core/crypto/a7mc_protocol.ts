import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
}                                      from 'node:crypto'
import type {
  a7mc_direction,
  a7mc_frame,
  a7mc_lease_body,
  a7mc_lease_input,
  a7mc_lease_v2_body,
  a7mc_lease_v2_input,
  a7mc_op,
  a7mc_transcript_input,
}                                      from '@/models'

const __domain                = Buffer.from('A7MC-AUTH-TRANSCRIPT-V1', 'ascii')
const __lease_domain          = Buffer.from('A7MC-LEASE-V1', 'ascii')
const __lease_v2_domain        = Buffer.from('A7MC-LEASE-V2', 'ascii')
const __hkdf_salt             = createHash('sha256').update('lua-aegis/a7mc-desktop/1', 'ascii').digest()
const __max_frame_bytes       = 48 * 1024
const __max_body_bytes        = 16 * 1024
const __max_u64               = (1n << 64n) - 1n
const __uuid_pattern          = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __decimal_pattern       = /^(0|[1-9][0-9]*)$/
const __base64url_pattern     = /^[A-Za-z0-9_-]+$/
const __build_pattern         = /^[A-Za-z0-9._-]{1,128}$/
const __semver_pattern        = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/
const __v3_semver_pattern      = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const __p256_order            = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const __p256_half_order       = __p256_order >> 1n
const __allowed_paths: Record<a7mc_op, RegExp> = {
  init   : /^\/api\/v9\/auth\/init$/,
  start  : /^\/api\/v9\/auth\/start\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  refresh: /^\/api\/v9\/heartbeat$/,
  update_resolve  : /^\/api\/v9\/update\/resolve$/,
  update_ticket   : /^\/api\/v9\/update\/ticket$/,
  update_download : /^\/api\/v9\/update\/download$/,
  update_telemetry: /^\/api\/v9\/update\/telemetry$/,
}

function decode_b64url(value: string, length?: number): Buffer {

  if (!value || !__base64url_pattern.test(value) || value.includes('=')) {
    throw new Error('invalid base64url')
  }
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.toString('base64url') !== value) throw new Error('non-canonical base64url')
  if (length !== undefined && __decoded.length !== length) throw new Error('invalid byte length')
  return __decoded

}

function parse_u64(value: string): bigint {

  if (__decimal_pattern.exec(value)?.[0] !== value) throw new Error('invalid u64')
  const __parsed = BigInt(value)
  if (__parsed > __max_u64) throw new Error('u64 overflow')
  return __parsed

}

function u16be(value: number): Buffer {

  const __output = Buffer.allocUnsafe(2)
  __output.writeUInt16BE(value)
  return __output

}

function u32be(value: number): Buffer {

  const __output = Buffer.allocUnsafe(4)
  __output.writeUInt32BE(value)
  return __output

}

function u64be(value: bigint): Buffer {

  const __output = Buffer.allocUnsafe(8)
  __output.writeBigUInt64BE(value)
  return __output

}

function uuid_bytes(value: string): Buffer {

  if (__uuid_pattern.exec(value)?.[0] !== value) throw new Error('invalid uuid')
  return Buffer.from(value.replaceAll('-', ''), 'hex')

}

function bigint_bytes(value: Buffer): bigint {

  return BigInt(`0x${value.toString('hex')}`)

}

function validate_frame(frame: unknown): asserts frame is a7mc_frame {

  if (!Array.isArray(frame) || frame.length !== 13) throw new Error('invalid frame shape')
  if (frame[0] !== 1) throw new Error('unsupported protocol')
  if (typeof frame[1] !== 'string' || !Object.hasOwn(__allowed_paths, frame[1])) throw new Error('invalid op')
  if (frame[2] !== 'c2s' && frame[2] !== 's2c') throw new Error('invalid direction')
  for (let __index = 3; __index < frame.length; __index++) {
    if (typeof frame[__index] !== 'string') throw new Error('invalid frame field')
  }

  parse_u64(frame[3])
  decode_b64url(frame[4], 32)
  parse_u64(frame[5])

  const __is_init_request = frame[1] === 'init' && frame[2] === 'c2s'
  if (__is_init_request) {
    if (frame[6] !== '' || frame[7] !== '') throw new Error('invalid init binding')
  } else {
    uuid_bytes(frame[6])
    if (frame[2] === 'c2s') {
      if (frame[7] !== '') throw new Error('request cannot bind itself')
    } else {
      decode_b64url(frame[7], 32)
    }
  }

  const __body = decode_b64url(frame[8])
  if (__body.length > __max_body_bytes) throw new Error('body too large')
  a7mc_parse_body(frame[8])
  decode_b64url(frame[9], 32)

  if (frame[2] === 'c2s') {
    if (frame[10] !== '' || frame[11] !== '') throw new Error('request has server identity')
  } else {
    decode_b64url(frame[10], 32)
    decode_b64url(frame[11], 64)
  }

  const __needs_client_sig = frame[2] === 'c2s' && frame[1] !== 'init'
  if (__needs_client_sig) decode_b64url(frame[12], 64)
  else if (frame[12] !== '') throw new Error('unexpected client signature')

}

function validate_path(op: a7mc_op, path: string): void {

  if (__allowed_paths[op]?.exec(path)?.[0] !== path) throw new Error('path does not match op')

}

function public_key(key: Buffer | KeyObject): KeyObject {

  const __key = Buffer.isBuffer(key)
    ? createPublicKey({ key, format: 'der', type: 'spki' })
    : key.type === 'public' ? key : createPublicKey(key)
  return __key

}

function private_key(key: Buffer | KeyObject): KeyObject {

  const __key = Buffer.isBuffer(key)
    ? createPrivateKey({ key, format: 'der', type: 'pkcs8' })
    : key
  if (__key.type !== 'private') throw new Error('private key required')
  return __key

}

function validate_ed25519(key: KeyObject): void {

  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required')

}

function validate_p256(key: KeyObject): void {

  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('P-256 key required')
  }

}

function require_bytes(value: Buffer, length: number, name: string): void {

  if (value.length !== length) throw new Error(`invalid ${name} length`)

}

/**
 * @description encode bytes as canonical unpadded base64url.
 * @param {Buffer} value raw bytes
 * @returns {string} canonical base64url
 */
export function a7mc_b64url(value: Buffer): string {

  return value.toString('base64url')

}

/**
 * @description parse and reject any non-canonical A7MC frame.
 * @param {Buffer|string} encoded exact compact JSON frame bytes
 * @returns {a7mc_frame} validated frame
 */
export function a7mc_parse_frame(encoded: Buffer | string): a7mc_frame {

  const __raw = Buffer.isBuffer(encoded) ? encoded : Buffer.from(encoded, 'utf8')
  if (__raw.length === 0 || __raw.length > __max_frame_bytes) throw new Error('invalid frame size')

  const __text = new TextDecoder('utf-8', { fatal: true }).decode(__raw)
  let __parsed: unknown
  try { __parsed = JSON.parse(__text) }
  catch { throw new Error('invalid frame json') }

  validate_frame(__parsed)
  if (JSON.stringify(__parsed) !== __text) throw new Error('non-canonical frame')
  return __parsed

}

/**
 * @description serialize an already valid frame to canonical compact JSON.
 * @param {a7mc_frame} frame protocol frame
 * @returns {Buffer} exact wire bytes before AK1
 */
export function a7mc_serialize_frame(frame: a7mc_frame): Buffer {

  validate_frame(frame)
  return Buffer.from(JSON.stringify(frame), 'utf8')

}

/**
 * @description encode a compact canonical array body.
 * @param {readonly unknown[]} body fixed operation body
 * @returns {string} body bytes as base64url
 */
export function a7mc_encode_body(body: readonly unknown[]): string {

  const __encoded = Buffer.from(JSON.stringify(body), 'utf8')
  if (__encoded.length > __max_body_bytes) throw new Error('body too large')
  return a7mc_b64url(__encoded)

}

/**
 * @description decode a compact canonical array body.
 * @param {string} encoded body bytes as base64url
 * @returns {unknown[]} parsed body
 */
export function a7mc_parse_body(encoded: string): unknown[] {

  const __raw  = decode_b64url(encoded)
  const __text = new TextDecoder('utf-8', { fatal: true }).decode(__raw)
  let __body: unknown
  try { __body = JSON.parse(__text) }
  catch { throw new Error('invalid body json') }
  if (!Array.isArray(__body) || JSON.stringify(__body) !== __text) throw new Error('non-canonical body')
  return __body

}

/**
 * @description length-prefix fields with an unsigned 32-bit big-endian byte count.
 * @param {readonly Buffer[]} fields raw fields
 * @returns {Buffer} concatenated LP fields
 */
export function a7mc_lp(fields: readonly Buffer[]): Buffer {

  return Buffer.concat(fields.flatMap((field) => [u32be(field.length), field]))

}

/**
 * @description build the locked A7MC transcript in exact A-K byte order.
 * @param {a7mc_transcript_input} input bound request metadata and frame
 * @returns {Buffer} canonical transcript bytes
 */
export function a7mc_transcript(input: a7mc_transcript_input): Buffer {

  if (input.host !== 'ext.luaegis.net' || input.method !== 'POST') throw new Error('invalid transport binding')
  validate_frame(input.frame)
  validate_path(input.frame[1], input.path)

  const __frame        = input.frame
  const __session      = __frame[6] ? uuid_bytes(__frame[6]) : Buffer.alloc(0)
  const __request_hash = __frame[7] ? decode_b64url(__frame[7], 32) : Buffer.alloc(0)
  const __kid          = __frame[10] ? Buffer.from(__frame[10], 'ascii') : Buffer.alloc(0)
  const __body         = decode_b64url(__frame[8])

  return a7mc_lp([
    __domain,
    u16be(1),
    Buffer.from(input.host, 'ascii'),
    Buffer.from(input.method, 'ascii'),
    Buffer.from(input.path, 'ascii'),
    Buffer.from(__frame[1], 'ascii'),
    Buffer.from(__frame[2], 'ascii'),
    u64be(parse_u64(__frame[3])),
    decode_b64url(__frame[4], 32),
    u64be(parse_u64(__frame[5])),
    __session,
    __request_hash,
    __kid,
    createHash('sha256').update(__body).digest(),
  ])

}

/**
 * @description hash a canonical client request transcript for response binding.
 * @param {a7mc_transcript_input} input client request metadata and frame
 * @returns {Buffer} SHA-256 request hash
 */
export function a7mc_request_hash(input: a7mc_transcript_input): Buffer {

  if (input.frame[2] !== 'c2s' || input.frame[7] !== '') throw new Error('client request required')
  return createHash('sha256').update(a7mc_transcript(input)).digest()

}

/**
 * @description derive one directional protocol key with the locked HKDF labels.
 * @param {Buffer} ikm license, pre-secret, or session secret bytes
 * @param {a7mc_op} op protocol operation
 * @param {a7mc_direction} direction transcript direction
 * @returns {Buffer} 32-byte HMAC key
 */
export function a7mc_derive_key(ikm: Buffer, op: a7mc_op, direction: a7mc_direction): Buffer {

  if (ikm.length === 0) throw new Error('empty key material')
  return Buffer.from(hkdfSync('sha256', ikm, __hkdf_salt, Buffer.from(`${op}/${direction}`, 'ascii'), 32))

}

/**
 * @description calculate the A7MC transcript HMAC.
 * @param {Buffer} key 32-byte directional key
 * @param {Buffer} transcript canonical transcript
 * @returns {Buffer} raw 32-byte HMAC
 */
export function a7mc_mac(key: Buffer, transcript: Buffer): Buffer {

  if (key.length !== 32) throw new Error('invalid HMAC key')
  return createHmac('sha256', key).update(transcript).digest()

}

/**
 * @description compare a supplied raw HMAC without timing-dependent content checks.
 * @param {Buffer} key 32-byte directional key
 * @param {Buffer} transcript canonical transcript
 * @param {Buffer} supplied supplied raw HMAC
 * @returns {boolean} true only on an exact match
 */
export function a7mc_verify_mac(key: Buffer, transcript: Buffer, supplied: Buffer): boolean {

  if (supplied.length !== 32) return false
  return timingSafeEqual(a7mc_mac(key, transcript), supplied)

}

/**
 * @description derive the pinned server key id from canonical Ed25519 SPKI DER.
 * @param {Buffer|KeyObject} key Ed25519 public or private key
 * @returns {string} base64url SHA-256 SPKI digest
 */
export function a7mc_server_kid(key: Buffer | KeyObject): string {

  const __public = public_key(key)
  validate_ed25519(__public)
  const __spki = __public.export({ format: 'der', type: 'spki' })
  return createHash('sha256').update(__spki).digest('base64url')

}

/**
 * @description sign an A7MC transcript using raw Ed25519.
 * @param {Buffer|KeyObject} key PKCS8 DER or imported private key
 * @param {Buffer} transcript canonical transcript
 * @returns {Buffer} raw 64-byte signature
 */
export function a7mc_server_sign(key: Buffer | KeyObject, transcript: Buffer): Buffer {

  const __private = private_key(key)
  validate_ed25519(__private)
  const __signature = sign(null, transcript, __private)
  if (__signature.length !== 64) throw new Error('invalid Ed25519 output')
  return __signature

}

/**
 * @description strictly verify a raw Ed25519 transcript signature.
 * @param {Buffer|KeyObject} key SPKI DER or imported public key
 * @param {Buffer} transcript canonical transcript
 * @param {Buffer} signature raw signature
 * @returns {boolean} verification result
 */
export function a7mc_server_verify(key: Buffer | KeyObject, transcript: Buffer, signature: Buffer): boolean {

  if (signature.length !== 64) return false
  try {
    const __public = public_key(key)
    validate_ed25519(__public)
    return verify(null, transcript, __public, signature)
  } catch {
    return false
  }

}

/**
 * @description strictly verify a low-S P-256 SHA-256 P1363 device proof.
 * @param {Buffer|KeyObject} key SPKI DER or imported public key
 * @param {Buffer} transcript canonical transcript
 * @param {Buffer} signature fixed-width r||s signature
 * @returns {boolean} verification result
 */
export function a7mc_device_verify(key: Buffer | KeyObject, transcript: Buffer, signature: Buffer): boolean {

  if (signature.length !== 64) return false
  const __r = bigint_bytes(signature.subarray(0, 32))
  const __s = bigint_bytes(signature.subarray(32))
  if (__r === 0n || __r >= __p256_order || __s === 0n || __s > __p256_half_order) return false

  try {
    const __public = public_key(key)
    validate_p256(__public)
    return verify('sha256', transcript, { key: __public, dsaEncoding: 'ieee-p1363' }, signature)
  } catch {
    return false
  }

}

/**
 * @description hash a signed lease tuple for the next refresh proof.
 * @param {Buffer} lease exact canonical lease bytes
 * @param {string} kid signing key id
 * @param {Buffer} signature raw Ed25519 signature
 * @returns {Buffer} SHA-256 prior-lease hash
 */
export function a7mc_prior_lease_hash(lease: Buffer, kid: string, signature: Buffer): Buffer {

  decode_b64url(kid, 32)
  if (signature.length !== 64) throw new Error('invalid lease signature')
  return createHash('sha256').update(a7mc_lp([lease, Buffer.from(kid, 'ascii'), signature])).digest()

}

/**
 * @description encode the locked 14-position lease body as exact compact UTF-8 JSON.
 * @param {a7mc_lease_input} input typed lease claims
 * @returns {Buffer} canonical lease bytes carried in start and refresh bodies
 */
export function a7mc_encode_lease(input: a7mc_lease_input): Buffer {

  if (!__build_pattern.test(input.build_id)) throw new Error('invalid lease build id')
  if (!__semver_pattern.test(input.min_client_version)) throw new Error('invalid lease minimum version')
  require_bytes(input.cipher_hash, 32, 'lease cipher hash')
  require_bytes(input.plain_hash,  32, 'lease plain hash')

  const __body: a7mc_lease_body = [
    1,
    'ext.luaegis.net',
    input.session_id,
    input.device_id,
    String(input.generation),
    input.release_id,
    input.build_id,
    a7mc_b64url(input.cipher_hash),
    a7mc_b64url(input.plain_hash),
    input.min_client_version,
    String(input.issued_at),
    String(input.not_before),
    String(input.expires_at),
    String(input.sequence),
  ]

  uuid_bytes(input.session_id)
  uuid_bytes(input.device_id)
  uuid_bytes(input.release_id)
  parse_u64(__body[4])
  parse_u64(__body[10])
  parse_u64(__body[11])
  parse_u64(__body[12])
  parse_u64(__body[13])
  if (input.not_before > input.issued_at || input.expires_at <= input.not_before) {
    throw new Error('invalid lease time range')
  }
  return Buffer.from(JSON.stringify(__body), 'utf8')

}

/**
 * @description build the exact typed LP transcript signed for an A7MC lease.
 * @param {a7mc_lease_input} input typed lease claims
 * @returns {Buffer} A7MC-LEASE-V1 transcript
 */
export function a7mc_lease_transcript(input: a7mc_lease_input): Buffer {

  a7mc_encode_lease(input)
  return a7mc_lp([
    __lease_domain,
    u16be(1),
    Buffer.from('ext.luaegis.net', 'ascii'),
    uuid_bytes(input.session_id),
    uuid_bytes(input.device_id),
    u64be(input.generation),
    uuid_bytes(input.release_id),
    Buffer.from(input.build_id, 'utf8'),
    input.cipher_hash,
    input.plain_hash,
    Buffer.from(input.min_client_version, 'ascii'),
    u64be(input.issued_at),
    u64be(input.not_before),
    u64be(input.expires_at),
    u64be(input.sequence),
  ])

}

/**
 * @description validate canonical Rust-compatible SemVer for v3 auth and v2 leases.
 * @param {string} value exact version string including optional prerelease and build metadata
 * @returns {void} throws for noncanonical versions or unsigned 64-bit component overflow
 */
export function a7mc_validate_v3_version(value: string): void {

  const __version = typeof value === 'string' ? __v3_semver_pattern.exec(value) : null
  if (!__version || __version[0] !== value) throw new Error('invalid lease minimum version')
  for (const __part of __version.slice(1, 4)) parse_u64(__part)

}

/**
 * @description encode the purpose-bound 17-position lease without changing v1 claims.
 * @param {a7mc_lease_v2_input} input auth release claims with the client identity
 * @returns {Buffer} canonical A7MC lease v2 JSON bytes
 */
export function a7mc_encode_lease_v2(input: a7mc_lease_v2_input): Buffer {

  if (input.purpose !== 'runtime' && input.purpose !== 'bootstrapper') throw new Error('invalid lease purpose')
  for (const __id of [input.session_id, input.device_id, input.release_id, input.client_release_id]) {
    if (typeof __id !== 'string' || __uuid_pattern.exec(__id)?.[0] !== __id || __id[14] !== '4') {
      throw new Error('invalid lease uuid v4')
    }
  }
  for (const __build of [input.build_id, input.client_build_id]) {
    if (typeof __build !== 'string' || __build_pattern.exec(__build)?.[0] !== __build) {
      throw new Error('invalid lease build id')
    }
  }
  a7mc_validate_v3_version(input.min_client_version)
  if (!Buffer.isBuffer(input.cipher_hash) || !Buffer.isBuffer(input.plain_hash)) throw new Error('invalid lease hash bytes')
  require_bytes(input.cipher_hash, 32, 'lease binding hash')
  require_bytes(input.plain_hash, input.purpose === 'runtime' ? 32 : 0, 'lease plain hash')

  for (const __value of [input.generation, input.issued_at, input.not_before, input.expires_at, input.sequence]) {
    if (typeof __value !== 'bigint') throw new Error('invalid lease u64')
    parse_u64(String(__value))
  }
  if (input.generation === 0n || input.sequence === 0n) throw new Error('invalid lease generation or sequence')
  if (input.issued_at > input.not_before || input.not_before >= input.expires_at || input.expires_at - input.issued_at > 90n) {
    throw new Error('invalid lease time range')
  }

  const __body: a7mc_lease_v2_body = [
    2,
    'ext.luaegis.net',
    input.session_id,
    input.device_id,
    String(input.generation),
    input.release_id,
    input.build_id,
    a7mc_b64url(input.cipher_hash),
    a7mc_b64url(input.plain_hash),
    input.min_client_version,
    String(input.issued_at),
    String(input.not_before),
    String(input.expires_at),
    String(input.sequence),
    input.purpose,
    input.client_release_id,
    input.client_build_id,
  ]
  return Buffer.from(JSON.stringify(__body), 'utf8')

}

/**
 * @description build the signed v2 lease transcript with auth and client identities.
 * @param {a7mc_lease_v2_input} input purpose-bound lease claims
 * @returns {Buffer} A7MC-LEASE-V2 typed LP transcript
 */
export function a7mc_lease_v2_transcript(input: a7mc_lease_v2_input): Buffer {

  a7mc_encode_lease_v2(input)
  return a7mc_lp([
    __lease_v2_domain,
    u16be(2),
    Buffer.from('ext.luaegis.net', 'ascii'),
    uuid_bytes(input.session_id),
    uuid_bytes(input.device_id),
    u64be(input.generation),
    uuid_bytes(input.release_id),
    Buffer.from(input.build_id, 'utf8'),
    input.cipher_hash,
    input.plain_hash,
    Buffer.from(input.min_client_version, 'utf8'),
    u64be(input.issued_at),
    u64be(input.not_before),
    u64be(input.expires_at),
    u64be(input.sequence),
    Buffer.from(input.purpose, 'utf8'),
    uuid_bytes(input.client_release_id),
    Buffer.from(input.client_build_id, 'utf8'),
  ])

}

/**
 * @description expose strict UUID conversion for wrap and storage bindings.
 * @param {string} value lowercase canonical UUID
 * @returns {Buffer} raw 16 bytes
 */
export function a7mc_uuid_bytes(value: string): Buffer {

  return uuid_bytes(value)

}

/**
 * @description encode an unsigned 64-bit integer for wrap bindings.
 * @param {bigint} value unsigned value
 * @returns {Buffer} eight big-endian bytes
 */
export function a7mc_u64be(value: bigint): Buffer {

  if (value < 0n || value > __max_u64) throw new Error('invalid u64')
  return u64be(value)

}
