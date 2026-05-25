// - build_loader — full automated pipeline: substitute placeholders → Luraph → prepend branding → write. - \\
// -                                                                                                       - \\
// - INPUTS:                                                                                                 - \\
// -   core/loader/loader.template.lua  — source of truth (plain, with placeholders)                          - \\
// -   core/loader/loader_branding.lua  — ASCII art comment block prepended to final output                    - \\
// -   env: NEXT_PUBLIC_APP_URL (or APP_URL), BOOTSTRAP_SECRET                                                  - \\
// -   env: LURAPH_API_KEY, LURAPH_ENABLED=1                                                                    - \\
// -                                                                                                             - \\
// - OUTPUT:                                                                                                      - \\
// -   core/loader/loader.obfuscated.luau                                                                          - \\
// -                                                                                                                - \\
// - STEPS:                                                                                                          - \\
// -   1. read template + substitute __AEGIS_BASE_URL__ + __AEGIS_BSDATA_HMAC_KEY__                                    - \\
// -   2. run Luraph on the patched template (obfuscation strips comments — branding included here is lost)             - \\
// -   3. read loader_branding.lua and PREPEND to the Luraph output (so the branding survives in the final file)         - \\
// -   4. write final = branding + "\n" + obfuscated_code → loader.obfuscated.luau                                        - \\
// -                                                                                                                       - \\
// - WHY prepend branding AFTER Luraph:                                                                                     - \\
// -   Luraph parses Lua and strips block comments during AST conversion. branding is a single --[[ ... ]] block,            - \\
// -   so feeding it through Luraph would discard it entirely. prepending afterwards keeps the credit/copyright              - \\
// -   visible in the served loader file (anyone curl-ing /scripts/v4/req/luaegisinit.luau sees the branding header).         - \\
// -                                                                                                                            - \\
// - re-run after every:                                                                                                          - \\
// -   - edit to loader.template.lua                                                                                                - \\
// -   - rotation of BOOTSTRAP_SECRET                                                                                                 - \\
// -   - change of APP_URL between deploys                                                                                              - \\

import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs'
import { createHmac }                                                       from 'node:crypto'
import { resolve, join, dirname }                                           from 'node:path'

// !!! ENV LOADING !!! \\

function __load_env_file(rel_path: string): boolean {

  const __path = resolve(process.cwd(), rel_path)
  if (!existsSync(__path)) return false

  const __raw = readFileSync(__path, 'utf8')
  for (const line of __raw.split(/\r?\n/)) {
    const __m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!__m) continue
    let __val = __m[2]
    if ((__val.startsWith('"') && __val.endsWith('"')) ||
        (__val.startsWith("'") && __val.endsWith("'"))) {
      __val = __val.slice(1, -1)
    }
    if (process.env[__m[1]] === undefined) process.env[__m[1]] = __val
  }
  console.log(`[ - BUILD-LOADER - ] loaded ${rel_path}`)
  return true

}

const __mode = process.env.NODE_ENV ?? 'development'
for (const __f of ['.env.local', `.env.${__mode}.local`, `.env.${__mode}`, '.env']) {
  __load_env_file(__f)
}

// !!! IMPORTS AFTER ENV LOAD (luraph client reads env at module init) !!! \\

import { obfuscate_lua, is_luraph_enabled } from '../core/loader/luraph'

// !!! MAIN !!! \\

