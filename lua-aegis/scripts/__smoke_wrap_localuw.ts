// - throwaway smoke for P0.1 secure __uw delivery (chunk-local binding). delete after verifying.    - \\
// - proves: (1) all 3 wrapper modes pass the line-count assertion (a throw = upload brick), (2)      - \\
// - woven-local emits a chunk-level `local __uw` BEFORE the body + `__uw = <UW>` assign + NO setfenv - \\
// - `['__uw']` inject + NO global __uw store, (3) the body's __uw(...) calls sit AFTER the decl,      - \\
// - (4) the whole woven-local output parses as Lua 5.1, (5) legacy/un-woven stay byte-compatible.    - \\
// - uses a FAKE woven body + sentinel so it needs no web-tree-sitter wasm.                            - \\

import * as luaparse              from 'luaparse'
import { wrap_script_static }     from '../core/loader/wrap_script'

let __ok = 0, __fail = 0
function A(cond: boolean, label: string): void {
  if (cond) { __ok++;   console.log(`[OK]   ${label}`) }
  else      { __fail++; console.error(`[FAIL] ${label}`) }
}

// - simulate a woven body: a string literal already replaced by a __uw(...) call. - \\
const __woven    = 'local u = (__uw("deadbeef","aGVsbG8"))\nlocal n = 5\nprint(u, n)\n'
const __sentinel = { salt: 'aabbccdd', ct: 'c2VudGluZWw', plaintext: 'AEGIS_OK' }
const __plain    = 'local u = "plain value"\nprint(u)\n'

let unwoven: { wrapped: string } | undefined
let legacy : { wrapped: string } | undefined
let local  : { wrapped: string } | undefined

// !!! 1. none may THROW — a throw means the line-count assertion drifted = every upload bricks !!! \\
try { unwoven = wrap_script_static(__plain) ;                   A(true, '1a un-woven: no throw (line count ok)') }
catch (e) { A(false, '1a un-woven THREW: ' + (e as Error).message) }
try { legacy  = wrap_script_static(__woven, __sentinel, false); A(true, '1b woven-legacy: no throw (line count ok)') }
catch (e) { A(false, '1b woven-legacy THREW: ' + (e as Error).message) }
try { local   = wrap_script_static(__woven, __sentinel, true);  A(true, '1c woven-local: no throw (line count ok)') }
catch (e) { A(false, '1c woven-local THREW: ' + (e as Error).message) }

// - env-flag path (no explicit param) must match explicit true. - \\
process.env.LUA_AEGIS_WEAVE_LOCAL_UW = '1'
let local_via_flag: { wrapped: string } | undefined
try { local_via_flag = wrap_script_static(__woven, __sentinel); A(true, '1d woven-local via env flag: no throw') }
catch (e) { A(false, '1d woven-local via env flag THREW: ' + (e as Error).message) }
delete process.env.LUA_AEGIS_WEAVE_LOCAL_UW

if (unwoven && legacy && local && local_via_flag) {
  const uw = unwoven.wrapped
  const lg = legacy.wrapped
  const lw = local.wrapped

  // !!! 2. woven-local structure !!! \\
  A(/(^|\n)local __uw(\n| )/.test(lw),          '2a local: chunk-level `local __uw` declaration present')
  A(/(^|\n)__uw = \w+/.test(lw),                '2b local: `__uw = <UW>` assign present')
  A(!lw.includes("['__uw']"),                   '2c local: NO setfenv [\'__uw\'] inject')
  A(!lw.includes('getgenv'),                    '2d local: NO getgenv in wrapper')
  A(!/_G\s*\[\s*['"]__uw/.test(lw) && !/getgenv\(\)\s*\[\s*['"]__uw/.test(lw), '2e local: no _G/getgenv __uw GLOBAL store (no leak)')
  const declIdx = lw.indexOf('local __uw')
  const callIdx = lw.indexOf('__uw("')
  A(declIdx >= 0 && callIdx > declIdx,          '2f local: body __uw(...) call comes AFTER the local decl')
  // - per-call random idents → outputs never byte-match; compare FORMAT (line count + decl) instead. - \\
  A(lw.split('\n').length === local_via_flag.wrapped.split('\n').length
    && /(^|\n)local __uw(\n| )/.test(local_via_flag.wrapped),
                                                '2g local: env-flag path yields the same local-uw format')

  // !!! 3. woven-local must be syntactically valid Lua (validate_wrapped uses luaparse 5.1) !!! \\
  try { luaparse.parse(lw, { luaVersion: '5.1' }); A(true, '3a local: wrapped output parses as Lua 5.1') }
  catch (e) { A(false, '3a local: PARSE FAILED → ' + (e as Error).message) }

  // !!! 4. legacy + un-woven regression (byte-compatible behavior) !!! \\
  A(lg.includes("['__uw']"),                    '4a legacy: setfenv [\'__uw\'] inject still present')
  A(!/(^|\n)local __uw(\n| )/.test(lg),         '4b legacy: NO chunk-level `local __uw`')
  A(!uw.includes('__uw'),                       '4c un-woven: no __uw token at all')

  console.log(`[lines] unwoven=${uw.split('\n').length} legacy=${lg.split('\n').length} local=${lw.split('\n').length}`)
}

console.log(`\n[SMOKE] ${__ok} ok, ${__fail} failed`)
process.exit(__fail === 0 ? 0 : 1)
