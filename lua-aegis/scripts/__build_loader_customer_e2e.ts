import { loadEnvConfig }                                  from '@next/env'
import { execFileSync }                                   from 'node:child_process'
import { mkdir, readFile, rename, unlink, writeFile }     from 'node:fs/promises'
import { dirname, join, resolve }                          from 'node:path'
import * as luaparse                                      from 'luaparse'
import { obfuscate_lua, is_luraph_enabled }               from '@core/loader/luraph'
import {
  customer_e2e_contract_id,
  customer_e2e_origin,
  customer_e2e_sha256,
  patch_customer_e2e_template,
  resolve_customer_e2e_bootstrap_secret,
  validate_customer_e2e_artifact,
} from '@core/loader/customer_e2e_build'

const __loader_dir     = join(process.cwd(), 'core', 'loader')
const __template_path  = join(__loader_dir, 'loader.template.lua')
const __branding_path  = join(__loader_dir, 'loader_branding.lua')
const __sdk_path       = join(__loader_dir, 'sdk_library.lua')
const __bootstrap_path = join(__loader_dir, 'build_bootstrap.ts')
const __artifact_path  = join(__loader_dir, 'loader.obfuscated.luau')
const __manifest_path  = join(
  process.cwd(),
  'artifacts',
  'e2e_audit',
  'runtime',
  'customer_path_artifact_current.json',
)

interface customer_e2e_manifest {
  schema_version  : 2
  contract_id     : string
  created_at      : string
  loader_version  : number
  origin          : string
  transport       : 'provider_direct'
  profile         : 'balanced-v1'
  elapsed_ms      : number
  artifact_bytes  : number
  template_sha256 : string
  patched_sha256  : string
  sdk_sha256      : string
  bootstrap_sha256: string
  artifact_sha256 : string
}

async function __atomic_write(path: string, body: string): Promise<void> {

  const __temp = `${path}.e2e-${process.pid}-${Date.now()}.tmp`
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(__temp, body, { encoding: 'utf8', mode: 0o600 })
    await rename(__temp, path)
  } catch (error) {
    await unlink(__temp).catch(() => {})
    throw error
  }

}

async function main(): Promise<void> {

  loadEnvConfig(process.cwd(), true)

  if (process.env.LOADER_CUSTOMER_E2E_BUILD !== '1') {
    throw new Error('set LOADER_CUSTOMER_E2E_BUILD=1 to authorize the local artifact build')
  }
  if (!is_luraph_enabled()) {
    throw new Error('Luraph is not configured in the local environment')
  }

  const __origin_raw  = process.env.E2E_LOADER_ORIGIN ?? process.env.NEXT_PUBLIC_LOADER_URL ?? ''
  const __contract_id = customer_e2e_contract_id(
    process.env.LUA_AEGIS_E2E_CONTRACT_ID ?? '',
  )
  const __origin = customer_e2e_origin(__origin_raw)
  const __secret = resolve_customer_e2e_bootstrap_secret(
    __contract_id,
    process.env.BOOTSTRAP_SECRET,
  )
  const __version = Math.floor(Date.now() / 1000)

  execFileSync(
    process.execPath,
    ['--import', 'tsx', resolve(process.cwd(), 'scripts', 'assert_loader_safe.ts')],
    {
      cwd  : process.cwd(),
      env  : { ...process.env, LOADER_SAFE_STRICT: '1' },
      stdio: 'inherit',
    },
  )

  const [__template, __branding, __sdk, __bootstrap] = await Promise.all([
    readFile(__template_path, 'utf8'),
    readFile(__branding_path, 'utf8'),
    readFile(__sdk_path, 'utf8'),
    readFile(__bootstrap_path, 'utf8'),
  ])
  const __branding_normalized = __branding.endsWith('\n') ? __branding : `${__branding}\n`
  const __patched = patch_customer_e2e_template({
    template_src    : __template,
    origin          : __origin,
    bootstrap_secret: __secret,
    loader_version  : __version,
  })

  luaparse.parse(__patched, { luaVersion: '5.1' })

  console.log(`[ - CUSTOMER E2E BUILD - ] submitting current loader v${__version} to Luraph`)
  const __started = Date.now()
  const __result  = await obfuscate_lua(__patched, 'loader.customer-e2e.lua', 'loader')
  const __elapsed = Date.now() - __started
  if (!__result.ok) throw new Error(`Luraph failed after ${__elapsed}ms: ${__result.error}`)

  const __signature = /^--\s*This file was protected using Luraph[^\n]*\r?\n?/gm
  const __protected = __result.data.replace(__signature, '').replace(/^\s*\r?\n/, '')
  const __artifact  = __branding_normalized + __protected

  validate_customer_e2e_artifact({
    artifact_src: __artifact,
    branding_src: __branding_normalized,
    template_src: __template,
    patched_src : __patched,
  })

  await __atomic_write(__artifact_path, __artifact)

  const __manifest: customer_e2e_manifest = {
    schema_version  : 2,
    contract_id     : __contract_id,
    created_at      : new Date().toISOString(),
    loader_version  : __version,
    origin          : __origin,
    transport       : 'provider_direct',
    profile         : 'balanced-v1',
    elapsed_ms      : __elapsed,
    artifact_bytes  : Buffer.byteLength(__artifact, 'utf8'),
    template_sha256 : customer_e2e_sha256(__template),
    patched_sha256  : customer_e2e_sha256(__patched),
    sdk_sha256      : customer_e2e_sha256(__sdk),
    bootstrap_sha256: customer_e2e_sha256(__bootstrap),
    artifact_sha256 : customer_e2e_sha256(__artifact),
  }
  await __atomic_write(__manifest_path, `${JSON.stringify(__manifest, null, 2)}\n`)

  console.log(`[ - CUSTOMER E2E BUILD - ] artifact ready in ${__elapsed}ms`)
  console.log(`[ - CUSTOMER E2E BUILD - ] contract_id=${__manifest.contract_id}`)
  console.log(`[ - CUSTOMER E2E BUILD - ] bytes=${__manifest.artifact_bytes} sha256=${__manifest.artifact_sha256}`)
  console.log(`[ - CUSTOMER E2E BUILD - ] manifest=${__manifest_path}`)

}

main().catch(error => {
  console.error(`[ - CUSTOMER E2E BUILD - ] fatal: ${(error as Error).message}`)
  process.exit(1)
})
