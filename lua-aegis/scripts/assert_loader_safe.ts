// - CI loader-safety guard. wired into `npm run build` via package.json. fails the build if the     - \\
// - loader template is in a known-bad state — prevents shipping a debug-mode loader, an unfilled    - \\
// - placeholder, or any of the known weak dev-fallback secret strings in checked-in server code.     - \\
// -                                                                                                  - \\
// - run manually: `npx tsx scripts/assert_loader_safe.ts`                                              - \\

import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve }                       from 'path'
import * as luaparse                          from 'luaparse'

const __root         = process.cwd()
const __template_path = join(__root, 'core', 'loader', 'loader.template.lua')

interface __check_failure {
  rule  : string
  detail: string
}

const __failures: __check_failure[] = []

// - this guard runs in two modes:                                                                  - \\
// -   1. STRICT (default in production builds): fail on dev_mode=true and on any weak fallback     - \\
// -      string in source. enforces the rotation guarantees.                                        - \\
// -   2. ADVISORY (dev / NODE_ENV !== 'production'): warn but exit 0. lets `npm run build` succeed - \\
// -      locally even with the existing dev fallbacks in tree. CI sets NODE_ENV=production.          - \\
const __strict_mode = process.env.NODE_ENV === 'production' || process.env.LOADER_SAFE_STRICT === '1'

// !!! RULE 1 — loader template hygiene !!! \\

const __template_src = readFileSync(__template_path, 'utf-8')

try {
  luaparse.parse(__template_src, { luaVersion: '5.1' })
} catch (e) {
  __failures.push({ rule: 'loader_template_parses', detail: `loader.template.lua failed to parse: ${(e as Error).message}` })
}

// - dev_mode = true must NEVER ship to production. local dev intentionally has it set, so we only - \\
// - enforce the off-state in strict mode.                                                          - \\
const __dev_mode_match = __template_src.match(/dev_mode\s*=\s*(true|false)/)
if (!__dev_mode_match) {
  __failures.push({ rule: 'dev_mode_present', detail: 'loader.template.lua does not declare dev_mode at all — config block likely corrupt' })
} else if (__dev_mode_match[1] === 'true' && __strict_mode) {
  __failures.push({ rule: 'dev_mode_off', detail: `loader.template.lua has dev_mode = true. set to false before building. (matched line: "${__dev_mode_match[0]}")` })
}

// - all build-time placeholders MUST be replaced by patch_loader.ts at render time. if any are     - \\
// - missing from the template, the per-build replace will silently no-op and the loader will run   - \\
// - with the literal placeholder string in production.                                              - \\
const __required_placeholders = [
  '__AEGIS_BASE_URL__',
  '__AEGIS_BSDATA_HMAC_KEY__',
  '__AEGIS_BSDATA_CIPHER_KEY__',
  '__AEGIS_SDK_HANDOFF_CIPHER_KEY__',
  '__AEGIS_SDK_HANDOFF_MAC_KEY__',
  '__AEGIS_LOADER_VERSION__',
]
for (const __p of __required_placeholders) {
  if (!__template_src.includes(__p)) {
    __failures.push({ rule: 'placeholder_present', detail: `loader.template.lua missing placeholder ${__p}` })
  }
}

// - protocol_version must be 9 (v9 wire is the production target post-deploy) - \\
const __pv_match = __template_src.match(/protocol_version\s*=\s*(\d+)/)
if (!__pv_match) {
  __failures.push({ rule: 'protocol_version_present', detail: 'loader.template.lua missing protocol_version field' })
} else if (parseInt(__pv_match[1], 10) < 9) {
  __failures.push({ rule: 'protocol_version_min_9', detail: `loader.template.lua has protocol_version = ${__pv_match[1]}; v9 hardening requires >= 9` })
}

