// - fingerprint emoji — deterministic 6-emoji row derived from a string. used in execution-log    - \\
// - webhooks to give owners a fast visual signal whether two executions came from the same source. - \\
// - same input always renders the same row; different inputs produce visually distinct rows.       - \\

import { createHash } from 'node:crypto'

// - 7-color palette. ⬛ acts as the "blank" slot (≈1/7 chance per cell) so rows feel sparser. - \\
const __palette = ['🟥', '🟦', '🟩', '🟨', '🟧', '🟪', '⬛'] as const

/**
 * @description build a deterministic 6-emoji block from an arbitrary string input.
 *   SHA-1 hash → first 6 bytes → each byte mod 7 indexes the palette. used per-field
 *   (region, executor, IP, Roblox UID) in the whitelisted execution-log webhook so the
 *   owner can eyeball-correlate fingerprints across multiple executions without leaking
 *   the underlying values.
 * @param {string} value - any string (HWID hash, IP hash, executor name, Roblox UID, region code, etc.)
 * @returns {string} six emoji glyphs concatenated, no separators
 */
export function fingerprint_row(value: string): string {

  // - empty input → all-blank row. signals "no data captured for this field" so the owner doesn't  - \\
  // - mistake the deterministic SHA-1("") output for a real fingerprint. without this, every empty  - \\
  // - region/uid renders the SAME 6-emoji row across executions.                                     - \\
  if (!value) return '⬛⬛⬛⬛⬛⬛'

  const __hash = createHash('sha1').update(value).digest()
  let __out    = ''
  for (let __i = 0; __i < 6; __i++) {
    __out += __palette[__hash[__i] % __palette.length]
  }
  return __out

}
