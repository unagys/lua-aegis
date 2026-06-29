'use client'

// - deploy-race recovery. each deploy swaps .next ← .next.new with brand-new chunk hashes, so a tab - \\
// - that loaded the page BEFORE the deploy holds HTML pointing at chunk hashes the new build no      - \\
// - longer serves. when it lazy-loads one (route nav / dynamic import / prefetch) it 404s and the    - \\
// - bundler throws "Failed to load chunk … from module …". a hard reload re-fetches the document     - \\
// - (now pointing at the fresh hashes) and self-heals. reset() can't — it re-renders the same tree.  - \\

// - match both turbopack + webpack message shapes, plus native ESM dynamic-import failures. - \\
const __chunk_error_patterns = [
  'Failed to load chunk',                       // - turbopack runtime              - \\
  'ChunkLoadError',                             // - webpack error name             - \\
  'Loading chunk',                              // - webpack message                - \\
  'Loading CSS chunk',                          // - webpack css                    - \\
  'error loading dynamically imported module',  // - native ESM dynamic import      - \\
]

// - one reload per window. a second chunk failure inside the window means the reload didn't fix it  - \\
// - (chunk genuinely gone for a non-deploy reason) → stop, so we never loop the page forever.       - \\
const __reload_guard_key = '__atmc__chunk_reload_at'
const __reload_window_ms  = 10_000

/**
 * @description Detect whether an error is a code-split chunk load failure (turbopack or webpack).
 * @param {unknown} error - the caught error from an error boundary
 * @returns {boolean} true when the error looks like a chunk-load failure
 */
export function is_chunk_load_error(error: unknown): boolean {

  if (!error) return false

  const __name     = (error as { name?: string }).name ?? ''
  const __message  = (error as { message?: string }).message ?? ''
  const __haystack = `${__name} ${__message}`

  return __chunk_error_patterns.some((pattern) => __haystack.includes(pattern))

}

/**
 * @description Attempt a one-time hard reload to recover from a deploy-race chunk failure. Guarded by
 *   a short time window so a chunk that is genuinely missing never triggers an infinite reload loop.
 * @returns {boolean} true when a reload was triggered, false when the guard suppressed it
 */
export function recover_from_chunk_error(): boolean {

  if (typeof window === 'undefined') return false

  try {
    const __last = Number(window.sessionStorage.getItem(__reload_guard_key) ?? '0')
    const __now  = Date.now()

    if (__now - __last < __reload_window_ms) return false

    window.sessionStorage.setItem(__reload_guard_key, String(__now))
  } catch {
    // - sessionStorage blocked (private mode / disabled): reload once unguarded rather than not at all. - \\
  }

  window.location.reload()

  return true

}
