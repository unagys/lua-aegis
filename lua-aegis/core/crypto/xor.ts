// - XOR encode/decode utilities for loader token verification - \\

/**
 * @description XOR two buffers cyclically (second buffer repeats if shorter)
 * @param {Uint8Array} data   - input bytes
 * @param {Uint8Array} key    - key bytes, cycled if shorter than data
 * @returns {Uint8Array}
 */
export function xor_bytes(data: Uint8Array, key: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) {
    out[i] = data[i] ^ key[i % key.length]
  }
  return out
}

/**
 * @description decode a loader token — base64url(XOR(nonce_bytes, key_bytes))
 *   token carries nonce only; hwid is injected by the executor as a request header
 * @param {string} token      - base64url-encoded XOR token (param `t`)
 * @param {string} key        - raw user key bytes (param `k`)
 * @param {number} nonce_len  - expected nonce byte length (default 16)
 * @returns {{ nonce: string } | null} null on malformed input
 */
export function decode_loader_token(
  token    : string,
  key      : string,
  nonce_len: number = 16,
): { nonce: string } | null {
  try {
    const enc       = new TextEncoder()
    const raw       = Buffer.from(token, 'base64url')
    if (raw.length < nonce_len) return null

    const key_bytes = enc.encode(key)
    const decoded   = xor_bytes(new Uint8Array(raw), key_bytes)
    const nonce     = Buffer.from(decoded.subarray(0, nonce_len)).toString('hex')

    return { nonce }
  } catch {
    return null
  }
}
