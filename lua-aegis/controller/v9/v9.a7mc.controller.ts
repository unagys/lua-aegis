import {
  createECDH,
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
}                                            from 'node:crypto'
import { NextRequest, NextResponse }         from 'next/server'
import type {
  a7mc_device_row,
  a7mc_release_row,
  a7mc_session_row,
  a7mc_v3_session_row,
  a7mc_v3_release_row,
  a7mc_v3_transition_row,
}                                            from '@/models/db'
import type {
  a7mc_device_state,
  a7mc_error_code,
}                                            from '@/models'
import { get_client_ip }                     from '@core/security/requestGuard'
import { a7mc_get_config }                   from '@core/auth/a7mc_config'
import {
  a7mc_parse_init_body,
  a7mc_parse_init_v3_body,
  a7mc_parse_refresh_body,
  a7mc_parse_refresh_v3_body,
  a7mc_parse_start_body,
  a7mc_parse_start_v3_body,
  a7mc_version_allowed,
  a7mc_v3_version_allowed,
}                                            from '@core/auth/a7mc_contract'
import {
  a7mc_open_request,
  a7mc_seal_error,
  a7mc_seal_response,
  a7mc_wire_response,
  type a7mc_opened_request as a7mc_http_request,
}                                            from '@core/auth/a7mc_http'
import { a7mc_get_keys, type a7mc_keys }     from '@core/auth/a7mc_keys'
import * as a7mc_dal                         from '@core/database/dal/a7mc'
import * as a7mc_v3_dal                      from '@core/database/dal/a7mc_v3'
import * as a7mc_profile                     from '@core/auth/a7mc_profile'
import * as update_contract from '@core/auth/a7mc_update_contract'
import * as update_lease from '@core/crypto/a7mc_update_lease'
import * as update_delivery from '@core/database/dal/a7mc_update_delivery'
import * as update_config from '@core/auth/a7mc_update_config'
import {
  a7mc_b64url,
  a7mc_device_verify,
  a7mc_encode_lease,
  a7mc_encode_lease_v2,
  a7mc_lease_transcript,
  a7mc_lease_v2_transcript,
  a7mc_parse_body,
  a7mc_prior_lease_hash,
  a7mc_server_sign,
}                                            from '@core/crypto/a7mc_protocol'
import { a7mc_open, a7mc_seal }              from '@core/crypto/a7mc_seal'
import { a7mc_wrap_material, a7mc_wrap_session } from '@core/crypto/a7mc_wrap'
import {
  a7mc_limit,
  a7mc_limit_buckets,
  a7mc_replay_begin,
  a7mc_store_receipt,
}                                            from '@core/security/a7mc_redis'

const __license_pattern = /^[A-Za-z0-9]{32}$/
const __uuid_pattern    = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __lease_s         = 90
const __pre_session_s   = 30
const __refresh_s       = '30'

class __v3_denial extends Error {
  constructor(readonly code: a7mc_error_code) {

    super(code)

  }
}

interface __device_result {
  state           : a7mc_device_state
  device          : a7mc_device_row | null
  sign_thumbprint : Buffer
  wrap_thumbprint : Buffer
  public_sign_thumb: string
  public_wrap_thumb: string
}

function decode_bytea(value: string): Buffer {

  return a7mc_dal.a7mc_decode_bytea(value)

}

function hash(value: Buffer): Buffer {

  return createHash('sha256').update(value).digest()

}

function equal(left: Buffer, right: Buffer): boolean {

  return left.length === right.length && timingSafeEqual(left, right)

}

function date_at(epoch_s: bigint | number): string {

  return new Date(Number(epoch_s) * 1000).toISOString()

}

function status_code(decision: string): a7mc_error_code {

  const __mapping: Record<string, a7mc_error_code> = {
    auth_denied          : 'AUTH_DENIED',
    session_expired      : 'SESSION_EXPIRED',
    entitlement_banned   : 'ENTITLEMENT_BANNED',
    entitlement_frozen   : 'ENTITLEMENT_FROZEN',
    entitlement_expired  : 'ENTITLEMENT_EXPIRED',
    device_revoked       : 'DEVICE_REVOKED',
    device_mismatch      : 'DEVICE_MISMATCH',
    device_already_bound : 'DEVICE_ALREADY_BOUND',
    script_disabled      : 'SCRIPT_DISABLED',
    release_revoked      : 'RELEASE_REVOKED',
    sequence_conflict    : 'SEQUENCE_CONFLICT',
    replayed_request     : 'REPLAYED_REQUEST',
    client_outdated      : 'CLIENT_OUTDATED',
  }
  return __mapping[decision] ?? 'AUTH_UNAVAILABLE'

}

function entitlement_code(entitlement: a7mc_dal.a7mc_entitlement): a7mc_error_code | null {

  const __now = Math.floor(Date.now() / 1000)
  if (entitlement.script.status !== 'active') return 'SCRIPT_DISABLED'
  if (entitlement.user) {
    if (entitlement.user.status === 'banned') return 'ENTITLEMENT_BANNED'
    if (entitlement.user.frozen_at != null) return 'ENTITLEMENT_FROZEN'
    if (entitlement.user.key_expire != null && entitlement.user.key_expire <= __now) return 'ENTITLEMENT_EXPIRED'
  }
  if (entitlement.unused?.key_expire != null && entitlement.unused.key_expire <= __now) {
    return 'ENTITLEMENT_EXPIRED'
  }
  return null

}

function authorization(req: NextRequest): string | null {

  const __value = req.headers.get('authorization')
  if (!__value || __value.includes(',')) return null
  const __match = /^A7MC1 ([A-Za-z0-9]{32})$/.exec(__value)
  return __match?.[1] ?? null

}

function response_from_receipt(row: Omit<a7mc_session_row, 'release_id'>, op: 'init' | 'start' | 'refresh'): NextResponse | null {

  if (row.receipt_op !== op || !row.receipt_response_bytes || row.receipt_http_status === null
      || !row.receipt_expires_at || Date.parse(row.receipt_expires_at) <= Date.now()) return null
  if (op === 'init' && row.state !== 'initialized') return null
  if (op === 'start' && (row.state !== 'active' || row.last_sequence !== 1 || Date.parse(row.lease_expires_at) <= Date.now())) return null
  if (op === 'refresh' && (row.state !== 'active' || Date.parse(row.lease_expires_at) <= Date.now())) return null
  const __wire = decode_bytea(row.receipt_response_bytes)
  if (__wire.length === 0 || __wire.length > 64 * 1024) return null
  return a7mc_wire_response(__wire, row.receipt_http_status)

}

function empty(status: number): NextResponse {

  return new NextResponse(null, { status, headers: { 'Cache-Control': 'no-store' } })

}

function sealed_error(input: {
  code          : a7mc_error_code
  request       : a7mc_http_request
  path          : string
  session_id    : string
  ikm           : Buffer
  outer_key     : string
  keys          : a7mc_keys
  retry_after_ms?: number
}): NextResponse {

  const __sealed = a7mc_seal_error({
    code          : input.code,
    op            : input.request.frame[1],
    path          : input.path,
    session_id    : input.session_id,
    sequence      : BigInt(input.request.frame[5]),
    request_hash  : input.request.request_hash,
    ikm           : input.ikm,
    outer_key     : input.outer_key,
    keys          : input.keys,
    retry_after_ms: input.retry_after_ms,
  })
  return a7mc_wire_response(__sealed.wire, __sealed.status)

}

function open_secret(keys: a7mc_keys, row: Omit<a7mc_session_row, 'release_id'>, kind: 'pre' | 'session' | 'license'): Buffer {

  if (kind === 'pre') {
    return a7mc_open(keys.root_kek, {
      ciphertext: decode_bytea(row.sealed_pre_secret),
      iv        : decode_bytea(row.sealed_pre_secret_iv),
      tag       : decode_bytea(row.sealed_pre_secret_tag),
    }, `a7mc:session:${row.id}:pre`)
  }
  if (kind === 'license') {
    return a7mc_open(keys.root_kek, {
      ciphertext: decode_bytea(row.sealed_license),
      iv        : decode_bytea(row.sealed_license_iv),
      tag       : decode_bytea(row.sealed_license_tag),
    }, `a7mc:session:${row.id}:license`)
  }
  if (!row.sealed_session_secret || !row.sealed_session_iv || !row.sealed_session_tag) {
    throw new Error('missing active session secret')
  }
  return a7mc_open(keys.root_kek, {
    ciphertext: decode_bytea(row.sealed_session_secret),
    iv        : decode_bytea(row.sealed_session_iv),
    tag       : decode_bytea(row.sealed_session_tag),
  }, `a7mc:session:${row.id}:session`)

}