// - loader key secrecy / decrypt-window hardening. - \\
if (!__template_src.includes('local __entry_user_key = select(1, ...)')) {
  __failures.push({ rule: 'entry_key_vararg', detail: 'loader.template.lua must accept private self-heal key via chunk vararg' })
}
if (!__template_src.includes('local __consumed_script_key = __entry_user_key') ||
    !__template_src.includes("local __genv_ok, __genv = stdlib.pcall(getgenv)") ||
    !__template_src.includes("stdlib.pcall(rawset, __env_tbl, 'script_key', nil)")) {
  __failures.push({ rule: 'private_and_shared_key_resolution', detail: 'loader.template.lua must prioritize the private key and clear script_key from every supported legacy environment' })
}
if (!__template_src.includes("stdlib.string.match(__candidate, '^[a-zA-Z0-9]+$')")) {
  __failures.push({ rule: 'key_shape_fail_closed', detail: 'loader.template.lua must reject non-alphanumeric keys before authentication requests' })
}
if (__template_src.includes("rawset(_G, 'script_key', user_key)") || __template_src.includes("rawset(r, 'script_key', user_key)") || __template_src.includes("rawset(s, 'script_key', user_key)")) {
  __failures.push({ rule: 'no_self_heal_global_key_restore', detail: 'self-heal must not restore user_key into global script_key' })
}
const __opaque_self_heal_calls = __template_src.match(/__run_fresh_loader\(ctx, __fresh_fn\)/g) ?? []
if (__opaque_self_heal_calls.length !== 2 || __template_src.includes('__fresh_fn(user_key)')) {
  __failures.push({ rule: 'self_heal_private_key_handoff', detail: 'both self-heal paths must reinstall the opaque loader handoff without passing a raw key' })
}
if (!__template_src.includes('local __sealed_restorefunction')) {
  __failures.push({ rule: 'sealed_restorefunction', detail: 'loader.template.lua must capture restorefunction before late global swaps' })
}
if (!__template_src.includes('local __fn, __fn_error = stdlib.loadstring(__source)')) {
  __failures.push({ rule: 'execute_uses_snapshotted_loadstring', detail: 'script execution must compile via snapshotted stdlib.loadstring' })
}
if (!__template_src.includes('local __get_ok, __first, __second = pcall(__dbg.getupvalue, __wrapped, 1)')) {
  __failures.push({ rule: 'newcclosure_probe_return_shapes', detail: 'newcclosure probe must support both UNC single-value and Lua name/value getupvalue shapes' })
}
if (!__template_src.includes('if not ctx.reblob and ctx.cdn_done == false then')) {
  __failures.push({ rule: 'format2_skips_preload_join', detail: 'format-2 execution must not wait for the unused preload request' })
}
if (!__template_src.includes('inner_body.__reblob_trailer = true') ||
    !__template_src.includes('inner.__reblob_trailer = true') ||
    !__template_src.includes('if ctx.reblob and ctx.reblob_is_trailer then') ||
    !__template_src.includes("ctx.reblob_sig = stdlib.type(start_response.sh) == 'string' and start_response.sh or nil") ||
    !__template_src.includes("ctx.reblob_legacy_sig = stdlib.type(start_response.si) == 'string' and start_response.si or nil") ||
    !__template_src.includes('lua_aegis.hmac_sha256.digest_is_native()') ||
    !__template_src.includes('lua_aegis.hmac_sha256.hmac_is_native_for(ctx.session_envelope_key)') ||
    !__template_src.includes('lua_aegis.hmac_sha256.digest_hex(ctx.reblob)') ||
    !__template_src.includes('lua_aegis.hmac_sha256.hex(ctx.session_envelope_key, ctx.reblob)')) {
  __failures.push({ rule: 'trailer_requires_integrity_proof', detail: 'out-of-envelope reblob delivery must select and verify an authenticated digest or legacy HMAC proof' })
}
if (!__template_src.includes("if stdlib.type(ctx.weave_g_sig) == 'string' then") ||
    !__template_src.includes('lua_aegis.hmac_sha256.eq_ct(__wg_mac, ctx.weave_g_sig)')) {
  __failures.push({ rule: 'weave_verifies_optional_integrity_proof', detail: 'woven delivery must verify the defense-in-depth proof when an authenticated head carries it' })
}
if (!__template_src.includes(".. ',f2=' .. ((ctx.reblob ~= nil) and 'true' or 'false')") ||
    !__template_src.includes('if __resume.f2 ~= true and not __start_preload_before_auth() then return end') ||
    !__template_src.includes('if __is_potassium then return true end') ||
    !__template_src.includes('if not __is_potassium or ctx.reblob then return true end') ||
    !__template_src.includes('elseif not ctx.reblob then')) {
  __failures.push({ rule: 'resume_preload_by_format', detail: 'format-1 resume must preserve preload overlap except on the serialized Potassium startup lane' })
}
const __serial_timeout_stops = __template_src.match(/if ctx\.serial_http and __try_error == 'request_timeout' then/g) ?? []
const __serial_self_heal_stops = __template_src.match(/if ctx\.serial_http and stdlib\.tostring\(__fresh_err or ''\) == 'request_timeout' then/g) ?? []
if (__serial_timeout_stops.length !== 2 ||
    __serial_self_heal_stops.length !== 2 ||
    !__template_src.includes("if ctx.serial_http and __e == 'request_timeout' then") ||
    !__template_src.includes("if ctx.serial_http and stdlib.tostring(__err or '') == 'request_timeout' then") ||
    !__template_src.includes("if ctx.serial_http and stdlib.tostring(__fresh_error or '') == 'request_timeout' then") ||
    !__template_src.includes('__mark_native_transport_poisoned(ctx)') ||
    !__template_src.includes('elseif #__cands > 1 and ctx.serial_http then')) {
  __failures.push({ rule: 'potassium_timeout_stops', detail: 'Potassium must not retry an uncancellable native HTTP timeout' })
}
if (!__template_src.includes('return __sealed_gated_unhook_loaders()')) {
  __failures.push({ rule: 'compiler_verified_before_decrypt', detail: 'loader must restore and verify the compiler before plaintext decryption' })
}
if (!__template_src.includes("__probe_hooked(lua_aegis.ak1.decrypt_b64, 'decrypt_b64')") ||
    !__template_src.includes("return false, __label .. '_ishooked'") ||
    !__template_src.includes("__restore_and_check(lua_aegis.ak1.decrypt_b64, 'decrypt_b64')")) {
  __failures.push({ rule: 'decryptor_hook_checked', detail: 'loader must detect and restore in-place hooks on the script decryptor' })
}
const __unhook_start_pos          = __template_src.indexOf('lua_aegis.security.unhook_loaders = function()')
const __hook_state_helper_pos     = __template_src.indexOf('local function __hook_state(__fn)', __unhook_start_pos)
const __per_read_validation_pos   = __template_src.indexOf('local __verdict = __validate_hook_detector()', __hook_state_helper_pos)
const __critical_hook_state_pos   = __template_src.indexOf('local __ok, __hooked = stdlib.pcall(hook_state_fn, __fn)', __hook_state_helper_pos)
const __restore_state_check_pos   = __template_src.indexOf('local __restore_hooked, __restore_state_error = __hook_state(restore_fn)', __unhook_start_pos)
const __compiler_restore_call_pos = __template_src.indexOf("__restore_and_check(stdlib.loadstring, 'loadstring')", __unhook_start_pos)
if (__unhook_start_pos < 0 ||
    !(__unhook_start_pos < __hook_state_helper_pos &&
      __hook_state_helper_pos < __per_read_validation_pos &&
      __per_read_validation_pos < __critical_hook_state_pos &&
      __critical_hook_state_pos < __restore_state_check_pos &&
      __restore_state_check_pos < __compiler_restore_call_pos) ||
    !__template_src.includes("return nil, 'capability:getfunctionhash_invalid'")) {
  __failures.push({ rule: 'hook_detector_revalidated_at_compile_boundary', detail: 'critical compiler restoration must revalidate the detector before every hook-state read and reject a hooked restore primitive' })
}
const __compiler_ready_pos       = __template_src.indexOf('local function __compiler_ready()')
const __decrypt_helper_pos       = __template_src.indexOf('local function __decrypt_and_compile(__blob, __key)')
const __compiler_ready_src       = (__compiler_ready_pos >= 0 && __decrypt_helper_pos > __compiler_ready_pos)
  ? __template_src.slice(__compiler_ready_pos, __decrypt_helper_pos)
  : ''
