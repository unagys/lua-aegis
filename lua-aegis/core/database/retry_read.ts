// - bounded retry-on-throw for DB ops that suffer transient infra blips (supabase/PG timeout, conn   - \\
// -  drop). returns on the first success; re-throws the LAST error only after every attempt fails so  - \\
// -  the caller keeps its existing fallback (e.g. .catch(()=>null) for a read, .catch(log) for a       - \\
// -  best-effort write). a brief hiccup self-heals; a sustained outage behaves exactly as before.      - \\
// -                                                                                                     - \\
// - SAFE ONLY for:                                                                                      - \\
// -   (a) reads that return null on a GENUINE miss (never throw) — so a real "not found" resolves to a  - \\
// -       value and never retries (no wasted latency on the legit not-found path).                       - \\
// -   (b) writes that are IDEMPOTENT — re-applying the same value is a no-op (e.g. set_fingerprint to    - \\
// -       the SAME non-null hwid, an UPDATE ... WHERE id with fixed columns).                            - \\
// - do NOT wrap non-idempotent writes (counter +1, INSERT without a unique-key backstop, or a reset     - \\
// -  that flips fingerprint→null and bumps total_resets) — a retry after a reported-failure could        - \\
// -  double-apply.                                                                                       - \\

const __retries    = 2
const __backoff_ms = 50

/**
 * @description run a throwing DB op with bounded retries + linear backoff. returns the value on the
 *   first success; re-throws the last error after every attempt has failed.
 * @param {string} label - log tag for the failing op
 * @param {() => Promise<T>} fn - the op to run (see file header for the safety contract)
 * @returns {Promise<T>}
 */
export async function retry_read<T>(label: string, fn: () => Promise<T>): Promise<T> {

  let __last: unknown
  for (let __i = 0; __i <= __retries; __i++) {
    try {
      return await fn()
    } catch (e) {
      __last = e
      if (__i < __retries) await new Promise(r => setTimeout(r, __backoff_ms * (__i + 1)))
    }
  }

  console.log(`[ - RETRY_READ - ] ${label} failed after ${__retries + 1} attempts: ${(__last as Error)?.message}`)
  throw __last

}
