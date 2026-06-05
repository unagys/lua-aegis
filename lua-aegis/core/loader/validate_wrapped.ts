// - lua wrap-output validator — invoked after wrap_script_static, before the upload to R2.        - \\
// - purpose: catch syntax errors in the wrap output AT UPLOAD TIME (not at runtime in the executor) - \\
// - so the owner gets immediate feedback with a line number translated back to the original source.  - \\
// -                                                                                                    - \\
// - cases caught:                                                                                       - \\
// -   - stray `end` at the top level of user source (the output:5553 case that triggered this redesign) - \\
// -   - unfinished string / long-bracket comment                                                          - \\
// -   - unbalanced `function ... end`                                                                      - \\
// -   - random unexpected tokens                                                                             - \\
// -                                                                                                            - \\
// - LIMITATION: this uses luaparse mode 5.1 (Lua spec, NOT Luau). Roblox uses Luau, which has extensions      - \\
// - (type annotations like `local x: number`, the `continue` keyword, if-expressions). if a user uploads a    - \\
// - Luau script using those, the validator will reject it even though it is valid at Roblox runtime.           - \\
// - mitigation: see section I in the plan file. if this becomes a problem, swap parser for a Luau-aware one.    - \\

import * as luaparse                  from 'luaparse'
import { __wrap_header_lines }        from '@core/loader/wrap_script'

export type validate_result =
  | { ok: true }
  | {
      ok               : false
      message          : string
      wrapped_line     : number
      column           : number
      user_source_line : number
      context          : string
    }

/**
 * @description validate a wrapped lua source via luaparse 5.1. on failure, translate the error
 *   line in the wrapped output back to the user source line by subtracting the fixed header
 *   line count. include a ±2 line context window for owner-facing diagnostics.
 *
 * @param {string} wrapped         - the wrap_script_static output
 * @param {string} raw_user_source - the original user source (pre-wrap), used to extract context
 * @param {number} [header_lines]  - wrapped-output lines before the user source, from
 *                                    wrap_script_static's return. defaults to the fixed
 *                                    __wrap_header_lines baseline (un-woven). pass the dynamic value
 *                                    so the translation stays exact for woven / polymorphic wrappers.
 * @returns {validate_result} `{ ok: true }` or full diagnostics with user_source_line
 */
export function validate_wrapped(
  wrapped         : string,
  raw_user_source : string,
  header_lines     : number = __wrap_header_lines,
): validate_result {

  try {
    luaparse.parse(wrapped, { luaVersion: '5.1' })
    return { ok: true }
  } catch (e: unknown) {
    const err            = e as { line?: number; column?: number; message?: string }
    const wrapped_line   = typeof err.line   === 'number' ? err.line   : 0
    const column         = typeof err.column === 'number' ? err.column : 0
    const message        = typeof err.message === 'string' ? err.message : 'parse error'

    // - translate back to the user source position. clamp to 1 so we never return 0/negative if the - \\
    // - error happens to be inside the header (should not occur normally — if it does, the template - \\
    // - has a bug).                                                                                  - \\
    const user_source_line = Math.max(1, wrapped_line - header_lines)

    return {
      ok               : false,
      message          ,
      wrapped_line     ,
      column           ,
      user_source_line ,
      context          : _extract_context(raw_user_source, user_source_line),
    }
  }

}

/**
 * @description extract a ±2 line context window with a line-number prefix per line. used in error
 *   responses so the owner can immediately see the offending line without opening an editor.
 * @param {string} src  - raw user source
 * @param {number} line - 1-indexed target line
 * @returns {string} formatted multi-line context with `   N| ` prefix
 */
function _extract_context(src: string, line: number): string {

  const lines = src.split('\n')
  const lo    = Math.max(0, line - 2)
  const hi    = Math.min(lines.length, line + 1)

  return lines.slice(lo, hi)
    .map((l, i) => `${(lo + i + 1).toString().padStart(3)}| ${l}`)
    .join('\n')

}
