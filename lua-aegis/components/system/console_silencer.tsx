'use client'

// - production-only console silencer. neutralizes log/warn/info/debug/trace/dir at module load; - \\
// - console.error stays live so real errors still reach devtools. covers node_modules logs      - \\
// - (HeroUI aria warnings and friends) that Next's removeConsole does not strip.                 - \\
if (typeof window !== 'undefined' && process.env.NODE_ENV === 'production') {

  const __noop = () => {}

  console.log   = __noop
  console.warn  = __noop
  console.info  = __noop
  console.debug = __noop
  console.trace = __noop
  console.dir   = __noop

}

// - development-only noise from third-party internals that app code cannot fix at the source.     - \\
// - react-aria: HeroUI's PopoverTrigger wraps a plain div in <Pressable>, and offscreen           - \\
// - (display:none) mobile triggers fail its focusable check; a controlled Drawer/Popover renders  - \\
// - a DialogTrigger with no pressable child. motion: useScroll wants the scroll container to be   - \\
// - non-static, but the container here is <html> — making that relative would re-anchor every     - \\
// - absolutely positioned layer app-wide, and the offset walk is already correct without it.      - \\
// - all three are stripped from production builds. drop entries once upstream stops emitting.     - \\
const __muted_dev_warnings = [
  'A PressResponder was rendered without a pressable child.',
  '<Pressable> child must be focusable.',
  'Please ensure that the container has a non-static position',
]

// - dev-only console.error noise. the React canary vendored by Next 16.3 warns on any <script>     - \\
// - rendered from a component; its suppression gate (isScriptDataBlock) only exempts a non-JS      - \\
// - `type`, which would stop the script from running. the theme boot in <head> is SSR-emitted and  - \\
// - executes during HTML parse — verified in the served markup — so only the message is wrong.     - \\
// - keep this list to exact upstream strings and drop entries once upstream stops emitting them.   - \\
const __muted_dev_errors = [
  'Encountered a script tag while rendering React component.',
]

/**
 * @description Tests a console argument list against a mute list by first-argument prefix.
 * @param {unknown[]} args - the raw console arguments
 * @param {string[]} muted - exact upstream message prefixes to drop
 * @returns {boolean} true when the call should be swallowed
 */
function is_muted(args: unknown[], muted: string[]): boolean {

  const __first = args[0]

  return typeof __first === 'string' && muted.some((__msg) => __first.startsWith(__msg))

}

if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {

  const __original_warn = console.warn.bind(console)
  const __original_error = console.error.bind(console)

  console.warn = (...args: unknown[]) => {

    if (is_muted(args, __muted_dev_warnings)) {
      return
    }

    __original_warn(...args)

  }

  console.error = (...args: unknown[]) => {

    if (is_muted(args, __muted_dev_errors)) {
      return
    }

    __original_error(...args)

  }

}

/**
 * @description Mounts as a null React node — the actual silencing happens via the module-level
 *   side effect above when this file is imported. Drop one instance at the top of the root layout.
 * @returns {null} renders nothing
 */
export function ConsoleSilencer(): null {

  return null

}
