import { createPublicKey }                  from 'node:crypto'
import type {
  a7mc_error_body,
  a7mc_error_code,
  a7mc_error_spec,
  a7mc_init_request_body,
  a7mc_init_v3_request_body,
  a7mc_refresh_request_body,
  a7mc_start_request_body,
  a7mc_start_v3_request_body,
}                                          from '@/models'
import {
  a7mc_b64url,
  a7mc_parse_body,
  a7mc_validate_v3_version,
}                                          from '@core/crypto/a7mc_protocol'

const __uuid_pattern      = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __uuid_v4_pattern   = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __semver_pattern    = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/
const __build_pattern     = /^[A-Za-z0-9._-]{1,128}$/
const __decimal_pattern   = /^(0|[1-9][0-9]*)$/
const __max_spki_bytes    = 512

const __errors: Record<a7mc_error_code, a7mc_error_spec> = {
  BAD_REQUEST          : { status: 400, retryable: false, retry_after_ms: 0 },
  AUTH_DENIED          : { status: 401, retryable: false, retry_after_ms: 0 },
  SESSION_EXPIRED      : { status: 401, retryable: false, retry_after_ms: 0 },
  ENTITLEMENT_BANNED   : { status: 403, retryable: false, retry_after_ms: 0 },
  ENTITLEMENT_FROZEN   : { status: 403, retryable: false, retry_after_ms: 0 },
  ENTITLEMENT_EXPIRED  : { status: 403, retryable: false, retry_after_ms: 0 },
  DEVICE_REVOKED       : { status: 403, retryable: false, retry_after_ms: 0 },
  DEVICE_MISMATCH      : { status: 403, retryable: false, retry_after_ms: 0 },
  SCRIPT_DISABLED      : { status: 403, retryable: false, retry_after_ms: 0 },
  RELEASE_REVOKED      : { status: 403, retryable: false, retry_after_ms: 0 },
  DEVICE_ALREADY_BOUND : { status: 409, retryable: false, retry_after_ms: 0 },
  SEQUENCE_CONFLICT    : { status: 409, retryable: false, retry_after_ms: 0 },
  REPLAYED_REQUEST     : { status: 409, retryable: false, retry_after_ms: 0 },
  CLIENT_OUTDATED      : { status: 426, retryable: false, retry_after_ms: 0 },
  RATE_LIMITED         : { status: 429, retryable: true,  retry_after_ms: 1_000 },
  AUTH_UNAVAILABLE     : { status: 503, retryable: true,  retry_after_ms: 1_000 },
}

function exact_array(value: unknown[], length: number): void {

  if (value.length !== length) throw new Error('invalid operation body length')

}

function exact_string(value: unknown, expected?: string): asserts value is string {

  if (typeof value !== 'string' || (expected !== undefined && value !== expected)) {
    throw new Error('invalid operation body string')
  }

}

function canonical_uuid(value: unknown): asserts value is string {

  exact_string(value)
  if (!__uuid_pattern.test(value)) throw new Error('invalid operation UUID')

}

function semver(value: unknown): asserts value is string {

  exact_string(value)
  if (!__semver_pattern.test(value)) throw new Error('invalid semantic version')

}

function build_id(value: unknown): asserts value is string {

  exact_string(value)
  if (!__build_pattern.test(value)) throw new Error('invalid build id')

}

function b64url_32(value: unknown): asserts value is string {

  exact_string(value)
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== 32 || a7mc_b64url(__decoded) !== value) throw new Error('invalid 32-byte field')

}

function spki(value: unknown, use: 'sign' | 'wrap'): Buffer {

  exact_string(value)
  const __der = Buffer.from(value, 'base64')
  if (__der.length === 0 || __der.length > __max_spki_bytes || __der.toString('base64') !== value) {
    throw new Error('invalid SPKI encoding')
  }
  const __key = createPublicKey({ key: __der, format: 'der', type: 'spki' })
  if (__key.asymmetricKeyType !== 'ec' || __key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error(`invalid ${use} SPKI`)
  }
  return __der

}

function v3_identity(purpose: unknown, release_id: unknown, client_build_id: unknown): void {

  if (purpose !== 'runtime' && purpose !== 'bootstrapper') throw new Error('invalid auth purpose')
  exact_string(release_id)
  if (__uuid_v4_pattern.exec(release_id)?.[0] !== release_id) throw new Error('invalid client release UUID')
  v3_build_id(client_build_id)

}

function v3_build_id(value: unknown): asserts value is string {

  exact_string(value)
  if (__build_pattern.exec(value)?.[0] !== value) throw new Error('invalid build id')

}

function v3_spki(value: unknown, use: 'sign' | 'wrap'): Buffer {

  const __der = spki(value, use)
  const __key = createPublicKey({ key: __der, format: 'der', type: 'spki' })
  const __canonical = __key.export({ format: 'der', type: 'spki' })
  if (__der.length !== 91 || !__der.equals(__canonical)) throw new Error('invalid canonical P-256 SPKI')
  return __der

}

