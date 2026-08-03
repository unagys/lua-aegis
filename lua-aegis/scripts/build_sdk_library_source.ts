import { createHash }          from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve }    from 'node:path'
import { fileURLToPath }       from 'node:url'

const __root        = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const __source_path = resolve(__root, 'core/loader/sdk_library.lua')
const __output_path = resolve(__root, 'core/loader/sdk_library_source.generated.ts')
const __check_only  = process.argv.includes('--check')
const __stamp_at    = process.argv.indexOf('--stamp')

function __render(source: string, build_identity: string): string {

  const __sha256 = createHash('sha256').update(source).digest('hex')
  return [
    '// - generated from core/loader/sdk_library.lua; run npm run build-sdk-library after edits. - \\\\',
    '',
    `export const __sdk_library_source = ${JSON.stringify(source)}`,
    `export const __sdk_library_sha256 = '${__sha256}'`,
    `export const __sdk_library_build_identity = '${build_identity}'`,
    '',
  ].join('\n')

}

async function __run(): Promise<void> {

  const __source   = await readFile(__source_path, 'utf8')
  const __sha256   = createHash('sha256').update(__source).digest('hex')
  const __actual   = await readFile(__output_path, 'utf8').catch(() => '')
  const __current  = __actual.match(/export const __sdk_library_build_identity = '([^']+)'/)?.[1]
  const __default  = `source-${__sha256.slice(0, 16)}`
  const __stamp    = __stamp_at >= 0 ? process.argv[__stamp_at + 1] : null
  const __identity = __stamp ?? (__check_only ? (__current ?? '') : __default)
  if (!/^source-[0-9a-f]{16}$/.test(__identity) && !/^[0-9]+-[0-9a-f]{40}$/.test(__identity)) {
    throw new Error('Bundled SDK build identity is invalid.')
  }
  const __expected = __render(__source, __identity)

  if (__check_only) {
    if (__actual !== __expected) {
      throw new Error('Bundled SDK source is stale. Run npm run build-sdk-library.')
    }
    console.log('[ - SDK_LIBRARY - ] bundled source matches the readable SDK')
    return
  }

  await writeFile(__output_path, __expected, { encoding: 'utf8', mode: 0o644 })
  console.log('[ - SDK_LIBRARY - ] bundled source regenerated')

}

__run().catch((error: unknown) => {
  console.log(`[ - SDK_LIBRARY - ] ${(error as Error).message}`)
  process.exit(1)
})
