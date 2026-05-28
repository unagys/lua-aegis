import { randomBytes }    from 'node:crypto'
import { __key_alphabet,
         __key_length }   from '@/lib/constants'

// - server-side key + token helpers used by the rewards public flow. server-only —    - \\
// - lives under core/ rather than lib/ so the client bundle never picks it up.          - \\
// - charset MUST match __key_alphabet (constants.ts) so ad-reward keys pass the          - \\
// - __key_pattern validator on /keys/check, /keys/validate, /keys/revoke.                 - \\

/**
 * @description generate a 32-char mixed-case script key. uses the canonical __key_alphabet
 *   from constants so the issued key passes __key_pattern on every server-side validator
 *   (SDK pre-flight, loader validate, revoke). previously used an alphanumeric charset that
 *   embedded digits ~99.6% of the time, so ad-reward keys reliably failed SDK check.
 * @returns {string} 32-char [A-Za-z]
 */
export function generate_script_key(): string {

  const bytes = randomBytes(__key_length)
  return Array.from(bytes).map(b => __key_alphabet[b % __key_alphabet.length]).join('')

}

/**
 * @description generate a 32-hex token (16 random bytes). used for click_token, start_token,
 *   and per-checkpoint finish_token. opaque to the visitor; the server treats it as a session id.
 * @returns {string} 32-char lowercase hex
 */
export function generate_hex_token(): string {

  return randomBytes(16).toString('hex')

}
