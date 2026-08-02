import { readFile, stat }             from 'node:fs/promises'
import { join }                       from 'node:path'
import { pathToFileURL }              from 'node:url'
import { publish_invalidate_strict } from '@core/cache/regional_publish'

const __state_path = join(
  process.cwd(),
  'artifacts/e2e_audit/runtime/real_roblox_mcp_fixture_current.json',
)

async function main(): Promise<void> {

  if (process.env.PRODUCTION_MCP_FIXTURE_CACHE_PROBE !== '1') {
    throw new Error('production fixture cache probe requires explicit acknowledgement')
  }

  const __state_file = await stat(__state_path)
  if (!__state_file.isFile() || (__state_file.mode & 0o077) !== 0) {
    throw new Error('production MCP fixture state must be a private file')
  }

  const __state = JSON.parse(await readFile(__state_path, 'utf8')) as { script_id?: unknown }
  if (
    typeof __state.script_id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(__state.script_id)
  ) {
    throw new Error('production MCP fixture state contains an invalid script identifier')
  }

  if (process.env.REGIONAL_AUTH === '1') {
    await publish_invalidate_strict('script', __state.script_id)
    console.log('[ - PRODUCTION_MCP_FIXTURE - ] cache subscriber acknowledged')
    return
  }

  if (process.env.PRODUCTION_MCP_FIXTURE_CACHE_TTL_FALLBACK !== '1') {
    throw new Error('production fixture cache convergence is unavailable')
  }
  console.log('[ - PRODUCTION_MCP_FIXTURE - ] bounded cache TTL fallback selected')

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  main().catch(error => {
    const __message = error instanceof Error ? error.message : 'production fixture cache probe failed'
    console.error(`[ - PRODUCTION_MCP_FIXTURE - ] ${__message}`)
    process.exitCode = 1
  })
}
