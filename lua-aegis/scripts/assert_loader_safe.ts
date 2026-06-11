// - CI loader-safety guard. wired into `npm run build` via package.json. fails the build if the     - \\
// - loader template is in a known-bad state — prevents shipping a debug-mode loader, an unfilled    - \\
// - placeholder, or any of the known weak dev-fallback secret strings in checked-in server code.     - \\
// -                                                                                                  - \\
// - run manually: `npx tsx scripts/assert_loader_safe.ts`                                              - \\

import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve }                       from 'path'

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
const __required_placeholders = ['__AEGIS_BASE_URL__', '__AEGIS_BSDATA_HMAC_KEY__', '__AEGIS_BSDATA_CIPHER_KEY__', '__AEGIS_LOADER_VERSION__']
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
if (__template_src.includes("rawset(_G, 'script_key', user_key)") || __template_src.includes("rawset(r, 'script_key', user_key)") || __template_src.includes("rawset(s, 'script_key', user_key)")) {
  __failures.push({ rule: 'no_self_heal_global_key_restore', detail: 'self-heal must not restore user_key into global script_key' })
}
if (!__template_src.includes('__fresh_fn(user_key)')) {
  __failures.push({ rule: 'self_heal_private_key_handoff', detail: 'self-heal must pass user_key as a private vararg to fresh loader' })
}
if (!__template_src.includes('local __sealed_restorefunction')) {
  __failures.push({ rule: 'sealed_restorefunction', detail: 'loader.template.lua must capture restorefunction before late global swaps' })
}
if (!__template_src.includes('local __script_function, __script_function_error = stdlib.loadstring(__script_source)')) {
  __failures.push({ rule: 'execute_uses_snapshotted_loadstring', detail: 'script execution must compile via snapshotted stdlib.loadstring' })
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

const __luraph_src = readFileSync(join(__root, 'core/loader/luraph.ts'), 'utf-8')
if (!__luraph_src.includes("LUA_AEGIS_OBF_FORMAT2 === '1'") || !__luraph_src.includes('obf_format          : __obf_format')) {
  __failures.push({ rule: 'format2_upload_flag', detail: 'luraph upload must keep the LUA_AEGIS_OBF_FORMAT2 format-2 storage flag wired' })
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