async function device_result(
  entitlement: a7mc_dal.a7mc_entitlement,
  sign_spki  : Buffer,
  wrap_spki  : Buffer,
): Promise<__device_result> {

  const __sign_thumb = hash(sign_spki)
  const __wrap_thumb = hash(wrap_spki)
  if (!entitlement.user) {
    return {
      state            : 'new',
      device           : null,
      sign_thumbprint  : __sign_thumb,
      wrap_thumbprint  : __wrap_thumb,
      public_sign_thumb: '',
      public_wrap_thumb: '',
    }
  }

  const __devices = await a7mc_dal.a7mc_devices_live(entitlement.user.id, entitlement.script.id)
  if (__devices.length === 0) {
    return {
      state            : 'new',
      device           : null,
      sign_thumbprint  : __sign_thumb,
      wrap_thumbprint  : __wrap_thumb,
      public_sign_thumb: '',
      public_wrap_thumb: '',
    }
  }
  if (__devices.length !== 1) throw new Error('DEVICE_MISMATCH')

  const __device      = __devices[0]
  const __stored_sign = decode_bytea(__device.sign_thumbprint)
  const __stored_wrap = decode_bytea(__device.wrap_thumbprint)
  const __sign_match  = equal(__stored_sign, __sign_thumb) && equal(decode_bytea(__device.sign_spki), sign_spki)
  const __wrap_match  = equal(__stored_wrap, __wrap_thumb) && equal(decode_bytea(__device.wrap_spki), wrap_spki)
  if (!__sign_match || !__wrap_match) {
    throw new Error(__sign_match !== __wrap_match ? 'DEVICE_MISMATCH' : 'DEVICE_ALREADY_BOUND')
  }
  return {
    state            : 'known',
    device           : __device,
    sign_thumbprint  : __sign_thumb,
    wrap_thumbprint  : __wrap_thumb,
    public_sign_thumb: a7mc_b64url(__stored_sign),
    public_wrap_thumb: a7mc_b64url(__stored_wrap),
  }

}

async function replay_response(
  op          : 'init' | 'start' | 'refresh',
  nonce       : string,
  request_hash: Buffer,
): Promise<{ state: 'new' } | { state: 'response'; response: NextResponse } | { state: 'pending' | 'replay' | 'unavailable' }> {

  const __replay = await a7mc_replay_begin(op, nonce, request_hash)
  if (__replay.kind === 'retry' || __replay.kind === 'new' || __replay.kind === 'pending') {
    const __row      = await a7mc_dal.a7mc_session_by_receipt(op, request_hash)
    const __response = __row ? response_from_receipt(__row, op) : null
    if (__response) {
      await a7mc_store_receipt(request_hash, decode_bytea(__row!.receipt_response_bytes!))
      return { state: 'response', response: __response }
    }
    if (__replay.kind === 'new') return { state: 'new' }
  }
  const __state = __replay.kind === 'pending'
    ? 'pending'
    : __replay.kind === 'retry'
      ? 'unavailable'
      : __replay.kind
  return { state: __state }

}

function private_scalar(): Buffer {

  for (let __attempt = 0; __attempt < 64; __attempt++) {
    const __candidate = randomBytes(32)
    try {
      const __ecdh = createECDH('prime256v1')
      __ecdh.setPrivateKey(__candidate)
      return __candidate
    } catch {
      __candidate.fill(0)
    }
  }
  throw new Error('failed to generate P-256 scalar')

}

function signed_lease(input: {
  row          : a7mc_session_row
  release      : a7mc_release_row
  device_id    : string
  generation   : bigint
  sequence     : bigint
  issued_at    : bigint
  expires_at   : bigint
  keys         : a7mc_keys
}): { lease: Buffer; signature: Buffer; hash: Buffer } {

  const __lease_input = {
    session_id       : input.row.id,
    device_id        : input.device_id,
    generation       : input.generation,
    release_id       : input.release.id,
    build_id         : input.release.build_id,
    cipher_hash      : decode_bytea(input.release.cipher_hash),
    plain_hash       : decode_bytea(input.release.plain_hash),
    min_client_version: input.release.min_client_version,
    issued_at        : input.issued_at,
    not_before       : input.issued_at,
    expires_at       : input.expires_at,
    sequence         : input.sequence,
  }
  const __lease     = a7mc_encode_lease(__lease_input)
  const __signature = a7mc_server_sign(input.keys.signing_private, a7mc_lease_transcript(__lease_input))
  return {
    lease    : __lease,
    signature: __signature,
    hash     : a7mc_prior_lease_hash(__lease, input.keys.signing_kid, __signature),
  }

}

async function operation_limit(
  req       : NextRequest,
  op        : 'init' | 'start' | 'refresh' | update_contract.a7mc_update_request['op'],
  identifiers: { license?: string; session_id?: string; device_id?: string },
): Promise<{ ok: true } | { ok: false; code: 'RATE_LIMITED' | 'AUTH_UNAVAILABLE'; retry_after_ms: number }> {

  try {
    const __result = await a7mc_limit(a7mc_limit_buckets(op, { ip: get_client_ip(req), ...identifiers }))
    if (__result.ok) return { ok: true }
    return {
      ok            : false,
      code          : __result.unavailable ? 'AUTH_UNAVAILABLE' : 'RATE_LIMITED',
      retry_after_ms: __result.retry_after_ms,
    }
  } catch {
    return { ok: false, code: 'AUTH_UNAVAILABLE', retry_after_ms: 1_000 }
  }

}

/**
 * @description POST-only A7MC init branch on the existing v9 init path.
 * @param {NextRequest} req external desktop request
 * @returns {Promise<NextResponse>} signed AK1 protocol response
 */
