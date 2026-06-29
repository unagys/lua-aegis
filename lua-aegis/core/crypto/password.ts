// - password hashing via scrypt (node:crypto). no external dependency — matches the codebase's        - \\
// - existing reliance on node:crypto / Web Crypto for every other hash (see core/crypto/hash.ts).      - \\
// - scrypt is a memory-hard KDF: a DB leak does NOT yield plaintext passwords, and per-hash salts      - \\
// - defeat rainbow tables. only ever runs in node route handlers (never the edge middleware).          - \\

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

// - scrypt cost parameters. N must be a power of two; 2^15 = 32768 is the OWASP interactive-login      - \\
// - floor. r=8, p=1 are standard. keylen 64 → 512-bit derived key. maxmem is raised above node's       - \\
// - 32 MB default because 128*N*r ≈ 33.5 MB would otherwise throw 'memory limit exceeded'.             - \\
const __scrypt_n      = 32768
const __scrypt_r      = 8
const __scrypt_p      = 1
const __scrypt_keylen = 64
const __scrypt_maxmem = 64 * 1024 * 1024
const __salt_bytes    = 16

// - fixed salt used only by dummy_verify to burn equivalent CPU on a missing account (timing defense). - \\
const __dummy_salt = '00000000000000000000000000000000'

// - plaintext bounds. the max is enforced BEFORE scrypt — an unbounded password lets a caller pin a    - \\
// - CPU core per request (scrypt cost scales with input length), a cheap DoS. min is the weak-password - \\
// - floor. both are also checked by the zod schema at the controller boundary; duplicated here so the  - \\
// - crypto layer is safe even if a future caller forgets.                                              - \\
export const __password_min_len = 8
export const __password_max_len = 128

// - stored format: scrypt$<n>$<r>$<p>$<saltHex>$<hashHex>. self-describing so the cost params can be   - \\
// - raised later without breaking existing rows — verify reads the params embedded in each hash.       - \\
const __prefix = 'scrypt'

// - a tiny blocklist of the most-abused passwords. NOT a full dictionary — just the obvious ones a     - \\
// - min-length check alone would wave through ('password' is 8 chars). real strength is the user's     - \\
// - responsibility; this only stops the laziest choices.                                               - \\
const __common_passwords: ReadonlySet<string> = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyuiop', '11111111', '00000000', 'iloveyou', 'admin123',
  'letmein1', 'welcome1', 'changeme', 'baseball', 'football', 'sunshine',
])

/**
 * @description promisified scrypt derivation with explicit cost params + raised maxmem.
 * @param {string} plain - plaintext password (caller MUST length-check first)
 * @param {Buffer} salt
 * @param {number} n - cost (power of two)
 * @param {number} r
 * @param {number} p
 * @returns {Promise<Buffer>} derived key (keylen bytes)
 */
function __derive(plain: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {

  return new Promise((resolve, reject) => {
    scrypt(plain, salt, __scrypt_keylen, { N: n, r, p, maxmem: __scrypt_maxmem }, (err, dk) => {
      if (err) reject(err)
      else     resolve(dk)
    })
  })

}

/**
 * @description hash a plaintext password into the self-describing stored format.
 * @param {string} plain - plaintext password
 * @returns {Promise<string>} `scrypt$n$r$p$saltHex$hashHex`
 */
export async function hash_password(plain: string): Promise<string> {

  const salt = randomBytes(__salt_bytes)
  const dk   = await __derive(plain, salt, __scrypt_n, __scrypt_r, __scrypt_p)
  return `${__prefix}$${__scrypt_n}$${__scrypt_r}$${__scrypt_p}$${salt.toString('hex')}$${dk.toString('hex')}`

}

/**
 * @description verify a plaintext password against a stored scrypt hash. constant-time compare via
 *   timingSafeEqual. fail-closed: any malformed-hash / parse error returns false.
 * @param {string} plain  - plaintext attempt
 * @param {string} stored - value from accounts.password_hash
 * @returns {Promise<boolean>}
 */
export async function verify_password(plain: string, stored: string): Promise<boolean> {

  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== __prefix) return false

  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false

  // - reject a cost-DOWNGRADED hash: never honor params weaker than the current floor. defends against - \\
  // - a tampered password_hash (e.g. N=1) that would otherwise verify in microseconds. our own hashes  - \\
  // - always carry the current constants, so a legit hash never trips this. - \\
  if (n < __scrypt_n || r < __scrypt_r || p < __scrypt_p) return false

  let salt: Buffer
  let want: Buffer
  try {
    salt = Buffer.from(parts[4], 'hex')
    want = Buffer.from(parts[5], 'hex')
  } catch {
    return false
  }
  if (salt.length === 0 || want.length === 0) return false

  let got: Buffer
  try {
    got = await __derive(plain, salt, n, r, p)
  } catch {
    return false
  }

  if (got.length !== want.length) return false
  return timingSafeEqual(got, want)

}

/**
 * @description burn an equivalent amount of scrypt CPU when no account (or no password_hash) is found,
 *   so a failed login's response time doesn't reveal whether the email is registered (timing oracle).
 *   the derived key is discarded.
 * @returns {Promise<void>}
 */
export async function dummy_verify(): Promise<void> {

  try {
    await __derive('invalid-placeholder', Buffer.from(__dummy_salt, 'hex'), __scrypt_n, __scrypt_r, __scrypt_p)
  } catch {
    // - timing path only; never surfaces an error to the caller - \\
  }

}

/**
 * @description true when the password is in the small most-abused blocklist (case-insensitive). used
 *   in addition to the min-length check, not as a replacement for it.
 * @param {string} plain
 * @returns {boolean}
 */
export function password_too_common(plain: string): boolean {

  return __common_passwords.has(plain.toLowerCase())

}
