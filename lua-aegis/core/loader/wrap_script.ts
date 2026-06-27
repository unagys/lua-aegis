// - lua script wrapper — wrap-once architecture (run once at owner upload, not per-request).        - \\
// - vs the previous version: per-request entropy (32 random ids, 7 checksums, 8 spot checks,         - \\
// - cdn_marker HMAC, wrap_ts) has been removed. cdn_key validation is now implicit via AK1 — if the   - \\
// - cdn_key is wrong, AK1 decrypt produces garbage that cannot be parsed as Lua.                       - \\
// - entry contract: the wrapped chunk MUST be invoked with EXACTLY one varg (cdn_key). previous       - \\
// - versions tolerated a 4-arg legacy invocation (_arg, _proof, _nonce, _ts); that path was dropped    - \\
// - because the v9 loader never sends it, and the extra arity widened the attack surface.              - \\
// -                                                                                                     - \\
// - the wrap_script_static output is built once per upload. v9 can return only a preload marker and    - \\
// - deliver a per-session re-keyed body from /auth/start (format-2 / format-1 rekey).                 - \\
// -                                                                                                       - \\
// - injection_id = random identifier used to inject cdn_key (passed via varargs `...`) into the user      - \\
// - script env. generated once per script and persisted in scripts.injection_id so delivery knows which    - \\
// - identifier was baked (used later if any feature needs to know the injection target).                    - \\
// -                                                                                                          - \\
// - wrapper role: runtime anti-tamper + env injection. final auth proof is v9 envelope, nonce,        - \\
// - session binding, Luraph, format-2 storage, and per-session rekey.                                - \\

import { randomBytes, createHmac } from 'node:crypto'
import { __branding, __branding_lines } from '@core/loader/branding'
import { weave_local_uw_enabled, wrap_poly_enabled, wrap_l85_enabled } from '@core/loader/weave_flag'

// - legacy cdn_marker derivation: kept for loader compatibility, not a wrapper auth check. - \\
// - v9.auth_start still ships `m`; wrap_script_static does not validate it.                - \\
/**
 * @description derive a server-bound cdn_marker. legacy — no longer validated by the wrapper since
 *   the wrap-once transition, but still shipped to the loader for backwards compatibility.
 * @param {string} cdn_key          - 32-char hex key
 * @param {string} script_uuid      - script UUID
 * @param {string} bootstrap_secret - BS_SECRET, server-only
 * @returns {string} HMAC-SHA256(BS_SECRET, 'wrap:' + cdn_key + ':' + script_uuid) as hex
 */
export function _derive_cdn_marker(cdn_key: string, script_uuid: string, bootstrap_secret: string): string {
  return createHmac('sha256', bootstrap_secret)
    .update('wrap:' + cdn_key + ':' + script_uuid)
    .digest('hex')
}

// - valid lua identifier chars - \\
const __ID_START = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const __ID_CHARS = __ID_START + '0123456789'

// - the static wrapper portion line count after minify (excludes branding). when wrap_script_static  - \\
// - prepends __branding, the total header lines = __branding_lines + __static_wrapper_lines.          - \\
const __static_wrapper_lines = 89

// - effective header line count for validate_wrapped's user_source_line translation. computed once   - \\
// - at module load to stay in sync with branding.lua's actual line count.                              - \\
export const __wrap_header_lines = __branding_lines + __static_wrapper_lines

/**
 * @description strip lua single-line comments and collapse whitespace to minimize wire size.
 *   safe because Lua is whitespace-agnostic. preserves string literals (the header has no `--`
 *   inside any string). only minifies the wrapper portion — user source is appended verbatim.
 * @param {string} src - lua source with `--` line comments and indentation
 * @returns {string} minified lua source — semantically identical, ~40% smaller
 */
function _minify_lua(src: string): string {

  return src
    .split('\n')
    .map(line => line.replace(/\s*--[^\n]*$/, ''))   // - strip trailing/full-line comments - \\
    .map(line => line.replace(/^\s+/, '').replace(/\s+$/, ''))   // - trim - \\
    .map(line => line.replace(/[ \t]+/g, ' '))   // - collapse internal runs of spaces/tabs - \\
    .filter(line => line.length > 0)             // - drop blank lines - \\
    .join('\n')

}

