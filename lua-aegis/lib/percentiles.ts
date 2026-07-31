// - percentile / mean helpers for sampled telemetry. kept out of the controller so the rounding and - \\
// - the "too few samples" rule are unit-testable in isolation.                                      - \\

export interface percentile_pair {
  p50: number
  p95: number
}

/**
 * @description p50 + p95 of a numeric sample, nearest-rank, rounded to 3 decimals. returns null below
 *   two samples: a single beacon is an anecdote, and presenting it as a percentile invites false
 *   confidence. input is not mutated.
 * @param {number[]} values - unsorted samples.
 * @returns {percentile_pair | null}
 */
export function percentiles(values: number[]): percentile_pair | null {

  if (values.length < 2) return null

  const __sorted = [...values].sort((a, b) => a - b)
  const __at = (q: number): number => {
    const __idx = Math.min(__sorted.length - 1, Math.max(0, Math.ceil(q * __sorted.length) - 1))
    return Math.round(__sorted[__idx] * 1000) / 1000
  }

  return { p50: __at(0.5), p95: __at(0.95) }

}

/**
 * @description arithmetic mean rounded to 2 decimals, or null for an empty sample.
 * @param {number[]} values
 * @returns {number | null}
 */
export function mean(values: number[]): number | null {

  if (values.length === 0) return null
  return Math.round((values.reduce((acc, v) => acc + v, 0) / values.length) * 100) / 100

}
