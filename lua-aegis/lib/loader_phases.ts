// - loader phase telemetry validation. the loader stamps a per-phase millisecond map via __ts_boot and - \\
// - ships it on the /v9/dbg beacon; this is the gate before it reaches a jsonb column.                  - \\

const __max_phase_ms = 600000
const __max_phases   = 12

// - phase labels the loader stamps. anything outside this set is dropped: the map lands in jsonb, so an - \\
// - unbounded key space would be an attacker-controlled write.                                          - \\
const __phase_labels: ReadonlySet<string> = new Set([
  'bootstrap', 'anti_tamper_gate', 'node_ready', 'auth', 'handoff',
])

/**
 * @description keep only allowlisted phase labels with finite millisecond values, clamped to
 *   0-600000 ms and capped at 12 entries. returns null when nothing survives, so the column stays null
 *   instead of holding an empty object.
 * @param {Record<string, unknown> | undefined} raw - the loader's phase map, straight off the wire.
 * @returns {Record<string, number> | null}
 */
export function clean_phases(raw: Record<string, unknown> | undefined): Record<string, number> | null {

  if (!raw || typeof raw !== 'object') return null

  const __out: Record<string, number> = {}
  for (const [__label, __value] of Object.entries(raw)) {
    if (Object.keys(__out).length >= __max_phases) break
    if (!__phase_labels.has(__label)) continue
    if (typeof __value !== 'number' || !Number.isFinite(__value)) continue
    __out[__label] = Math.min(Math.max(__value, 0), __max_phase_ms)
  }

  return Object.keys(__out).length > 0 ? __out : null

}