/**
 * @description generate a random valid lua identifier (8–14 chars, letter-start)
 * @returns {string} random lua identifier
 */
function _random_id(): string {

  const buf = randomBytes(16)
  const len = 8 + (buf[0] % 7)
  let   id  = __ID_START[buf[1] % __ID_START.length]
  for (let i = 2; i < len; i++) id += __ID_CHARS[buf[i] % __ID_CHARS.length]
  return id

}

/**
 * @description allocate N unique random lua identifiers in one call.
 * @param {number} count - number of unique identifiers to produce
 * @returns {string[]} array of unique random identifiers
 */
function _random_ids(count: number): string[] {

  const seen: Set<string> = new Set()
  const out : string[]    = []
  while (out.length < count) {
    const id = _random_id()
    if (!seen.has(id)) { seen.add(id); out.push(id) }
  }
  return out

}

/**
 * @description Fisher–Yates shuffle using crypto entropy; returns a NEW array (input untouched).
 *   used to randomize the order of the order-independent SHUFFLE_POOL checks per upload — a
 *   semantically-equivalent transform (reordering side-effect-free checks never changes the kick
 *   decision), so it cannot introduce a false-positive.
 * @param {readonly T[]} arr - array to shuffle
 * @returns {T[]} a new, shuffled array
 */
function _shuffle<T>(arr: readonly T[]): T[] {

  const out = arr.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomBytes(1)[0] % (i + 1)
    const t = out[i]; out[i] = out[j]; out[j] = t
  }
  return out

}

/**
 * @description escape an arbitrary string for safe interpolation INTO a single-quoted Lua string
 *   literal. defensive codegen: today the interpolated values (sentinel salt/ct/plaintext, kick
 *   message) are derived/hardcoded with a safe charset, but escaping makes the generator injection-
 *   proof if any source ever changes — a stray quote/backslash/newline could break out of the
 *   literal and neutralize a gate (e.g. `' or true`). also splits a literal `--` (which _minify_lua
 *   strips as a Lua comment even mid-string, truncating the line — a REAL risk for the base64url
 *   `ct`, whose alphabet includes `-`): `\45` is the Lua decimal escape for `-`, so it survives
 *   minification and decodes back to `-` at runtime. no-op on safe inputs → canonical byte-identity
 *   unchanged.
 * @param {string} s - raw string to embed
 * @returns {string} escaped string safe inside a single-quoted Lua literal
 */
