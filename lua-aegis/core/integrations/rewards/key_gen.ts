import { randomBytes }  from 'node:crypto'

// - server-side key + token helpers used by the rewards public flow. server-only —     - \\
// - lives under core/ rather than lib/ so the client bundle never picks it up.            - \\
// - format matches existing keys produced by _random_ffa_key in core/loader/patch_loader.ts - \\

const __script_key_charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/**
 * @description generate a 32-char alphanumeric script key. format matches the FFA loader's
 *   internal key generator so a key issued by the rewards flow is indistinguishable from one
 *   minted by the whitelist/redeem path — the v9 loader needs no change to accept it.
 * @returns {string} 32-char [A-Za-z0-9]
 */
export function generate_script_key(): string {

  const bytes = randomBytes(32)
  return Array.from(bytes).map(b => __script_key_charset[b % __script_key_charset.length]).join('')

}

/**
 * @description generate a 32-hex token (16 random bytes). used for click_token, start_token,
 *   and per-checkpoint finish_token. opaque to the visitor; the server treats it as a session id.
 * @returns {string} 32-char lowercase hex
 */
export function generate_hex_token(): string {

  return randomBytes(16).toString('hex')

}
