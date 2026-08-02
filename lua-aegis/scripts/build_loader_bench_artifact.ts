// - build a Luraph-obfuscated loader for the BENCH only. identical pipeline to build_loader, except - \\
// - the placeholders are baked with throwaway harness values and the result never touches the live   - \\
// - or pending slots. lets scripts/loader_bench run the REAL obfuscated artifact end to end.          - \\
// -                                                                                                    - \\
// - writes: scripts/loader_bench/out_matrix/loader.bench.obfuscated.luau                                - \\
// -         scripts/loader_bench/out_matrix/loader.bench.keys.json  (the baked values, for run.sh)       - \\

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes }                            from 'node:crypto'
import { resolve, join }                          from 'node:path'
import { obfuscate_lua, is_luraph_enabled }       from '../core/loader/luraph'

const __root      = resolve(process.cwd())
const __template  = join(__root, 'core', 'loader', 'loader.template.lua')
const __out_dir   = join(__root, 'scripts', 'loader_bench', 'out_matrix')
const __out_lua   = join(__out_dir, 'loader.bench.obfuscated.luau')
const __out_keys  = join(__out_dir, 'loader.bench.keys.json')

/**
 * @description bake harness values into the template, obfuscate it, and write the artifact + its keys.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  if (!is_luraph_enabled()) throw new Error('luraph disabled — set LURAPH_ENABLED=1 and LURAPH_API_KEY')

  const __keys = {
    bs_hmac_key  : randomBytes(32).toString('hex'),
    bs_cipher_key: randomBytes(32).toString('hex'),
    handoff_cipher_key: randomBytes(32).toString('hex'),
    handoff_mac_key   : randomBytes(32).toString('hex'),
    base_url     : 'https://bench.luaegis.local',
    loader_version: Math.floor(Date.now() / 1000) + 3600,
  }

  let __src = readFileSync(__template, 'utf8')
  __src = __src.replaceAll("'__AEGIS_BSDATA_HMAC_KEY__'",   `'${__keys.bs_hmac_key}'`)
  __src = __src.replaceAll("'__AEGIS_BSDATA_CIPHER_KEY__'", `'${__keys.bs_cipher_key}'`)
  __src = __src.replaceAll("'__AEGIS_SDK_HANDOFF_CIPHER_KEY__'", `'${__keys.handoff_cipher_key}'`)
  __src = __src.replaceAll("'__AEGIS_SDK_HANDOFF_MAC_KEY__'", `'${__keys.handoff_mac_key}'`)
  __src = __src.replaceAll("'__AEGIS_BASE_URL__'",          `'${__keys.base_url}'`)
  __src = __src.replaceAll('__AEGIS_LOADER_VERSION__',      String(__keys.loader_version))
  if (__src.includes('__AEGIS_')) throw new Error('a placeholder survived substitution')

  console.log(`[ - BENCH_ARTIFACT - ] patched template: ${(__src.length / 1024).toFixed(1)} KB · obfuscating…`)
  const __obf = await obfuscate_lua(__src, 'loader.template.lua', 'loader')
  if (!__obf.ok) throw new Error(`luraph failed: ${__obf.error}`)

  mkdirSync(__out_dir, { recursive: true })
  writeFileSync(__out_lua, __obf.data, 'utf8')
  writeFileSync(__out_keys, JSON.stringify(__keys, null, 2), 'utf8')

  console.log(`[ - BENCH_ARTIFACT - ] wrote ${(__obf.data.length / 1024).toFixed(1)} KB → ${__out_lua}`)
  process.exit(0)

}

main().catch(err => {

  console.error(`[ - BENCH_ARTIFACT - ] FAILED: ${(err as Error).message}`)
  process.exit(1)

})
