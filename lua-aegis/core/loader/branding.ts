// - LuaAegis branding header. prepended to BOTH the wrapped output (wrap_script_static) and the   - \\
// - luraph-obfuscated output (schedule_obfuscation_async) so the credit / copyright is visible to   - \\
// - anyone who AK1-decrypts the served blob.                                                         - \\
// -                                                                                                    - \\
// - sourced from branding.lua (sibling file) so the ASCII art needs ZERO escaping in TS — the file is   - \\
// - valid Lua block-comment syntax and gets read at module init via process.cwd() — same pattern as     - \\
// - loader.template.lua (see patch_loader.ts).                                                           - \\
// -                                                                                                       - \\
// - line-count invariant: __wrap_header_lines (in wrap_script.ts) MUST equal __branding_lines + the static - \\
// - wrapper line count after minify. validate_wrapped's user_source_line translation depends on this.      - \\
// - wrap_script_static enforces the invariant via a runtime guard at module init.                           - \\
// -                                                                                                          - \\
// - DEPLOY NOTE: branding.lua must be in `outputFileTracingIncludes` for any API route that imports this     - \\
// - module (script create + update). otherwise Next.js standalone build won't ship the .lua file and the     - \\
// - readFileSync will throw at runtime.                                                                       - \\

import { readFileSync } from 'node:fs'
import { join }         from 'node:path'

const __branding_path = join(process.cwd(), 'core', 'loader', 'branding.lua')

// - normalize trailing newline so concat with the wrapper doesn't merge the last branding line with - \\
// - the wrapper's first line. file ALWAYS ends with \n by design.                                   - \\
const __raw = readFileSync(__branding_path, 'utf-8')

// - SECURITY: assert branding is exactly one Lua block comment. defends against malicious modifications - \\
// - to branding.lua (an internal-trust file) that could inject executable code via `]] <code> --[[`     - \\
// - patterns. catches the threat at module load — wrap_script_static will refuse to start.              - \\
if (!/^--\[\[[\s\S]*?\]\]\s*$/.test(__raw.trimEnd())) {
  throw new Error('branding.lua must be a single Lua block comment (--[[ ... ]])')
}

// - additional check: no `]]` should appear inside the body. scan everything between the opening --[[ - \\
// - and the FINAL ]]. if any intermediate ]] is found, the comment closes early and code injection is  - \\
// - possible. this is paranoid (the regex above already enforces single-comment form) but cheap.        - \\
const __body_start = __raw.indexOf('--[[') + 4
const __body_end   = __raw.lastIndexOf(']]')
const __body       = __raw.slice(__body_start, __body_end)
if (__body.includes(']]')) {
  throw new Error('branding.lua body must not contain `]]` (would close comment early and allow code injection)')
}

export const __branding = __raw.endsWith('\n') ? __raw : __raw + '\n'

// - visible line count = total chunks minus 1 for the trailing empty element produced by the final \n. - \\
// - this is the value validate_wrapped uses to translate wrapped_line back to user_source_line.        - \\
export const __branding_lines = __branding.split('\n').length - 1