/**
 * @description validate the published purpose-bound desktop v3 init body without authorizing its identities.
 * @param {string} encoded canonical body base64url
 * @returns {{ body: a7mc_init_v3_request_body; sign_spki: Buffer; wrap_spki: Buffer }} validated wire fields
 */
export function a7mc_parse_init_v3_body(encoded: string): {
  body     : a7mc_init_v3_request_body
  sign_spki: Buffer
  wrap_spki: Buffer
} {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 17)
  if (__body[0] !== 3) throw new Error('invalid body version')
  exact_string(__body[1], 'a7mc-desktop')
  exact_string(__body[2], '1')
  exact_string(__body[3])
  if (__uuid_v4_pattern.exec(__body[3])?.[0] !== __body[3]) throw new Error('invalid script UUID')
  exact_string(__body[4])
  a7mc_validate_v3_version(__body[4])
  v3_build_id(__body[5])
  b64url_32(__body[6])
  exact_string(__body[7], 'tpm-ek-sha256-v1')
  b64url_32(__body[8])
  exact_string(__body[9], 'ecdsa-p256-sha256')
  const __sign_spki = v3_spki(__body[10], 'sign')
  exact_string(__body[11], 'ecdh-p256')
  const __wrap_spki = v3_spki(__body[12], 'wrap')
  exact_string(__body[13], 'claimed')
  v3_identity(__body[14], __body[15], __body[16])
  return { body: __body as a7mc_init_v3_request_body, sign_spki: __sign_spki, wrap_spki: __wrap_spki }

}

/**
 * @description validate the published v3 start fields for later comparison with the initialized session.
 * @param {string} encoded canonical body base64url
 * @returns {{ body: a7mc_start_v3_request_body; sign_spki: Buffer; wrap_spki: Buffer }} validated wire fields
 */
export function a7mc_parse_start_v3_body(encoded: string): {
  body     : a7mc_start_v3_request_body
  sign_spki: Buffer
  wrap_spki: Buffer
} {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 12)
  if (__body[0] !== 3) throw new Error('invalid body version')
  b64url_32(__body[1])
  exact_string(__body[2], 'tpm-ek-sha256-v1')
  b64url_32(__body[3])
  const __sign_spki = v3_spki(__body[4], 'sign')
  const __wrap_spki = v3_spki(__body[5], 'wrap')
  exact_string(__body[6])
  a7mc_validate_v3_version(__body[6])
  v3_build_id(__body[7])
  b64url_32(__body[8])
  v3_identity(__body[9], __body[10], __body[11])
  return { body: __body as a7mc_start_v3_request_body, sign_spki: __sign_spki, wrap_spki: __wrap_spki }

}

/**
 * @description parse the exact locked init request body and validate both P-256 SPKIs.
 * @param {string} encoded canonical body base64url
 * @returns {{ body: a7mc_init_request_body; sign_spki: Buffer; wrap_spki: Buffer }} validated fields
 */
export function a7mc_parse_init_body(encoded: string): {
  body     : a7mc_init_request_body
  sign_spki: Buffer
  wrap_spki: Buffer
} {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 12)
  if (__body[0] !== 1) throw new Error('invalid body version')
  exact_string(__body[1], 'a7mc-desktop')
  exact_string(__body[2], '1')
  canonical_uuid(__body[3])
  semver(__body[4])
  build_id(__body[5])
  b64url_32(__body[6])
  exact_string(__body[7], 'ecdsa-p256-sha256')
  const __sign_spki = spki(__body[8], 'sign')
  exact_string(__body[9], 'ecdh-p256')
  const __wrap_spki = spki(__body[10], 'wrap')
  exact_string(__body[11], 'claimed')
  return { body: __body as a7mc_init_request_body, sign_spki: __sign_spki, wrap_spki: __wrap_spki }

}

/**
 * @description parse the exact locked start request body.
 * @param {string} encoded canonical body base64url
 * @returns {{ body: a7mc_start_request_body; sign_spki: Buffer; wrap_spki: Buffer }} validated fields
 */
export function a7mc_parse_start_body(encoded: string): {
  body     : a7mc_start_request_body
  sign_spki: Buffer
  wrap_spki: Buffer
} {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 7)
  if (__body[0] !== 1) throw new Error('invalid body version')
  b64url_32(__body[1])
  const __sign_spki = spki(__body[2], 'sign')
  const __wrap_spki = spki(__body[3], 'wrap')
  semver(__body[4])
  build_id(__body[5])
  b64url_32(__body[6])
  return { body: __body as a7mc_start_request_body, sign_spki: __sign_spki, wrap_spki: __wrap_spki }

}

