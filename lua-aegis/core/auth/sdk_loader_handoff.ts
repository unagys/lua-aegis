import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import * as ak1                                      from '@core/crypto/ak1'
import * as env                                      from '@/lib/env'

const __handoff_prefix = 'LH2.'
const __handoff_ttl_s  = 120

interface sdk_loader_handoff_payload {
  v: 2
  s: string
  k: string
  e: number
  n: string
  f: string
  z: string
}

function __keys(): { cipher: string; master: Buffer } {

  const __secret = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  return {
    cipher: createHmac('sha256', __secret).update('sdk-loader-handoff-cipher-v2').digest('hex'),
    master: createHmac('sha256', __secret).update('sdk-loader-handoff-mac-v2').digest(),
  }

}

function __canonical(payload: Omit<sdk_loader_handoff_payload, 'z'>): string {

  return [
    'sdk-loader-handoff-v2',
    payload.v,
    payload.s,
    payload.k,
    payload.e,
    payload.n,
    payload.f,
  ].join('\0')

}

/**
 * @description Mint a short-lived, script-bound SDK loader handoff token.
 * @param {string} script_id - Validated script UUID.
 * @param {string} user_key - Validated 32-character user key.
 * @param {string} fingerprint_hash - Current executor fingerprint hash.
 * @returns {string} Opaque LH2 handoff token.
 */
export function mint_sdk_loader_handoff(script_id: string, user_key: string, fingerprint_hash: string): string {

  const __base: Omit<sdk_loader_handoff_payload, 'z'> = {
    v: 2,
    s: script_id,
    k: user_key,
    e: Math.floor(Date.now() / 1000) + __handoff_ttl_s,
    n: randomBytes(16).toString('hex'),
    f: fingerprint_hash,
  }
  const __key = __keys()
  const __payload: sdk_loader_handoff_payload = {
    ...__base,
    z: createHmac('sha256', __key.master).update(__canonical(__base)).digest('hex'),
  }

  return __handoff_prefix + ak1.ak1_encrypt(JSON.stringify(__payload), __key.cipher)

}

/**
 * @description Verify an SDK loader handoff against the request identity and expiry.
 * @param {string} token - Opaque LH2 handoff token.
 * @param {string} script_id - Script UUID from the authenticated init body.
 * @param {string} user_key - User key from the authenticated init query.
 * @param {string} fingerprint_hash - Current executor fingerprint hash.
 * @returns {boolean} True only for an authentic, live, identity-bound token.
 */
export function verify_sdk_loader_handoff(token: string, script_id: string, user_key: string, fingerprint_hash: string): boolean {

  if (typeof token !== 'string' || token.length < 64 || token.length > 4096 || !token.startsWith(__handoff_prefix)) {
    return false
  }

  try {
    const __key       = __keys()
    const __plaintext = ak1.ak1_decrypt(token.slice(__handoff_prefix.length), __key.cipher)
    if (!__plaintext) return false

    const __payload = JSON.parse(__plaintext) as Partial<sdk_loader_handoff_payload>
    const __now     = Math.floor(Date.now() / 1000)
    if (__payload.v !== 2 || __payload.s !== script_id || __payload.k !== user_key || __payload.f !== fingerprint_hash) return false
    if (!Number.isInteger(__payload.e) || (__payload.e as number) < __now || (__payload.e as number) > __now + __handoff_ttl_s + 5) return false
    if (typeof __payload.n !== 'string' || !/^[0-9a-f]{32}$/.test(__payload.n)) return false
    if (typeof __payload.f !== 'string' || !/^[0-9a-f]{64}$/.test(__payload.f)) return false
    if (typeof __payload.z !== 'string' || !/^[0-9a-f]{64}$/.test(__payload.z)) return false

    const __base: Omit<sdk_loader_handoff_payload, 'z'> = {
      v: 2,
      s: __payload.s,
      k: __payload.k,
      e: __payload.e as number,
      n: __payload.n,
      f: __payload.f,
    }
    const __expected = createHmac('sha256', __key.master).update(__canonical(__base)).digest()
    const __actual   = Buffer.from(__payload.z, 'hex')
    return __actual.length === __expected.length && timingSafeEqual(__actual, __expected)
  } catch {
    return false
  }

}
