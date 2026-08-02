import { mkdir, writeFile }                 from 'node:fs/promises'
import { join }                             from 'node:path'
import { pathToFileURL }                    from 'node:url'
import { __OPERATOR_DISCORD_ID }            from '@/lib/constants'
import { DEV_TOKEN_TTL_MS,
         mint_dev_token }                   from '@core/auth/dev_loader_token'
import { close_redis }                      from '@core/cache/redis'
import { get_dev_config_fresh,
         is_pinned_dev_config }             from '@core/cache/loader_dev'

const __target_app_dir = '/srv/lua-aegis/lua-aegis'
const __output_name    = 'pending_loader_dev_token.json'

async function main(): Promise<void> {

  if (process.env.PRODUCTION_PENDING_LOADER_DEV_TOKEN !== '1') {
    throw new Error('production pending loader token mint requires explicit acknowledgement')
  }
  if (process.env.PRODUCTION_PENDING_LOADER_TARGET_APP_DIR !== __target_app_dir) {
    throw new Error('production pending loader token target path is invalid')
  }

  const __config = await get_dev_config_fresh()
  if (!is_pinned_dev_config(__config)) {
    throw new Error('production pending loader stage is not active')
  }
  const __token = mint_dev_token(__OPERATOR_DISCORD_ID, {
    loader_version: __config.dev_version as number,
    stage_id      : __config.dev_stage_id as string,
    sha256        : __config.dev_sha256 as string,
  })
  const __output_dir  = join(process.cwd(), 'artifacts', 'e2e_audit', 'runtime')
  const __output_path = join(__output_dir, __output_name)
  await mkdir(__output_dir, { recursive: true, mode: 0o700 })
  await writeFile(__output_path, JSON.stringify({
    token     : __token,
    version   : __config.dev_version,
    sha256    : __config.dev_sha256,
    size_bytes: __config.dev_size_bytes,
    expires_at: Date.now() + DEV_TOKEN_TTL_MS,
  }), { flag: 'wx', mode: 0o600 })

  console.log(`[ - PENDING_LOADER_DEV_TOKEN - ] ${JSON.stringify({
    version   : __config.dev_version,
    sha256    : __config.dev_sha256,
    size_bytes: __config.dev_size_bytes,
    token_file: true,
  })}`)

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  main()
    .catch(error => {
      const __message = error instanceof Error ? error.message : 'production pending loader token mint failed'
      console.error(`[ - PENDING_LOADER_DEV_TOKEN - ] ${__message}`)
      process.exitCode = 1
    })
    .finally(() => close_redis())
}
