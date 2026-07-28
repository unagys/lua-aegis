'use client'

import { useEffect, useState } from 'react'

// - deploy-race recovery. each deploy swaps .next ← .next.new with brand-new chunk hashes, so a tab - \\
// - that loaded the page BEFORE the deploy holds HTML pointing at chunk hashes the new build no      - \\
// - longer serves. when it lazy-loads one (route nav / dynamic import / prefetch) it 404s and the    - \\
// - bundler throws "Failed to load chunk … from module …". a hard reload re-fetches the document     - \\
// - (now pointing at the fresh hashes) and self-heals. reset() can't — it re-renders the same tree.  - \\

// - match both turbopack + webpack message shapes, plus native ESM dynamic-import failures. - \\
const __chunk_error_patterns = [
  'Failed to load chunk',                       // - turbopack runtime                    - \\
  'ChunkLoadError',                             // - webpack error name                   - \\
  'Loading chunk',                              // - webpack message                      - \\
  'Loading CSS chunk',                          // - webpack css                          - \\
  'error loading dynamically imported module',  // - native ESM dynamic import (Chrome)   - \\
  'Importing a module script failed',           // - native ESM dynamic import (Safari)   - \\
]

// - one reload per window. a second chunk failure inside the window means the reload didn't fix it  - \\
// - (chunk genuinely gone for a non-deploy reason) → stop, so we never loop the page forever.       - \\
const __reload_guard_key = '__atmc__chunk_reload_at'
const __reload_window_ms  = 10_000

// - fallback guard for when sessionStorage is blocked (private mode / CSP). without it the catch    - \\
// - path would reload unguarded every load and loop forever on a genuinely-missing chunk.          - \\
let __mem_guard_at = 0

/**
 * @description Detect whether an error is a code-split chunk load failure (turbopack or webpack).
 * @param {unknown} error - the caught error or rejection reason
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

  const __now = Date.now()

  try {
    const __last = Number(window.sessionStorage.getItem(__reload_guard_key) ?? '0')

    if (__now - __last < __reload_window_ms) return false

    window.sessionStorage.setItem(__reload_guard_key, String(__now))
  } catch {
    // - sessionStorage blocked: fall back to an in-memory guard so we still reload at most once. - \\
    if (__now - __mem_guard_at < __reload_window_ms) return false

    __mem_guard_at = __now
  }

  window.location.reload()

  return true

}

/**
 * @description Listen for chunk failures that escape the React error boundaries — a rejected dynamic
 *   import() from an event handler, or a stale <Link> prefetch (partialPrefetching is on). These
 *   surface as unhandled rejections, not render errors, so the boundary never sees them.
 * @returns {() => void} cleanup that removes the listener
 */
export function install_chunk_recovery_listener(): () => void {

  if (typeof window === 'undefined') return () => {}

  const __on_rejection = (event: PromiseRejectionEvent) => {

    if (!is_chunk_load_error(event.reason)) return

    // - swallow only when we actually reload; a suppressed guard should still surface the error. - \\
    if (recover_from_chunk_error()) event.preventDefault()

  }

  window.addEventListener('unhandledrejection', __on_rejection)

  return () => window.removeEventListener('unhandledrejection', __on_rejection)

}

/**
 * @description Shared error-boundary wiring: detect a chunk failure and hard-reload once. Exposes
 *   reload_blocked so the UI can switch to manual-reload copy when the guard suppressed the reload.
 * @param {unknown} error - the error passed to the boundary
 * @returns {{ is_chunk: boolean; reload_blocked: boolean }} chunk-error flag + suppressed-reload flag
 */
// - camelCase on purpose: react only recognises a custom hook when it is named useXxx. a snake_case - \\
// - name hides it from rules-of-hooks, devtools and the compiler, so hooks are the one exception to - \\
// - the repo naming convention.                                                                      - \\
export function useChunkRecovery(error: unknown): { is_chunk: boolean; reload_blocked: boolean } {

  const __is_chunk                    = is_chunk_load_error(error)
  const [reload_blocked, set_blocked] = useState(false)

  useEffect(() => {

    if (__is_chunk && !recover_from_chunk_error()) set_blocked(true)

  }, [__is_chunk])

  return { is_chunk: __is_chunk, reload_blocked }

}

/**
 * @description The two copy variants shown for a chunk failure — single source for both boundaries.
 * @param {boolean} reload_blocked - true once an auto-reload was attempted and the chunk still failed
 * @returns {string[]} the copy lines for ErrorScreen
 */
export function chunk_error_lines(reload_blocked: boolean): string[] {

  return reload_blocked
    ? ['We could not load part of the app.', 'Please reload the page to continue.']
    : ['A new version was just released.', 'Reloading to apply the update…']

}
