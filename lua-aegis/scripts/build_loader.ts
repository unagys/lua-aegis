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

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHmac }                                                       from 'node:crypto'
import { execFileSync }                                                     from 'node:child_process'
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
import { record_build }                     from '../core/loader/loader_builds'

// !!! MAIN !!! \\

async function main() {

  const __is_prod = __mode === 'production'

  // !!! HARDCODED PRODUCTION BASE — env vars IGNORED for base_url substitution. !!! \\
  // - rationale: dev .env.local has APP_URL=192.168.x.x for local dashboard work, but any         - \\
  // - `npm run build-loader` run on that machine bakes the LAN URL into loader.obfuscated.luau    - \\
  // - and ships it to customers, who then can't reach the server. ignoring env entirely makes the - \\
  // - baked URL impossible to poison from a developer's local config — regardless of NODE_ENV,    - \\
  // - .env files, or who runs the build. middleware 301-redirects /scripts/v4/* and /api/v[489]/* - \\
  // - from luaegis.net → loader.luaegis.net so the loader still reaches loader subdomain via one  - \\
  // - extra hop (cached by the executor after first call). /server/sync lives on luaegis.net      - \\
  // - directly so node-discovery works without any redirect.                                       - \\
  const __app_url = 'https://luaegis.net'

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
  // - v2 slot cipher key: same derivation family as the HMAC master (tag 'bsdata-cipher-v1'). baked   - \\
  // - hex; the loader hex-decodes it to the raw 32 bytes build_bootstrap keys the keystream with.      - \\
  const __bsdata_cipher = createHmac('sha256', __bs_secret).update('bsdata-cipher-v1').digest('hex')
  const __handoff_cipher = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-cipher-v2').digest('hex')
  const __handoff_mac    = createHmac('sha256', __bs_secret).update('sdk-loader-handoff-mac-v2').digest('hex')

  const __loader_dir          = join(process.cwd(), 'core', 'loader')
  const __template_path       = join(__loader_dir, 'loader.template.lua')
  const __branding_path       = join(__loader_dir, 'loader_branding.lua')
  // - persistent last-good cache. gitignored so `git reset --hard` on deploy can't wipe it. holds the - \\
  // - previous successful obfuscated build (still inspectable on a Luraph outage).                     - \\
  const __cache_path          = join(__loader_dir, '.loader_cache', 'loader.obfuscated.luau')
  // - loader version: unix-seconds timestamp. baked pre-Luraph so Luraph alphabet-encodes it as an  - \\
  // - opaque constant. old loaders without a matching lv field get OUTDATED_LOADER kick.              - \\
  const __loader_version      = Math.floor(Date.now() / 1000)
  const __mcp_checkpoints     = process.env.PRODUCTION_PENDING_LOADER_DIAGNOSTICS === '1'

  // - SECURITY: the loader must NEVER ship un-obfuscated. when Luraph is unavailable we restore the    - \\
  // - last-good obfuscated payload from cache and exit 0 (deploy proceeds with a slightly stale but    - \\
  // - still-obfuscated loader). only when no cached payload exists do we fail the build — we never      - \\
  // - write the plain template to loader.obfuscated.luau.                                              - \\
  // - pending-first model: a build NEVER auto-applies, so a Luraph outage must NOT touch the live    - \\
  // - artifact (it keeps serving). just fail without creating a pending build.                        - \\
  function __fail(reason: string): never {

    console.error(`[ - BUILD-LOADER - ] FATAL: ${reason} — live loader unchanged, no pending build created.`)
    process.exit(1)

  }

  if (__mcp_checkpoints && (!__is_prod || process.env.PRODUCTION_PENDING_LOADER_PUBLISH !== '1')) {
    __fail('MCP checkpoints require the production pending-loader workflow')
  }

  if (!existsSync(__template_path)) {
    console.error(`[ - BUILD-LOADER - ] FATAL: ${__template_path} not found`)
    process.exit(1)
  }
  if (!existsSync(__branding_path)) {
    console.error(`[ - BUILD-LOADER - ] FATAL: ${__branding_path} not found`)
    process.exit(1)
  }

  // - Every CLI and operator-triggered build must pass the strict source/contract guard before Luraph. - \\
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', resolve(process.cwd(), 'scripts', 'assert_loader_safe.ts')],
      { cwd: process.cwd(), env: { ...process.env, LOADER_SAFE_STRICT: '1' }, stdio: 'inherit' },
    )
  } catch {
    __fail('loader safety guard failed')
  }

  if (!is_luraph_enabled()) {
    __fail('Luraph not configured (set LURAPH_API_KEY + LURAPH_ENABLED=1)')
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

  const __cipher_count = (__src.match(/__AEGIS_BSDATA_CIPHER_KEY__/g) || []).length
  if (__cipher_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing __AEGIS_BSDATA_CIPHER_KEY__ placeholder')
    process.exit(1)
  }
  __src = __src.replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __bsdata_cipher)

  const __handoff_cipher_count = (__src.match(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g) || []).length
  const __handoff_mac_count    = (__src.match(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g) || []).length
  if (__handoff_cipher_count === 0 || __handoff_mac_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing SDK handoff key placeholders')
    process.exit(1)
  }
  __src = __src
    .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
    .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)

  const __lv_count = (__src.match(/__AEGIS_LOADER_VERSION__/g) || []).length
  if (__lv_count === 0) {
    console.error('[ - BUILD-LOADER - ] FATAL: loader.template.lua missing __AEGIS_LOADER_VERSION__ placeholder')
    process.exit(1)
  }
  __src = __src.replace(/__AEGIS_LOADER_VERSION__/g, String(__loader_version))

  const __mcp_marker = 'local __mcp_checkpoint_enabled = false'
  const __mcp_count  = __src.split(__mcp_marker).length - 1
  if (__mcp_count !== 1) {
    __fail('loader template must contain one disabled MCP checkpoint gate')
  }
  if (__mcp_checkpoints) {
    __src = __src.replace(__mcp_marker, 'local __mcp_checkpoint_enabled = true')
  }

  console.log(`[ - BUILD-LOADER - ]   __AEGIS_BASE_URL__       : ${__base_url_count} replacement(s) → ${__app_url}`)
  console.log(`[ - BUILD-LOADER - ]   __AEGIS_BSDATA_HMAC_KEY__: ${__bsdata_count} replacement(s)`)
  console.log(`[ - BUILD-LOADER - ]   __AEGIS_BSDATA_CIPHER_KEY__: ${__cipher_count} replacement(s)`)
  console.log(`[ - BUILD-LOADER - ]   SDK handoff key placeholders: ${__handoff_cipher_count + __handoff_mac_count} replacement(s)`)
  console.log(`[ - BUILD-LOADER - ]   __AEGIS_LOADER_VERSION__ : ${__lv_count} replacement(s) → ${__loader_version}`)
  console.log(`[ - BUILD-LOADER - ]   pending MCP checkpoints: ${__mcp_checkpoints ? 'enabled' : 'disabled'}`)
  console.log(`[ - BUILD-LOADER - ]   patched size: ${(__src.length / 1024).toFixed(1)} KB`)

  // - STEP 2: run Luraph on the patched template - \\
  console.log('')
  console.log('[ - BUILD-LOADER - ] step 2: launching Luraph (this can take 30-60s)...')
  const __luraph_started = Date.now()
  const __obf = await obfuscate_lua(__src, 'loader.template.lua', 'loader')
  const __luraph_elapsed = Date.now() - __luraph_started

  if (!__obf.ok) {
    __fail(`Luraph failed in ${__luraph_elapsed}ms: ${__obf.error}`)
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

  // - STEP 4: PENDING-FIRST. record the build as a pending archive (loader_builds/<v>/) + refresh the - \\
  // - last-good cache. the LIVE artifact + .min_loader_version are intentionally NOT touched here — an  - \\
  // - operator promotes the pending build from the dashboard "Loader" tab (or the promote API).        - \\
  const __final = __branding + __obf_stripped
  mkdirSync(dirname(__cache_path), { recursive: true })
  writeFileSync(__cache_path, __final, 'utf-8')

  const __build = record_build(
    __loader_version,
    __final,
    'balanced-v1',
    `build ${new Date(__loader_version * 1000).toISOString()}`,
  )

  console.log('')
  console.log(`[ - BUILD-LOADER - ] DONE → pending build v${__build.version} recorded (${(__final.length / 1024).toFixed(1)} KB)`)
  console.log(`[ - BUILD-LOADER - ]   sha256: ${__build.sha256.slice(0, 16)}…`)
  console.log(`[ - BUILD-LOADER - ]   cached last-good → ${__cache_path}`)
  console.log('[ - BUILD-LOADER - ]   NOT live yet — promote it from the operator Loader tab ("update now?").')

}

main().catch((e) => {
  console.error('[ - BUILD-LOADER - ] fatal:', e)
  process.exit(1)
})