const __compiler_gate_pos        = __template_src.indexOf('local __compiler_ok, __compiler_reason = __compiler_ready()', __decrypt_helper_pos)
const __plaintext_pos            = __template_src.indexOf('local __source = lua_aegis.ak1.decrypt_b64(__blob, __key)')
const __post_decrypt_gate_pos    = __template_src.indexOf('__compiler_ok, __compiler_reason = __compiler_ready()', __plaintext_pos)
const __failure_clear_pos        = __template_src.indexOf('__source = nil', __post_decrypt_gate_pos)
const __compiler_failure_return  = __template_src.indexOf("return nil, nil, __frame_t0, nil, 'compiler', __compiler_reason", __post_decrypt_gate_pos)
const __compile_pos              = __template_src.indexOf('local __fn, __fn_error = stdlib.loadstring(__source)')
const __plaintext_end_pos        = __template_src.indexOf('__source = nil', __compile_pos)
const __terminal_handler_call_pos = __template_src.indexOf('__handle_compiler_failure(__compiler_failure_reason)', __compile_pos)
const __plaintext_window         = (__plaintext_pos >= 0 && __plaintext_end_pos > __plaintext_pos)
  ? __template_src.slice(__plaintext_pos, __plaintext_end_pos)
  : ''
if (!__template_src.includes('__decrypt_and_compile(__decrypt_blob, __decrypt_key)') ||
    !__template_src.includes('__decrypt_and_compile(__fresh_blob, __decrypt_key)') ||
    __compiler_gate_pos < 0 ||
    !(__compiler_gate_pos < __plaintext_pos &&
      __plaintext_pos < __post_decrypt_gate_pos &&
      __post_decrypt_gate_pos < __failure_clear_pos &&
      __failure_clear_pos < __compiler_failure_return &&
      __compiler_failure_return < __compile_pos &&
      __compile_pos < __plaintext_end_pos) ||
    __terminal_handler_call_pos < __plaintext_end_pos ||
    __compiler_ready_src.includes('__sealed_kick_by_key') ||
    __plaintext_window.includes('task.spawn') ||
    __plaintext_window.includes('__emit_test') ||
    __plaintext_window.includes('__ts(')) {
  __failures.push({ rule: 'compiler_plaintext_window_sealed', detail: 'normal and stale-cache paths must clear plaintext before any terminal compiler-integrity handling' })
}
if (!__template_src.includes("return false, 'capability:isfunctionhooked_invalid'") ||
    !__template_src.includes("and lua_aegis.stdlib.string.sub(__reason, 1, 11) == 'capability:'")) {
  __failures.push({ rule: 'compiler_capability_fail_closed', detail: 'unreliable compiler-hook APIs must abort without being treated as confirmed tampering' })
}

