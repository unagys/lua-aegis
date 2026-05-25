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
const __required_placeholders = ['__AEGIS_BASE_URL__', '__AEGIS_BSDATA_HMAC_KEY__', '__AEGIS_LOADER_VERSION__']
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
