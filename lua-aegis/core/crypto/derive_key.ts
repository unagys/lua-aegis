// - cdn key derivation — shared between preload endpoint and auth/start - \\

import { createHmac } from 'node:crypto'

/**
 * @description derive the cdn_key from bootstrap verifier fields.
 *   both /api/v8/preload and /api/v8/auth/start derive the same key independently,
 *   so only a client holding a valid bootstrap can decrypt the cdn blob.
 *
 * @param {number} seed   - uint32 random seed from _bsdata0
 * @param {number} va     - uint32 verifier_a = MD5(secret+seed)[0:8] as uint32
 * @param {number} vb     - uint32 verifier_b = MD5(secret+seed)[8:16] as uint32
 * @param {string} secret - BOOTSTRAP_SECRET env var
 * @returns {string} 32-char hex key suitable for AK1 cipher
 */
export function derive_cdn_key(seed: number, va: number, vb: number, secret: string): string {

  const data = `${seed >>> 0}:${va >>> 0}:${vb >>> 0}`
  return createHmac('sha256', secret).update(data).digest('hex').slice(0, 32)

}

/**
 * @description derive a stable cdn_key for FFA scripts.
 *   FFA scripts skip Kkr validation — key is derived from script_uuid + secret only.
 *   both /api/v8/preload and /api/v8/auth/start use this for sessions with key_label = 'ffa'.
 *
 * @param {string} script_uuid - UUID of the script
 * @param {string} secret      - BOOTSTRAP_SECRET env var
 * @returns {string} 32-char hex key
 */
export function derive_ffa_cdn_key(script_uuid: string, secret: string): string {

  return createHmac('sha256', secret).update('ffa:' + script_uuid).digest('hex').slice(0, 32)

}