// !!! RULE 2 — server-side known-weak secret strings must not be checked into TS source !!! \\
// - we scan controller/, core/, lib/ for literal occurrences of the known dev-fallback strings.    - \\
// - lib/env.ts itself is allowed because it DEFINES the allowlist used by req_secret_strict.        - \\

const __weak_strings = [
  'dev-secret-change-me',
  'lua-aegis-dev-bootstrap',
  'dev-lua-aegis-session-secret-change-in-production',
  'dev-lua-aegis-encrypt-key-0000000',
  'dev-lua-aegis-hmac-secret-0000000',
]
const __scan_dirs   = ['controller', 'core', 'lib', 'app']
const __allowlisted = new Set([
  resolve(__root, 'lib', 'env.ts'),                    // - defines the strings - \\
  resolve(__root, 'scripts', 'assert_loader_safe.ts'), // - this file - \\
])

function __walk(dir: string, hits: { file: string; line: number; needle: string }[]): void {
  for (const __ent of readdirSync(dir)) {
    const __full = join(dir, __ent)
    const __st   = statSync(__full)
    if (__st.isDirectory()) {
      if (__ent === 'node_modules' || __ent === '.next' || __ent === 'backups') continue
      __walk(__full, hits)
    } else if (__ent.endsWith('.ts') || __ent.endsWith('.tsx')) {
      if (__allowlisted.has(resolve(__full))) continue
      const __body = readFileSync(__full, 'utf-8')
      const __lines = __body.split('\n')
      for (let __i = 0; __i < __lines.length; __i++) {
        const __line = __lines[__i]
        // - allow weak strings inside `req_secret(...)` / `req_secret_strict(...)` calls. these are - \\
        // - the documented dev-fallback pattern (env.req_secret('NAME', 'dev-...')) and req_secret    - \\
        // - itself throws in production if the env var is unset, so the fallback never ships live.    - \\
        if (__line.includes('req_secret(') || __line.includes('req_secret_strict(')) continue
        for (const __needle of __weak_strings) {
          if (__line.includes(__needle)) hits.push({ file: __full, line: __i + 1, needle: __needle })
        }
      }
    }
  }
}