export async function handle_a7mc_init(req: NextRequest): Promise<NextResponse> {

  const __path    = '/api/v9/auth/init'
  const __license = authorization(req)
  if (!__license || !__license_pattern.test(__license)) return empty(401)

  let __keys: a7mc_keys
  let __request: a7mc_http_request
  try {
    __keys    = await a7mc_get_keys()
    __request = await a7mc_open_request(req, __license, Buffer.from(__license, 'utf8'), 'init', __path, null)
    if (!__request.session_matches || __request.frame[5] !== '0') throw new Error('invalid init sequence')
  } catch {
    return empty(401)
  }

  const __session_id = randomUUID()
  let __body: ReturnType<typeof a7mc_parse_init_body>
  try {
    if (a7mc_parse_body(__request.frame[8])[0] === 3) {
      return handle_init_v3(req, __license, __keys, __request, __session_id)
    }
    __body = a7mc_parse_init_body(__request.frame[8])
  } catch {
    return sealed_error({ code: 'BAD_REQUEST', request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __script_id = __body.body[3]
  try {
    if (!a7mc_get_config().scripts.has(__script_id)) throw new Error('script denied')
  } catch {
    return sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __limit = await operation_limit(req, 'init', { license: __license })
  if (!__limit.ok) {
    return sealed_error({ code: __limit.code, retry_after_ms: __limit.retry_after_ms, request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __replay = await replay_response('init', __request.frame[4], __request.request_hash)
  if (__replay.state === 'response') return __replay.response
  if (__replay.state !== 'new') {
    const __code = __replay.state === 'replay' ? 'REPLAYED_REQUEST' : 'AUTH_UNAVAILABLE'
    return sealed_error({ code: __code, request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __entitlement = await a7mc_dal.a7mc_entitlement_by_license(__script_id, __license).catch(() => null)
  if (!__entitlement) {
    return sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }
  const __entitlement_code = entitlement_code(__entitlement)
  if (__entitlement_code) {
    return sealed_error({ code: __entitlement_code, request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __cipher_hash = Buffer.from(__body.body[6], 'base64url')
  const __release = await a7mc_dal.a7mc_release_active(__script_id, __body.body[5], __cipher_hash).catch(() => null)
  if (!__release) {
    return sealed_error({ code: 'RELEASE_REVOKED', request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }
  if (!a7mc_version_allowed(__body.body[4], __release.min_client_version)) {
    return sealed_error({ code: 'CLIENT_OUTDATED', request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  let __device: __device_result
  try {
    __device = await device_result(__entitlement, __body.sign_spki, __body.wrap_spki)
  } catch (__error) {
    const __code = (__error as Error).message === 'DEVICE_ALREADY_BOUND' ? 'DEVICE_ALREADY_BOUND' : 'DEVICE_MISMATCH'
    return sealed_error({ code: __code, request: __request, path: __path, session_id: __session_id, ikm: Buffer.from(__license), outer_key: __license, keys: __keys })
  }

  const __now          = BigInt(Math.floor(Date.now() / 1000))
  const __expires      = __now + BigInt(__pre_session_s)
  const __challenge    = randomBytes(32)
  const __pre_secret   = randomBytes(32)
  const __license_raw  = Buffer.from(__license, 'utf8')
  const __sealed_pre   = a7mc_seal(__keys.root_kek, __pre_secret, `a7mc:session:${__session_id}:pre`)
  const __sealed_key   = a7mc_seal(__keys.root_kek, __license_raw, `a7mc:session:${__session_id}:license`)
  const __response_body = [
    1,
    __session_id,
    a7mc_b64url(__challenge),
    a7mc_b64url(__pre_secret),
    String(__expires),
    String(__now),
    __device.state,
    __device.public_sign_thumb,
    __device.public_wrap_thumb,
    'claimed',
    __release.id,
    __release.build_id,
    a7mc_b64url(decode_bytea(__release.cipher_hash)),
    __release.min_client_version,
  ] as const
  const __wire = a7mc_seal_response({
    op          : 'init',
    path        : __path,
    session_id  : __session_id,
    sequence    : 0n,
    request_hash: __request.request_hash,
    body        : __response_body,
    ikm         : __license_raw,
    outer_key   : __license,
    keys        : __keys,
    timestamp   : __now,
  })

  try {
    const __transition = await a7mc_dal.a7mc_init_session({
      session_id           : __session_id,
      user_id              : __entitlement.user?.id ?? null,
      project_id           : __entitlement.project.id,
      script_id            : __script_id,
      release_id           : __release.id,
      entitlement_source   : __entitlement.source,
      license              : __license,
      challenge            : __challenge,
      sealed_pre_secret    : __sealed_pre.ciphertext,
      sealed_pre_secret_iv : __sealed_pre.iv,
      sealed_pre_secret_tag: __sealed_pre.tag,
      sealed_license       : __sealed_key.ciphertext,
      sealed_license_iv    : __sealed_key.iv,
      sealed_license_tag   : __sealed_key.tag,
      claimed_sign_spki    : __body.sign_spki,
      claimed_wrap_spki    : __body.wrap_spki,
      client_version       : __body.body[4],
      build_id             : __body.body[5],
      cipher_hash          : __cipher_hash,
      expires_at           : date_at(__expires),
      receipt_request_hash : __request.request_hash,
      receipt_response     : __wire,
      receipt_status       : 200,
      receipt_expires_at   : date_at(__expires),
    })
    if (!__transition || __transition.decision !== 'allow') {
      return sealed_error({ code: status_code(__transition?.decision ?? ''), request: __request, path: __path, session_id: __session_id, ikm: __license_raw, outer_key: __license, keys: __keys })
    }
  } catch {
    return sealed_error({ code: 'AUTH_UNAVAILABLE', request: __request, path: __path, session_id: __session_id, ikm: __license_raw, outer_key: __license, keys: __keys })
  } finally {
    __pre_secret.fill(0)
    __license_raw.fill(0)
  }

  await a7mc_store_receipt(__request.request_hash, __wire)
  return a7mc_wire_response(__wire, 200)

}

async function start_device(
  row             : Omit<a7mc_session_row, 'release_id'>,
  sign_spki       : Buffer,
  wrap_spki       : Buffer,
): Promise<{ id: string; generation: bigint; sign_thumbprint: Buffer; wrap_thumbprint: Buffer }> {

  const __sign_thumb = hash(sign_spki)
  const __wrap_thumb = hash(wrap_spki)
  if (!row.user_id) {
    return { id: randomUUID(), generation: 1n, sign_thumbprint: __sign_thumb, wrap_thumbprint: __wrap_thumb }
  }
  const __devices = await a7mc_dal.a7mc_devices_live(row.user_id, row.script_id)
  if (__devices.length > 1) throw new Error('DEVICE_MISMATCH')
  if (__devices.length === 0) {
    const __generation = await a7mc_dal.a7mc_device_generation(row.user_id, row.script_id)
    return { id: randomUUID(), generation: BigInt(__generation), sign_thumbprint: __sign_thumb, wrap_thumbprint: __wrap_thumb }
  }

  const __device      = __devices[0]
  const __stored_sign = decode_bytea(__device.sign_thumbprint)
  const __stored_wrap = decode_bytea(__device.wrap_thumbprint)
  const __sign_match  = equal(__stored_sign, __sign_thumb) && equal(decode_bytea(__device.sign_spki), sign_spki)
  const __wrap_match  = equal(__stored_wrap, __wrap_thumb) && equal(decode_bytea(__device.wrap_spki), wrap_spki)
  if (!__sign_match || !__wrap_match) {
    throw new Error(__sign_match !== __wrap_match ? 'DEVICE_MISMATCH' : 'DEVICE_ALREADY_BOUND')
  }
  return {
    id               : __device.id,
    generation       : BigInt(__device.generation),
    sign_thumbprint  : __stored_sign,
    wrap_thumbprint  : __stored_wrap,
  }

}

/**
 * @description POST-only A7MC activation branch on the existing v9 start path.
 * @param {NextRequest} req external desktop request
 * @param {string} session_id canonical path session UUID
 * @returns {Promise<NextResponse>} signed manifest, device wrap, and lease
 */
export async function handle_a7mc_start(req: NextRequest, session_id: string): Promise<NextResponse> {

  if (!__uuid_pattern.test(session_id)) return empty(404)
  const __path = `/api/v9/auth/start/${session_id}`
  const __row  = await a7mc_dal.a7mc_session_by_id(session_id).catch(() => null)
  if (!__row) return empty(401)
  if ('auth_body_version' in __row && __row.auth_body_version === 3) {
    return handle_session_v3(req, __row as unknown as a7mc_v3_session_row, 'start')
  }

  let __keys       : a7mc_keys
  let __pre_secret : Buffer
  let __license_raw: Buffer
  try {
    __keys        = await a7mc_get_keys()
    __pre_secret  = open_secret(__keys, __row, 'pre')
    __license_raw = open_secret(__keys, __row, 'license')
  } catch {
    return empty(401)
  }
  const __outer_key = a7mc_b64url(__pre_secret)
  let __request: a7mc_http_request
  try {
    __request = await a7mc_open_request(req, __outer_key, __pre_secret, 'start', __path, session_id)
    if (__request.frame[5] !== '1') throw new Error('invalid start sequence')
  } catch {
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return empty(401)
  }

  if (!__request.session_matches) {
    const __response = sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  const __existing = response_from_receipt(__row, 'start')
  if (__row.state === 'active') {
    const __same = __row.receipt_request_hash
      ? equal(decode_bytea(__row.receipt_request_hash), __request.request_hash)
      : false
    if (__same && __existing && __row.last_sequence === 1 && Date.parse(__row.lease_expires_at) > Date.now()) {
      await a7mc_store_receipt(__request.request_hash, decode_bytea(__row.receipt_response_bytes!))
      __pre_secret.fill(0)
      __license_raw.fill(0)
      return __existing
    }
    const __code = Date.parse(__row.lease_expires_at) <= Date.now() ? 'SESSION_EXPIRED' : 'SEQUENCE_CONFLICT'
    const __response = sealed_error({ code: __code, request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }
  if (__row.state !== 'initialized' || Date.parse(__row.lease_expires_at) <= Date.now()) {
    const __response = sealed_error({ code: 'SESSION_EXPIRED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  let __body: ReturnType<typeof a7mc_parse_start_body>
  try {
    __body = a7mc_parse_start_body(__request.frame[8])
  } catch {
    const __response = sealed_error({ code: 'BAD_REQUEST', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }
  const __proof = Buffer.from(__request.frame[12], 'base64url')
  if (!a7mc_device_verify(__body.sign_spki, __request.transcript, __proof)) {
    const __response = sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  const __challenge = Buffer.from(__body.body[1], 'base64url')
  const __row_challenge = decode_bytea(__row.challenge)
  const __body_cipher = Buffer.from(__body.body[6], 'base64url')
  if (!equal(__challenge, __row_challenge)
      || !equal(__body.sign_spki, decode_bytea(__row.claimed_sign_spki))
      || !equal(__body.wrap_spki, decode_bytea(__row.claimed_wrap_spki))
      || __body.body[4] !== __row.client_version
      || __body.body[5] !== __row.build_id
      || !equal(__body_cipher, decode_bytea(__row.cipher_hash))) {
    const __response = sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  const __limit = await operation_limit(req, 'start', { session_id })
  if (!__limit.ok) {
    const __response = sealed_error({ code: __limit.code, retry_after_ms: __limit.retry_after_ms, request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }
  const __replay = await replay_response('start', __request.frame[4], __request.request_hash)
  if (__replay.state === 'response') {
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __replay.response
  }
  if (__replay.state !== 'new') {
    const __code = __replay.state === 'replay' ? 'REPLAYED_REQUEST' : 'AUTH_UNAVAILABLE'
    const __response = sealed_error({ code: __code, request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  const __release = await a7mc_dal.a7mc_release_active(__row.script_id, __row.build_id, decode_bytea(__row.cipher_hash)).catch(() => null)
  if (!__release) {
    const __response = sealed_error({ code: 'RELEASE_REVOKED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }
  if (!a7mc_version_allowed(__row.client_version, __release.min_client_version)) {
    const __response = sealed_error({ code: 'CLIENT_OUTDATED', request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  let __device: Awaited<ReturnType<typeof start_device>>
  try {
    __device = await start_device(__row, __body.sign_spki, __body.wrap_spki)
  } catch (__error) {
    const __code = (__error as Error).message === 'DEVICE_ALREADY_BOUND' ? 'DEVICE_ALREADY_BOUND' : 'DEVICE_MISMATCH'
    const __response = sealed_error({ code: __code, request: __request, path: __path, session_id, ikm: __pre_secret, outer_key: __outer_key, keys: __keys })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    return __response
  }

  const __now        = BigInt(Math.floor(Date.now() / 1000))
  const __expires    = __now + BigInt(__lease_s)
  const __sequence   = 1n
  const __session_secret = randomBytes(32)
  const __sealed_session = a7mc_seal(__keys.root_kek, __session_secret, `a7mc:session:${session_id}:session`)
  let __release_dek: Buffer
  try {
    __release_dek = a7mc_open(__keys.root_kek, {
      ciphertext: decode_bytea(__release.sealed_dek),
      iv        : decode_bytea(__release.sealed_dek_iv),
      tag       : decode_bytea(__release.sealed_dek_tag),
    }, `a7mc:release:${__release.id}:dek`)
  } catch {
    __pre_secret.fill(0)
    __license_raw.fill(0)
    __session_secret.fill(0)
    return empty(503)
  }

  const __lease = signed_lease({
    row       : __row,
    release   : __release,
    device_id : __device.id,
    generation: __device.generation,
    sequence  : __sequence,
    issued_at : __now,
    expires_at: __expires,
    keys      : __keys,
  })
  const __ephemeral_private = private_scalar()
  const __wrap = a7mc_wrap_material({
    session_id       : session_id,
    device_id        : __device.id,
    generation       : __device.generation,
    release_id       : __release.id,
    build_id         : __release.build_id,
    cipher_hash      : decode_bytea(__release.cipher_hash),
    plain_hash       : decode_bytea(__release.plain_hash),
    request_hash     : __request.request_hash,
    session_secret   : __session_secret,
    release_dek      : __release_dek,
    device_wrap_spki : __body.wrap_spki,
    lease_sequence   : __sequence,
    ephemeral_private: __ephemeral_private,
    salt             : randomBytes(32),
    iv               : randomBytes(12),
  })
  __ephemeral_private.fill(0)

  const __manifest = Buffer.from(JSON.stringify([
    1,
    __release.id,
    __release.build_id,
    'aes-256-gcm',
    a7mc_b64url(decode_bytea(__release.core_nonce)),
    a7mc_b64url(decode_bytea(__release.core_tag)),
    a7mc_b64url(decode_bytea(__release.cipher_hash)),
    a7mc_b64url(decode_bytea(__release.plain_hash)),
    __release.min_client_version,
  ]), 'utf8')
  const __response_body = [
    1,
    __device.id,
    'claimed',
    String(__device.generation),
    a7mc_b64url(__manifest),
    'p256-hkdf-sha256-aes256gcm-v1',
    a7mc_b64url(__wrap.ephemeral_public),
    a7mc_b64url(__wrap.salt),
    a7mc_b64url(__wrap.iv),
    a7mc_b64url(__wrap.ciphertext),
    a7mc_b64url(__wrap.tag),
    a7mc_b64url(__lease.lease),
    __keys.signing_kid,
    a7mc_b64url(__lease.signature),
    String(__now),
    __refresh_s,
  ] as const
  const __wire = a7mc_seal_response({
    op          : 'start',
    path        : __path,
    session_id,
    sequence    : __sequence,
    request_hash: __request.request_hash,
    body        : __response_body,
    ikm         : __pre_secret,
    outer_key   : __outer_key,
    keys        : __keys,
    timestamp   : __now,
  })

  let __transition: Awaited<ReturnType<typeof a7mc_dal.a7mc_activate_session>>
  try {
    __transition = await a7mc_dal.a7mc_activate_session({
      session_id            : session_id,
      device_id             : __device.id,
      license               : __license_raw.toString('utf8'),
      generation            : String(__device.generation),
      sign_spki             : __body.sign_spki,
      wrap_spki             : __body.wrap_spki,
      sign_thumbprint       : __device.sign_thumbprint,
      wrap_thumbprint       : __device.wrap_thumbprint,
      sealed_session_secret : __sealed_session.ciphertext,
      sealed_session_iv     : __sealed_session.iv,
      sealed_session_tag    : __sealed_session.tag,
      lease_hash            : __lease.hash,
      lease_expires_at      : date_at(__expires),
      request_hash          : __request.request_hash,
      response_bytes        : __wire,
      response_status       : 200,
      receipt_expires_at    : date_at(__expires),
    })
  } catch {
    __transition = null
  }
  if (!__transition || __transition.decision !== 'allow') {
    const __response = sealed_error({
      code      : status_code(__transition?.decision ?? ''),
      request   : __request,
      path      : __path,
      session_id,
      ikm       : __pre_secret,
      outer_key : __outer_key,
      keys      : __keys,
    })
    __pre_secret.fill(0)
    __license_raw.fill(0)
    __session_secret.fill(0)
    __release_dek.fill(0)
    return __response
  }

  __pre_secret.fill(0)
  __license_raw.fill(0)
  __session_secret.fill(0)
  __release_dek.fill(0)
  await a7mc_store_receipt(__request.request_hash, __wire)
  return a7mc_wire_response(__wire, 200)

}

/**
 * @description POST-only A7MC refresh branch on the existing v9 heartbeat path.
 * @param {NextRequest} req external desktop request
 * @returns {Promise<NextResponse>} signed short lease refresh
 */
export async function handle_a7mc_refresh(req: NextRequest): Promise<NextResponse> {

  const __path       = '/api/v9/heartbeat'
  const __session_id = req.headers.get('x-a7mc-session')
  if (!__session_id || __session_id.includes(',') || !__uuid_pattern.test(__session_id)) return empty(404)
  const __row = await a7mc_dal.a7mc_session_by_id(__session_id).catch(() => null)
  if (!__row) return empty(401)
  if ('auth_body_version' in __row && __row.auth_body_version === 3) {
    return handle_session_v3(req, __row as unknown as a7mc_v3_session_row, 'refresh')
  }

  let __keys          : a7mc_keys
  let __session_secret: Buffer
  try {
    __keys           = await a7mc_get_keys()
    __session_secret = open_secret(__keys, __row, 'session')
  } catch {
    return empty(401)
  }
  const __outer_key = a7mc_b64url(__session_secret)
  let __request: a7mc_http_request
  try {
    __request = await a7mc_open_request(req, __outer_key, __session_secret, 'refresh', __path, __session_id)
  } catch {
    __session_secret.fill(0)
    return empty(401)
  }

  if (!__request.session_matches) {
    const __response = sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  const __existing = response_from_receipt(__row, 'refresh')
  const __same_receipt = __row.receipt_request_hash
    ? equal(decode_bytea(__row.receipt_request_hash), __request.request_hash)
    : false
  if (__same_receipt && __existing && __row.last_sequence === Number(__request.frame[5])
      && __row.state === 'active' && Date.parse(__row.lease_expires_at) > Date.now()) {
    await a7mc_store_receipt(__request.request_hash, decode_bytea(__row.receipt_response_bytes!))
    __session_secret.fill(0)
    return __existing
  }
  if (__row.state !== 'active' || Date.parse(__row.lease_expires_at) <= Date.now()) {
    const __response = sealed_error({ code: 'SESSION_EXPIRED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  let __body: ReturnType<typeof a7mc_parse_refresh_body>
  try {
    __body = a7mc_parse_refresh_body(__request.frame[8])
  } catch {
    const __response = sealed_error({ code: 'BAD_REQUEST', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }
  const __sequence = BigInt(__request.frame[5])
  if (__sequence !== BigInt(__row.last_sequence) + 1n
      || __body[1] !== __row.device_id
      || BigInt(__body[2]) !== BigInt(__row.generation)
      || __body[4] !== __row.client_version
      || __body[5] !== __row.build_id
      || !__row.last_lease_hash
      || !equal(Buffer.from(__body[3], 'base64url'), decode_bytea(__row.last_lease_hash))) {
    const __response = sealed_error({ code: 'SEQUENCE_CONFLICT', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }
  if (!__row.user_id || !__row.device_id) {
    const __response = sealed_error({ code: 'AUTH_DENIED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  const __devices = await a7mc_dal.a7mc_devices_live(__row.user_id, __row.script_id).catch(() => [])
  const __device  = __devices.length === 1 && __devices[0].id === __row.device_id ? __devices[0] : null
  const __proof   = Buffer.from(__request.frame[12], 'base64url')
  if (!__device || !a7mc_device_verify(decode_bytea(__device.sign_spki), __request.transcript, __proof)) {
    const __response = sealed_error({ code: __device ? 'AUTH_DENIED' : 'DEVICE_REVOKED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  const __limit = await operation_limit(req, 'refresh', {
    session_id: __session_id,
    device_id : __row.device_id,
  })
  if (!__limit.ok) {
    const __response = sealed_error({ code: __limit.code, retry_after_ms: __limit.retry_after_ms, request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }
  const __replay = await replay_response('refresh', __request.frame[4], __request.request_hash)
  if (__replay.state === 'response') {
    __session_secret.fill(0)
    return __replay.response
  }
  if (__replay.state !== 'new') {
    const __code = __replay.state === 'replay' ? 'REPLAYED_REQUEST' : 'AUTH_UNAVAILABLE'
    const __response = sealed_error({ code: __code, request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  const __release = await a7mc_dal.a7mc_release_active(__row.script_id, __row.build_id, decode_bytea(__row.cipher_hash)).catch(() => null)
  if (!__release) {
    const __response = sealed_error({ code: 'RELEASE_REVOKED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }
  if (!a7mc_version_allowed(__row.client_version, __release.min_client_version)) {
    const __response = sealed_error({ code: 'CLIENT_OUTDATED', request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  const __now     = BigInt(Math.floor(Date.now() / 1000))
  const __expires = __now + BigInt(__lease_s)
  const __lease   = signed_lease({
    row       : __row,
    release   : __release,
    device_id : __row.device_id,
    generation: BigInt(__row.generation),
    sequence  : __sequence,
    issued_at : __now,
    expires_at: __expires,
    keys      : __keys,
  })
  const __response_body = [
    1,
    'ok',
    String(__row.generation),
    a7mc_b64url(__lease.lease),
    __keys.signing_kid,
    a7mc_b64url(__lease.signature),
    String(__now),
    __refresh_s,
  ] as const
  const __wire = a7mc_seal_response({
    op          : 'refresh',
    path        : __path,
    session_id  : __session_id,
    sequence    : __sequence,
    request_hash: __request.request_hash,
    body        : __response_body,
    ikm         : __session_secret,
    outer_key   : __outer_key,
    keys        : __keys,
    timestamp   : __now,
  })
  const __transition = await a7mc_dal.a7mc_refresh_session({
    session_id       : __session_id,
    device_id        : __row.device_id,
    generation       : String(__row.generation),
    sequence         : String(__sequence),
    prior_lease_hash : Buffer.from(__body[3], 'base64url'),
    lease_hash       : __lease.hash,
    lease_expires_at : date_at(__expires),
    request_hash     : __request.request_hash,
    response_bytes   : __wire,
    response_status  : 200,
    receipt_expires_at: date_at(__expires),
  }).catch(() => null)
  if (!__transition || __transition.decision !== 'allow') {
    const __response = sealed_error({ code: status_code(__transition?.decision ?? ''), request: __request, path: __path, session_id: __session_id, ikm: __session_secret, outer_key: __outer_key, keys: __keys })
    __session_secret.fill(0)
    return __response
  }

  __session_secret.fill(0)
  await a7mc_store_receipt(__request.request_hash, __wire)
  return a7mc_wire_response(__wire, 200)

}

async function v3_entitlement(script_id: string, license: string): Promise<a7mc_dal.a7mc_entitlement> {

  const __entitlement = await a7mc_dal.a7mc_entitlement_by_license(script_id, license)
  if (!__entitlement) throw new __v3_denial('AUTH_DENIED')
  const __code = entitlement_code(__entitlement)
  if (__code) throw new __v3_denial(__code)
  return __entitlement

}

async function v3_release(input: {
  script_id: string; build_id: string; binding_hash: Buffer; purpose: 'runtime' | 'bootstrapper'
  client_release_id: string; client_build_id: string; client_version: string; auth_release_id?: string
}): Promise<a7mc_v3_release_row> {

  const __release = await a7mc_v3_dal.a7mc_v3_release_active(
    input.script_id, input.build_id, input.binding_hash, input.purpose, input.client_release_id, input.client_build_id,
  )
  if (!__release || (input.auth_release_id && __release.auth_release.id !== input.auth_release_id)) {
    throw new __v3_denial('RELEASE_REVOKED')
  }
  if (__release.client_release.client_version !== input.client_version) throw new __v3_denial('AUTH_DENIED')
  if (!a7mc_v3_version_allowed(input.client_version, __release.auth_release.min_client_version)
      || (__release.core_release && !a7mc_v3_version_allowed(input.client_version, __release.core_release.min_client_version))) {
    throw new __v3_denial('CLIENT_OUTDATED')
  }
  return __release

}

async function v3_replay(op: 'init' | 'start' | 'refresh', request: a7mc_http_request): Promise<NextResponse | null> {

  const __replay = await a7mc_replay_begin(op, request.frame[4], request.request_hash)
  if (__replay.kind === 'replay') throw new __v3_denial('REPLAYED_REQUEST')
  if (__replay.kind === 'unavailable') throw new __v3_denial('AUTH_UNAVAILABLE')
  const __receipt = await a7mc_v3_dal.a7mc_v3_session_by_receipt(op, request.request_hash)
  if (__receipt) {
    const __response = response_from_receipt(__receipt, op)
    if (__response) return __response
  }
  if (__replay.kind !== 'new') throw new __v3_denial('AUTH_UNAVAILABLE')
  return null

}

function v3_transition_wire(transition: a7mc_v3_transition_row | null, proposed: Buffer): Buffer {

  if (transition?.decision === 'allow') return proposed
  if (transition?.decision === 'receipt' && transition.receipt_response_bytes && transition.receipt_http_status === 200) {
    const __wire = decode_bytea(transition.receipt_response_bytes)
    if (__wire.length > 0 && __wire.length <= 64 * 1024) return __wire
  }
  throw new __v3_denial(status_code(transition?.decision ?? ''))

}

async function handle_init_v3(
  req: NextRequest, license: string, keys: a7mc_keys, request: a7mc_http_request, session_id: string,
): Promise<NextResponse> {

  const __path = '/api/v9/auth/init'
  const __license_raw = Buffer.from(license, 'utf8')
  const __pre_secret = randomBytes(32)
  try {
    let __parsed: ReturnType<typeof a7mc_parse_init_v3_body>
    try {
      __parsed = a7mc_parse_init_v3_body(request.frame[8])
    } catch {
      throw new __v3_denial('BAD_REQUEST')
    }
    const __body = __parsed.body
    if (!a7mc_get_config().scripts.has(__body[3])) throw new __v3_denial('AUTH_DENIED')
    const __limit = await operation_limit(req, 'init', { license })
    if (!__limit.ok) {
      return sealed_error({ code: __limit.code, retry_after_ms: __limit.retry_after_ms, request, path: __path,
        session_id, ikm: __license_raw, outer_key: license, keys })
    }
    const __entitlement = await v3_entitlement(__body[3], license)
    const __binding = Buffer.from(__body[6], 'base64url')
    const __release = await v3_release({ script_id: __body[3], build_id: __body[5], binding_hash: __binding,
      purpose: __body[14], client_release_id: __body[15], client_build_id: __body[16], client_version: __body[4] })
    let __device: __device_result
    try {
      __device = await device_result(__entitlement, __parsed.sign_spki, __parsed.wrap_spki)
    } catch (__error) {
      if (__error instanceof Error && ['DEVICE_ALREADY_BOUND', 'DEVICE_MISMATCH'].includes(__error.message)) {
        throw new __v3_denial(__error.message as a7mc_error_code)
      }
      throw __error
    }
    const __hwid = Buffer.from(__body[8], 'base64url')
    const __stored_hwid = (__device.device as (a7mc_device_row & { hwid_hash?: string | null }) | null)?.hwid_hash
    if (__stored_hwid && !equal(decode_bytea(__stored_hwid), __hwid)) throw new __v3_denial('DEVICE_MISMATCH')
    const __retry = await v3_replay('init', request)
    if (__retry) return __retry
    const __now = BigInt(Math.floor(Date.now() / 1000))
    const __expires = __now + BigInt(__pre_session_s)
    const __challenge = randomBytes(32)
    const __sealed_pre = a7mc_seal(keys.root_kek, __pre_secret, `a7mc:session:${session_id}:pre`)
    const __sealed_key = a7mc_seal(keys.root_kek, __license_raw, `a7mc:session:${session_id}:license`)
    const __wire = a7mc_seal_response({
      op: 'init', path: __path, session_id, sequence: 0n, request_hash: request.request_hash,
      body: [1, session_id, a7mc_b64url(__challenge), a7mc_b64url(__pre_secret), String(__expires), String(__now),
        __device.state, __device.public_sign_thumb, __device.public_wrap_thumb, 'claimed',
        __release.auth_release.id, __release.auth_release.build_id, a7mc_b64url(__binding), __release.auth_release.min_client_version],
      ikm: __license_raw, outer_key: license, keys, timestamp: __now,
    })
    const __transition = await a7mc_v3_dal.a7mc_v3_init_session({
      session_id, user_id: __entitlement.user?.id ?? null, project_id: __entitlement.project.id,
      script_id: __body[3], auth_release_id: __release.auth_release.id, auth_build_id: __body[5],
      binding_hash: __binding, purpose: __body[14], client_release_id: __body[15], client_build_id: __body[16], hwid_hash: __hwid,
      entitlement_source: __entitlement.source, license, challenge: __challenge,
      sealed_pre_secret: __sealed_pre.ciphertext, sealed_pre_secret_iv: __sealed_pre.iv, sealed_pre_secret_tag: __sealed_pre.tag,
      sealed_license: __sealed_key.ciphertext, sealed_license_iv: __sealed_key.iv, sealed_license_tag: __sealed_key.tag,
      claimed_sign_spki: __parsed.sign_spki, claimed_wrap_spki: __parsed.wrap_spki, client_version: __body[4],
      expires_at: date_at(__expires), receipt_request_hash: request.request_hash, receipt_response: __wire,
      receipt_status: 200, receipt_expires_at: date_at(__expires),
    })
    const __committed_wire = v3_transition_wire(__transition, __wire)
    await a7mc_store_receipt(request.request_hash, __committed_wire)
    return a7mc_wire_response(__committed_wire, 200)
  } catch (__error) {
    return sealed_error({ code: __error instanceof __v3_denial ? __error.code : 'AUTH_UNAVAILABLE', request,
      path: __path, session_id, ikm: __license_raw, outer_key: license, keys })
  } finally {
    __pre_secret.fill(0)
    __license_raw.fill(0)
  }

}

function signed_lease_v3(input: {
  row: a7mc_v3_session_row; release: a7mc_v3_release_row; device_id: string; generation: bigint
  sequence: bigint; issued_at: bigint; expires_at: bigint; keys: a7mc_keys
}): ReturnType<typeof signed_lease> {

  const __lease_input = {
    session_id: input.row.id, device_id: input.device_id, generation: input.generation,
    release_id: input.release.auth_release.id, build_id: input.row.build_id,
    cipher_hash: decode_bytea(input.row.cipher_hash),
    plain_hash: input.release.core_release ? decode_bytea(input.release.core_release.plain_hash) : Buffer.alloc(0),
    min_client_version: input.release.auth_release.min_client_version,
    issued_at: input.issued_at, not_before: input.issued_at, expires_at: input.expires_at, sequence: input.sequence,
    purpose: input.row.purpose, client_release_id: input.row.client_release_id, client_build_id: input.row.client_build_id,
  }
  const __lease = a7mc_encode_lease_v2(__lease_input)
  const __signature = a7mc_server_sign(input.keys.signing_private, a7mc_lease_v2_transcript(__lease_input))
  return { lease: __lease, signature: __signature, hash: a7mc_prior_lease_hash(__lease, input.keys.signing_kid, __signature) }

}

function v3_start_body(row: a7mc_v3_session_row, request: a7mc_http_request): ReturnType<typeof a7mc_parse_start_v3_body> {

  let __parsed: ReturnType<typeof a7mc_parse_start_v3_body>
  try {
    __parsed = a7mc_parse_start_v3_body(request.frame[8])
  } catch {
    throw new __v3_denial('BAD_REQUEST')
  }
  const __body = __parsed.body
  if (!equal(Buffer.from(__body[1], 'base64url'), decode_bytea(row.challenge))
      || !equal(Buffer.from(__body[3], 'base64url'), decode_bytea(row.hwid_hash))
      || !equal(__parsed.sign_spki, decode_bytea(row.claimed_sign_spki))
      || !equal(__parsed.wrap_spki, decode_bytea(row.claimed_wrap_spki))
      || __body[6] !== row.client_version || __body[7] !== row.build_id
      || !equal(Buffer.from(__body[8], 'base64url'), decode_bytea(row.cipher_hash))
      || __body[9] !== row.purpose || __body[10] !== row.client_release_id || __body[11] !== row.client_build_id) {
    throw new __v3_denial('AUTH_DENIED')
  }
  return __parsed

}

async function v3_active_device(row: a7mc_v3_session_row): Promise<a7mc_device_row> {

  if (!row.user_id || !row.device_id) throw new __v3_denial('AUTH_DENIED')
  const __devices = await a7mc_dal.a7mc_devices_live(row.user_id, row.script_id)
  const __device = __devices.length === 1 ? __devices[0] : null
  if (!__device || __device.id !== row.device_id || __device.generation !== row.generation) {
    throw new __v3_denial('DEVICE_REVOKED')
  }
  const __hwid = (__device as a7mc_device_row & { hwid_hash?: string | null }).hwid_hash
  if (!equal(decode_bytea(__device.sign_spki), decode_bytea(row.claimed_sign_spki))
      || !equal(decode_bytea(__device.wrap_spki), decode_bytea(row.claimed_wrap_spki))
      || !__hwid || !equal(decode_bytea(__hwid), decode_bytea(row.hwid_hash))) {
    throw new __v3_denial('DEVICE_MISMATCH')
  }
  return __device

}

async function handle_session_v3(req: NextRequest, row: a7mc_v3_session_row, op: 'start' | 'refresh'): Promise<NextResponse> {

  const __path = op === 'start' ? `/api/v9/auth/start/${row.id}` : '/api/v9/heartbeat'
  const __secrets: Buffer[] = []
  let __keys: a7mc_keys | undefined
  let __stage_secret: Buffer | undefined
  let __request: a7mc_http_request | undefined
  let __outer_key = ''
  try {
    __keys = await a7mc_get_keys()
    __stage_secret = open_secret(__keys, row, op === 'start' ? 'pre' : 'session')
    __secrets.push(__stage_secret)
    __outer_key = a7mc_b64url(__stage_secret)
    __request = await a7mc_open_request(req, __outer_key, __stage_secret, op, __path, row.id)
    if (!__request.session_matches) throw new __v3_denial('AUTH_DENIED')
    if (op === 'start' && __request.frame[5] !== '1') throw new __v3_denial('SEQUENCE_CONFLICT')
    const __parsed = op === 'start' ? v3_start_body(row, __request) : null
    const __proof = Buffer.from(__request.frame[12], 'base64url')
    if (!a7mc_device_verify(decode_bytea(row.claimed_sign_spki), __request.transcript, __proof)) {
      throw new __v3_denial('AUTH_DENIED')
    }
    if (row.state === 'revoked') throw new __v3_denial('DEVICE_REVOKED')
    if (row.state === 'expired' || Date.parse(row.lease_expires_at) <= Date.now()) throw new __v3_denial('SESSION_EXPIRED')
    const __license = open_secret(__keys, row, 'license')
    __secrets.push(__license)
    const __entitlement = await v3_entitlement(row.script_id, __license.toString('utf8'))
    if (row.user_id && __entitlement.user?.id !== row.user_id) throw new __v3_denial('AUTH_DENIED')
    const __release = await v3_release({
      script_id: row.script_id, build_id: row.build_id, binding_hash: decode_bytea(row.cipher_hash), purpose: row.purpose,
      client_release_id: row.client_release_id, client_build_id: row.client_build_id, client_version: row.client_version,
      auth_release_id: row.auth_release_id,
    })
    if (row.state === 'active') await v3_active_device(row)
    const __limit = await operation_limit(req, op, { session_id: row.id, device_id: row.device_id ?? undefined })
    if (!__limit.ok) return sealed_error({ code: __limit.code, retry_after_ms: __limit.retry_after_ms,
      request: __request, path: __path, session_id: row.id, ikm: __stage_secret, outer_key: __outer_key, keys: __keys })
    const __retry = await v3_replay(op, __request)
    if (__retry) return __retry
    const __profile = await a7mc_profile.a7mc_account_profile(__entitlement)
    const __now = BigInt(Math.floor(Date.now() / 1000))
    const __entitlement_code = entitlement_code(__entitlement)
    if (__entitlement_code) throw new __v3_denial(__entitlement_code)
    const __expires = BigInt(a7mc_profile.a7mc_lease_expiry(__entitlement, Number(__now)))
    if (op === 'start' && __parsed) {
      if (row.state !== 'initialized') throw new __v3_denial('SEQUENCE_CONFLICT')
      let __device: Awaited<ReturnType<typeof start_device>>
      try {
        __device = await start_device(row, __parsed.sign_spki, __parsed.wrap_spki)
      } catch (__error) {
        if (__error instanceof Error && ['DEVICE_ALREADY_BOUND', 'DEVICE_MISMATCH'].includes(__error.message)) {
          throw new __v3_denial(__error.message as a7mc_error_code)
        }
        throw __error
      }
      const __session_secret = randomBytes(32)
      __secrets.push(__session_secret)
      const __sealed_session = a7mc_seal(__keys.root_kek, __session_secret, `a7mc:session:${row.id}:session`)
      const __lease = signed_lease_v3({ row, release: __release, device_id: __device.id, generation: __device.generation,
        sequence: 1n, issued_at: __now, expires_at: __expires, keys: __keys })
      const __ephemeral_private = private_scalar()
      __secrets.push(__ephemeral_private)
      const __wrap_input = {
        session_id: row.id, device_id: __device.id, generation: __device.generation,
        release_id: row.auth_release_id, build_id: row.build_id, cipher_hash: decode_bytea(row.cipher_hash),
        request_hash: __request.request_hash, session_secret: __session_secret, device_wrap_spki: __parsed.wrap_spki,
        lease_sequence: 1n, ephemeral_private: __ephemeral_private, salt: randomBytes(32), iv: randomBytes(12),
      }
      let __manifest = 'bootstrapper'
      let __wrap: ReturnType<typeof a7mc_wrap_session>
      if (row.purpose === 'runtime') {
        const __core = __release.core_release
        if (!__core || __core.id !== row.auth_release_id) throw new __v3_denial('RELEASE_REVOKED')
        const __dek = a7mc_open(__keys.root_kek, { ciphertext: decode_bytea(__core.sealed_dek),
          iv: decode_bytea(__core.sealed_dek_iv), tag: decode_bytea(__core.sealed_dek_tag) }, `a7mc:release:${__core.id}:dek`)
        __secrets.push(__dek)
        __wrap = a7mc_wrap_material({ ...__wrap_input, plain_hash: decode_bytea(__core.plain_hash), release_dek: __dek })
        __manifest = a7mc_b64url(Buffer.from(JSON.stringify([1, __core.id, __core.build_id, 'aes-256-gcm',
          a7mc_b64url(decode_bytea(__core.core_nonce)), a7mc_b64url(decode_bytea(__core.core_tag)),
          a7mc_b64url(decode_bytea(__core.cipher_hash)), a7mc_b64url(decode_bytea(__core.plain_hash)), __core.min_client_version])))
      } else {
        __wrap = a7mc_wrap_session(__wrap_input)
      }
      const __wire = a7mc_seal_response({
        op, path: __path, session_id: row.id, sequence: 1n, request_hash: __request.request_hash,
        body: [row.purpose === 'runtime' ? 3 : 4, __device.id, 'claimed', String(__device.generation), __manifest,
          row.purpose === 'runtime' ? 'p256-hkdf-sha256-aes256gcm-v1' : 'p256-hkdf-sha256-aes256gcm-session-v1',
          a7mc_b64url(__wrap.ephemeral_public), a7mc_b64url(__wrap.salt), a7mc_b64url(__wrap.iv),
          a7mc_b64url(__wrap.ciphertext), a7mc_b64url(__wrap.tag), a7mc_b64url(__lease.lease),
          __keys.signing_kid, a7mc_b64url(__lease.signature), String(__now), __refresh_s, __profile],
        ikm: __stage_secret, outer_key: __outer_key, keys: __keys, timestamp: __now,
      })
      const __transition = await a7mc_v3_dal.a7mc_v3_activate_session({
        session_id: row.id, device_id: __device.id, license: __license.toString('utf8'), generation: String(__device.generation),
        sign_spki: __parsed.sign_spki, wrap_spki: __parsed.wrap_spki, sign_thumbprint: __device.sign_thumbprint,
        wrap_thumbprint: __device.wrap_thumbprint, hwid_hash: decode_bytea(row.hwid_hash),
        sealed_session_secret: __sealed_session.ciphertext, sealed_session_iv: __sealed_session.iv,
        sealed_session_tag: __sealed_session.tag, lease_hash: __lease.hash, lease_expires_at: date_at(__expires),
        request_hash: __request.request_hash, response_bytes: __wire, response_status: 200, receipt_expires_at: date_at(__expires),
      })
      const __committed_wire = v3_transition_wire(__transition, __wire)
      await a7mc_store_receipt(__request.request_hash, __committed_wire)
      return a7mc_wire_response(__committed_wire, 200)
    }
    if (row.state !== 'active' || !row.device_id) throw new __v3_denial('SESSION_EXPIRED')
    let __body: ReturnType<typeof a7mc_parse_refresh_v3_body>
    try {
      __body = a7mc_parse_refresh_v3_body(__request.frame[8])
    } catch {
      throw new __v3_denial('BAD_REQUEST')
    }
    const __sequence = BigInt(__request.frame[5])
    if (__sequence !== BigInt(row.last_sequence) + 1n || __body[1] !== row.device_id
        || BigInt(__body[2]) !== BigInt(row.generation) || __body[4] !== row.client_version || __body[5] !== row.build_id
        || !row.last_lease_hash || !equal(Buffer.from(__body[3], 'base64url'), decode_bytea(row.last_lease_hash))) {
      throw new __v3_denial('SEQUENCE_CONFLICT')
    }
    const __lease = signed_lease_v3({ row, release: __release, device_id: row.device_id, generation: BigInt(row.generation),
      sequence: __sequence, issued_at: __now, expires_at: __expires, keys: __keys })
    const __wire = a7mc_seal_response({
      op, path: __path, session_id: row.id, sequence: __sequence, request_hash: __request.request_hash,
      body: [2, 'ok', String(row.generation), a7mc_b64url(__lease.lease), __keys.signing_kid,
        a7mc_b64url(__lease.signature), String(__now), __refresh_s, __profile],
      ikm: __stage_secret, outer_key: __outer_key, keys: __keys, timestamp: __now,
    })
    const __transition = await a7mc_v3_dal.a7mc_v3_refresh_session({
      session_id: row.id, device_id: row.device_id, generation: String(row.generation), sequence: String(__sequence),
      prior_lease_hash: Buffer.from(__body[3], 'base64url'), lease_hash: __lease.hash, lease_expires_at: date_at(__expires),
      request_hash: __request.request_hash, response_bytes: __wire, response_status: 200, receipt_expires_at: date_at(__expires),
    })
    const __committed_wire = v3_transition_wire(__transition, __wire)
    await a7mc_store_receipt(__request.request_hash, __committed_wire)
    return a7mc_wire_response(__committed_wire, 200)
  } catch (__error) {
    if (!__request || !__keys || !__stage_secret) return empty(__error instanceof __v3_denial ? 401 : 503)
    return sealed_error({ code: __error instanceof __v3_denial ? __error.code : 'AUTH_UNAVAILABLE', request: __request,
      path: __path, session_id: row.id, ikm: __stage_secret, outer_key: __outer_key, keys: __keys })
  } finally {
    for (const __secret of __secrets) __secret.fill(0)
  }

}

/**
 * @description Serve session-bound update discovery, one-use tickets, binary downloads and redacted telemetry.
 * @param req Exact non-browser desktop request.
 * @param op Route-selected update operation.
 * @returns Authenticated control response or a bounded private artifact stream.
 */
export async function handle_a7mc_update(req:NextRequest,op:update_contract.a7mc_update_request['op']):Promise<NextResponse> {

  const __path=`/api/v9/update/${op.slice('update_'.length)}`
  const __session_id=req.headers.get('x-a7mc-session')??''
  if(process.env.A7MC_UPDATE_DELIVERY_ENABLED!=='1')return empty(503)
  if(req.method!=='POST'||req.headers.get('host')!=='ext.luaegis.net'||req.headers.get('x-a7mc-protocol')!=='a7mc-desktop/1'
    ||req.nextUrl.pathname!==__path||req.nextUrl.search!==''||req.headers.has('origin')||req.headers.has('cookie')
    ||req.headers.has('authorization')||req.headers.has('content-encoding')
    ||req.headers.get('content-type')!=='text/plain; charset=utf-8'
    ||(op==='update_download'?req.headers.get('accept')!=='application/octet-stream':!['text/plain','text/plain; charset=utf-8'].includes(req.headers.get('accept')??''))
    ||__session_id.length!==36||!__uuid_pattern.test(__session_id))return empty(400)
  const __secrets:Buffer[]=[]
  let __keys:a7mc_keys|undefined,__secret:Buffer|undefined,__request:a7mc_http_request|undefined
  let __outer_key=''
  try {
    const __row=await a7mc_v3_dal.a7mc_v3_session_by_id(__session_id)
    if(!__row||__row.auth_body_version!==3||__row.state!=='active'||!__row.device_id)return empty(401)
    if(!a7mc_get_config().scripts.has(__row.script_id))return empty(401)
    __keys=await a7mc_get_keys()
    __secret=open_secret(__keys,__row,'session');__secrets.push(__secret);__outer_key=a7mc_b64url(__secret)
    __request=await a7mc_open_request(req,__outer_key,__secret,op,__path,__row.id)
    if(!__request.session_matches||!a7mc_device_verify(decode_bytea(__row.claimed_sign_spki),__request.transcript,Buffer.from(__request.frame[12],'base64url')))throw new __v3_denial('AUTH_DENIED')
    let __body:update_contract.a7mc_update_request
    try {__body=update_contract.a7mc_parse_update_body(op,__request.frame[8])}catch{throw new __v3_denial('BAD_REQUEST')}
    const __license=open_secret(__keys,__row,'license');__secrets.push(__license)
    const __entitlement=await v3_entitlement(__row.script_id,__license.toString('utf8'))
    if(__entitlement.user?.id!==__row.user_id)throw new __v3_denial('AUTH_DENIED')
    const __release=await v3_release({script_id:__row.script_id,build_id:__row.build_id,binding_hash:decode_bytea(__row.cipher_hash),purpose:__row.purpose,
      client_release_id:__row.client_release_id,client_build_id:__row.client_build_id,client_version:__row.client_version,auth_release_id:__row.auth_release_id})
    await v3_active_device(__row)
    if(Date.parse(__row.lease_expires_at)<=Date.now())throw new __v3_denial('SESSION_EXPIRED')
    const __limit=await operation_limit(req,op,{session_id:__row.id,device_id:__row.device_id})
    if(!__limit.ok)return sealed_error({code:__limit.code,retry_after_ms:__limit.retry_after_ms,request:__request,path:__path,session_id:__row.id,ikm:__secret,outer_key:__outer_key,keys:__keys})
    const __replay=await a7mc_replay_begin(op,__request.frame[4],__request.request_hash)
    if(__replay.kind==='replay')throw new __v3_denial('REPLAYED_REQUEST')
    if(__replay.kind==='unavailable')throw new __v3_denial('AUTH_UNAVAILABLE')
    const __sequence=BigInt(__request.frame[5])
    if(__body.op==='update_download') {
      if(__replay.kind!=='new')throw new __v3_denial('REPLAYED_REQUEST')
      const __claim=await update_delivery.a7mc_delivery_rpc('a7mc_update_download_claim',{session_id:__row.id,device_id:__row.device_id,
        generation:String(__row.generation),sequence:String(__sequence),token_hash:hash(__body.ticket),artifact_id:__body.artifact_id,offset:__body.offset})
      if(__claim.decision!=='allow'||!__claim.artifact)throw new __v3_denial(status_code(__claim.decision))
      const __artifact=__claim.artifact
      const __download=await update_config.a7mc_get_delivery_storage().download({release_id:__artifact.release_id,object_key:__artifact.final_key,
        artifact:{artifact_id:__artifact.id,kind:__artifact.kind,size:BigInt(__artifact.size),sha256:decode_bytea(__artifact.sha256)}},BigInt(__body.offset))
      const __headers:Record<string,string>={'content-type':'application/octet-stream','content-length':String(__download.length),'cache-control':'no-store','pragma':'no-cache','x-content-type-options':'nosniff'}
      if(__download.content_range)__headers['content-range']=__download.content_range
      return new NextResponse(__download.body,{status:__download.status,headers:__headers})
    }
    const __receipt=await update_delivery.a7mc_delivery_rpc('a7mc_update_delivery_receipt',{session_id:__row.id,op,hash:__request.request_hash})
    if(__receipt.decision==='receipt'&&__receipt.response_bytes)return a7mc_wire_response(decode_bytea(__receipt.response_bytes),200)
    if(__receipt.decision!=='missing')throw new __v3_denial(status_code(__receipt.decision))
    if(__replay.kind!=='new')throw new __v3_denial('AUTH_UNAVAILABLE')
    if(__sequence!==BigInt(__row.last_sequence)+1n||!__row.last_lease_hash||!equal(__body.prior_lease_hash,decode_bytea(__row.last_lease_hash)))throw new __v3_denial('SEQUENCE_CONFLICT')
    let __candidate:update_delivery.a7mc_delivery_deployment|null=null
    let __ticket_expiry:bigint|undefined
    if(__body.op==='update_resolve') {
      const __candidates=await update_delivery.a7mc_delivery_rpc('a7mc_update_candidates',{session_id:__row.id})
      if(__candidates.decision!=='allow'||!__candidates.deployments)throw new __v3_denial(status_code(__candidates.decision))
      __candidate=update_contract.a7mc_select_update(__body,__candidates.deployments)
    } else if(__body.op==='update_ticket') {
      const __update_lease=await update_delivery.a7mc_delivery_lease(__row.id,__body.update_lease_id)
      if(!__update_lease)throw new __v3_denial('AUTH_DENIED')
      __ticket_expiry=BigInt(Math.floor(Date.parse(__update_lease.expires_at)/1000))
    }
    const __now=BigInt(Math.floor(Date.now()/1000))
    const __expires=BigInt(a7mc_profile.a7mc_lease_expiry(__entitlement,Number(__now)))
    const __lease=signed_lease_v3({row:__row,release:__release,device_id:__row.device_id,generation:BigInt(__row.generation),sequence:__sequence,issued_at:__now,expires_at:__expires,keys:__keys})
    let __discriminator='ok',__extra:unknown[]=[],__action:Record<string,unknown>
    if(__body.op==='update_resolve') {
      __discriminator='current';__extra=['30'];__action={kind:'current'}
      if(__candidate) {
        const __input:update_lease.a7mc_update_lease_input={lease_id:randomUUID(),session_id:__row.id,device_id:__row.device_id,generation:BigInt(__row.generation),
          deployment_id:__candidate.id,deployment_sequence:BigInt(__candidate.sequence),release_id:__candidate.release_id,manifest_hash:decode_bytea(__candidate.manifest_hash!),
          purpose:__candidate.purpose,issued_at:__now,not_before:__now,expires_at:__expires,max_tickets:__candidate.purpose==='app'?8n:4n}
        const __raw=update_lease.a7mc_encode_update_lease(__input)
        const __signature=a7mc_server_sign(__keys.signing_private,update_lease.a7mc_update_lease_transcript(__input))
        __discriminator=__candidate.purpose==='app'?'app_update':'bootstrapper_update'
        __extra=[a7mc_b64url(__raw),__keys.signing_kid,a7mc_b64url(__signature),a7mc_b64url(decode_bytea(__candidate.manifest_raw!)),__candidate.manifest_kid,
          a7mc_b64url(decode_bytea(__candidate.delegation_raw!)),__candidate.delegation_root_kid,a7mc_b64url(decode_bytea(__candidate.delegation_root_sig!)),a7mc_b64url(decode_bytea(__candidate.manifest_sig!)),'30']
        __action={kind:'update',lease_id:__input.lease_id,deployment_id:__candidate.id,expires_at:date_at(__expires),max_tickets:Number(__input.max_tickets)}
      }
    } else if(__body.op==='update_ticket') {
      const __expiry=[__now+60n,__expires,__ticket_expiry!].reduce((left,right)=>left<right?left:right)
      if(__expiry<=__now)throw new __v3_denial('AUTH_DENIED')
      const __ticket=randomBytes(32)
      __extra=[a7mc_b64url(__ticket),String(__expiry)]
      __action={kind:'ticket',update_lease_id:__body.update_lease_id,artifact_id:__body.artifact_id,offset:__body.offset,
        ticket_hash:`\\x${hash(__ticket).toString('hex')}`,expires_at:date_at(__expiry)}
    } else {
      __action={kind:'telemetry',event_id:__body.event_id,attempt_id:__body.attempt_id,event_name:__body.event_name,
        deployment_id:__body.deployment_id,release_id:__body.release_id,error_code:__body.error_code,bytes:__body.bytes,duration_ms:__body.duration_ms}
    }
    const __wire=a7mc_seal_response({op,path:__path,session_id:__row.id,sequence:__sequence,request_hash:__request.request_hash,
      body:[1,__discriminator,String(__row.generation),a7mc_b64url(__lease.lease),__keys.signing_kid,a7mc_b64url(__lease.signature),String(__now),__refresh_s,...__extra],
      ikm:__secret,outer_key:__outer_key,keys:__keys,timestamp:__now})
    const __committed=await update_delivery.a7mc_delivery_rpc('a7mc_update_delivery_commit',{session_id:__row.id,device_id:__row.device_id,
      generation:String(__row.generation),sequence:String(__sequence),prior_hash:__body.prior_lease_hash,lease_hash:__lease.hash,expires_at:date_at(__expires),
      op,hash:__request.request_hash,response:__wire,action:__action})
    if(__committed.decision==='receipt'&&__committed.response_bytes)return a7mc_wire_response(decode_bytea(__committed.response_bytes),200)
    if(__committed.decision!=='allow')throw new __v3_denial(status_code(__committed.decision))
    await a7mc_store_receipt(__request.request_hash,__wire)
    return a7mc_wire_response(__wire,200)
  } catch(__error) {
    if(!__request||!__keys||!__secret)return empty(503)
    return sealed_error({code:__error instanceof __v3_denial?__error.code:'AUTH_UNAVAILABLE',request:__request,path:__path,
      session_id:__session_id,ikm:__secret,outer_key:__outer_key,keys:__keys})
  } finally {for(const __value of __secrets)__value.fill(0)}

}