/**
 * @description parse the exact locked refresh request body.
 * @param {string} encoded canonical body base64url
 * @returns {a7mc_refresh_request_body} validated body
 */
export function a7mc_parse_refresh_body(encoded: string): a7mc_refresh_request_body {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 6)
  if (__body[0] !== 1) throw new Error('invalid body version')
  canonical_uuid(__body[1])
  exact_string(__body[2])
  if (!__decimal_pattern.test(__body[2])) throw new Error('invalid generation')
  b64url_32(__body[3])
  semver(__body[4])
  build_id(__body[5])
  return __body as a7mc_refresh_request_body

}

/**
 * @description validate the unchanged refresh wire shape for a stored v3 session.
 * @param {string} encoded canonical body base64url
 * @returns {a7mc_refresh_request_body} validated purpose-bound session refresh
 */
export function a7mc_parse_refresh_v3_body(encoded: string): a7mc_refresh_request_body {

  const __body = a7mc_parse_body(encoded)
  exact_array(__body, 6)
  if (__body[0] !== 1) throw new Error('invalid body version')
  exact_string(__body[1])
  if (__uuid_v4_pattern.exec(__body[1])?.[0] !== __body[1]) throw new Error('invalid device UUID')
  exact_string(__body[2])
  if (/^[1-9][0-9]*$/.exec(__body[2])?.[0] !== __body[2] || BigInt(__body[2]) > 18_446_744_073_709_551_615n) {
    throw new Error('invalid generation')
  }
  b64url_32(__body[3])
  exact_string(__body[4])
  a7mc_validate_v3_version(__body[4])
  v3_build_id(__body[5])
  return __body as a7mc_refresh_request_body

}

/**
 * @description compare strict Rust-compatible SemVer precedence without numeric precision loss.
 * @param {string} current current client version
 * @param {string} minimum minimum accepted version
 * @returns {boolean} true when current meets minimum, ignoring build metadata
 */
export function a7mc_v3_version_allowed(current: string, minimum: string): boolean {

  a7mc_validate_v3_version(current)
  a7mc_validate_v3_version(minimum)
  const __parse = (value: string) => {
    const __version = value.split('+')[0]
    const __hyphen  = __version.indexOf('-')
    return {
      core: (__hyphen < 0 ? __version : __version.slice(0, __hyphen)).split('.').map(BigInt),
      pre : __hyphen < 0 ? [] : __version.slice(__hyphen + 1).split('.'),
    }
  }
  const __current = __parse(current)
  const __minimum = __parse(minimum)
  for (let __index = 0; __index < 3; __index++) {
    if (__current.core[__index] !== __minimum.core[__index]) {
      return __current.core[__index] > __minimum.core[__index]
    }
  }
  if (__current.pre.length === 0 || __minimum.pre.length === 0) {
    return __current.pre.length === 0
  }
  for (let __index = 0; __index < Math.min(__current.pre.length, __minimum.pre.length); __index++) {
    const __left  = __current.pre[__index]
    const __right = __minimum.pre[__index]
    if (__left === __right) continue
    const __left_numeric  = /^[0-9]+$/.test(__left)
    const __right_numeric = /^[0-9]+$/.test(__right)
    if (__left_numeric && __right_numeric) return BigInt(__left) > BigInt(__right)
    if (__left_numeric !== __right_numeric) return !__left_numeric
    return __left > __right
  }
  return __current.pre.length >= __minimum.pre.length

}

/**
 * @description compare strict three-part client versions without prerelease aliases.
 * @param {string} current current client version
 * @param {string} minimum minimum accepted version
 * @returns {boolean} true when current is at least minimum
 */
export function a7mc_version_allowed(current: string, minimum: string): boolean {

  semver(current)
  semver(minimum)
  const __current = current.split('.').map(Number)
  const __minimum = minimum.split('.').map(Number)
  for (let __index = 0; __index < 3; __index++) {
    if (__current[__index] > __minimum[__index]) return true
    if (__current[__index] < __minimum[__index]) return false
  }
  return true

}

/**
 * @description return the locked HTTP and retry behavior for one machine error code.
 * @param {a7mc_error_code} code machine-readable error
 * @param {number} [retry_after_ms] optional bounded retry delay override
 * @returns {{ spec: a7mc_error_spec; body: a7mc_error_body }} exact error contract
 */
export function a7mc_error(
  code          : a7mc_error_code,
  retry_after_ms?: number,
): { spec: a7mc_error_spec; body: a7mc_error_body } {

  const __base  = __errors[code]
  const __retry = retry_after_ms === undefined
    ? __base.retry_after_ms
    : Math.max(0, Math.min(60_000, Math.floor(retry_after_ms)))
  const __now = Math.floor(Date.now() / 1000)
  return {
    spec: { ...__base, retry_after_ms: __retry },
    body: [1, code, __base.retryable, String(__retry), String(__now)],
  }

}