async function main() {

  const __is_prod = __mode === 'production'

  // - resolve env values. dev: fall back to lib/env.ts defaults; prod: REQUIRE explicit values. - \\
  const __app_url = process.env.NEXT_PUBLIC_APP_URL
                 ?? process.env.APP_URL
                 ?? (!__is_prod ? 'http://192.168.1.5:3000' : null)
  if (!__app_url) {
    console.error('[ - BUILD-LOADER - ] FATAL: NEXT_PUBLIC_APP_URL / APP_URL not set in env (production)')
    process.exit(1)
  }

  // - SECURITY: never bake a LAN/loopback origin into the Luraph-obfuscated loader. once baked, the - \\
  // - loader fetches /server/sync + /api/v9/* from 192.168.x.x — a customer's home router — until    - \\
  // - the next rebuild + CF purge. this guard fails the build instead of silently shipping a         - \\
  // - poisoned artifact. caught the 2026-05-25 incident in retro.                                     - \\
  if (__is_prod) {
    try {
      const __h = new URL(__app_url).hostname.toLowerCase()
      const __is_local = __h === 'localhost' || __h === '0.0.0.0' || __h.startsWith('127.') || __h.startsWith('192.168.') || __h.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(__h)
      if (__is_local || new URL(__app_url).protocol !== 'https:') {
        console.error(`[ - BUILD-LOADER - ] FATAL: refusing to bake ${__app_url} into the obfuscated loader — must be a public https origin in production`)
        process.exit(1)
      }
    } catch {
      console.error(`[ - BUILD-LOADER - ] FATAL: NEXT_PUBLIC_APP_URL is not a valid URL: ${__app_url}`)
      process.exit(1)
    }
  }

  const __bs_secret = process.env.BOOTSTRAP_SECRET ?? (!__is_prod ? 'lua-aegis-dev-bootstrap' : null)
  if (!__bs_secret) {
    console.error('[ - BUILD-LOADER - ] FATAL: BOOTSTRAP_SECRET not set in env (production)')
    process.exit(1)
  }
  // - SECURITY: this 64-char hex is embedded in loader.obfuscated.luau as the /init envelope HMAC      - \\
  // - key. Luraph alphabet-encodes constants, but at runtime the VM materializes them into an upvalue - \\
  // - which `debug.getupvalue` / `getconstants` / `oth.hook` on a UNC executor can recover. treat the - \\
  // - bsdata master as LEAK-BY-DESIGN — a sufficiently motivated attacker WILL extract it from a       - \\
  // - shipped loader. mitigations:                                                                      - \\
  // -   1. ROTATE BOOTSTRAP_SECRET on every loader release. every rotation invalidates all decompiled  - \\
  // -      copies of this key — old leaked binaries can no longer forge /init envelopes.                - \\
  // -   2. The /init envelope is defense-in-depth ONLY: AK1 inside the envelope still requires the     - \\
  // -      legitimate user_key. an extracted master HMAC by itself does not grant access; it only      - \\
  // -      eliminates one barrier (knowing how to compose a valid envelope).                            - \\
  // -   3. Phase 2 hardening will replace this static embed with a per-build short-TTL token that the  - \\
  // -      loader echoes back at /init, eliminating the long-lived master HMAC entirely.                - \\
  const __bsdata_master = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')

  const __loader_dir          = join(process.cwd(), 'core', 'loader')
  const __template_path       = join(__loader_dir, 'loader.template.lua')
  const __branding_path       = join(__loader_dir, 'loader_branding.lua')
  const __obfuscated_path     = join(__loader_dir, 'loader.obfuscated.luau')
  // - persistent last-good cache. gitignored so `git reset --hard` on deploy can't wipe it. holds the - \\
  // - previous successful obfuscated build so a Luraph outage falls back to obfuscated bytes, never to - \\
  // - the plain template.                                                                              - \\
  const __cache_path          = join(__loader_dir, '.loader_cache', 'loader.obfuscated.luau')
  // - min_loader_version file. server reads this at startup. gitignored alongside .loader_cache. - \\
  const __min_lv_path         = join(__loader_dir, '.min_loader_version')
  // - loader version: unix-seconds timestamp. baked pre-Luraph so Luraph alphabet-encodes it as an  - \\
  // - opaque constant. old loaders without a matching lv field get OUTDATED_LOADER kick.              - \\
  const __loader_version      = Math.floor(Date.now() / 1000)

  // - SECURITY: the loader must NEVER ship un-obfuscated. when Luraph is unavailable we restore the    - \\
  // - last-good obfuscated payload from cache and exit 0 (deploy proceeds with a slightly stale but    - \\
  // - still-obfuscated loader). only when no cached payload exists do we fail the build — we never      - \\
  // - write the plain template to loader.obfuscated.luau.                                              - \\
  function __use_cache_or_fail(reason: string): never {

    if (existsSync(__cache_path)) {
      copyFileSync(__cache_path, __obfuscated_path)
      const __sz = readFileSync(__cache_path, 'utf-8').length
      console.warn(`[ - BUILD-LOADER - ] WARN: ${reason} — restored last-good obfuscated from cache (${(__sz / 1024).toFixed(1)} KB). NOT open-sourcing.`)
      process.exit(0)
    }
    console.error(`[ - BUILD-LOADER - ] FATAL: ${reason} and no cached obfuscated loader available — refusing to ship plain source.`)
    process.exit(1)

  }

  if (!existsSync(__template_path)) {
    console.error(`[ - BUILD-LOADER - ] FATAL: ${__template_path} not found`)
    process.exit(1)
  }
  if (!existsSync(__branding_path)) {
    console.error(`[ - BUILD-LOADER - ] FATAL: ${__branding_path} not found`)
    process.exit(1)
  }

  if (!is_luraph_enabled()) {
    __use_cache_or_fail('Luraph not configured (set LURAPH_API_KEY + LURAPH_ENABLED=1)')
  }

  // - STEP 1: read template + substitute placeholders - \\
  console.log('')
  console.log('[ - BUILD-LOADER - ] step 1: substituting placeholders in template...')
  let __src = readFileSync(__template_path, 'utf-8')

  const __base_url_count = (__src.match(/__AEGIS_BASE_URL__/g) || []).length
  if (__base_url_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing __AEGIS_BASE_URL__ placeholder')
    process.exit(1)
  }
  __src = __src.replace(/__AEGIS_BASE_URL__/g, __app_url.replace(/'/g, "\\'"))

  const __bsdata_count = (__src.match(/__AEGIS_BSDATA_HMAC_KEY__/g) || []).length
  if (__bsdata_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing __AEGIS_BSDATA_HMAC_KEY__ placeholder')
    process.exit(1)
  }
  __src = __src.replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __bsdata_master)

  const __lv_count = (__src.match(/__AEGIS_LOADER_VERSION__/g) || []).length
  if (__lv_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing __AEGIS_LOADER_VERSION__ placeholder')
    process.exit(1)
  }
  __src = __src.replace(/__AEGIS_LOADER_VERSION__/g, String(__loader_version))

  console.log(`[ - BUILD-LOADER - ]   __AEGIS_BASE_URL__       : ${__base_url_count} replacement(s) → ${__app_url}`)
  console.log(`[ - BUILD-LOADER - ]   __AEGIS_BSDATA_HMAC_KEY__: ${__bsdata_count} replacement(s) → ${__bsdata_master.slice(0, 12)}...`)
  console.log(`[ - BUILD-LOADER - ]   __AEGIS_LOADER_VERSION__ : ${__lv_count} replacement(s) → ${__loader_version}`)
  console.log(`[ - BUILD-LOADER - ]   patched size: ${(__src.length / 1024).toFixed(1)} KB`)

  // - STEP 2: run Luraph on the patched template - \\
  console.log('')
  console.log('[ - BUILD-LOADER - ] step 2: launching Luraph (this can take 30-60s)...')
  const __luraph_started = Date.now()
  const __obf = await obfuscate_lua(__src, 'loader.template.lua')
  const __luraph_elapsed = Date.now() - __luraph_started

  if (!__obf.ok) {
    __use_cache_or_fail(`Luraph failed in ${__luraph_elapsed}ms: ${__obf.error}`)
  }
  console.log(`[ - BUILD-LOADER - ]   Luraph done in ${__luraph_elapsed}ms (${(__obf.data.length / 1024).toFixed(1)} KB obfuscated)`)

  // - STEP 2.5: strip Luraph attribution comment(s). Luraph injects a "This file was protected     - \\
  // - using Luraph Obfuscator vX.Y [https://lura.ph/]" line near the top of the output. removing it  - \\
  // - is purely cosmetic — the file still works without — but matches branding policy: only the        - \\
  // - LuaAegis Corp ASCII art header should be visible above the obfuscated payload.                   - \\
  let __obf_stripped = __obf.data
  const __luraph_sig_re = /^--\s*This file was protected using Luraph[^\n]*\r?\n?/gm
  const __sig_count = (__obf_stripped.match(__luraph_sig_re) || []).length
  if (__sig_count > 0) {
    __obf_stripped = __obf_stripped.replace(__luraph_sig_re, '')
    // - if stripping left a leading blank line, trim it so branding sits flush above the code - \\
    __obf_stripped = __obf_stripped.replace(/^\s*\r?\n/, '')
  }
  console.log(`[ - BUILD-LOADER - ]   Luraph signature stripped: ${__sig_count} line(s)`)

  // - STEP 3: read branding + prepend to Luraph output - \\
  console.log('')
  console.log('[ - BUILD-LOADER - ] step 3: prepending loader_branding.lua...')
  let __branding = readFileSync(__branding_path, 'utf-8')
  if (!__branding.endsWith('\n')) __branding += '\n'
  console.log(`[ - BUILD-LOADER - ]   branding size: ${(__branding.length / 1024).toFixed(1)} KB`)

  // - STEP 4: write final output + refresh the last-good cache (so a future Luraph outage can      - \\
  // - restore this build instead of failing or open-sourcing).                                      - \\
  const __final = __branding + __obf_stripped
  writeFileSync(__obfuscated_path, __final, 'utf-8')
  mkdirSync(dirname(__cache_path), { recursive: true })
  writeFileSync(__cache_path, __final, 'utf-8')

  // - STEP 5: write .min_loader_version so the server knows the minimum acceptable loader version.  - \\
  // - gitignored alongside .loader_cache. server reads it at startup via lib/constants.ts.           - \\
  writeFileSync(__min_lv_path, String(__loader_version), 'utf-8')

  console.log('')
  console.log(`[ - BUILD-LOADER - ] DONE → ${__obfuscated_path}`)
  console.log(`[ - BUILD-LOADER - ]   final size: ${(__final.length / 1024).toFixed(1)} KB`)
  console.log(`[ - BUILD-LOADER - ]   cached last-good → ${__cache_path}`)
  console.log(`[ - BUILD-LOADER - ]   min_loader_version → ${__loader_version} (${__min_lv_path})`)
  console.log('[ - BUILD-LOADER - ]   commit + deploy. production will serve this file.')

}

main().catch((e) => {
  console.error('[ - BUILD-LOADER - ] fatal:', e)
  process.exit(1)
})