const __weak_hits: { file: string; line: number; needle: string }[] = []
for (const __d of __scan_dirs) {
  const __full = join(__root, __d)
  try { __walk(__full, __weak_hits) } catch { /* dir may not exist; skip */ }
}
for (const __h of __weak_hits) {
  __failures.push({
    rule  : 'no_weak_dev_fallback_in_source',
    detail: `${__h.file}:${__h.line} contains "${__h.needle}" — replace with req_secret_strict() call`,
  })
}

// - rule 3: loader bypass hardening must stay wired. - \\
const __v8_outdated_paths: { rel: string; needs_flag: boolean }[] = [
  { rel: 'controller/v8/v8.auth_init.controller.ts',                 needs_flag: true  },
  { rel: 'controller/v8/v8.auth_start.controller.ts',                needs_flag: true  },
  { rel: 'controller/v8/v8.heartbeat.controller.ts',                 needs_flag: true  },
  { rel: 'controller/v8/v8.preload.controller.ts',                   needs_flag: true  },
  { rel: 'controller/v8/v8.script_serve.controller.ts',              needs_flag: true  },
  { rel: 'controller/v8/v8.init_serve.controller.ts',                needs_flag: true  },
  { rel: 'controller/v8/v8.loader_serve.controller.ts',              needs_flag: true  },
  { rel: 'app/api/v8/preload/[script_uuid]/route.ts',                needs_flag: false },
]

for (const __entry of __v8_outdated_paths) {
  const __src = readFileSync(join(__root, __entry.rel), 'utf-8')
  if (!__src.includes('OUTDATED_LOADER') || !__src.includes('status: 410')) {
    __failures.push({ rule: 'v8_outdated_loader_response', detail: `${__entry.rel} must return 410 OUTDATED_LOADER` })
  }
  if (__entry.needs_flag && !__src.includes('LUA_AEGIS_V8_DISABLED')) {
    __failures.push({ rule: 'v8_disabled_flag_wired', detail: `${__entry.rel} missing LUA_AEGIS_V8_DISABLED gate` })
  }
}

const __script_serve_src = readFileSync(join(__root, 'controller/v9/v9.script_serve.controller.ts'), 'utf-8')
if (!__script_serve_src.includes("__binding === 'unbound' || __binding === 'mismatch'")) {
  __failures.push({ rule: 'script_serve_fail_closed_binding', detail: 'v9.script_serve must fail closed on unbound or mismatch binding' })
}
if (__script_serve_src.includes("__binding === 'mismatch' || __binding === 'ip_changed'")) {
  __failures.push({ rule: 'script_serve_no_audit_only_mismatch', detail: 'v9.script_serve must not continue after HWID mismatch' })
}
if (!__script_serve_src.includes('session_force_expire(session_id')) {
  __failures.push({ rule: 'script_serve_expire_mismatch', detail: 'v9.script_serve should expire mismatched sessions without auto-ban' })
}
if (__script_serve_src.includes('const __hwid_raw = __exec_fp?.fingerprint ?? body.hwid')) {
  __failures.push({ rule: 'script_serve_no_double_hash', detail: 'v9.script_serve must not re-hash canonical body.hwid when no fingerprint header exists' })
}

