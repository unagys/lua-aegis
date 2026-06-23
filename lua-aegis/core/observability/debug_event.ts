import { write_debug_record }                    from './debug_redis_store'
import { should_dm }                             from './debug_dm_policy'
import { dispatch_dm }                           from './debug_dm'
import type { debug_event_input, debug_record }  from './debug_types'

export type { debug_event_input, debug_severity, debug_domain, debug_identity } from './debug_types'

// - SATU pintu masuk observability. tiap event → redis (SEMUA severity) + DM (subset error|warn lewat - \\
// - gate dedup). fire-and-forget + total try/catch: TIDAK PERNAH throw / block ke request path caller. - \\

/**
 * @description record one debug/activity event. writes to Redis (all severities) and, for
 *   error|warn, dispatches a JSON-file DM to the owner through the anti-spam gate. never throws,
 *   never blocks — safe to call from any hot path (auth, claim, render).
 * @param {debug_event_input} input
 * @returns {void}
 */
export function debug_event(input: debug_event_input): void {

  try {
    const __record: debug_record = {
      ...input,
      ts        : Date.now(),
      requestid : crypto.randomUUID(),
    }

    // - lapis 1: SEMUA event masuk redis. - \\
    write_debug_record(__record)

    // - lapis 2: cuma error|warn yang lanjut ke DM. - \\
    if (__record.severity === 'notable') return

    void (async () => {
      try {
        const __decision = await should_dm(__record)
        if (__decision.should_send) dispatch_dm(__record, __decision.suppressed_count)
      } catch {
        // - DM path must never bubble. - \\
      }
    })()
  } catch {
    // - observability must NEVER throw into the caller. - \\
  }

}
