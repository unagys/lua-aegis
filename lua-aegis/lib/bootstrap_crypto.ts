// - shared AES-256-GCM transport for the reward bootstrap response. uses @noble/hashes +        - \\
// - @noble/ciphers (pure-JS, audited, MIT) so it works in EVERY runtime context — production    - \\
// - HTTPS, dev on localhost, dev on LAN IP, browser private-mode, Node 18+, all the same.        - \\
// -                                                                                                - \\
// - WebCrypto's `crypto.subtle` was a non-starter: browsers gate it behind secure-context, so     - \\
// - hitting the dev server at http://192.168.1.5:3000 left subtle undefined. noble has no such   - \\
// - constraint — it's just JavaScript.                                                            - \\
// -                                                                                                - \\
// - threat model:                                                                                   - \\
// -   - bypassers used to probe /bootstrap to learn fingerprinting=true / require_dc_oauth2=true /    - \\
// -     turnstile_sitekey to decide what to spoof. encryption raises the bar — they now have to       - \\
// -     reverse-engineer __get_pepper() before they can read the policy.                              - \\
// -   - key is derived from a hardcoded pepper + random per-request salt. rotate the pepper at any    - \\
// -     time by editing __pepper_parts — every shipped bypass script breaks until they reverse again. - \\
// -                                                                                                    - \\
// - this is friction, not bulletproof crypto: client must hold the key material, so a determined       - \\
// - attacker can always extract it. goal is to break drive-by bypassers, not nation-states.            - \\

import { gcm }              from '@noble/ciphers/aes.js'
import { randomBytes }       from '@noble/ciphers/webcrypto.js'
import { sha256, sha512 }     from '@noble/hashes/sha2.js'

// - the pepper is composed at runtime from these parts. NEVER store the final pepper as a single    - \\
// - constant — grepping for it would be trivial. each part is 16 bytes; we mix them via SHA-512.     - \\
// - bumping any single byte invalidates every shipped client's cached pepper, so rotating is as       - \\
// - simple as changing one value here.                                                                - \\
const __pepper_parts: number[][] = [
  [0x4F, 0x2A, 0x91, 0xE3, 0xBE, 0x7D, 0xCC, 0x11, 0x6A, 0xF2, 0x84, 0x59, 0x37, 0xAB, 0xD0, 0x6E],
  [0xAE, 0xBE, 0x7D, 0x4F, 0x91, 0x2A, 0xE3, 0x4F, 0x12, 0x88, 0xC4, 0x33, 0x9F, 0x05, 0xB1, 0x72],
  [0xD1, 0x05, 0xB1, 0x72, 0x6E, 0xAB, 0xD0, 0x37, 0x59, 0x84, 0xF2, 0x6A, 0x11, 0xCC, 0x7D, 0xBE],
]

// - extra mix-in that XORs across the parts so the pepper byte sequence has no obvious structure - \\
const __mix_constant = 0x9C

function __get_pepper(): Uint8Array {

  const buf = new Uint8Array(48)
  for (let i = 0; i < __pepper_parts.length; i++) {
    const part = __pepper_parts[i]
    for (let j = 0; j < part.length; j++) {
      buf[i * 16 + j] = part[j] ^ (__mix_constant + i)
    }
  }
  // - one round of SHA-512 → take middle 32 bytes. the bigger hash + slice means an attacker can't  - \\
  // - shortcut by hashing only the small parts.                                                       - \\
  return sha512(buf).slice(16, 48)

}

function __derive_key(salt: Uint8Array): Uint8Array {

  const pepper = __get_pepper()
  const material = new Uint8Array(pepper.length + salt.length)
  material.set(pepper, 0)
  material.set(salt, pepper.length)
  return sha256(material)                  // - 32 bytes → AES-256 key - \\

}

// - both Node 18+ and every modern browser ship btoa / atob as globals. NO Buffer fallback —    - \\
// - referencing Buffer in this file forced Next.js to attempt a node-polyfill bundle for the     - \\
// - client, which fails silently and aborts the page's hydration before useEffect ever runs.    - \\
function __b64_encode(bytes: Uint8Array): string {

  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)

}

function __b64_decode(s: string): Uint8Array {

  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out

}

/**
 * @description encrypt a JSON-serializable payload for transport in the bootstrap response.
 *   returns a single opaque base64 string packing `salt(16) || IV(12) || ciphertext+tag`. all
 *   policy fields PLUS Discord identity now live inside this blob — the /b wire response is just
 *   `{ d: <this string> }` with nothing readable on the outside.
 * @param {unknown} payload  any JSON-serializable value
 * @returns {Promise<string>}
 */
export async function encrypt_bootstrap(payload: unknown): Promise<string> {

  const salt = randomBytes(16)
  const iv   = randomBytes(12)
  const key  = __derive_key(salt)
  const plaintext  = new TextEncoder().encode(JSON.stringify(payload))
  const ciphertext = gcm(key, iv).encrypt(plaintext)
  // - layout: salt(16) | IV(12) | ciphertext+tag. one string ships everything the client needs   - \\
  // - to derive the key + decrypt. no separate `salt` field on the wire.                           - \\
  const blob = new Uint8Array(salt.length + iv.length + ciphertext.length)
  blob.set(salt, 0)
  blob.set(iv, salt.length)
  blob.set(ciphertext, salt.length + iv.length)
  return __b64_encode(blob)

}

/**
 * @description decrypt a bootstrap blob produced by encrypt_bootstrap. used by the landing page
 *   on mount. throws on tampering — the AES-GCM tag fails verification.
 * @param {string} blob_b64  combined salt+IV+ciphertext from /b's `d` field
 * @returns {Promise<T>}
 */
export async function decrypt_bootstrap<T>(blob_b64: string): Promise<T> {

  const blob = __b64_decode(blob_b64)
  if (blob.length < 16 + 12 + 16) throw new Error('bootstrap blob too short')
  const salt = blob.slice(0, 16)
  const iv   = blob.slice(16, 16 + 12)
  const ct   = blob.slice(16 + 12)
  const key  = __derive_key(salt)
  const plaintext = gcm(key, iv).decrypt(ct)
  return JSON.parse(new TextDecoder().decode(plaintext)) as T

}