const __v9_pl_src = readFileSync(join(__root, 'controller/v9/v9.preload.controller.ts'), 'utf-8')
if (!__v9_pl_src.includes('__FORMAT2_PRELOAD_MARKER') || !__v9_pl_src.includes('__fmt1_rekey_enabled()')) {
  __failures.push({ rule: 'v9_preload_marker_rekey', detail: 'v9.preload must keep marker-only delivery for format-2 and format-1 rekey' })
}

// - the per-session re-key helpers (incl. the LUA_AEGIS_FMT1_REKEY flag) live in the shared _v9_rekey - \\
// - module, used by BOTH /auth/start and /auth/rs. guard the flag at its source of truth.              - \\
const __v9_rekey_src = readFileSync(join(__root, 'controller/v9/_v9_rekey.ts'), 'utf-8')
if (!__v9_rekey_src.includes('LUA_AEGIS_FMT1_REKEY')) {
  __failures.push({ rule: 'v9_rekey_fmt1_flag', detail: '_v9_rekey must keep the LUA_AEGIS_FMT1_REKEY format-1 rekey flag' })
}

const __v9_start_src = readFileSync(join(__root, 'controller/v9/v9.auth_start.controller.ts'), 'utf-8')
if (!__v9_start_src.includes('rekey_core(') || !__v9_start_src.includes('__body_ffa.s = __reblob_ffa') || !__v9_start_src.includes('__body_wl.s = __reblob_wl')) {
  __failures.push({ rule: 'v9_start_reblob_response', detail: 'v9.auth_start must keep per-session re-keyed body `s` for FFA and whitelisted flows' })
}
if (!__v9_start_src.includes('small.si = hmac_hex(envelope_key, s)') ||
    !__v9_start_src.includes("small.sh = createHash('sha256').update(s).digest('hex')") ||
    !__v9_start_src.includes('loader_version >= __BODY_TRAILER_MIN_LOADER_VERSION') ||
    !__v9_start_src.includes('__body_ffa.gi = hmac_hex(envelope_key, __g_weave_ffa)') ||
    !__v9_start_src.includes('__body_wl.gi = hmac_hex(envelope_key, __g_weave_wl)')) {
  __failures.push({ rule: 'v9_start_delivery_proofs', detail: 'v9.auth_start must version-gate trailers and bind legacy HMAC, fast digest, and weave-key proofs to the authenticated head' })
}
if (__v9_start_src.includes('__body_ffa.si =') || __v9_start_src.includes('__body_wl.si =')) {
  __failures.push({ rule: 'v9_start_no_redundant_inline_proof', detail: 'inline reblobs must rely on their response envelope instead of adding a duplicate full-body proof' })
}
if (!__template_src.includes('if start_response then break end') ||
    __template_src.includes("start_error    = 'protocol_proof_missing'") ||
    !__template_src.includes('if start_response.__reblob_trailer == true')) {
  __failures.push({ rule: 'v9_start_nonce_single_use', detail: 'loader must stop after any authenticated response and validate trailer proofs without replaying a consumed nonce' })
}