function _lua_str_escape(s: string): string {

  return String(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    // - zero-PAD the decimal escape (`\045` not `\45`): Lua reads up to 3 decimal digits, so an unpadded - \\
    // - `\45` FOLLOWED BY a digit (base64url `ct` can emit `--7`) becomes `\457` > 255 = "decimal escape - \\
    // - too large" → chunk won't compile. `\045` is exactly 3 digits so a trailing digit stays separate. - \\
    // - byte-identical on the un-woven path (no `--` there) → canonical wrapper unchanged.                - \\
    .replace(/--/g, '-\\045')

}

/**
 * @description wrap a user lua script with the static loader-bound preamble. called ONCE when the
 *   owner uploads (or updates) a script. the result is then obfuscated and may be inner-encrypted
 *   before R2 storage.
 *
 *   these runtime layers harden execution, but they are not final authorization. server-side v9
 *   envelope, nonce, session binding, format-2/rekey delivery, and Luraph carry the leak boundary.
 *
 *   the wrapper layers (each defensive layer is independent, every UNC-dependent layer is wrapped
 *   in type-checks so non-UNC executors silently skip the layer):
 *
 *     L1. snapshot core refs (type, pcall, error, setfenv, getfenv, setmetatable, string.match,
 *         tostring, string.format, string.byte, loadstring, select) — defends against globals
 *         being patched AFTER snapshot.
 *
 *     L2. snapshot UNC-executor introspection refs (isfunctionhooked, iscclosure, islclosure,
 *         newcclosure, setstackhidden) — used by L5/L8–L10.
 *
 *     L3. CACHE PLAYERS + KICK METHOD — capture Players service + LocalPlayer.Kick early, before
 *         user code can hook \`__namecall\` on game / replace _G.game / hook game:GetService.
 *         K uses these cached refs instead of resolving them at kick time.
 *
 *     L4. KICK FN — 3-pronged + halt: cached Kick + setfenv(0,{}) (nuke env) + pcall'd error
 *         (kick UI/audit) → finally a nil-call halt (\`local _n; _n()\`) which raises a runtime
 *         error via VM call mechanism, propagating up to the loader's outer pcall regardless of
 *         whether \`error\` itself was hooked. NOTE: the previous \`while true do task.wait end\`
 *         prong was removed — under Luraph obfuscation it manifested as a "freeze after executed"
 *         when fired (script appeared executed in the executor log but UI hung). nil-call halt
 *         is a clean failure path that cooperates with the loader's script_exec_failed handling.
 *
 *     L5. HARDEN K — setstackhidden (skip K from debug.getcallstack). post-harden: verify K is still
 *         callable. NOTE: prior newcclosure-wrap+reassign of K was REMOVED (a hookable newcclosure that
 *         returns a no-op would make K a no-op → every gate dead); K holds no secret. each gate also
 *         fires an independent `(nil)()` halt so a no-op'd K can't bypass the wrapper
 *         (\`type(K) == 'function'\`) — catches harden ops that silently corrupt K.
 *
 *     L5.5. ARITY CHECK — \`select('#', ...) == 1\`. the chunk MUST be invoked with exactly one
 *           varg (cdn_key). 0 args = bypass attempt; 2+ args = unknown caller pattern.
 *
 *     L6. BEHAVIORAL TESTS — verify built-ins return expected values for known inputs:
 *           - type(T_) == 'function' (T_ self-validity)
 *           - type(nil)=='nil', type({})=='table', type(0)=='number'
 *           - pcall(noop returning 42) returns (true, 42)
 *           - select('#', pcall(noop returning 1,2)) == 3 (catches pcall return-count drop)
 *           - pcall(noop returning true) returns (true) (catches pcall hooks that ALWAYS return false)
 *           - pcall(error, 'test') returns false (catches pcall hooks that ALWAYS return true)
 *           - tostring(42) == '42'
 *           - string.format('%d', 42) == '42'
 *           - string.byte('A') == 65
 *           - type(_G) == 'table' (catches _G replacement / nilling)
 *         catches lying replacements that pass closure-type checks but tamper with behavior.
 *
 *     L7. LOADSTRING PROBE — when loadstring is available, COMPILE-ONLY check (don't execute the
 *         returned function — avoids running attacker-supplied code if loadstring is hooked).
 *         verifies LS('return 42') returns a function.
 *
 *     L8. HOOK DETECTION — isfunctionhooked on snapshotted type/pcall/error/setfenv/setmetatable/
 *         string.match + self-check IFH(IFH). catches \`hookfunction(target, hook)\` style hooks.
 *
 *     L9. C-CLOSURE VERIFICATION — iscclosure on the same set must return true. catches
 *         \`hookfunction(type, my_lua_fn)\` replacements that overwrite with a Lua function.
 *
 *     L10. LUA-CLOSURE NEGATIVE — islclosure on type/pcall/setfenv must return false. complements L9.
 *
 *     L11. VM ARITHMETIC SANITY — verify basic VM ops: \`1 + 1 == 2\`, \`'a' .. 'b' == 'ab'\`,
 *          \`(false or 2) == 2\`. catches deep VM tampering (custom Lua VM that overrides ops).
 *
 *     L12. TOC (TIME-OF-CHECK) GUARD — compare snapshotted refs (T_, PC, ERR, ...) against current
 *          live globals (type, pcall, error, ...). catches \`_G.type = fake\` style rebinding done
 *          AFTER our initial snapshot.
 *
 *     L13. CDN KEY SHAPE GATE — verify varargs \`...\` is a 32-char lowercase hex string
 *          (derive_cdn_key format). invalid format → invocation outside the normal pipeline.
 *
 *     L14. ENV INJECTION — expose cdn_key under a random identifier (injection_id).
 *
 *     L14.5. INJECTION LEAK CHECK — \`_G[injection_id] == nil\`. injection_id is placed in our INNER
 *            anon's env via setfenv(1, ...), NOT in _G. if _G[injection_id] is non-nil, attacker
 *            either set up \`setmetatable(_G, { __index = sniff_fn })\` (intercepting all global
 *            reads) or directly poked the value into _G — both are tampering signals.
 *
 *     L15. CDN KEY SHAPE GATE (REDUNDANT) — re-check AFTER env injection. defense-in-depth:
 *          if the original L13 was patched out, this catches.
 *
 *   note: prior versions had a hash-chain check (getfunctionhash pre/post compare) that proved
 *   too false-positive under Luraph obfuscation (the VM-managed \`type\` returns inconsistent
 *   hashes). it was removed in favor of simpler L7–L9 closure-state checks.
 *
 *   any failure → kick. the gate intentionally does NOT check \`lua_aegis\` (LOCAL in
 *   loader.template.lua:53, unreachable) or other globals attackers can fake.
 *
 *   all wrapper-internal locals are randomized per-script to make static pattern-matching harder.
 *   with Luraph obfuscation, the byte pattern of the gate itself becomes hard to locate and patch out.
 *
 *   header is always __wrap_header_lines lines after minify. validate_wrapped relies on this to
 *   translate an error line in the wrapped output back to the user source line.
 *
 * @param {string} source - raw user lua source as uploaded
 * @returns {{ wrapped: string; injection_id: string }} wrapped lua source ready for R2 storage,
 *   plus the random identifier baked into the wrapper (persisted in scripts.injection_id)
 */
export function wrap_script_static(
  source         : string,
  weave_sentinel?: { salt: string; ct: string; plaintext: string },
  use_local_uw  ?: boolean,
  __ids         ?: readonly string[],   // - TEST-ONLY: inject 21 deterministic idents (prod uses _random_ids). enables byte-identical golden checks. - \\
): { wrapped: string; injection_id: string; header_lines: number } {

  // - 19 wrapper-internal random idents + injection_id + UW (weave decoder slot). all unique. - \\
  // - added vs prior version: SEL — snapshot of `select` so varargs counting in L6.5 / L4.5 / arity   - \\
  // - checks can't be bypassed by hooking `select` to lie about return-count.                          - \\
  const [
    T_, PC, ERR, SETFENV, GETFENV, SETMT, SMATCH,
    TOSTR, SFMT, SBYTE, LS, SEL,
    IFH, ICC, ILC, NCC, SSH,
    MSG, K,
    injection_id, UW,
  ] = (__ids && __ids.length >= 21 ? __ids : _random_ids(21))

  // - kick + independent un-hookable halt. `(nil)()` raises "attempt to call a nil value" even if K - \\
  // - was no-op'd / local-reassigned — every gate stays fatal without routing through K alone.       - \\
  const __kill = `${K}();(nil)()`

  // - WEAVE mode (opt-in via weave_sentinel): the chunk is invoked with a 2nd vararg = the __uw decode - \\
  // - closure the loader builds from the per-session key W. inject it into the user-script env so the  - \\
  // - woven `__uw("salt","ct")` literals resolve, and bake a sentinel check (__uw must decode a known  - \\
  // - value, else kick) — deterministic, a live session always passes; an offline/no-W run fails.      - \\
  // - when OFF (un-woven script) every snippet below is empty → the wrapper is byte-identical to the   - \\
  // - legacy 1-arg form (backward-compat: old loaders still pass 1 arg, new arity check stays ==1).    - \\
  const __weave     = !!weave_sentinel
  // - secure delivery (P0): bind __uw as a real main-chunk `local` instead of the legacy setfenv     - \\
  // - inject (which relied on the loader's leaky getgenv() publish). explicit use_local_uw wins (for - \\
  // - tests), else the env flag. only meaningful when weaving.                                        - \\
  const __local_uw  = __weave && (use_local_uw ?? weave_local_uw_enabled())
  const __sig       = __weave ? `local _arg, ${UW} = ...` : 'local _arg = ...'
  const __arity     = __weave ? '2' : '1'
  // - legacy weave delivery (flag-off bridge): inject __uw into the setfenv env. DEAD under Luraph    - \\
  // - (setfenv level-1 = the anon, not the chunk) — the loader's getgenv publish is what actually     - \\
  // - reaches the body. kept BYTE-IDENTICAL on the off path so a flag flip is a clean revert.         - \\
  const __uw_inject = (__weave && !__local_uw) ? `, ['__uw'] = ${UW}` : ''
  const __sentinel  = __weave
    ? `\n  if ${T_}(${UW}) ~= 'function' or ${UW}('${_lua_str_escape(weave_sentinel!.salt)}', '${_lua_str_escape(weave_sentinel!.ct)}') ~= '${_lua_str_escape(weave_sentinel!.plaintext)}' then ${__kill} end`
    : ''
  // - secure delivery codegen: forward-declare `local __uw` at CHUNK scope (before the do-block) so   - \\
  // - the appended woven body — lexically in the same chunk — binds its `__uw("salt","ct")` calls to  - \\
  // - it. assigned from the randomized 2nd-vararg capture ONLY after every check + the sentinel pass   - \\
  // - (K() halts otherwise; the assign is a LOCAL store inside the do-block, NEVER a global → no      - \\
  // - leak). a chunk-local is invisible to getgenv/getfenv env-loggers and survives Luraph as a       - \\
  // - local. name MUST be literal `__uw` — weave.ts hardcodes the decoder call site.                  - \\
  const __chunk_prefix = __local_uw ? 'local __uw\n' : ''
  const __uw_assign    = __local_uw ? `\n  __uw = ${UW}` : ''

  const __kick_message = '[ Luaegis ] - Session not found/outdated. Please re-run the script !'

  // - SHUFFLE_POOL — independent checks (L6 behavioral / L7 loadstring / L8 ifh / L9 icc / L10 ilc /  - \\
  // - L11 arith / L12 TOC / game-gate). order-independent + side-effect-free (each only reads the     - \\
  // - snapshotted builtins + its own locals, and only calls K() to halt) → reordering is a semantic   - \\
  // - no-op. emitted in CANONICAL order here (byte-identical to the legacy template); Phase B shuffles - \\
  // - this array per-upload. each entry = exact Lua line(s), 2-space indented, joined by newline.      - \\
  // - each unit has forms[]; forms[0] is the CANONICAL line(s) (byte-identical when poly off); forms  - \\
  // - [1+] are Boolean-EQUIVALENT idiom rewrites (commute / De Morgan / or-reorder) picked at random  - \\
  // - per upload when poly on. __ne builds equivalent forms of `a ~= b`; __chk wraps them in a gate.   - \\
  const __ne  = (a: string, b: string): string[] => [`${a} ~= ${b}`, `not (${a} == ${b})`, `${b} ~= ${a}`]
  const __chk = (conds: string[]): { forms: string[] } => ({ forms: conds.map(c => `  if ${c} then ${__kill} end`) })

  const __real_units: { forms: string[] }[] = [
    __chk(__ne(`${T_}(${T_})`, `'function'`)),
    __chk(__ne(`${T_}(nil)`, `'nil'`)),
    __chk(__ne(`${T_}({})`, `'table'`)),
    __chk(__ne(`${T_}(0)`, `'number'`)),
    { forms: [`  local _ok_b, _v_b = ${PC}(function() return 42 end)\n  if not _ok_b or _v_b ~= 42 then ${__kill} end`] },
    __chk(__ne(`${SEL}('#', ${PC}(function() return 1, 2 end))`, `3`)),
    { forms: [`  local _ok_t = ${PC}(function() return true end)\n  if not _ok_t then ${__kill} end`] },
    { forms: [`  local _ok_e = ${PC}(${ERR}, 'test')\n  if _ok_e then ${__kill} end`] },
    __chk(__ne(`${TOSTR}(42)`, `'42'`)),
    __chk(__ne(`${SFMT}('%d', 42)`, `'42'`)),
    __chk(__ne(`${SBYTE}('A')`, `65`)),
    __chk(__ne(`${T_}(_G)`, `'table'`)),
    { forms: [`  if ${T_}(${LS}) == 'function' then\n    local _ok_ls, _f_ls = ${PC}(${LS}, 'return 42')\n    if not _ok_ls or ${T_}(_f_ls) ~= 'function' then ${__kill} end\n  end`] },
    { forms: [`  if ${T_}(${IFH}) == 'function' then\n    if ${IFH}(${T_}) then ${__kill} end\n    if ${IFH}(${PC}) then ${__kill} end\n    if ${IFH}(${ERR}) then ${__kill} end\n    if ${IFH}(${SETFENV}) then ${__kill} end\n    if ${IFH}(${SETMT}) then ${__kill} end\n    if ${IFH}(${SMATCH}) then ${__kill} end\n    if ${IFH}(${IFH}) then ${__kill} end\n  end`] },
    { forms: [`  if ${T_}(${ICC}) == 'function' then\n    if not ${ICC}(${T_}) then ${__kill} end\n    if not ${ICC}(${PC}) then ${__kill} end\n    if not ${ICC}(${ERR}) then ${__kill} end\n    if not ${ICC}(${SETFENV}) then ${__kill} end\n    if not ${ICC}(${SETMT}) then ${__kill} end\n    if not ${ICC}(${SMATCH}) then ${__kill} end\n  end`] },
    { forms: [`  if ${T_}(${ILC}) == 'function' then\n    if ${ILC}(${T_}) then ${__kill} end\n    if ${ILC}(${PC}) then ${__kill} end\n    if ${ILC}(${SETFENV}) then ${__kill} end\n  end`] },
    { forms: [
      `  if 1 + 1 ~= 2 or 'a' .. 'b' ~= 'ab' or (false or 2) ~= 2 then ${__kill} end`,
      `  if (false or 2) ~= 2 or 1 + 1 ~= 2 or 'a' .. 'b' ~= 'ab' then ${__kill} end`,
      `  if 'a' .. 'b' ~= 'ab' or (false or 2) ~= 2 or 1 + 1 ~= 2 then ${__kill} end`,
    ] },
    { forms: [
      `  if type ~= ${T_} or pcall ~= ${PC} or error ~= ${ERR} or setfenv ~= ${SETFENV} or setmetatable ~= ${SETMT} or string.match ~= ${SMATCH} then ${__kill} end`,
      `  if string.match ~= ${SMATCH} or setmetatable ~= ${SETMT} or setfenv ~= ${SETFENV} or error ~= ${ERR} or pcall ~= ${PC} or type ~= ${T_} then ${__kill} end`,
    ] },
    { forms: [
      `  if ${T_}(game) ~= 'userdata' or ${T_}(workspace) ~= 'userdata' or ${T_}(task) ~= 'table' then ${__kill} end`,
      `  if ${T_}(task) ~= 'table' or ${T_}(workspace) ~= 'userdata' or ${T_}(game) ~= 'userdata' then ${__kill} end`,
    ] },
  ]

  // - new FP-safe read-only checks (Phase E) — join the pool only when poly on. L6.5 = string-table  - \\
  // - integrity (spec-guaranteed, 100% safe). L8.5 = getrawmetatable(_G) __index-hook detect, behind - \\
  // - its own canary flag + demoted to "__index IS a function" (sniffer pattern) to minimise FP,      - \\
  // - type-gated so non-UNC executors skip.                                                            - \\
  const __l65: { forms: string[] } = { forms: [`  if ${SBYTE}('A') ~= 65 or ${SMATCH}('abc', 'b') ~= 'b' then ${__kill} end`] }
  const __l85: { forms: string[] } = { forms: [`  if ${T_}(getrawmetatable) == 'function' and ${T_}(rawget) == 'function' then local _m = getrawmetatable(_G) if _m ~= nil and ${T_}(rawget(_m, '__index')) == 'function' then ${__kill} end end`] }

  // - opaque-guarded junk (Phase D): `if not (P) then K() end` where P is a PURE constant-true literal - \\
  // - expression. P is true on every conformant VM → `not P` is false → the K() is DEAD (provably     - \\
  // - never reached → cannot false-kick). real STATEMENTS, not comments (Luraph strips comments).     - \\
  const __ridx         = (n: number): number => randomBytes(1)[0] % n
  const __junk_opaques = [`7 * 3 == 21`, `10 + 5 == 15`, `100 - 1 == 99`, `8 % 3 == 2`, `6 * 7 == 42`, `12 + 12 == 24`, `#('abcde') == 5`, `('a' .. 'b') == 'ab'`, `#('') == 0`, `#('xy') == 2`]
  const __junk_unit    = (): { forms: string[] } => ({ forms: [`  if not (${__junk_opaques[__ridx(__junk_opaques.length)]}) then ${__kill} end`] })

  // - CANONICAL default (poly off) = real units in declared order, canonical form → byte-identical to - \\
  // - the legacy wrapper. poly on → real + L6.5 (+L8.5 if canary) + 3..7 junk, Fisher–Yates shuffled, - \\
  // - random idiom form per unit. every transform is a semantic no-op or dead code → kick-set frozen. - \\
  const __emit_pool = (): string => {
    if (!wrap_poly_enabled()) return __real_units.map(u => u.forms[0]).join('\n')
    const __units: { forms: string[] }[] = [...__real_units, __l65]
    if (wrap_l85_enabled()) __units.push(__l85)
    const __njunk = 3 + __ridx(5)
    for (let __j = 0; __j < __njunk; __j++) __units.push(__junk_unit())
    return _shuffle(__units).map(u => u.forms.length > 1 ? u.forms[__ridx(u.forms.length)] : u.forms[0]).join('\n')
  }
  const __pool_str = __emit_pool()

  const header = `
${__chunk_prefix}do
  ${__sig}
  local ${T_} = type
  local ${PC} = pcall
  local ${ERR} = error
  local ${SETFENV} = setfenv
  local ${GETFENV} = getfenv
  local ${SETMT} = setmetatable
  local ${SMATCH} = string.match
  local ${TOSTR} = tostring
  local ${SFMT} = string.format
  local ${SBYTE} = string.byte
  local ${LS} = loadstring or load
  local ${SEL} = select
  local ${IFH} = isfunctionhooked
  local ${ICC} = iscclosure
  local ${ILC} = islclosure
  local ${NCC} = newcclosure
  local ${SSH} = setstackhidden
  local _LP = nil
  local _Kick = nil
  ${PC}(function()
    local _Players = game:GetService('Players')
    if _Players then _LP = _Players.LocalPlayer end
    if _LP then _Kick = _LP.Kick end
  end)
  local ${MSG} = '${_lua_str_escape(__kick_message)}'
  local function ${K}()
    ${PC}(function() if _LP and _Kick then _Kick(_LP, ${MSG}) end end)
    ${PC}(function() ${SETFENV}(0, {}) end)
    ${PC}(${ERR}, ${MSG}, 0)
    local _n
    _n()
  end
  if ${T_}(${SSH}) == 'function' then ${PC}(${SSH}, ${K}, true) end
  if ${T_}(${K}) ~= 'function' then ${__kill} end
  if ${SEL}('#', ...) ~= ${__arity} then ${__kill} end
${__pool_str}
  if ${T_}(_arg) ~= 'string' or #_arg ~= 32 then ${__kill} end
  if not ${SMATCH}(_arg, '^[0-9a-f]+$') then ${__kill} end
  ${PC}(function()
    ${SETFENV}(1, ${SETMT}({ ['${injection_id}'] = _arg${__uw_inject} }, { __index = ${GETFENV}(0) }))
  end)
  if _G['${injection_id}'] ~= nil then ${__kill} end
  if ${T_}(_arg) ~= 'string' or #_arg ~= 32 or not ${SMATCH}(_arg, '^[0-9a-f]+$') then ${__kill} end${__sentinel}${__uw_assign}
end
`

  const minified = _minify_lua(header)

  // - sanity FLOOR (not equality): polymorphism (shuffle / idiom / opaque-junk) makes the exact line  - \\
  // - count vary per upload, so we no longer assert == a fixed value. the ACTUAL count is returned as - \\
  // - header_lines (below) so validate_wrapped's user_source_line translation stays exact regardless  - \\
  // - of variance. a count far below the canonical baseline = template/minifier broke → fail fast.    - \\
  const wrapper_lines = minified.split('\n').length
  if (wrapper_lines < __static_wrapper_lines - 4) {
    throw new Error(
      `wrap_script_static: minified wrapper has ${wrapper_lines} lines, below the ${__static_wrapper_lines - 4} floor — template/minifier bug.`,
    )
  }

  // - header_lines = wrapped-output lines BEFORE the user source (branding + minified wrapper).     - \\
  // - returned so validate_wrapped translates user_source_line EXACTLY even when the wrapper length - \\
  // - varies per upload (polymorphism / weave) — supersedes the fixed __wrap_header_lines baseline. - \\
  const header_lines = __branding_lines + wrapper_lines

  return {
    wrapped     : __branding + minified + '\n' + source,
    injection_id,
    header_lines,
  }

}
