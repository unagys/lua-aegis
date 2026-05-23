'use client'

// - production-only console silencer. neutralizes log/warn/info/debug/trace/dir at module load; - \\
// - console.error tetap idup biar error beneran nyampe ke devtools. handle log dari node_modules - \\
// - (HeroUI aria warnings, dsb) yang nggak ke-strip Next removeConsole.                            - \\
if (typeof window !== 'undefined' && process.env.NODE_ENV === 'production') {

  const __noop = () => {}

  console.log   = __noop
  console.warn  = __noop
  console.info  = __noop
  console.debug = __noop
  console.trace = __noop
  console.dir   = __noop

}

/**
 * @description Mounts as a null React node — the actual silencing happens via the module-level
 *   side effect above when this file is imported. Drop one instance at the top of the root layout.
 * @returns {null} renders nothing
 */
export function ConsoleSilencer(): null {

  return null

}