const __v9_resume_src = readFileSync(join(__root, 'controller/v9/v9.rs.controller.ts'), 'utf-8')
if (!__v9_resume_src.includes('body.tr === true') ||
    !__v9_resume_src.includes('__body.si = hmac_hex(__ek, __reblob)') ||
    !__v9_resume_src.includes("createHash('sha256').update(__reblob).digest('hex')") ||
    !__v9_resume_src.includes('seal_v9_response_with_trailer(__body, __reblob') ||
    !__v9_resume_src.includes('__body.gi = hmac_hex(__ek, __weave_g)')) {
  __failures.push({ rule: 'v9_resume_delivery_proofs', detail: 'v9 resume must negotiate trailer delivery with authenticated digest, HMAC, and weave proofs' })
}
if (!__template_src.includes('tr = true,') ||
    !__template_src.includes('inner.__reblob_trailer = true') ||
    !__template_src.includes("ctx.reblob_sig           = stdlib.type(__resp.sh) == 'string' and __resp.sh or nil") ||
    !__template_src.includes("ctx.reblob_legacy_sig    = stdlib.type(__resp.si) == 'string' and __resp.si or nil") ||
    !__template_src.includes('ctx.reblob_is_trailer    = __resp.__reblob_trailer == true') ||
    !__template_src.includes("ctx.weave_g_sig          = stdlib.type(__resp.gi) == 'string' and __resp.gi or nil")) {
  __failures.push({ rule: 'v9_resume_proof_consumer', detail: 'loader resume must negotiate trailers and consume authenticated digest, HMAC, and weave proof fields' })
}

const __luraph_src = readFileSync(join(__root, 'core/loader/luraph.ts'), 'utf-8')
if (!__luraph_src.includes("LUA_AEGIS_OBF_FORMAT2 === '1'") || !__luraph_src.includes('obf_format          : __obf_format')) {
  __failures.push({ rule: 'format2_upload_flag', detail: 'luraph upload must keep the LUA_AEGIS_OBF_FORMAT2 format-2 storage flag wired' })
}
const __build_loader_src = readFileSync(join(__root, 'scripts/build_loader.ts'), 'utf-8')
if (!__luraph_src.includes("const enforce_settings = profile === 'loader'") ||
    !__build_loader_src.includes("obfuscate_lua(__src, 'loader.template.lua', 'loader')") ||
    !__luraph_src.includes('defaults: { ...__loader_options }')) {
  __failures.push({ rule: 'loader_luraph_settings_fail_closed', detail: 'Luraph loader jobs must reject option drift instead of silently using node defaults' })
}
const __loader_luraph_profile = {
  TARGET_VERSION           : 'Roblox',
  STATIC_ENVIRONMENT       : false,
  HARDCODE_GLOBALS         : false,
  ENABLE_FFI_LIBRARY       : false,
  ENABLE_COMPATIBILITY_MODE: true,
  ENABLE_GC_FIXES          : false,
  INTENSE_VM_STRUCTURE     : false,
  VM_COMPRESSION           : false,
  DISABLE_LINE_INFORMATION : true,
  USE_DEBUG_LIBRARY        : true,
  SMALL_INTEGERS           : false,
  OPTIMIZATION_LEVEL       : 'Level 1',
} as const

const __loader_profile_start = __luraph_src.indexOf('const __loader_options: LuraphOptionList = {')
const __loader_profile_end   = __luraph_src.indexOf('\n}', __loader_profile_start)
const __loader_profile_src   = (__loader_profile_start >= 0 && __loader_profile_end > __loader_profile_start)
  ? __luraph_src.slice(__loader_profile_start, __loader_profile_end)
  : ''
const __loader_profile_keys = Array.from(
  __loader_profile_src.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*:/gm),
  __match => __match[1],
)
const __expected_loader_keys = Object.keys(__loader_luraph_profile)
if (__loader_profile_keys.length !== __expected_loader_keys.length ||
    new Set(__loader_profile_keys).size !== __expected_loader_keys.length ||
    __loader_profile_keys.some(__key => !Object.prototype.hasOwnProperty.call(__loader_luraph_profile, __key))) {
  __failures.push({ rule: 'loader_balanced_vm_profile_exact', detail: 'loader-only Luraph profile must contain exactly the 12 attested options with no extras or duplicates' })
}
for (const [__key, __expected] of Object.entries(__loader_luraph_profile)) {
  const __literal        = typeof __expected === 'string' ? `'${__expected}'` : String(__expected)
  const __source_pattern = new RegExp(`^\\s*${__key}\\s*:\\s*${__literal}\\s*,`, 'm')
  if (!__source_pattern.test(__loader_profile_src)) {
    __failures.push({ rule: 'loader_balanced_vm_profile', detail: `loader-only Luraph profile must keep ${__key}=${__literal}` })
  }
}

