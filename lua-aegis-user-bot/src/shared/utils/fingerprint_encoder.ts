import { createHash } from 'node:crypto'

// - deterministic visual-fingerprint encoder used by the session detail view. takes any string    - \\
// -  (region code, executor name, ip hash, roblox uid, hwid hash, ...) and renders a stable       - \\
// -  6-square emoji row by hashing the input and slicing 18 bits of the digest into 6 colour      - \\
// -  buckets. same input always produces the same row, different inputs almost always differ.    - \\
// -                                                                                                - \\
// -  null / empty input → six em-dashes so the layout stays aligned even when a field is missing.  - \\

const __palette: readonly string[] = [
  '\u{1F7E5}', // - red    — 0b000 - \\
  '\u{1F7E7}', // - orange — 0b001 - \\
  '\u{1F7E8}', // - yellow — 0b010 - \\
  '\u{1F7E9}', // - green  — 0b011 - \\
  '\u{1F7E6}', // - blue   — 0b100 - \\
  '\u{1F7EA}', // - purple — 0b101 - \\
  '\u{1F7EB}', // - brown  — 0b110 - \\
  '\u{2B1B}',  // - black  — 0b111 - \\
]

const __empty_row = '— — — — — —'

/**
 * @description encode a string into a deterministic 6-emoji row (visual fingerprint).
 *   sha256(input) → take the first 18 bits → 6 chunks of 3 bits → map each chunk to a fixed
 *   8-emoji palette. callers use it to render visual identity rows that humans can compare
 *   at a glance without exposing the raw value.
 * @param {string | null | undefined} input
 * @returns {string} 6 emoji squares joined by single spaces, or six em-dashes for null/empty.
 */
export function encode_fingerprint_row(input: string | null | undefined): string {

  if (input === null || input === undefined) return __empty_row
  if (typeof input !== 'string' || input.length === 0) return __empty_row

  const __digest = createHash('sha256').update(input).digest()

  // - 18 bits = first 3 bytes of the digest. shift each 3-bit window out into a palette index. - \\
  const __bits = (__digest[0] << 16) | (__digest[1] << 8) | __digest[2]

  const __squares: string[] = []
  for (let i = 5; i >= 0; i--) {
    const __chunk = (__bits >> (i * 3)) & 0b111
    __squares.push(__palette[__chunk])
  }

  return __squares.join(' ')

}
