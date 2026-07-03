// - LGS_INIT pre-init extraction — pulls a single top-level `LGS_INIT(function() ... end)` block off    - \\
// - the uploaded script BEFORE weave/wrap, so the developer's pre-auth setup code (anti-cheat bypass /   - \\
// - key UI) is stored separately and delivered to the loader as a bsdata slot — never woven/wrapped/obf. - \\
// - parity with Luarmor's LRM_INIT_SCRIPT: appears ONCE, top-level only, argument is an anon function.   - \\
// -                                                                                                        - \\
// - SAFETY: AST-based (tree-sitter-luau, the SAME parser weave.ts uses) — never regex, so a              - \\
// - `"LGS_INIT(...)"` string literal or a comment is never mistaken for the macro. fail-closed: any rule - \\
// - violation rejects the upload (returns { error }). a script tree-sitter can't parse cleanly is left   - \\
// - untouched (downstream wrap/validate/luraph still runs on the unchanged source). the strip preserves  - \\
// - line count (blank lines) so validate_wrapped's wrapped→user error-line translation stays exact.       - \\

import { get_luau_parser } from '@core/loader/weave'

// - 8 KB cap on the extracted body. generous for setup / key-UI; bounded so the per-player bootstrap   - \\
// - (which carries the slot) never bloats. enforced HERE at the upload boundary, not just the DB column. - \\
const __max_preinit_bytes = 8 * 1024
const __macro_name        = 'LGS_INIT'

export type preinit_extract_result =
  | { preinit_code: string; stripped_source: string }
  | { error: string }

/**
 * @description extract a single top-level `LGS_INIT(function() ... end)` block from a Luau script. the
 *   block body is returned as `preinit_code` and removed from `stripped_source` (replaced with equal-count
 *   blank lines to preserve line numbers). when no macro is present, returns the source unchanged with an
 *   empty `preinit_code`. any rule violation returns `{ error }` for a 400 upload reject.
 * @param {string} source - raw user Luau source (post-BOM-strip)
 * @returns {Promise<preinit_extract_result>} extracted body + stripped source, or a validation error
 */
export async function extract_preinit(source: string): Promise<preinit_extract_result> {

  const parser = await get_luau_parser()

  // - un-parseable Luau → leave untouched (never harden a valid-but-edge script out of upload; same     - \\
  // - never-break stance weave_source takes). parser.parse can also THROW ("table index is out of       - \\
  // - bounds") on some inputs — catch it and treat as un-parseable, not a 500.                          - \\
  let tree: ReturnType<typeof parser.parse>
  try {
    tree = parser.parse(source)
  } catch {
    return { preinit_code: '', stripped_source: source }
  }
  if (!tree || tree.rootNode.hasError) {
    return { preinit_code: '', stripped_source: source }
  }

  // - every LGS_INIT(...) CALL anywhere in the tree (to enforce single-occurrence + top-level). the      - \\
  // - `identifier` guard means `tbl.LGS_INIT(...)` (dot_index_expression) / `o:LGS_INIT()` are NOT       - \\
  // - matched — only a bare `LGS_INIT(...)` call.                                                          - \\
  const matches = tree.rootNode.descendantsOfType('function_call').filter(fc => {
    const callee = fc.namedChild(0)
    return callee?.type === 'identifier' && callee.text === __macro_name
  })

  if (matches.length === 0) return { preinit_code: '', stripped_source: source }
  if (matches.length > 1) {
    return { error: 'LGS_INIT may only appear once, at the top of your script.' }
  }

  const fc = matches[0]

  // - top-level only: a top-level call's parent is the `chunk` root; nested (inside a function/block)    - \\
  // - has parent `block` → reject.                                                                        - \\
  if (fc.parent?.type !== 'chunk') {
    return { error: 'LGS_INIT must be at the top level of your script, not nested inside a function or block.' }
  }

  // - argument must be a single anonymous function: LGS_INIT(function() ... end). - \\
  const args = fc.namedChildren.find(c => c?.type === 'arguments')
  const fn   = args?.namedChildren.find(c => c?.type === 'function_definition')
  if (!fn) {
    return { error: 'LGS_INIT requires a function argument: LGS_INIT(function() ... end).' }
  }

  // - byte-accurate slicing: tree-sitter indices are BYTE offsets; a Buffer keeps multi-byte chars sane. - \\
  const buf   = Buffer.from(source, 'utf8')
  const block = fn.namedChildren.find(c => c?.type === 'block')
  const preinit_code = block ? buf.subarray(block.startIndex, block.endIndex).toString('utf8') : ''

  if (Buffer.byteLength(preinit_code, 'utf8') > __max_preinit_bytes) {
    return { error: `LGS_INIT body is too large (max ${__max_preinit_bytes / 1024} KB).` }
  }

  // - the extracted body must itself parse cleanly so the loader never loadstring's garbage. re-parse    - \\
  // - with tree-sitter (Luau-aware) — luaparse would false-reject valid Luau inside the body.             - \\
  if (preinit_code.trim().length > 0) {
    let check: ReturnType<typeof parser.parse>
    try {
      check = parser.parse(preinit_code)
    } catch {
      return { error: 'LGS_INIT body has a syntax error.' }
    }
    if (!check || check.rootNode.hasError) {
      return { error: 'LGS_INIT body has a syntax error.' }
    }
  }

  // - strip the ENTIRE call span, replacing with the same number of newlines so every following line     - \\
  // - keeps its original number (validate_wrapped translates wrapped→user error lines positionally).      - \\
  const removed       = buf.subarray(fc.startIndex, fc.endIndex).toString('utf8')
  const newline_count = (removed.match(/\n/g) || []).length
  const replacement   = '\n'.repeat(newline_count)
  const stripped_source =
    buf.subarray(0, fc.startIndex).toString('utf8') + replacement + buf.subarray(fc.endIndex).toString('utf8')

  return { preinit_code, stripped_source }

}