const __script_profile_start = __luraph_src.indexOf('const __default_options: LuraphOptionList = {')
const __script_profile_end   = __luraph_src.indexOf('\n}', __script_profile_start)
const __script_profile_src   = (__script_profile_start >= 0 && __script_profile_end > __script_profile_start)
  ? __luraph_src.slice(__script_profile_start, __script_profile_end)
  : ''
if (!/^\s*INTENSE_VM_STRUCTURE\s*:\s*true\s*,/m.test(__script_profile_src) ||
    !__luraph_src.includes("profile  : luraph_job_profile = 'script'")) {
  __failures.push({ rule: 'loader_profile_scope_isolated', detail: 'balanced loader settings must not change the stronger customer-script defaults' })
}

const __luraph_override_raw = process.env.LURAPH_OPTIONS
if (__luraph_override_raw) {
  try {
    const __override = JSON.parse(__luraph_override_raw) as unknown
    if (Array.isArray(__override)) {
      __failures.push({ rule: 'loader_balanced_vm_override', detail: 'loader builds cannot attest an array-shaped LURAPH_OPTIONS override' })
    } else if (typeof __override === 'object' && __override !== null) {
      for (const [__key, __value] of Object.entries(__override)) {
        const __known    = Object.prototype.hasOwnProperty.call(__loader_luraph_profile, __key)
        const __expected = __loader_luraph_profile[__key as keyof typeof __loader_luraph_profile]
        if (!__known || __value !== __expected) {
          const __detail = __known
            ? `loader builds require the exact balanced profile; remove ${__key} or set it to ${JSON.stringify(__expected)}`
            : `loader builds cannot attest unknown Luraph option ${__key}; remove it`
          __failures.push({ rule: 'loader_balanced_vm_override', detail: __detail })
        }
      }
    }
  } catch { /* luraph.ts falls back to the balanced defaults for malformed JSON */ }
}

const __loader_builds_src = readFileSync(join(__root, 'core/loader/loader_builds.ts'), 'utf-8')
if (!__loader_builds_src.includes("if (__tracked.safety_profile !== 'balanced-v1')") ||
    !__loader_builds_src.includes("artifact hash does not match its manifest")) {
  __failures.push({ rule: 'loader_promotion_attestation', detail: 'every loader promotion must require the balanced profile and verify archived artifact bytes' })
}

const __wrap_src = readFileSync(join(__root, 'core/loader/wrap_script.ts'), 'utf-8')
// - arity is now ${__arity} (== '1' un-woven for backward-compat, == '2' woven). verify both the gate - \\
// - and the integrity of __arity itself so the check can't be neutered into an always-pass.            - \\
if (!__wrap_src.includes("('#', ...) ~= ${__arity}") || !__wrap_src.includes("__weave ? '2' : '1'") || !__wrap_src.includes("#_arg ~= 32") || !__wrap_src.includes("'^[0-9a-f]+$'")) {
  __failures.push({ rule: 'wrapper_cdn_key_gate', detail: 'wrap_script_static must keep arity, 32-char key, and lowercase hex cdn_key gates' })
}
if (!__wrap_src.includes("ENV INJECTION") || !__wrap_src.includes("_G['${injection_id}'] ~= nil")) {
  __failures.push({ rule: 'wrapper_env_injection_gate', detail: 'wrap_script_static must keep env injection and injection leak check' })
}

// !!! REPORT !!! \\

if (__failures.length === 0) {
  console.log('[ - LOADER_SAFE - ] all checks passed')
  process.exit(0)
}

console.error('[ - LOADER_SAFE - ] FAILED:')
for (const __f of __failures) {
  console.error(`  [${__f.rule}] ${__f.detail}`)
}
process.exit(1)
